import React, { useCallback, useMemo, useState, useEffect, useRef } from "react";
import {
  BadgeDollarSign,
  Briefcase,
  Calendar,
  ChevronRight,
  Clock,
  GraduationCap,
  LayoutGrid,
  List,
  Shuffle,
  Sparkles,
  X,
  Users,
  type LucideIcon,
} from "lucide-react";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import { useTranslation } from "react-i18next";
import { useAuth as useClerkAuth } from "@clerk/clerk-react";
import { StateView, useScreenState } from "./state";
import { ShortcutIllustration } from "./dashboard/ShortcutIllustration";
import { nextMatchingDetail } from "./dashboard/nextMatchingDetail";
import CalendarStrip from "./CalendarStrip";
import EventsHomeSection from "./EventsHomeSection";
import MemberSettingsPanel from "./MemberSettingsPanel";
import { selectUpcomingDeadlines } from "./dashboard/upcomingDeadlines";
import { useDarkMode } from "../hooks/useDarkMode";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { usePersonalizedOpportunities } from "../hooks/usePersonalizedOpportunities";
import { usePersonalization } from "../hooks/usePersonalization";
import { useAnalytics } from "../hooks/useAnalytics";
import { usePersistentState } from "../hooks/usePersistentState";
import { useToast } from "./ui/ToastProvider";
import type { AppUser } from "../types/user";
import type { OnboardingProfileData } from "../types/onboarding";
import {
  addBookmark,
  getBookmarks,
  removeBookmark,
  type BookmarkRecord,
} from "../services/bookmarks";
import { ImpressionTracker } from "./opportunity/ImpressionTracker";
import { getApplications, type ApplicationRecord } from "../services/applications";
import { getDeadlines, type Deadline } from "../services/deadlines";
import { fetchBackendProfile, type BackendProfile } from "../services/profile";
import { fetchHeroBanners } from "../services/webConfig";
import { getOpportunityHome, type OpportunityHomeView } from "../services/opportunityHome";
import { getProductApiToken } from "../lib/clerkToken";
import type { UserProfileForRecommendations } from "../services/personalizedRecommendations";
import type { Opportunity } from "../types/opportunity";
import {
  shareOpportunity,
  shareOutcomeMessage,
} from "../services/opportunityShare";
import {
  getDismissedOpportunityIds,
} from "../services/dismissedOpportunities";
import DashboardOpportunityCard from "./dashboard/DashboardOpportunityCard";
import BannerCarousel, {
  DEFAULT_BANNERS,
  type BannerAd,
} from "./dashboard/BannerCarousel";
import { ProfileCompletionPrompt } from "./dashboard/ProfileCompletionPrompt";
import {
  dismissProfilePromptForSession,
  readDismissedProfilePromptSession,
  shouldShowProfileCompletionPrompt,
} from "./dashboard/profileCompletionPromptState";
import {
  createOpportunityShuffleSeed,
  shuffleOpportunityFeed,
} from "../lib/opportunityShuffle";
import { useWorkspaceNotice } from "./workspaceNoticeContext";
import NextStepCard from "./dashboard/NextStepCard";
import { isInternalDestination } from "../lib/googleSignupWelcome";
import { consumePremiumWelcome } from "../lib/premiumWelcome";
import { PremiumWelcomeDialog } from "./dashboard/PremiumWelcomeDialog";

const HOME_FEED_SIZE = 9;

type DiscoveryCategoryId =
  | "scholarships"
  | "internships"
  | "programs"
  | "fellowships";

type DiscoveryCategory = {
  id: DiscoveryCategoryId;
  title: string;
  image: string;
  icon: LucideIcon;
  tint: string;
  keywords: string[];
};

const DISCOVERY_CATEGORIES: DiscoveryCategory[] = [
  {
    id: "scholarships",
    title: "Scholarships",
    image: "/discovery/scholarships.png",
    icon: GraduationCap,
    tint: "from-rose-600/45 via-red-700/30 to-amber-600/38",
    keywords: ["scholarship", "scholarships", "scholar", "scholars"],
  },
  {
    id: "internships",
    title: "Internships",
    image: "/discovery/internships.png",
    icon: Briefcase,
    tint: "from-sky-600/45 via-blue-700/30 to-indigo-700/38",
    keywords: ["internship", "internships", "intern", "trainee"],
  },
  {
    id: "programs",
    title: "Programs",
    image: "/discovery/grants.png",
    icon: BadgeDollarSign,
    tint: "from-emerald-600/45 via-teal-700/30 to-lime-600/38",
    keywords: [
      "program",
      "programs",
      "programme",
      "programmes",
      "course",
      "courses",
      "bootcamp",
      "training",
      "academy",
      "summit",
      "school",
    ],
  },
  {
    id: "fellowships",
    title: "Fellowships",
    image: "/discovery/fellowships.png",
    icon: Users,
    tint: "from-amber-600/45 via-orange-700/30 to-rose-700/38",
    keywords: ["fellowship", "fellowships", "fellow", "residency"],
  },
];

const HOME_SHORTCUTS = [
  { kind: "applications", title: "Applications", href: "/app/applications" },
  { kind: "documents", title: "Documents", href: "/app/documents" },
  { kind: "saved", title: "Saved", href: "/app/saved" },
  { kind: "deadlines", title: "Deadlines", href: "/app/deadlines" },
] as const;

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function opportunitySearchText(opportunity: Opportunity) {
  const values = [
    opportunity?.category,
    opportunity?.title,
    opportunity?.organization,
    ...(Array.isArray(opportunity?.tags) ? opportunity.tags : []),
  ];

  return values
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

function opportunityMatchesDiscoveryCategory(
  opportunity: Opportunity,
  category: DiscoveryCategory,
) {
  const text = opportunitySearchText(opportunity);

  return category.keywords.some((keyword) =>
    new RegExp(`\\b${escapeRegExp(keyword.toLowerCase())}\\b`, "i").test(text),
  );
}

interface DashboardProps {
  user: AppUser | null;
  // Partial: callers navigating from a bookmark/application/deadline row only
  // have an id (+ maybe title/category), not a full feed row. The consumer
  // in App.tsx only reads `id` and forwards the rest as route state.
  onOpportunityClick: (opportunity: Partial<Opportunity>) => void;
  onViewAllOpportunities: () => void;
  onNavigate?: (screen: string) => void;
  onboardingProfile?: OnboardingProfileData | null;
  onRedoOnboarding?: () => void;
  embeddedDesktopShell?: boolean;
  /** Only the authenticated learner dashboard supplies the release notice. */
  releaseUpdateNotice?: React.ReactNode;
}

type DashboardPanel =
  | "saved"
  | "applied"
  | "deadlines"
  | "profile"
  | "settings";

const PANEL_COPY: Record<DashboardPanel, { title: string; subtitle: string }> =
  {
    saved: {
      title: "Saved opportunities",
      subtitle: "Your shortlist and the next items worth reviewing.",
    },
    applied: {
      title: "Applications",
      subtitle: "Applications you are tracking from Edutu.",
    },
    deadlines: {
      title: "Deadlines",
      subtitle: "Upcoming opportunity, application, and goal dates in one place.",
    },
    profile: {
      title: "Profile match quality",
      subtitle: "The details Edutu uses to improve your recommendations.",
    },
    settings: {
      title: "Dashboard settings",
      subtitle: "Small controls that affect this workspace.",
    },
  };

/**
 * NOTE: not implemented. Dashboard forwards a ref but never calls
 * useImperativeHandle, so a caller passing a ref would get null here and
 * `ref.current.refreshOpportunities()` would throw. No caller passes one
 * today. Either implement it or drop the forwardRef.
 */
export interface DashboardRef {
  refreshOpportunities: () => void;
}

const Dashboard = React.forwardRef<DashboardRef, DashboardProps>(
  function Dashboard(
    {
      user,
      onOpportunityClick,
      onViewAllOpportunities,
      onboardingProfile,
      embeddedDesktopShell = false,
      releaseUpdateNotice,
    },
    // Unused: there is no useImperativeHandle here, so the DashboardRef
    // contract below is not actually implemented. No caller passes a ref
    // today, so nothing is broken — but see the note on DashboardRef.
    _ref,
  ) {
    const [activePanel, setActivePanel] = useState<DashboardPanel | null>(null);
    const [dismissedProfileSteps, setDismissedProfileSteps] = usePersistentState<Record<string, string>>(
      "edutu_dashboard_profile_steps",
      {},
    );
    const [dismissActivityStrip, setDismissActivityStrip] =
      usePersistentState<boolean>(
        "edutu_dashboard_activity_strip_dismissed",
        false,
      );
    const [dismissPersonalizationPrompt, setDismissPersonalizationPrompt] =
      usePersistentState<boolean>(
        "edutu_dashboard_personalization_dismissed",
        false,
      );
    const [viewMode, setViewMode] = useState<"list" | "grid">("grid");
    const [homeShuffleSeed, setHomeShuffleSeed] = useState<number | null>(null);
    const [activeDiscoveryCategory, setActiveDiscoveryCategory] =
      useState<DiscoveryCategoryId | null>(null);
    const { isDarkMode } = useDarkMode();
    const prefersReducedMotion = useReducedMotion();
    const { t } = useTranslation();
    const { getToken, sessionId } = useClerkAuth();
    const { setBlockingNotice } = useWorkspaceNotice();
    const toast = useToast();
    const routerNavigate = useNavigate();
    const location = useLocation();
    const { trackEvent } = useAnalytics();
    const {
      preferences: personalizationPreferences,
      trackInteraction,
      isPersonalized,
      ready: personalizationReady,
      refresh: refreshPersonalization,
    } = usePersonalization();
    const opportunitiesRefreshRef = useRef<() => void>();
    const [bookmarks, setBookmarks] = useState<BookmarkRecord[]>([]);
    const [dismissedOpportunityIds, setDismissedOpportunityIds] = useState<
      string[]
    >([]);
    const [opportunityHome, setOpportunityHome] =
      useState<OpportunityHomeView | null>(null);
    const [opportunityHomeState, setOpportunityHomeState] = useState<
      "loading" | "ready" | "error"
    >("loading");
    const [applicationsAttempt, setApplicationsAttempt] = useState(0);
    const guidanceHomeEnabled =
      import.meta.env.VITE_GUIDANCE_HOME_ENABLED !== "false";

    useEffect(() => {
      setDismissedOpportunityIds(getDismissedOpportunityIds(user?.id));
    }, [user?.id]);

    useEffect(() => {
      if (!guidanceHomeEnabled || !user?.id) {
        setOpportunityHome(null);
        return;
      }

      let active = true;
      setOpportunityHomeState("loading");
      void (async () => {
        try {
          const token = await getProductApiToken(getToken);
          if (!token) throw new Error("Sign in to load your next step.");
          const result = await getOpportunityHome(token);
          if (!active) return;
          setOpportunityHome(result);
          setOpportunityHomeState("ready");
        } catch {
          if (!active) return;
          setOpportunityHome(null);
          setOpportunityHomeState("error");
        }
      })();

      return () => {
        active = false;
      };
    }, [getToken, guidanceHomeEnabled, user?.id]);

    useEffect(() => {
      if (guidanceHomeEnabled && user?.id && opportunityHomeState !== "loading") {
        trackEvent("guidance_home_viewed", {
          state: opportunityHomeState,
          hasActivePursuit: Boolean(opportunityHome?.featuredPursuitId),
          hasRecommendation: Boolean(opportunityHome?.recommendations.length),
        });
      }
    }, [
      guidanceHomeEnabled,
      opportunityHome?.featuredPursuitId,
      opportunityHome?.recommendations.length,
      opportunityHomeState,
      trackEvent,
      user?.id,
    ]);

    useEffect(() => {
      const params = new URLSearchParams(location.search);
      if (params.get("focus") !== "next-step") return;
      if (
        guidanceHomeEnabled &&
        user?.id &&
        opportunityHomeState === "loading"
      ) {
        return;
      }

      const target = document.getElementById("guidance-next-step");
      if (target) {
        target.focus({ preventScroll: true });
        target.scrollIntoView?.({
          behavior: prefersReducedMotion ? "auto" : "smooth",
          block: "center",
        });
      }

      params.delete("focus");
      const remaining = params.toString();
      routerNavigate(
        `${location.pathname}${remaining ? `?${remaining}` : ""}${location.hash}`,
        { replace: true },
      );
    }, [
      guidanceHomeEnabled,
      location.hash,
      location.pathname,
      location.search,
      opportunityHomeState,
      prefersReducedMotion,
      routerNavigate,
      user?.id,
    ]);

    const isOppBookmarked = useCallback(
      (opportunityId: string) =>
        bookmarks.some(
          (b) => b.opportunity_id === opportunityId,
        ),
      [bookmarks],
    );

    const handleToggleBookmark = useCallback(
      async (opportunity: Opportunity, e: React.MouseEvent) => {
        e.stopPropagation();
        e.preventDefault();
        if (!user?.id) {
          toast.warning("Sign in required", "Please sign in to save opportunities.");
          return;
        }
        const token = await getToken().catch(() => null);
        if (!token) {
          toast.warning("Sign in required", "Please sign in to save opportunities.");
          return;
        }
        const saved = bookmarks.find(
          (b) => b.opportunity_id === opportunity.id,
        );
        try {
          if (saved) {
            await removeBookmark(user.id, opportunity.id, token);
            setBookmarks((prev) =>
              prev.filter((b) => b.id !== saved.id),
            );
            trackInteraction(opportunity, "bookmark", {
              value: -1,
              context: "unsave",
            });
            toast.success("Removed from saved");
          } else {
            await addBookmark(
              user.id,
              {
                id: opportunity.id,
                title: opportunity.title,
                category: opportunity.category,
                deadline: opportunity.deadline,
                location: opportunity.location,
              },
              token,
            );
            const fresh = await getBookmarks(user.id, token);
            setBookmarks(fresh);
            trackInteraction(opportunity, "bookmark");
            toast.success("Saved", "Added to your shortlist.");
          }
        } catch (err) {
          console.error("Failed to toggle bookmark:", err);
          toast.error("Could not save", "Please try again in a moment.");
        }
      },
      [bookmarks, getToken, toast, trackInteraction, user?.id],
    );

    const handleShareOpportunity = useCallback(
      async (opportunity: Opportunity, e: React.MouseEvent) => {
        e.stopPropagation();
        e.preventDefault();
        trackInteraction(opportunity, "share");
        const outcome = await shareOpportunity(opportunity);
        const message = shareOutcomeMessage(outcome);
        if (message) {
          (message.type === "success" ? toast.success : toast.error)(
            message.message,
          );
        }
      },
      [toast, trackInteraction],
    );

    const handleOpenOpportunity = useCallback(
      (opportunity: Opportunity) => {
        if (opportunity?.id) {
          trackInteraction(opportunity, "view", { context: "card_open" });
        }
        onOpportunityClick(opportunity);
      },
      [onOpportunityClick, trackInteraction],
    );
    const [applicationFeed, setApplicationFeed] = useState<{
      userId: string;
      rows: ApplicationRecord[];
      failed: boolean;
      loading: boolean;
    } | null>(null);
    const currentFeed = applicationFeed?.userId === user?.id ? applicationFeed : null;
    const applications = currentFeed?.rows ?? [];
    const [deadlineResult, setDeadlineResult] = useState<{
      userId: string;
      rows: Deadline[];
      failed: boolean;
    } | null>(null);
    const [deadlineAttempt, setDeadlineAttempt] = useState(0);
    const [today, setToday] = useState(() => new Date());

    useEffect(() => {
      let timer: number;
      function refreshDay() {
        const now = new Date();
        setToday(now);
        const midnight = new Date(now);
        midnight.setHours(24, 0, 0, 0);
        window.clearTimeout(timer);
        timer = window.setTimeout(refreshDay, midnight.getTime() - now.getTime());
      }
      function onVisibilityChange() {
        if (document.visibilityState === "visible") refreshDay();
      }
      refreshDay();
      document.addEventListener("visibilitychange", onVisibilityChange);
      return () => {
        window.clearTimeout(timer);
        document.removeEventListener("visibilitychange", onVisibilityChange);
      };
    }, []);

    const [profileResult, setProfileResult] = useState<{ owner: string; profile: BackendProfile | null } | null>(null);
    const profileRequest = useRef({ version: 0 }).current;
    const backendProfile = profileResult?.owner === user?.id ? profileResult?.profile : null;
    const completeness = backendProfile?.completeness;
    const profileScore = completeness && {
      score: completeness.percent,
      missingFields: completeness.missing.map(field => field.label),
    };
    const nextProfileStep = nextMatchingDetail(completeness?.missing ?? []);
    const profilePrompt = t("dashboard.matchStep." + nextProfileStep.key, { defaultValue: nextProfileStep.prompt });
    const profileHref = `/app/profile?edit=matches&section=${nextProfileStep.section}`;
    const dismissBanner = Boolean(user && dismissedProfileSteps[user.id] === nextProfileStep.key);
    const [dismissedProfilePromptSessionId, setDismissedProfilePromptSessionId] =
      useState<string | null>(() =>
        readDismissedProfilePromptSession(
          typeof window === "undefined" ? null : window.sessionStorage,
        ),
      );
    const [premiumWelcomeOpen, setPremiumWelcomeOpen] = useState(false);
    // Hero banners are admin-managed (Settings → Web hero banners); the
    // hardcoded defaults only show until the public config loads or when the
    // admin list is empty/unreachable.
    const [heroBanners, setHeroBanners] = useState<BannerAd[]>(DEFAULT_BANNERS);

    const profilePromptSessionId =
      sessionId ?? (user?.id ? `user:${user.id}` : null);
    const googleSignupWelcome =
      Boolean(user?.id) &&
      new URLSearchParams(location.search).get("welcome") === "google";
    const showProfileCompletionPrompt = googleSignupWelcome || shouldShowProfileCompletionPrompt({
      isSignedIn: Boolean(user?.id),
      profileScore: profileScore?.score ?? null,
      dismissed:
        Boolean(profilePromptSessionId) &&
        dismissedProfilePromptSessionId === profilePromptSessionId,
    });

    const profileNoticePending = Boolean(user?.id) && profileResult?.owner !== user?.id;

    useEffect(() => {
      if (!user?.id || profileNoticePending || showProfileCompletionPrompt) return;
      if (consumePremiumWelcome(user.id)) setPremiumWelcomeOpen(true);
    }, [profileNoticePending, showProfileCompletionPrompt, user?.id]);

    useEffect(() => {
      setBlockingNotice({
        pending: profileNoticePending,
        open: showProfileCompletionPrompt,
      });

      return () => {
        setBlockingNotice({ pending: false, open: false });
      };
    }, [
      profileNoticePending,
      setBlockingNotice,
      showProfileCompletionPrompt,
    ]);

    const dismissProfileCompletionPrompt = useCallback(() => {
      if (!profilePromptSessionId) return;
      setDismissedProfilePromptSessionId(profilePromptSessionId);
      dismissProfilePromptForSession(
        typeof window === "undefined" ? null : window.sessionStorage,
        profilePromptSessionId,
      );
      if (googleSignupWelcome) {
        const params = new URLSearchParams(location.search);
        const returnTo = params.get("returnTo");
        params.delete("welcome");
        params.delete("returnTo");
        const remaining = params.toString();
        routerNavigate(
          isInternalDestination(returnTo)
            ? returnTo
            : `${location.pathname}${remaining ? `?${remaining}` : ""}${location.hash}`,
          { replace: true },
        );
      }
    }, [googleSignupWelcome, location.hash, location.pathname, location.search, profilePromptSessionId, routerNavigate]);

    const refreshProfileCompleteness = useCallback(async () => {
      const version = ++profileRequest.version;
      const owner = user?.id;
      if (!owner) return;
      try {
        const token = await getProductApiToken(getToken);
        const profile = token ? await fetchBackendProfile(token) : null;
        if (version === profileRequest.version) setProfileResult({ owner, profile });
      } catch {
        if (version === profileRequest.version) setProfileResult({ owner, profile: null });
      }
    }, [getToken, user?.id, profileRequest]);

    const completeProfileOnboarding = useCallback(() => {
      dismissProfileCompletionPrompt();
      refreshPersonalization();
      opportunitiesRefreshRef.current?.();
      void refreshProfileCompleteness();
    }, [
      dismissProfileCompletionPrompt,
      refreshPersonalization,
      refreshProfileCompleteness,
    ]);

    useEffect(() => {
      let cancelled = false;
      fetchHeroBanners().then((remote) => {
        if (cancelled || remote.length === 0) return;
        setHeroBanners([
          ...DEFAULT_BANNERS,
          ...remote.map((banner) => ({
            image: banner.imageUrl,
            url: banner.linkUrl || "",
            alt: banner.title,
            title: banner.title,
            subtitle: banner.subtitle || "",
          })),
        ]);
      });
      return () => {
        cancelled = true;
      };
    }, []);

    const personalized = usePersonalizedOpportunities();
    const {
      data: personalizedOpportunityFeed,
      loading: opportunitiesLoading,
      error: opportunityFeedError,
      refresh: hookRefreshOpportunities,
      setUserProfile: setPersonalizedUserProfile,
    } = personalized;
    // Dashboard cards are populated only from the verified personalized
    // response. Explicit public catalog discovery remains on the browse route
    // linked by the dashboard actions.
    const opportunityFeed = personalizedOpportunityFeed;
    const feedErrorMessage = opportunityFeedError;

    useEffect(() => {
      opportunitiesRefreshRef.current = hookRefreshOpportunities;
    }, [hookRefreshOpportunities]);

    useEffect(() => {
      setHomeShuffleSeed(null);
    }, [user?.id]);

    useEffect(() => {
      void refreshProfileCompleteness();
      return () => { profileRequest.version++; };
    }, [profileRequest, refreshProfileCompleteness]);

    const personalizedUserId = user?.id;
    const userCourseOfStudy = user?.courseOfStudy;
    const userRef = useRef(user);
    userRef.current = user;

    const backendRecommendationData = useMemo<Partial<UserProfileForRecommendations>>(
      () => {
        if (!personalizedUserId) return {};

        const profileRecord = (backendProfile ?? {}) as Record<string, unknown>;
        const backendSkills = Array.isArray(profileRecord.skills)
          ? profileRecord.skills.filter(
              (value): value is string =>
                typeof value === "string" && value.trim().length > 0,
            )
          : [];
        const backendInterests = Array.isArray(profileRecord.interests)
          ? profileRecord.interests.filter(
              (value): value is string =>
                typeof value === "string" && value.trim().length > 0,
            )
          : [];
        const backendField =
          typeof profileRecord.fieldOfStudy === "string"
            ? profileRecord.fieldOfStudy
            : typeof profileRecord.field_of_study === "string"
              ? profileRecord.field_of_study
              : typeof profileRecord.major === "string"
                ? profileRecord.major
                : userCourseOfStudy;
        const backendCountry =
          typeof profileRecord.country === "string"
            ? profileRecord.country
            : undefined;

        return {
          ...(backendField ? { courseOfStudy: backendField } : {}),
          ...(backendCountry ? { location: backendCountry } : {}),
          ...(backendSkills.length || backendInterests.length
            ? {
                interests: Array.from(new Set([...backendSkills, ...backendInterests])),
                preferredCategories: Array.from(new Set([...backendSkills, ...backendInterests])),
              }
            : {}),
        };
      },
      [backendProfile, personalizedUserId, userCourseOfStudy],
    );

    const onboardingRecommendationData = useMemo<
      Partial<UserProfileForRecommendations> | undefined
    >(() => {
      // Preferences captured on the personalization screen take precedence;
      // the legacy onboardingProfile prop is kept as a fallback.
      if (
        personalizationPreferences &&
        (personalizationPreferences.interests.length > 0 ||
          personalizationPreferences.careerGoals.length > 0)
      ) {
        const prefs = personalizationPreferences;
        return {
          ...(prefs.interests.length ? { interests: prefs.interests } : {}),
          ...(prefs.preferredCategories.length
            ? { preferredCategories: prefs.preferredCategories }
            : {}),
          ...(prefs.careerGoals.length
            ? { careerGoals: prefs.careerGoals }
            : {}),
          ...(prefs.educationLevel
            ? { educationLevel: prefs.educationLevel }
            : {}),
          ...(prefs.location ? { location: prefs.location } : {}),
          ...(prefs.experienceLevel
            ? { experienceLevel: prefs.experienceLevel }
            : {}),
        };
      }
      if (!onboardingProfile) return undefined;
      return {
        courseOfStudy: onboardingProfile.courseOfStudy,
        interests: onboardingProfile.interests,
        preferredCategories: onboardingProfile.interests,
        careerGoals: onboardingProfile.goals,
        educationLevel: onboardingProfile.educationLevel,
        location: onboardingProfile.location,
        experienceLevel: onboardingProfile.experience,
      };
    }, [onboardingProfile, personalizationPreferences]);

    useEffect(() => {
      if (!personalizedUserId) return;
      const currentUser = userRef.current;
      if (!currentUser) return;
      setPersonalizedUserProfile(
        currentUser,
        backendRecommendationData,
        onboardingRecommendationData,
      );
    }, [
      personalizedUserId,
      backendRecommendationData,
      onboardingRecommendationData,
      setPersonalizedUserProfile,
    ]);

    useEffect(() => {
      let current = true;
      const userId = user?.id;
      setBookmarks([]);
      if (!userId) return;
      const token = getProductApiToken(getToken);
      void token.then(value => getBookmarks(userId, value))
        .then(rows => { if (current) setBookmarks(rows); })
        .catch(error => console.error("Failed to load bookmarks:", error));
      return () => { current = false; };
    }, [getToken, user?.id]);

    useEffect(() => {
      const userId = user?.id;
      if (!userId) return;
      let controller: AbortController | undefined;
      const load = async () => {
        controller?.abort();
        controller = new AbortController();
        const { signal } = controller;
        setApplicationFeed(previous => previous?.userId === userId
          ? { ...previous, loading: true }
          : { userId, rows: [], failed: false, loading: true });
        try {
          const token = await getProductApiToken(getToken);
          if (signal.aborted) return;
          const rows = await getApplications(userId, token, { signal });
          if (signal.aborted) return;
          setApplicationFeed({ userId, rows, failed: false, loading: false });
        } catch {
          if (!signal.aborted) setApplicationFeed(previous => previous?.userId === userId
            ? { ...previous, failed: true, loading: false }
            : previous);
        }
      };
      const changed = (event: Event) => {
        if ((event as CustomEvent).detail?.userId === userId) void load();
      };
      void load();
      window.addEventListener("edutu:applications-changed", changed);
      window.addEventListener("online", load);
      return () => {
        controller?.abort();
        window.removeEventListener("edutu:applications-changed", changed);
        window.removeEventListener("online", load);
      };
    }, [getToken, user?.id, applicationsAttempt]);

    useEffect(() => {
      const userId = user?.id;
      if (!userId) return;
      let current = true;
      void getProductApiToken(getToken)
        .then(token => getDeadlines(userId, token))
        .then(({ groups }) => {
          if (current) setDeadlineResult({ userId, rows: groups.flatMap(group => group.deadlines), failed: false });
        })
        .catch(() => {
          if (current) setDeadlineResult({ userId, rows: [], failed: true });
        });
      return () => { current = false; };
    }, [getToken, user?.id, deadlineAttempt]);

    const normalizedOpportunityFeed = useMemo(() => {
      if (!Array.isArray(opportunityFeed)) return [];
      return opportunityFeed
        // The feed yields either a bare row or a scored { opportunity } wrapper
        // depending on whether recommendations are on — unwrap to the row.
        .map((item: Opportunity | { opportunity: Opportunity }) =>
          item && typeof item === "object" && "opportunity" in item
            ? item.opportunity
            : item,
        )
        .filter(Boolean);
    }, [opportunityFeed]);

    const dismissedOpportunitySet = useMemo(
      () => new Set(dismissedOpportunityIds),
      [dismissedOpportunityIds],
    );
    const availableOpportunityFeed = useMemo(
      () =>
        normalizedOpportunityFeed.filter(
          (opportunity: Opportunity) =>
            opportunity?.id &&
            !dismissedOpportunitySet.has(opportunity.id),
        ),
      [dismissedOpportunitySet, normalizedOpportunityFeed],
    );

    const selectedDiscoveryCategory =
      DISCOVERY_CATEGORIES.find(
        (category) => category.id === activeDiscoveryCategory,
      ) ?? null;

    const filteredOpportunityFeed = useMemo(() => {
      if (!selectedDiscoveryCategory) return availableOpportunityFeed;

      return availableOpportunityFeed.filter((opportunity: Opportunity) =>
        opportunityMatchesDiscoveryCategory(
          opportunity,
          selectedDiscoveryCategory,
        ),
      );
    }, [availableOpportunityFeed, selectedDiscoveryCategory]);

    const shuffledOpportunityFeed = useMemo(
      () => homeShuffleSeed === null ? filteredOpportunityFeed : shuffleOpportunityFeed(filteredOpportunityFeed, homeShuffleSeed),
      [filteredOpportunityFeed, homeShuffleSeed],
    );

    const visibleHomeOpportunities = useMemo(
      () => shuffledOpportunityFeed.slice(0, HOME_FEED_SIZE),
      [shuffledOpportunityFeed],
    );

    // The feed's failure state, shared by all three render sites below. A
    // discovery category is a filter, so selecting one and finding nothing is
    // a filtered empty rather than "you have no recommendations" — a
    // distinction the primitive this replaces could not express.
    const feedState = useScreenState({
      data: availableOpportunityFeed,
      error: opportunityFeedError,
      filtersActive: Boolean(selectedDiscoveryCategory),
    });
    const feedEmptyState = { kind: "empty", reason: selectedDiscoveryCategory ? "filtered" : "firstRun" } as const;

    const opportunityEmptyTitle = selectedDiscoveryCategory
      ? t("dashboard.empty.noCategoryFound", { category: selectedDiscoveryCategory.title.toLowerCase() })
      : t("dashboard.empty.noRecommendations");
    const opportunityEmptyDescription = selectedDiscoveryCategory
      ? t("dashboard.empty.tryAnotherCategory")
      : personalized.awaitingCatalogReview ? t("dashboard.pendingRules")
      : nextProfileStep.key !== "review" ? `${t("dashboard.empty.noRecommendations")} ${profilePrompt}` : t("dashboard.empty.noRecommendationsDescription");
    const opportunityEmptyAction = selectedDiscoveryCategory
      ? {
          label: t("dashboard.empty.showAll"),
          onClick: () => setActiveDiscoveryCategory(null),
        }
      : {
          label: t("dashboard.empty.browseOpportunities"),
          onClick: onViewAllOpportunities,
        };

    const mobileOpportunityCards = visibleHomeOpportunities.slice(0, 6);

    const homeFeedItems = useMemo(() => {
      return visibleHomeOpportunities.map((opportunity: Opportunity, index) => ({
        type: "opportunity" as const,
        key: opportunity?.id
          ? `opportunity-${opportunity.id}`
          : `opportunity-${index}`,
        opportunity,
      }));
    }, [visibleHomeOpportunities]);

    function handleShuffleOpportunities() {
      setHomeShuffleSeed(createOpportunityShuffleSeed());
    }

    const currentDeadlines = deadlineResult?.userId === user?.id ? deadlineResult : null;
    const deadlineItems = useMemo(
      () => selectUpcomingDeadlines(currentDeadlines?.rows ?? [], today),
      [currentDeadlines, today],
    );
    const retryDeadlines = () => {
      setDeadlineResult(null);
      setDeadlineAttempt(attempt => attempt + 1);
    };

    const formatPanelDate = (date?: string | null) => {
      if (!date) return "No date";
      const parsed = new Date(date);
      if (Number.isNaN(parsed.getTime())) return "No date";
      return parsed.toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
      });
    };

    const openPanelOpportunity = (opportunity: {
      id?: string;
      title?: string;
      category?: string;
    }) => {
      if (!opportunity.id) return;
      setActivePanel(null);
      onOpportunityClick(opportunity);
    };

    const panelEmpty = (
      title: string,
      copy: string,
      actionLabel: string,
      onClick: () => void,
    ) => (
      <div
        className={`rounded-2xl border border-subtle bg-surface-elevated p-5 text-center`}
      >
        <div
          className={`mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-white text-text-muted`}
        >
          <Briefcase size={20} />
        </div>
        <h3 className="mt-4 text-sm font-semibold text-text-primary">
          {title}
        </h3>
        <p className="mt-2 text-sm leading-6 text-text-muted">
          {copy}
        </p>
        <button
          type="button"
          onClick={onClick}
          className="mt-4 inline-flex h-10 items-center justify-center rounded-xl bg-brand-500 px-4 text-sm font-bold text-white transition hover:bg-brand-600"
        >
          {actionLabel}
        </button>
      </div>
    );

    const renderDashboardPanel = () => {
      if (!activePanel) return null;

      if (activePanel === "saved") {
        if (bookmarks.length === 0) {
          return panelEmpty(
            "No saved opportunities yet",
            "Save opportunities from the feed and they will appear here as your working shortlist.",
            "Browse opportunities",
            onViewAllOpportunities,
          );
        }

        return (
          <div className="space-y-3">
            {bookmarks.slice(0, 10).map((bookmark) => (
              <button
                key={bookmark.id}
                type="button"
                onClick={() =>
                  openPanelOpportunity({
                    id: bookmark.opportunity_id,
                    title: bookmark.opportunity_title,
                    category: bookmark.opportunity_category,
                  })
                }
                className={`w-full rounded-2xl border border-subtle bg-white p-4 text-left transition hover:-translate-y-0.5 hover:shadow-sm`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold leading-5 text-text-primary">
                      {bookmark.opportunity_title}
                    </p>
                    <p className="mt-1 text-xs font-semibold text-text-muted">
                      {bookmark.opportunity_category || "Opportunity"}
                    </p>
                  </div>
                  <ChevronRight
                    size={17}
                    className="mt-1 shrink-0 text-text-muted"
                  />
                </div>
                <div className="mt-3 flex items-center gap-2 text-xs font-medium text-text-muted">
                  <Calendar size={14} />
                  {formatPanelDate(bookmark.opportunity_deadline)}
                </div>
              </button>
            ))}
          </div>
        );
      }

      if (activePanel === "applied") {
        if (applications.length === 0) {
          return panelEmpty(
            "No tracked applications",
            "When you apply from an opportunity page, Edutu will keep the application visible here.",
            "Find an opportunity",
            onViewAllOpportunities,
          );
        }

        return (
          <div className="space-y-3">
            {applications.slice(0, 10).map((application) => (
              <button
                key={application.id}
                type="button"
                onClick={() =>
                  openPanelOpportunity({
                    id: application.opportunity_id,
                    title: application.opportunity_title,
                    category: application.opportunity_category,
                  })
                }
                className={`w-full rounded-2xl border border-subtle bg-white p-4 text-left transition hover:-translate-y-0.5 hover:shadow-sm`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold leading-5 text-text-primary">
                      {application.opportunity_title}
                    </p>
                    <p className="mt-1 text-xs font-semibold capitalize text-text-muted">
                      {application.status || "tracked"}
                    </p>
                  </div>
                  <span className="rounded-lg bg-success/10 px-2 py-1 text-2xs font-semibold text-success">
                    Applied
                  </span>
                </div>
                <div className="mt-3 flex items-center gap-2 text-xs font-medium text-text-muted">
                  <Clock size={14} />
                  {formatPanelDate(application.applied_at)}
                </div>
              </button>
            ))}
          </div>
        );
      }

      if (activePanel === "deadlines") {
        if (!currentDeadlines) return <p role="status">{t("dashboard.agenda.loading")}</p>;
        if (!deadlineItems.length && !currentDeadlines.failed) {
          return panelEmpty(
            t("dashboard.agenda.title"),
            t("deadlines.empty"),
            t("navigation.explore"),
            onViewAllOpportunities,
          );
        }
        return <CalendarStrip deadlines={deadlineItems} today={today} failed={currentDeadlines.failed} onRetry={retryDeadlines} limit={8} />;
      }

      if (activePanel === "profile") {
        const score = profileScore?.score ?? 0;
        return (
          <div className="space-y-4">
            <div
              className={`rounded-2xl border border-subtle bg-white p-4`}
            >
              <div className="flex items-center gap-3">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-500 text-base font-semibold text-white">
                  {(user?.name || user?.email || "E").charAt(0).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-text-primary">
                    {user?.name || "Edutu learner"}
                  </p>
                  <p className="truncate text-xs font-semibold text-text-muted">
                    {user?.email || "Signed in member"}
                  </p>
                </div>
              </div>
            </div>

            <div
              className={`rounded-2xl border border-subtle bg-white p-4`}
            >
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold text-text-primary">
                  Profile completeness
                </p>
                <span className="text-sm font-semibold text-brand-600">
                  {score}%
                </span>
              </div>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-surface-elevated">
                <div
                  className="h-full rounded-full bg-brand-500 transition-all"
                  style={{ width: `${score}%` }}
                />
              </div>
              <p className="mt-3 text-sm leading-6 text-text-muted">
                {profilePrompt}
              </p>
            </div>

            {profileScore?.missingFields?.length ? (
              <div
                className={`rounded-2xl border border-subtle bg-white p-4`}
              >
                <p className="text-sm font-semibold text-text-primary">
                  Missing details
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {profileScore.missingFields.map((field) => (
                    <span
                      key={field}
                      className="rounded-lg bg-warning/10 px-2.5 py-1 text-xs font-semibold text-warning"
                    >
                      {field}
                    </span>
                  ))}
                </div>
              </div>
            ) : null}

            <button
              type="button"
              onClick={() => {
                setActivePanel(null);
                routerNavigate(profileHref);
              }}
              className="inline-flex h-11 w-full items-center justify-center rounded-xl bg-brand-500 px-4 text-sm font-semibold text-white transition hover:bg-brand-600"
            >
              Complete my profile
            </button>
            <button
              type="button"
              onClick={onViewAllOpportunities}
              className="inline-flex h-11 w-full items-center justify-center rounded-xl border border-subtle bg-white px-4 text-sm font-semibold text-text-secondary transition hover:bg-surface-elevated"
            >
              Browse matched opportunities
            </button>
          </div>
        );
      }

      return <MemberSettingsPanel />;
    };

    return (
      <div
        className={`dashboard-screen min-h-screen bg-surface-body text-text-primary font-body transition-colors duration-500 overflow-x-hidden ${embeddedDesktopShell ? "pb-0 pt-0 lg:pb-12" : "pb-[calc(5rem+env(safe-area-inset-bottom))] pt-14 md:pt-16 lg:pb-12"}`}
      >
        <PremiumWelcomeDialog
          open={premiumWelcomeOpen}
          onClose={() => setPremiumWelcomeOpen(false)}
        />
        <ProfileCompletionPrompt
          open={showProfileCompletionPrompt}
          onComplete={completeProfileOnboarding}
          onDismiss={dismissProfileCompletionPrompt}
        />
        {/* Background Mesh Gradient */}
        <div className="fixed inset-0 pointer-events-none opacity-10 dark:opacity-20 mesh-gradient" />

        <AnimatePresence>
          {activePanel && (
            <>
              <motion.button
                type="button"
                initial={prefersReducedMotion ? false : { opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => setActivePanel(null)}
                className="fixed inset-0 z-40 bg-surface-overlay backdrop-blur-[2px] lg:hidden"
                aria-label="Close dashboard panel"
              />
              <motion.aside
                initial={prefersReducedMotion ? false : { opacity: 0, x: 28, y: 28 }}
                animate={{ opacity: 1, x: 0, y: 0 }}
                exit={{ opacity: 0, x: 28, y: 28 }}
                transition={{ duration: 0.22 }}
                className={`fixed inset-x-0 bottom-0 z-50 max-h-[82dvh] overflow-hidden rounded-t-[24px] border-t border-subtle bg-surface-layer text-text-primary shadow-elevated lg:inset-x-auto lg:bottom-0 lg:right-0 lg:top-0 lg:h-[100dvh] lg:max-h-none lg:w-[390px] lg:rounded-none lg:border-l lg:border-t-0`}
                aria-label={`${PANEL_COPY[activePanel].title} panel`}
              >
                <div
                  className={`border-b border-subtle p-5`}
                >
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <p
                        className={`text-2xs font-semibold uppercase tracking-[0.18em] text-text-muted`}
                      >
                        Dashboard panel
                      </p>
                      <h2 className="mt-1 text-lg font-semibold tracking-tight text-text-primary">
                        {PANEL_COPY[activePanel].title}
                      </h2>
                      <p className="mt-1 text-sm leading-6 text-text-muted">
                        {PANEL_COPY[activePanel].subtitle}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActivePanel(null)}
                      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition hover:bg-surface-elevated`}
                      aria-label="Close panel"
                    >
                      <X size={18} />
                    </button>
                  </div>
                </div>
                <div className="max-h-[calc(82dvh-116px)] overflow-y-auto p-5 lg:max-h-[calc(100dvh-7.25rem)]">
                  {renderDashboardPanel()}
                </div>
              </motion.aside>
            </>
          )}
        </AnimatePresence>

        <div
          className={`dashboard-content mx-auto w-full max-w-[1500px] px-4 sm:px-6 lg:px-8 transition-[padding] duration-300 ${activePanel ? "lg:pr-[420px]" : "lg:pr-8"}`}
        >
          <main className="dashboard-layout min-w-0 px-0 pt-2 pb-5 lg:py-5">
            <div className="dashboard-intro space-y-4">
              {releaseUpdateNotice}
              <header className="hidden lg:block">
                <h1 className="mt-2 font-display text-3xl font-bold tracking-tight text-text-primary xl:text-4xl">
                  {t("workspace.greeting", {
                    name: user?.name?.trim().split(/\s+/)[0] || t("workspace.there"),
                  })}
                </h1>
                <p className="mt-2 max-w-2xl text-sm leading-6 text-text-secondary xl:text-base">
                  Find your next opportunity and keep your applications moving.
                </p>
              </header>
              {guidanceHomeEnabled && user?.id ? (
                <NextStepCard
                id="guidance-next-step"
                applications={applications}
                applicationsFailed={currentFeed?.failed}
                applicationsLoading={currentFeed?.loading}
                onRetry={() => setApplicationsAttempt(value => value + 1)}
                today={today}
                home={opportunityHome}
                state={opportunityHomeState}
                onContinuePlan={(journeyId) => {
                  trackEvent("guidance_continue_plan", { journeyId });
                  routerNavigate(`/app/my-plan/${encodeURIComponent(journeyId)}`);
                }}
                onViewOpportunity={(opportunityId) => {
                  trackEvent("guidance_view_recommendation", { opportunityId });
                  onOpportunityClick({ id: opportunityId });
                }}
                onEditPreferences={() => {
                  trackEvent("guidance_edit_preferences");
                  routerNavigate("/app/personalization");
                }}
                />
              ) : null}
            </div>
            <motion.section
              initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              className="dashboard-shortcuts space-y-3"
            >
              <h2 className="text-base font-medium tracking-tight text-text-primary">
                {t("dashboard.next", { defaultValue: "Your next steps" })}
              </h2>
              <div className="dashboard-shortcut-grid grid grid-cols-2 gap-2.5 md:gap-3">
                {HOME_SHORTCUTS.map(({ kind, title, href }) => (
                  <Link key={kind} to={href} state={{ workspaceBack: "previous-entry" }}
                    className={`dashboard-shortcut dashboard-shortcut--${kind}`}>
                    <ShortcutIllustration kind={kind} />
                    <ChevronRight className="dashboard-shortcut-arrow" size={16} aria-hidden="true" />
                    <span>{t(kind === "documents" ? "planWorkspace.documents" : "navigation." + kind, { defaultValue: title })}</span>
                  </Link>
                ))}
              </div>
            </motion.section>

            <section
              aria-label={t("dashboard.priorities", { defaultValue: "Dashboard priorities" })}
              className="dashboard-priorities grid content-start items-start gap-4"
            >
              <AnimatePresence>
                {profileScore && profileScore.score < 100 && !dismissBanner && (
                  <motion.section
                    initial={
                      prefersReducedMotion ? false : { opacity: 0, y: -12 }
                    }
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, x: 100 }}
                    transition={{ duration: 0.3 }}
                    className="profile-completion-card relative overflow-hidden rounded-xl border border-subtle bg-surface-layer lg:col-span-1"
                  >
                    <button
                      type="button"
                      onClick={() => routerNavigate(profileHref)}
                      className="group flex h-full w-full items-center gap-3 p-4 pe-14 text-start transition-colors hover:bg-surface-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline justify-between gap-2">
                          <span className="text-base font-medium text-text-primary">{t("dashboard.completeProfile")}</span>
                          <span className="text-xs tabular-nums text-brand">{profileScore.score}%</span>
                        </span>
                        <span className="mt-1 block text-sm leading-5 text-text-secondary">{profilePrompt}</span>
                        <span className="mt-3 block h-1 overflow-hidden rounded-full bg-surface-elevated" aria-hidden="true">
                          <span className="block h-full bg-brand-500" style={{ width: `${profileScore.score}%` }} />
                        </span>
                      </span>
                      <ChevronRight
                        size={17}
                        className="shrink-0 text-text-muted transition group-hover:translate-x-0.5 group-hover:text-brand-500 lg:hidden"
                      />
                    </button>
                    <button
                      onClick={() => user && setDismissedProfileSteps(current => ({ ...current, [user.id]: nextProfileStep.key }))}
                      aria-label={t("dashboard.hideProfile", { defaultValue: "Dismiss profile banner" })}
                      className="absolute end-0 top-0 grid h-11 w-11 place-items-center rounded-lg text-text-muted transition-colors hover:bg-surface-elevated"
                    >
                      <X size={14} />
                    </button>
                  </motion.section>
                )}
              </AnimatePresence>

              {!dismissActivityStrip && currentDeadlines && (
                <CalendarStrip
                  deadlines={deadlineItems}
                  today={today}
                  failed={currentDeadlines.failed}
                  onRetry={retryDeadlines}
                  onClose={() => setDismissActivityStrip(true)}
                />
              )}

              <EventsHomeSection variant="app" desktopPriority deadlines={deadlineItems} today={today}
                deadlineState={!currentDeadlines ? "loading" : currentDeadlines.failed ? "error" : "ready"} />

              {user?.id &&
                personalizationReady &&
                !isPersonalized &&
                !dismissPersonalizationPrompt &&
                !(
                  profileScore &&
                  profileScore.score < 100 &&
                  !dismissBanner
                ) && (
                  <section className="relative lg:col-span-1">
                    <button
                      type="button"
                      onClick={() => setDismissPersonalizationPrompt(true)}
                      aria-label="Dismiss personalization prompt"
                      className="absolute right-2 top-2 z-10 flex h-8 w-8 items-center justify-center rounded-full text-text-muted transition hover:bg-surface-elevated hover:text-text-secondary"
                    >
                      <X size={16} />
                    </button>
                    <button
                      type="button"
                      onClick={() => routerNavigate("/app/personalization")}
                      className="group flex w-full items-center gap-4 rounded-[18px] border border-subtle bg-gradient-to-r from-surface-brand to-surface p-4 pr-12 text-left shadow-sm transition hover:border-brand-500/40 hover:shadow-md"
                    >
                      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-brand-500/10 text-brand-600">
                        <Sparkles size={19} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold text-text-primary">
                          Personalize your feed
                        </span>
                        <span className="mt-0.5 block text-xs font-medium leading-5 text-text-muted">
                          Pick your interests and goals so every opportunity
                          here is matched to you.
                        </span>
                      </span>
                      <ChevronRight
                        size={18}
                        className="shrink-0 text-brand-500 transition group-hover:translate-x-0.5"
                      />
                    </button>
                  </section>
                )}

            </section>

            <div className="dashboard-promotion min-w-0">
              <BannerCarousel banners={heroBanners} />
            </div>

            {/* Content Layout — Recent Activity moved to the profile page,
                so the feed always gets the full width. */}
            <div className="dashboard-recommendations pb-8">
              <div className="lg:col-span-12 space-y-10">
                {/* Free browsing remains visible; the paid feature is profile
                    based ranking and insight, not access to the opportunity feed. */}
                  <section aria-labelledby="recommended-picks-heading">
                  <div className="mb-3 sm:mb-5">
                    <div className="flex items-center justify-between gap-3 lg:items-end">
                      <div className="min-w-0">
                        <h2
                          id="recommended-picks-heading"
                          className="truncate text-lg font-semibold tracking-tight text-text-primary lg:font-display lg:text-2xl"
                        >
                          {t("dashboard.matchesTitle", { defaultValue: "Opportunities for you" })}
                        </h2>
                        {selectedDiscoveryCategory && <p className="text-xs text-text-muted">{selectedDiscoveryCategory.title}</p>}
                      </div>
                      <div
                        role="toolbar"
                        aria-label={t("dashboard.organize", { defaultValue: "View and organize recommendations" })}
                        className="flex shrink-0 items-center gap-1.5"
                      >
                        <div
                          role="group"
                          aria-label="Choose recommendation layout"
                          className="hidden items-center gap-0.5 rounded-xl bg-surface-elevated p-1 sm:flex"
                        >
                          <button
                            type="button"
                            onClick={() => setViewMode("grid")}
                            className={`flex h-8 w-8 items-center justify-center rounded-lg transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
                              viewMode === "grid"
                                ? "bg-surface-layer text-brand-600 shadow-sm"
                                : "text-text-muted hover:text-text-primary"
                            }`}
                            aria-label="Grid view"
                            aria-pressed={viewMode === "grid"}
                          >
                            <LayoutGrid size={15} />
                          </button>
                          <button
                            type="button"
                            onClick={() => setViewMode("list")}
                            className={`flex h-8 w-8 items-center justify-center rounded-lg transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
                              viewMode === "list"
                                ? "bg-surface-layer text-brand-600 shadow-sm"
                                : "text-text-muted hover:text-text-primary"
                            }`}
                            aria-label="List view"
                            aria-pressed={viewMode === "list"}
                          >
                            <List size={15} />
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={handleShuffleOpportunities}
                          disabled={filteredOpportunityFeed.length < 2}
                          className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-xs font-semibold text-text-secondary transition-all hover:bg-surface-elevated hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 active:scale-[0.98] sm:w-auto sm:px-3"
                          aria-label={t("dashboard.mix", { defaultValue: "Shuffle recommended opportunities" })}
                          title={t("dashboard.shuffle")}
                        >
                          <Shuffle size={14} />
                          <span className="hidden sm:inline">
                            {t("dashboard.shuffle")}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={onViewAllOpportunities}
                          className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-brand-500/10 text-xs font-semibold text-brand-600 transition-all hover:bg-brand-500/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 active:scale-[0.98] sm:w-auto sm:px-3"
                          aria-label={t("dashboard.allOpportunities", { defaultValue: "View all opportunities" })}
                          title={t("dashboard.viewMore")}
                        >
                          <span className="hidden sm:inline">
                            {t("dashboard.viewMore")}
                          </span>
                          <ChevronRight size={16} />
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-6 sm:hidden">
                    {opportunitiesLoading ? (
                      <div className="-mx-4 flex gap-3 overflow-x-auto overscroll-x-contain px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                        {Array.from({ length: 3 }).map((_, i) => (
                          <div
                            key={i}
                            className={`h-40 w-[62vw] max-w-[250px] shrink-0 animate-pulse rounded-[18px] bg-surface-elevated`}
                          />
                        ))}
                      </div>
                    ) : feedErrorMessage && normalizedOpportunityFeed.length === 0 ? (
                      <div
                        className={`rounded-[18px] border border-subtle bg-white`}
                      >
                        <StateView
                          state={feedState}
                          flow="home"
                          onRetry={hookRefreshOpportunities}
                        />
                      </div>
                    ) : mobileOpportunityCards.length === 0 ? (
                      <div
                        className={`rounded-[18px] border border-subtle bg-white`}
                      >
                        <StateView
                          state={feedEmptyState}
                          flow="home"
                          title={opportunityEmptyTitle}
                          body={opportunityEmptyDescription}
                          actionLabel={opportunityEmptyAction.label}
                          onAction={opportunityEmptyAction.onClick}
                        />
                      </div>
                    ) : (
                      <>
                        <div>
                          <div
                            className="mobile-personalized-carousel -mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto overscroll-x-contain px-4 pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                            aria-label="Opportunities carousel"
                          >
                            {mobileOpportunityCards.map(
                              (opportunity: Opportunity, index: number) => (
                                <DashboardOpportunityCard
                                  key={
                                    opportunity?.id
                                      ? `mobile-personalized-${opportunity.id}`
                                      : `mobile-personalized-${index}`
                                  }
                                  opportunity={opportunity}
                                  variant="carousel"
                                  isBookmarked={isOppBookmarked(opportunity.id)}
                                  isDarkMode={isDarkMode}
                                  onOpen={handleOpenOpportunity}
                                  onToggleBookmark={handleToggleBookmark}
                                  onShare={handleShareOpportunity}
                                />
                              ),
                            )}
                            <button
                              type="button"
                              onClick={
                                selectedDiscoveryCategory
                                  ? () => setActiveDiscoveryCategory(null)
                                  : onViewAllOpportunities
                              }
                              className="mobile-personalized-card flex w-28 shrink-0 snap-start flex-col items-center justify-center gap-2 rounded-[18px] border border-subtle bg-surface-elevated px-3 text-center text-xs font-semibold text-text-secondary transition active:scale-[0.98]"
                            >
                              {selectedDiscoveryCategory ? t("dashboard.empty.showAll") : t("dashboard.viewAll")}
                              <ChevronRight size={16} />
                            </button>
                          </div>

                        </div>
                      </>
                    )}
                  </div>

                  {viewMode === "grid" ? (
                    <div className="dashboard-desktop-opportunities hidden gap-4 sm:grid">
                      {opportunitiesLoading ? (
                        Array.from({ length: 6 }).map((_, i) => (
                          <div
                            key={i}
                            className="min-h-[244px] overflow-hidden rounded-[18px] animate-pulse"
                          >
                            <div
                              className={`h-32 bg-surface-elevated`}
                            />
                            <div className="p-4 space-y-3">
                              <div
                                className={`h-3 w-1/2 rounded bg-surface-elevated`}
                              />
                              <div
                                className={`h-4 w-4/5 rounded bg-surface-elevated`}
                              />
                            </div>
                          </div>
                        ))
                      ) : feedErrorMessage && normalizedOpportunityFeed.length === 0 ? (
                        <div
                          className={`col-span-full rounded-[18px] border border-subtle bg-white`}
                        >
                          <StateView
                            state={feedState}
                            flow="home"
                            onRetry={hookRefreshOpportunities}
                          />
                        </div>
                      ) : homeFeedItems.length === 0 ? (
                        <div
                          className={`col-span-full rounded-[18px] border border-subtle bg-white`}
                        >
                          <StateView
                            state={feedEmptyState}
                            flow="home"
                            title={opportunityEmptyTitle}
                            body={opportunityEmptyDescription}
                            actionLabel={opportunityEmptyAction.label}
                            onAction={opportunityEmptyAction.onClick}
                            secondaryActionLabel={
                              selectedDiscoveryCategory
                                ? t("dashboard.browseAll")
                                : t("dashboard.improveProfile")
                            }
                            onSecondaryAction={
                              selectedDiscoveryCategory
                                ? onViewAllOpportunities
                                : () => routerNavigate(profileHref)
                            }
                          />
                        </div>
                      ) : (
                        homeFeedItems.map((item, feedIndex) => {
                          const { opportunity } = item;
                          return (
                            <ImpressionTracker
                              key={item.key}
                              opportunityId={opportunity.id}
                              surface="web_home_grid"
                              position={feedIndex}
                              getToken={getToken}
                            >
                              <DashboardOpportunityCard
                                opportunity={opportunity}
                                variant="grid"
                                isBookmarked={isOppBookmarked(opportunity.id)}
                                isDarkMode={isDarkMode}
                                onOpen={handleOpenOpportunity}
                                onToggleBookmark={handleToggleBookmark}
                                onShare={handleShareOpportunity}
                              />
                            </ImpressionTracker>
                          );
                        })
                      )}
                    </div>
                  ) : (
                    <div
                      className={`hidden overflow-hidden rounded-[18px] border border-subtle bg-white sm:block`}
                    >
                      {opportunitiesLoading ? (
                        Array.from({ length: 3 }).map((_, i) => (
                          <div
                            key={i}
                            className="h-20 rounded-xl animate-pulse bg-surface-elevated"
                          />
                        ))
                      ) : feedErrorMessage && normalizedOpportunityFeed.length === 0 ? (
                        <div
                          className={`rounded-[18px] border border-subtle bg-white`}
                        >
                          <StateView
                            state={feedState}
                            flow="home"
                            onRetry={hookRefreshOpportunities}
                          />
                        </div>
                      ) : homeFeedItems.length === 0 ? (
                        <div
                          className={`rounded-[18px] border border-subtle bg-white`}
                        >
                          <StateView
                            state={feedEmptyState}
                            flow="home"
                            title={opportunityEmptyTitle}
                            body={opportunityEmptyDescription}
                            actionLabel={opportunityEmptyAction.label}
                            onAction={opportunityEmptyAction.onClick}
                            secondaryActionLabel={
                              selectedDiscoveryCategory
                                ? t("dashboard.browseAll")
                                : t("dashboard.improveProfile")
                            }
                            onSecondaryAction={
                              selectedDiscoveryCategory
                                ? onViewAllOpportunities
                                : () => routerNavigate(profileHref)
                            }
                          />
                        </div>
                      ) : (
                        homeFeedItems.map((item, feedIndex) => {
                          const { opportunity } = item;
                          return (
                            <ImpressionTracker
                              key={item.key}
                              opportunityId={opportunity.id}
                              surface="web_home_list"
                              position={feedIndex}
                              getToken={getToken}
                            >
                              <DashboardOpportunityCard
                                opportunity={opportunity}
                                variant="list"
                                isBookmarked={isOppBookmarked(opportunity.id)}
                                isDarkMode={isDarkMode}
                                onOpen={handleOpenOpportunity}
                                onToggleBookmark={handleToggleBookmark}
                                onShare={handleShareOpportunity}
                              />
                            </ImpressionTracker>
                          );
                        })
                      )}
                    </div>
                  )}
                  </section>

              </div>

            </div>
          </main>
        </div>

      </div>
    );
  },
);

export default Dashboard;
