import { OpportunityRankingService } from "./opportunity-ranking.service";

jest.mock("../db", () => ({ db: {} }));

describe("profile-led opportunity discovery", () => {
  function service() {
    const ranking = new OpportunityRankingService(
      {} as never,
      {
        getProfileEmbedding: async () => null,
      } as never,
    );
    const internals = ranking as any;
    jest.spyOn(internals, "fetchCandidateOpportunities").mockResolvedValue([
      {
        id: "unopened",
        title: "Robotics internship",
        eligibility: { unrestricted: true, rules_complete: true },
        deadline: "2099-01-01",
        applyUrl: "https://example.org/apply",
        description:
          "Build robotics with Python. Undergraduate students welcome. " +
          "Applications are reviewed by the programme team. ".repeat(4),
        category: "Internship",
      },
      {
        id: "opened",
        title: "Hospitality career",
        eligibility: { unrestricted: true, rules_complete: true },
        deadline: "2099-01-01",
        applyUrl: "https://example.org/hotel",
        description:
          "Hotel management placement. " +
          "Applications are reviewed by the programme team. ".repeat(4),
        category: "Career",
      },
    ]);
    jest.spyOn(internals, "getDismissedOpportunityIds").mockResolvedValue([]);
    jest
      .spyOn(internals, "getUserSignalScores")
      .mockResolvedValue(
        new Map([
          [
            "opened",
            { score: 30, positive: 30, negative: 0, counts: { view: 10 } },
          ],
        ]),
      );
    jest
      .spyOn(internals, "getUserCategoryAffinities")
      .mockResolvedValue(new Map());
    jest.spyOn(internals, "getGlobalEngagement").mockResolvedValue(new Map());
    return ranking;
  }

  it("finds an unopened opportunity using saved onboarding interests, skills, education and ambitions", async () => {
    const result = await service().queryRecommendations({
      userId: "member",
      profile: {
        preferences: {
          interests: ["robotics"],
          skills: ["Python"],
          fieldOfStudy: "robotics",
          educationLevel: "Undergraduate",
          ambitions: ["Get an internship"],
        },
      } as never,
    });
    const unopened = result.opportunities.find((row) => row.id === "unopened")!;
    expect(result.opportunities.map((row) => row.id)).toEqual(["unopened"]);
    expect(unopened.match_fit).toBe(58);
    expect(unopened.match_reason_details.map((reason) => reason.kind)).toEqual(
      expect.arrayContaining(["interest", "experience", "field", "education"]),
    );
  });

  it("still ranks suitable opportunities with no browsing history", async () => {
    const ranking = service();
    (ranking as any).getUserSignalScores.mockResolvedValue(new Map());
    const result = await ranking.queryRecommendations({
      userId: "new-member",
      profile: {
        preferences: { interests: ["robotics"], skills: ["Python"] },
      } as never,
    });
    expect(result.opportunities[0].id).toBe("unopened");
    expect(result.opportunities[0].match_fit).toBeGreaterThan(20);
  });

  it("finds the best verified home pick beyond 1,000 rows when the database caps page size", async () => {
    const ranking = service();
    const rows = Array.from({ length: 1001 }, (_, index) => ({
      id: String(index).padStart(5, "0"),
      title: index === 1000 ? "Robotics internship" : "Hospitality placement",
      deadline: "2099-01-01",
      application_url: "https://example.org/apply",
      eligibility: { rules_complete: true, unrestricted: true },
    }));
    const completeRules = jest.fn();
    const from = jest.fn(() => {
      let after = "";
      const query = {
        select: () => query,
        eq: (key: string, value: string) => {
          completeRules(key, value);
          return query;
        },
        is: () => query,
        or: () => query,
        order: () => query,
        limit: () => query,
        gt: (_: string, value: string) => {
          after = value;
          return query;
        },
        then: (resolve: (result: unknown) => void) =>
          resolve({ data: rows.filter((row) => row.id > after).slice(0, 100) }),
      };
      return query;
    });
    (ranking as any).supabase = { from };
    const result = await ranking.queryRecommendations({
      userId: "member",
      fullCatalog: true,
      limit: 1,
      profile: { interests: ["robotics"] } as never,
    });
    expect(completeRules).toHaveBeenCalledWith(
      "eligibility->>rules_complete",
      "true",
    );
    expect(from).toHaveBeenCalledTimes(12);
    expect(result.reviewedCandidates).toBe(1001);
    expect(result.opportunities.map((row) => row.id)).toEqual(["01000"]);
  });

  it("retains embedding consent without returning account settings", async () => {
    const ranking = service();
    const getEmbedding = jest.spyOn(
      (ranking as any).embeddingService,
      "getProfileEmbedding",
    );
    const result = await ranking.queryRecommendations({
      userId: "member",
      profile: {
        interests: ["robotics"],
        email: "private@example.org",
        settings: { privacy: { dataSharing: true }, unrelated: true },
      } as never,
    });
    expect(getEmbedding.mock.calls[0][1]).toMatchObject({
      settings: { privacy: { dataSharing: true } },
    });
    expect(getEmbedding.mock.calls[0][1]).not.toHaveProperty("email");
    expect(result.profile).not.toHaveProperty("settings");
  });

  it("passes the profile embedding model through to semantic retrieval", async () => {
    const ranking = service();
    (ranking as any).embeddingService.getProfileEmbedding = async () => ({
      embedding: [0.1, 0.2],
      model: "text-embedding-3-small",
    });
    const fetchSemantic = jest
      .spyOn(ranking as any, "fetchCandidatesSemantic")
      .mockResolvedValue([
        {
          id: "semantic",
          title: "Robotics internship",
          eligibility: { unrestricted: true, rules_complete: true },
          deadline: "2099-01-01",
          applyUrl: "https://example.org/apply",
        },
      ]);

    await ranking.queryRecommendations({
      userId: "member",
      profile: { preferences: { interests: ["robotics"] } } as never,
    });

    expect(fetchSemantic).toHaveBeenCalledWith(
      [0.1, 0.2],
      "text-embedding-3-small",
      [],
    );
  });
  it.each(["heuristic", "hybrid"])(
    "preserves the eligibility boundary in %s retrieval and AI reranking",
    async (engine) => {
      const ranking = service();
      const internals = ranking as any;
      const base = {
        title: "AI research fellowship",
        eligibility: {
          rules_complete: true,
          countries: ["Nigeria"],
          country_basis: "citizenship",
          age_min: 18,
          age_max: null,
          fields_of_study: ["Physics"],
        },
        isRemote: true,
        category: "Fellowships",
        deadline: "2099-03-01",
        semantic_similarity: 0.99,
      };
      const candidates = [
        { ...base, id: "qualified" },
        {
          ...base,
          id: "rolling",
          deadline: null,
          metadata: { deadline_confidence: "rolling" },
        },
        {
          ...base,
          id: "partial-word",
          eligibility: { unrestricted: true, rules_complete: true },
          title: "Training fellowship",
        },
        {
          ...base,
          id: "needs-experience",
          eligibility: { age_min: 18 },
          requirements: ["Three years of lab experience"],
        },
        {
          ...base,
          id: "wrong-citizenship",
          eligibility: { countries: ["Ghana"], country_basis: "citizenship" },
        },
        { ...base, id: "expired", deadline: "2020-01-01" },
        { ...base, id: "unknown-deadline", deadline: null },
        { ...base, id: "not-open-yet", openDate: "2098-01-01" },
        { ...base, id: "onsite", isRemote: false },
        { ...base, id: "excluded", category: "Scholarship" },
        { ...base, id: "dismissed" },
        { ...base, id: "empty-rules", eligibility: {} },
      ];
      const profile = {
        country: "Ghana",
        citizenship: "NG",
        age: 24,
        major: "Physics",
        skills: ["AI"],
      };
      internals.getDismissedOpportunityIds.mockResolvedValue(["dismissed"]);
      internals.fetchCandidateOpportunities.mockResolvedValue(candidates);
      internals.embeddingService.getProfileEmbedding = async () =>
        engine === "hybrid" ? { embedding: [1], model: "test" } : null;
      jest
        .spyOn(internals, "fetchCandidatesSemantic")
        .mockResolvedValue(candidates);
      internals.aiService.generateJson = jest.fn().mockResolvedValue({
        matches: [{ id: "wrong-citizenship", score: 100 }],
      });
      const result = await ranking.queryRecommendations({
        userId: "member",
        profile,
        preferences: { remoteOnly: true, excludedCategories: ["scholarships"] },
        aiRerank: true,
      });
      expect(result.opportunities.map((row) => row.id).sort()).toEqual([
        "qualified",
        "rolling",
      ]);
      expect(result.eligibility_policy).toBe("profile_checked_v1");
      expect(
        result.opportunities.every(
          (row) => row.eligibility_status === "matched",
        ),
      ).toBe(true);

      jest.spyOn(internals, "getUserProfile").mockResolvedValue(profile);
      jest.spyOn(internals, "getUserPreferences").mockResolvedValue(null);
      jest.spyOn(internals, "getUserGoals").mockResolvedValue([]);
      const detailIds = ["qualified", "wrong-citizenship", "needs-experience"];
      jest
        .spyOn(internals, "fetchOpportunitiesByIds")
        .mockResolvedValue(
          candidates.filter((row) => detailIds.includes(row.id)),
        );
      const details = await ranking.scoreOpportunitiesForUser(
        "member",
        detailIds,
      );
      expect(details.scores).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: "qualified",
            eligibility_status: "matched",
          }),
          expect.objectContaining({
            id: "wrong-citizenship",
            eligibility_status: "ineligible",
            match_score: 0,
          }),
          expect.objectContaining({
            id: "needs-experience",
            eligibility_status: "unknown",
            match_fit: 0,
          }),
        ]),
      );
    },
  );
});
