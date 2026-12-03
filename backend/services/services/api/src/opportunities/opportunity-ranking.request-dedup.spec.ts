import { OpportunityRankingService } from "./opportunity-ranking.service";

describe("OpportunityRankingService request deduplication", () => {
  it("shares one in-flight personalized ranking for identical user requests", async () => {
    const service = new OpportunityRankingService({} as never, {} as never);
    jest
      .spyOn(service as any, "getUserProfile")
      .mockResolvedValue({ country: "NG" });
    jest.spyOn(service, "getUserPreferences").mockResolvedValue(null);
    jest.spyOn(service as any, "getUserGoals").mockResolvedValue([]);

    let resolveRanking!: (value: unknown) => void;
    const rankingResponse = new Promise((resolve) => {
      resolveRanking = resolve;
    });
    const queryRecommendations = jest
      .spyOn(service, "queryRecommendations")
      .mockReturnValue(rankingResponse as never);
    const request = { limit: 48, minMatchScore: 0, aiRerank: false };

    const first = service.getRecommendationsForUser("user-1", request);
    const second = service.getRecommendationsForUser("user-1", request);

    await Promise.resolve();
    await Promise.resolve();
    expect(queryRecommendations).toHaveBeenCalledTimes(1);

    resolveRanking({
      opportunities: [],
      profile: {},
      preferences: null,
      count: 0,
    });
    await expect(Promise.all([first, second])).resolves.toEqual([
      { opportunities: [], profile: {}, preferences: null, count: 0 },
      { opportunities: [], profile: {}, preferences: null, count: 0 },
    ]);
  });
  it("re-evaluates a changed profile even during the response cache TTL", async () => {
    const service = new OpportunityRankingService({} as never, {} as never);
    const readProfile = jest
      .spyOn(service as any, "getUserProfile")
      .mockResolvedValue({ age: 18 });
    jest.spyOn(service, "getUserPreferences").mockResolvedValue(null);
    jest.spyOn(service as any, "getUserGoals").mockResolvedValue([]);
    const query = jest
      .spyOn(service, "queryRecommendations")
      .mockResolvedValue({ opportunities: [] } as never);
    await service.getRecommendationsForUser("user-1");
    await service.getRecommendationsForUser("user-1");
    readProfile.mockResolvedValue({ age: 30 });
    await service.getRecommendationsForUser("user-1");
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[1][0].profile?.age).toBe(30);
  });
});
