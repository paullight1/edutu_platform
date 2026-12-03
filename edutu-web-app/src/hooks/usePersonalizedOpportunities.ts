import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuth as useClerkAuth } from "@clerk/clerk-react";
import {
  fetchDashboardPicks,
  isOpportunityExpired,
  parseOpportunityDeadline,
  type PersonalizedOpportunity,
} from "../services/opportunities";
import {
  getProductApiToken,
  isInvalidOrExpiredTokenError,
} from "../lib/clerkToken";
import {
  formatUserProfileForRecommendations,
  type UserProfileForRecommendations,
} from "../services/personalizedRecommendations";
import {
  clearServerMatches,
  primeServerMatches,
  toMatchReasons,
} from "../services/serverMatchStore";
import { anchorFeedOrder } from "../services/feedAnchor";
import type { AppUser } from "../types/user";

const RECO_CACHE_KEY = "edutu:recommendations:v3";
const RECO_FRESH_MS = 10 * 60 * 1000;

interface RecommendationCacheEntry {
  userKey: string;
  savedAt: number;
  data: PersonalizedOpportunity[];
}

interface VerifiedRecommendationState {
  userKey: string;
  savedAt: number;
  data: PersonalizedOpportunity[];
}

let recommendationMemoryCache: RecommendationCacheEntry | null = null;

/**
 * Drop the cached recommendation run. Call this after onboarding or any
 * preference change so the next feed load refetches instead of serving the
 * stale (pre-personalization) cached run for up to RECO_FRESH_MS.
 */
export function clearRecommendationCache() {
  recommendationMemoryCache = null;
  clearServerMatches();
  try {
    window.sessionStorage.removeItem(RECO_CACHE_KEY);
  } catch {
    // Session storage unavailable — the in-memory copy is already cleared.
  }
}

/**
 * Push server-computed scores into the shared match store so badges and
 * "why this matches" panels across the app read the authoritative numbers.
 */
function primeServerMatchesFromRecommendations(
  userKey: string,
  recommendations: PersonalizedOpportunity[],
) {
  primeServerMatches(
    userKey,
    recommendations.map((item) => ({
      id: item.opportunity.id,
      score: item.matchScore,
      reasons: toMatchReasons(item),
      risks: item.matchRisks,
      eligibilityStatus: item.eligibilityStatus,
      eligibilityPolicy: item.eligibilityPolicy,
    })),
  );
}

// The recommendations endpoint is keyed by the authenticated user only (the
// request body carries no preferences), so the cache key includes the full
// profile fingerprint. A profile edit must never reuse the prior match set.
function readRecommendationCache(
  userKey: string,
): RecommendationCacheEntry | null {
  const now = Date.now();

  if (
    recommendationMemoryCache &&
    recommendationMemoryCache.userKey === userKey &&
    now - recommendationMemoryCache.savedAt < RECO_FRESH_MS
  ) {
    const verifiedData = recommendationMemoryCache.data.filter(
      isVerifiedRecommendation,
    );
    return verifiedData.length > 0
      ? { ...recommendationMemoryCache, data: verifiedData }
      : null;
  }

  try {
    const raw = window.sessionStorage.getItem(RECO_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as RecommendationCacheEntry;
    const verifiedData = Array.isArray(parsed?.data)
      ? parsed.data.filter(isVerifiedRecommendation)
      : [];
    if (
      parsed?.userKey === userKey &&
      typeof parsed.savedAt === "number" &&
      now - parsed.savedAt < RECO_FRESH_MS &&
      verifiedData.length > 0
    ) {
      const verifiedEntry = { ...parsed, data: verifiedData };
      recommendationMemoryCache = verifiedEntry;
      return verifiedEntry;
    }
  } catch {
    // Session storage unavailable — memory cache already checked.
  }

  return null;
}

function writeRecommendationCache(
  userKey: string,
  data: PersonalizedOpportunity[],
) {
  const entry: RecommendationCacheEntry = {
    userKey,
    savedAt: Date.now(),
    data,
  };
  recommendationMemoryCache = entry;
  try {
    window.sessionStorage.setItem(RECO_CACHE_KEY, JSON.stringify(entry));
  } catch {
    // Best effort — the in-memory copy still serves this session.
  }
}

interface UsePersonalizedOpportunitiesState {
  data: PersonalizedOpportunity[];
  loading: boolean;
  error: string | null;
  userPreferences: UserProfileForRecommendations | null;
  awaitingCatalogReview?: boolean;
}

function isVerifiedRecommendation(
  value: unknown,
): value is PersonalizedOpportunity {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<PersonalizedOpportunity>;
  return (
    typeof item.opportunity?.id === "string" &&
    item.eligibilityStatus === "matched" &&
    item.eligibilityPolicy === "profile_checked_v1"
  );
}

function isCurrentVerifiedRecommendation(
  value: unknown,
): value is PersonalizedOpportunity {
  const deadline = isVerifiedRecommendation(value)
    ? value.opportunity.deadline
    : null;
  return (
    isVerifiedRecommendation(value) &&
    !isOpportunityExpired(value.opportunity) &&
    (!deadline || parseOpportunityDeadline(deadline) !== null)
  );
}

function profileCacheKey(profile: UserProfileForRecommendations): string {
  return `${profile.id}:${JSON.stringify(profile)}`;
}

export interface UsePersonalizedOpportunitiesResult extends UsePersonalizedOpportunitiesState {
  refresh: () => void;
  updateUserPreferences: (
    preferences: Partial<UserProfileForRecommendations>,
  ) => void;
  setUserProfile: (
    user: AppUser,
    additionalData?: Partial<UserProfileForRecommendations>,
    onboardingData?: Partial<UserProfileForRecommendations>,
  ) => void;
}

export function usePersonalizedOpportunities(): UsePersonalizedOpportunitiesResult {
  const [{ data, loading, error, userPreferences, awaitingCatalogReview }, setState] =
    useState<UsePersonalizedOpportunitiesState>({
      data: [],
      loading: true,
      error: null,
      userPreferences: null,
    });

  const [refreshIndex, setRefreshIndex] = useState(0);
  const { getToken, isSignedIn, userId: signedInUserId } = useClerkAuth();

  // Latest rendered feed, readable inside the async fetch without adding
  // `data` to the effect deps (which would retrigger the load).
  const dataRef = useRef(data);
  dataRef.current = data;
  const verifiedDataRef = useRef<VerifiedRecommendationState | null>(null);

  useEffect(() => {
    let isActive = true;

    if (
      !isSignedIn ||
      (signedInUserId &&
        userPreferences &&
        userPreferences.id !== signedInUserId)
    ) {
      // Clerk identity changes must remove the previous user's feed before the
      // next profile arrives. A previous user's match is never a valid blank
      // state for the current account.
      clearRecommendationCache();
      verifiedDataRef.current = null;
      setState({
        data: [],
        loading: false,
        error: null,
        userPreferences: null,
      });
      return;
    }

    if (!userPreferences) {
      // If no user preferences, wait for the profile bridge instead of
      // populating this feed from the public catalog.
      setState((prev) => ({
        ...prev,
        loading: isSignedIn,
        data: [],
      }));
      return;
    }
    const activePreferences = userPreferences;
    const cacheKey = profileCacheKey(activePreferences);

    // Serve a fresh cached run instantly — no token round-trip, no skeleton
    // flash when the dashboard remounts or the profile object is re-derived.
    if (refreshIndex === 0) {
      const cachedEntry = readRecommendationCache(cacheKey);
      if (cachedEntry) {
        const cachedRecommendations = cachedEntry.data.filter(
          isCurrentVerifiedRecommendation,
        );
        if (cachedRecommendations.length === 0) {
          clearRecommendationCache();
        } else {
          primeServerMatchesFromRecommendations(activePreferences.id, cachedRecommendations);
          verifiedDataRef.current = {
            userKey: cacheKey,
            savedAt: cachedEntry.savedAt,
            data: cachedRecommendations,
          };
          setState({
            data: cachedRecommendations,
            loading: false,
            error: null,
            userPreferences: activePreferences,
          });
          return;
        }
      }
    }

    setState((prev) => ({
      ...prev,
      loading: prev.data.length === 0,
      error: refreshIndex === 0 ? null : prev.error,
    }));

    async function requestRecommendationsWithRetry() {
      // Use the cached Clerk token first; only force a refresh when the API
      // rejects it. Saves a Clerk round-trip on every feed load.
      const token = await getProductApiToken(getToken);
      if (!token) throw new Error("Sign in to load your matches.");

      try {
        return await fetchDashboardPicks(token);
      } catch (err) {
        if (!isInvalidOrExpiredTokenError(err)) {
          throw err;
        }
        const freshToken = await getProductApiToken(getToken, {
          forceRefresh: true,
        });
        if (!freshToken) throw err;
        return fetchDashboardPicks(freshToken);
      }
    }

    async function loadPersonalizedOpportunities() {
      let backendError: unknown = null;

      if (isSignedIn) {
        try {
          const { recommendations, awaitingCatalogReview } = await requestRecommendationsWithRetry();

          if (!isActive) {
            return;
          }

          const verifiedRecommendations = (recommendations ?? []).filter(
            isCurrentVerifiedRecommendation,
          );

          if (verifiedRecommendations.length > 0) {
            primeServerMatchesFromRecommendations(
              activePreferences.id,
              verifiedRecommendations,
            );

            // Background revalidate over an already-rendered feed: keep the
            // user's current card order stable (adopting fresh data) instead
            // of reshuffling under them. Explicit refresh uses server order.
            const previousData = dataRef.current;
            const nextData =
              refreshIndex === 0 && previousData.length > 0
                ? anchorFeedOrder(
                    previousData,
                    verifiedRecommendations,
                    (item) => item.opportunity.id,
                  )
                : verifiedRecommendations;

            writeRecommendationCache(cacheKey, nextData);
            verifiedDataRef.current = {
              userKey: cacheKey,
              savedAt: Date.now(),
              data: nextData,
            };
            setState({
              data: nextData,
              loading: false,
              error: null,
              userPreferences: activePreferences,
            });
            return;
          }
          // An empty response is valid when no opportunity passed the server's
          // hard eligibility policy. Keep the personalized feed empty rather
          // than replacing it with an unverified catalog.
          if (isActive) {
            clearRecommendationCache();
            verifiedDataRef.current = null;
            setState((prev) => ({
              ...prev,
              awaitingCatalogReview,
              data: [],
              loading: false,
              error: null,
              userPreferences: activePreferences,
            }));
          }
          return;
        } catch (err) {
          backendError = err;
        }
      }

      if (!isActive) return;

      // A backend failure must not downgrade to a client-only score. Reuse a
      // prior result only when it belongs to the exact profile, is fresh, and
      // every opportunity still has a current deadline/status.
      const reusable =
        backendError instanceof Error &&
        verifiedDataRef.current?.userKey === cacheKey &&
        Date.now() - (verifiedDataRef.current.savedAt ?? 0) < RECO_FRESH_MS &&
        dataRef.current.length > 0 &&
        dataRef.current.every(isCurrentVerifiedRecommendation);
      if (!reusable) {
        clearRecommendationCache();
        verifiedDataRef.current = null;
      }
      setState((prev) => ({
        ...prev,
        loading: false,
        error:
          backendError instanceof Error
            ? "Verified recommendations are temporarily unavailable."
            : "Verified recommendations require a signed-in session.",
        userPreferences: activePreferences,
        data: reusable ? dataRef.current : [],
      }));
    }

    void loadPersonalizedOpportunities();

    return () => {
      isActive = false;
    };
  }, [getToken, isSignedIn, refreshIndex, signedInUserId, userPreferences]);

  const setUserProfile = useCallback(
    (
      user: AppUser,
      additionalData?: Partial<UserProfileForRecommendations>,
      onboardingData?: Partial<UserProfileForRecommendations>,
    ) => {
      const profile = formatUserProfileForRecommendations(
        user,
        additionalData,
        onboardingData,
      );
      setState((prev) => {
        const previousProfile = prev.userPreferences;
        if (
          previousProfile &&
          JSON.stringify(previousProfile) === JSON.stringify(profile)
        ) {
          return prev;
        }
        clearRecommendationCache();
        verifiedDataRef.current = null;
        return {
          ...prev,
          userPreferences: profile,
          data: [],
          loading: true,
        };
      });
    },
    [],
  );

  const updateUserPreferences = useCallback(
    (preferences: Partial<UserProfileForRecommendations>) => {
      setState((prev) => {
        if (!prev.userPreferences) {
          return prev;
        }

        const updatedPreferences = {
          ...prev.userPreferences,
          ...preferences,
        };

        clearRecommendationCache();
        verifiedDataRef.current = null;

        return {
          ...prev,
          userPreferences: updatedPreferences,
          data: [], // Reset data until opportunities are reloaded with updated preferences
        };
      });
    },
    [],
  );

  const refresh = useCallback(() => {
    setRefreshIndex((value) => value + 1);
  }, []);

  return useMemo(
    () => ({
      data,
      loading,
      error,
      awaitingCatalogReview,
      userPreferences,
      refresh,
      updateUserPreferences,
      setUserProfile,
    }),
    [
      data,
      awaitingCatalogReview,
      error,
      loading,
      userPreferences,
      refresh,
      updateUserPreferences,
      setUserProfile,
    ],
  );
}
