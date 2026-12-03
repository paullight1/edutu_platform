import { beforeEach, describe, expect, it, vi } from "vitest";

const productApiRequest = vi.hoisted(() => vi.fn());

vi.mock("./productApi", () => ({
  productApiRequest,
  isProductApiUnavailableError: vi.fn(),
}));
vi.mock("../features/workspace/paidRoutes", () => ({
  paidToolPath: (path: string) => path,
}));
vi.mock("./serverMatchStore", () => ({
  toMatchReasons: vi.fn().mockReturnValue([]),
}));
vi.mock("./analyticsAggregator", () => ({
  syncOpportunityInventorySnapshot: vi.fn(),
}));
vi.mock("./n8nIntegration", () => ({
  updateOpportunitiesInN8n: vi.fn(),
}));

import { fetchDashboardPicks, fetchOpportunityRecommendations } from "./opportunities";

function row(id: string, eligibilityStatus: string, policy?: string) {
  return {
    id,
    title: `Opportunity ${id}`,
    description: "A verified opportunity.",
    eligibility_status: eligibilityStatus,
    ...(policy ? { eligibility_policy: policy } : {}),
    match_score: 80,
  };
}

describe("fetchOpportunityRecommendations", () => {
  beforeEach(() => {
    productApiRequest.mockReset();
  });

  it("uses the signed-in home preview and distinguishes a catalog awaiting verification", async () => {
    productApiRequest.mockResolvedValue({ opportunities: [], reviewed_candidates: 0 });
    await expect(fetchDashboardPicks("token")).resolves.toEqual({ recommendations: [], awaitingCatalogReview: true });
    expect(productApiRequest).toHaveBeenCalledWith("/opportunities/home-picks", "token", expect.any(Object));
    productApiRequest.mockResolvedValue({
      eligibility_policy: "profile_checked_v1", reviewed_candidates: 10,
      opportunities: [row("qualified", "matched"), row("unconfirmed", "unknown")],
    });
    const result = await fetchDashboardPicks("token");
    expect(result.awaitingCatalogReview).toBe(false);
    expect(result.recommendations.map(match => match.opportunity.id)).toEqual(["qualified"]);
  });

  it("keeps only rows confirmed by the versioned eligibility policy", async () => {
    productApiRequest.mockResolvedValue({
      eligibility_policy: "profile_checked_v1",
      recommendations: [
        row("matched", "matched"),
        row("unknown", "unknown"),
        row("ineligible", "ineligible"),
      ],
    });

    const results = await fetchOpportunityRecommendations("token");

    expect(results).toHaveLength(1);
    expect(results[0]?.opportunity.id).toBe("matched");
    expect(results[0]?.eligibilityStatus).toBe("matched");
    expect(results[0]?.eligibilityPolicy).toBe("profile_checked_v1");
  });

  it("rejects a match when the response policy is missing or stale", async () => {
    productApiRequest.mockResolvedValue({
      recommendations: [row("missing-policy", "matched")],
    });
    await expect(fetchOpportunityRecommendations("token")).resolves.toEqual([]);

    productApiRequest.mockResolvedValue({
      eligibility_policy: "legacy_v1",
      recommendations: [row("stale-policy", "matched")],
    });
    await expect(fetchOpportunityRecommendations("token")).resolves.toEqual([]);
  });
});
