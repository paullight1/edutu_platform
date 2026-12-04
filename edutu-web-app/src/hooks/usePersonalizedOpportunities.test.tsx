import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: {
    isSignedIn: true,
    userId: "user-a",
    getToken: vi.fn().mockResolvedValue("token"),
  },
  fetchRecommendations: vi.fn(),
  clearServerMatches: vi.fn(),
  primeServerMatches: vi.fn(),
}));

vi.mock("@clerk/clerk-react", () => ({
  useAuth: () => mocks.auth,
}));

vi.mock("../services/opportunities", async (importOriginal) => ({
  ...await importOriginal<typeof import("../services/opportunities")>(),
  fetchDashboardPicks: async (...args: unknown[]) => ({ recommendations: await mocks.fetchRecommendations(...args), awaitingCatalogReview: false }),
  isOpportunityExpired: (opportunity: { deadline?: string | null; status?: string }) =>
    opportunity.status === "closed" ||
    Boolean(
      opportunity.deadline &&
        new Date(opportunity.deadline).getTime() < Date.now(),
    ),
}));

vi.mock("../services/serverMatchStore", () => ({
  clearServerMatches: mocks.clearServerMatches,
  primeServerMatches: mocks.primeServerMatches,
  toMatchReasons: vi.fn().mockReturnValue([]),
}));

vi.mock("../services/personalizedRecommendations", () => ({
  formatUserProfileForRecommendations: (
    user: { id: string; name?: string },
    additionalData: Record<string, unknown> = {},
    onboardingData: Record<string, unknown> = {},
  ) => ({
    id: user.id,
    name: user.name,
    interests: onboardingData.interests ?? additionalData.interests ?? [],
    location: onboardingData.location ?? additionalData.location ?? "",
    careerGoals: onboardingData.careerGoals ?? additionalData.careerGoals ?? [],
    experienceLevel:
      onboardingData.experienceLevel ??
      additionalData.experienceLevel ??
      "intermediate",
    preferredCategories:
      onboardingData.preferredCategories ??
      additionalData.preferredCategories ??
      [],
    availability: "flexible",
    educationLevel:
      onboardingData.educationLevel ?? additionalData.educationLevel,
  }),
}));

import {
  clearRecommendationCache,
  usePersonalizedOpportunities,
} from "./usePersonalizedOpportunities";

function recommendation(id: string, deadline = "2099-01-01") {
  return {
    opportunity: {
      id,
      title: `Opportunity ${id}`,
      deadline,
      status: "active",
    },
    matchScore: 88,
    matchReasons: ["Fits your profile"],
    matchReasonDetails: [],
    matchRisks: [],
    aiSummary: null,
    aiTags: [],
    eligibilityStatus: "matched" as const,
    eligibilityPolicy: "profile_checked_v1",
  };
}

describe("usePersonalizedOpportunities eligibility boundaries", () => {
  beforeEach(() => {
    clearRecommendationCache();
    window.sessionStorage.clear();
    mocks.fetchRecommendations.mockReset();
    mocks.clearServerMatches.mockClear();
    mocks.primeServerMatches.mockClear();
    mocks.auth.isSignedIn = true;
    mocks.auth.userId = "user-a";
  });

  it("renews a missing session token before falling back to public discovery", async () => {
    mocks.auth.getToken.mockResolvedValueOnce(null).mockResolvedValueOnce("renewed");
    mocks.fetchRecommendations.mockResolvedValueOnce([recommendation("verified")]);
    const { result } = renderHook(() => usePersonalizedOpportunities());
    act(() => result.current.setUserProfile({ id: "user-a", name: "A" }));
    await waitFor(() => expect(result.current.data[0]?.opportunity.id).toBe("verified"));
    expect(mocks.auth.getToken).toHaveBeenCalledWith({ skipCache: true });
    expect(mocks.fetchRecommendations).toHaveBeenCalledWith("renewed");
  });

  it("restores fresh verified matches on remount during an outage only for the exact profile", async () => {
    const learner = { id: "user-a", name: "A" };
    mocks.fetchRecommendations.mockResolvedValueOnce([recommendation("confirmed")]);
    const first = renderHook(() => usePersonalizedOpportunities());
    act(() => first.result.current.setUserProfile(learner));
    await waitFor(() => expect(first.result.current.data).toHaveLength(1));
    first.unmount();

    mocks.fetchRecommendations.mockRejectedValue(new Error("offline"));
    const second = renderHook(() => usePersonalizedOpportunities());
    act(() => second.result.current.setUserProfile(learner));
    await waitFor(() => expect(second.result.current.data[0]?.opportunity.id).toBe("confirmed"));
    expect(mocks.fetchRecommendations).toHaveBeenCalledTimes(1);
    second.unmount();

    mocks.auth.userId = "user-b";
    const other = renderHook(() => usePersonalizedOpportunities());
    act(() => other.result.current.setUserProfile({ id: "user-b", name: "B" }));
    await waitFor(() => expect(other.result.current.error).toBeTruthy());
    expect(other.result.current.data).toEqual([]);
  });

  it("clears verified cards and scores after a successful empty response", async () => {
    mocks.fetchRecommendations
      .mockResolvedValueOnce([recommendation("first")])
      .mockResolvedValueOnce([]);
    const { result } = renderHook(() => usePersonalizedOpportunities());

    act(() => {
      result.current.setUserProfile({ id: "user-a", name: "A" });
    });
    await waitFor(() => expect(result.current.data).toHaveLength(1));
    expect(mocks.primeServerMatches).toHaveBeenCalledWith("user-a", expect.any(Array));

    act(() => {
      result.current.refresh();
    });
    await waitFor(() => expect(result.current.data).toEqual([]));
    expect(mocks.clearServerMatches).toHaveBeenCalled();
  });

  it("does not reuse another profile's cards after an API error", async () => {
    mocks.fetchRecommendations
      .mockResolvedValueOnce([recommendation("user-a-card")])
      .mockRejectedValueOnce(new Error("offline"));
    const { result } = renderHook(() => usePersonalizedOpportunities());

    act(() => {
      result.current.setUserProfile({ id: "user-a", name: "A" });
    });
    await waitFor(() => expect(result.current.data).toHaveLength(1));

    mocks.auth.userId = "user-b";
    act(() => {
      result.current.setUserProfile({ id: "user-b", name: "B" });
    });
    await waitFor(() => expect(result.current.data).toEqual([]));
    expect(result.current.error).toBe("Verified recommendations are temporarily unavailable.");
  });

  it("refetches when the same account changes its recommendation profile", async () => {
    mocks.fetchRecommendations
      .mockResolvedValueOnce([recommendation("old-profile")])
      .mockResolvedValueOnce([recommendation("new-profile")]);
    const { result } = renderHook(() => usePersonalizedOpportunities());

    act(() => {
      result.current.setUserProfile(
        { id: "user-a", name: "A" },
        { interests: ["Technology"] },
      );
    });
    await waitFor(() =>
      expect(result.current.data[0]?.opportunity.id).toBe("old-profile"),
    );

    act(() => {
      result.current.setUserProfile(
        { id: "user-a", name: "A" },
        { interests: ["Health"] },
      );
    });
    await waitFor(() =>
      expect(result.current.data[0]?.opportunity.id).toBe("new-profile"),
    );
    expect(mocks.fetchRecommendations).toHaveBeenCalledTimes(2);
  });

  it("preserves a fresh same-profile result only while its deadline is current", async () => {
    mocks.fetchRecommendations
      .mockResolvedValueOnce([recommendation("fresh")])
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new Error("offline"));
    const { result } = renderHook(() => usePersonalizedOpportunities());

    act(() => {
      result.current.setUserProfile({ id: "user-a", name: "A" });
    });
    await waitFor(() => expect(result.current.data).toHaveLength(1));

    act(() => {
      result.current.refresh();
    });
    await waitFor(() => expect(result.current.data).toHaveLength(1));

    act(() => {
      result.current.data[0].opportunity.deadline = "2000-01-01";
      result.current.refresh();
    });
    await waitFor(() => expect(result.current.data).toEqual([]));
  });
});
