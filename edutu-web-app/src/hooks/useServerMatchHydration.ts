import { useEffect, useRef } from "react";
import { useAuth as useClerkAuth } from "@clerk/clerk-react";
import { getProductApiToken } from "../lib/clerkToken";
import { fetchOpportunityMatchScores } from "../services/opportunities";
import {
  getServerMatch,
  primeServerMatches,
} from "../services/serverMatchStore";

const HYDRATION_DEBOUNCE_MS = 300;
const MAX_IDS_PER_BATCH = 100;

/**
 * Hydrate the server match store for a list of visible opportunity ids.
 *
 * Debounced (300ms) so rapid filtering/typing doesn't spam the API; only ids
 * missing from the store are requested (once per session per id), chunking to
 * the API's 50-id limit is handled by fetchOpportunityMatchScores. Purely
 * best-effort: failures mark rows as unknown so local heuristics cannot be
 * presented as eligibility-confirmed matches.
 */
export function useServerMatchHydration(ids: string[]): void {
  const { isSignedIn, userId, getToken } = useClerkAuth();
  const requestedRef = useRef<Set<string>>(new Set());

  // In-flight scores may finish after scrolling, but only for the same mounted account.
  useEffect(() => {
    requestedRef.current = new Set();
    return () => { requestedRef.current = new Set(); };
  }, [userId]);

  // A stable key avoids re-running the effect on every new array identity.
  const idsKey = ids.slice(0, MAX_IDS_PER_BATCH).join("|");

  useEffect(() => {
    if (!isSignedIn || !userId || !idsKey) return;

    const requested = requestedRef.current;
    const timer = window.setTimeout(() => {
      const missing = idsKey
        .split("|")
        .filter(
          (id) =>
            id &&
            !requested.has(id) &&
            getServerMatch(userId, id) === null,
        );
      if (missing.length === 0) return;
      missing.forEach((id) => requested.add(id));

      void (async () => {
        try {
          const token = await getProductApiToken(getToken);
          if (!token || requested !== requestedRef.current) {
            missing.forEach(id => requested.delete(id));
            return;
          }

          const scores = await fetchOpportunityMatchScores(token, missing);
          if (requested !== requestedRef.current) return;

          const returnedIds = new Set(scores.map((score) => score.id));
          const unknownEntries = missing
            .filter((id) => !returnedIds.has(id))
            .map((id) => ({
              id,
              score: 0,
              reasons: [],
              risks: ["Eligibility has not been confirmed"],
              eligibilityStatus: "unknown" as const,
              eligibilityPolicy: null,
            }));

          primeServerMatches(
            userId,
            [
              ...scores.map((score) => ({
                id: score.id,
                score: score.matchScore,
                reasons: score.matchReasonDetails,
                risks: score.matchRisks,
                eligibilityStatus: score.eligibilityStatus,
                eligibilityPolicy: score.eligibilityPolicy,
              })),
              ...unknownEntries,
            ],
          );
        } catch {
          // Mark failures as unknown so a local heuristic cannot masquerade as
          // an eligibility-confirmed match.
          if (requested === requestedRef.current) {
            primeServerMatches(
              userId,
              missing.map((id) => ({
                id,
                score: 0,
                reasons: [],
                risks: ["Eligibility has not been confirmed"],
                eligibilityStatus: "unknown" as const,
                eligibilityPolicy: null,
              })),
            );
          }
        }
      })();
    }, HYDRATION_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
    };
  }, [idsKey, isSignedIn, userId, getToken]);
}
