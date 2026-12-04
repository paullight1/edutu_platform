import { PgDialect } from "drizzle-orm/pg-core";
import { db } from "../db";
import { AdminService } from "./admin.service";

jest.mock("../db", () => ({ db: { select: jest.fn(), execute: jest.fn() } }));

const submitted = {
  id: "submitted",
  opportunity_id: "scholarship",
  submitted_at: "2026-12-03T11:00:00Z",
};
const dialect = new PgDialect();

function primaryQueries() {
  (db.select as jest.Mock).mockImplementation(() => ({
    from: () => ({
      orderBy: () =>
        Object.assign(Promise.resolve([]), {
          limit: () => Promise.resolve([]),
        }),
    }),
  }));
  (db.execute as jest.Mock).mockImplementation(async (statement) => {
    const query = dialect.sqlToQuery(statement).sql;
    if (query.includes("count(")) {
      expect(query).toContain(
        "from opportunities where status = 'active') as active_opportunities",
      );
      expect(query).toContain("from opportunities where created_at >=");
      expect(query).toContain("from opportunity_applications) as applications");
      return {
        rows: [
          { active_opportunities: 9, new_opportunities: 3, applications: 42 },
        ],
      };
    }
    expect(query).toContain("where submitted_at is not null");
    expect(query).toContain("order by submitted_at desc");
    return { rows: [submitted] };
  });
}

describe("Admin dashboard application reporting", () => {
  afterEach(() => jest.restoreAllMocks());
  it.each(["primary", "fallback"])(
    "counts applications and uses confirmed submission time on the %s path",
    async (path) => {
      primaryQueries();
      const service = new AdminService({} as never, {} as never);
      jest
        .spyOn(service as any, "fetchAuthDirectoryUsers")
        .mockResolvedValue([]);
      if (path === "fallback") {
        (db.select as jest.Mock).mockImplementationOnce(() => {
          throw new Error("primary unavailable");
        });
        jest.spyOn(service as any, "getSupabaseAdminClient").mockReturnValue({
          from(table: string) {
            const response = { data: [] as unknown[], count: 0, error: null };
            const query = {
              select: (_columns: string, options?: { count?: string }) => {
                if (options?.count && table === "opportunity_applications")
                  response.count = 42;
                return query;
              },
              eq: () => {
                response.count = 9;
                return query;
              },
              gte: () => {
                response.count = 3;
                return query;
              },
              not: (column: string, operator: string, value: unknown) => {
                expect([column, operator, value]).toEqual([
                  "submitted_at",
                  "is",
                  null,
                ]);
                response.data = [submitted];
                return query;
              },
              limit: () => query,
              order: () => query,
              then: (resolve: (value: typeof response) => void) =>
                resolve(response),
            };
            return query;
          },
        });
      }
      const result = await service.getDashboard();
      expect(result.stats).toMatchObject({
        applications: 42,
        activeOpportunities: 9,
        newOpportunitiesThisWeek: 3,
      });
      expect(result.recentActivity).toEqual([
        expect.objectContaining({
          id: "application-submitted",
          timestamp: "2026-12-03T11:00:00.000Z",
          action: "New application submitted",
        }),
      ]);
    },
  );
});
