import { readFile } from "node:fs/promises";
import { Test } from "@nestjs/testing";
import { INestApplication } from "@nestjs/common";
import request from "supertest";
import { createClient } from "@supabase/supabase-js";
import { MeController } from "../me/me.controller";
import { MeService } from "../me/me.service";
import { ApplicationHistoryService } from "../me/application-history.service";
import { ApplicationListService } from "../me/application-list.service";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "../db/all-schema";
import { OpportunityJourneysController } from "./opportunity-journeys.controller";
import { OpportunityJourneysService } from "./opportunity-journeys.service";
import { OpportunityJourneyOperationsRepository } from "./opportunity-journey-operations.repository";
import { OpportunityJourneyCompatibilityService } from "./opportunity-journey-compatibility.service";
import { DatabaseOpportunityJourneyLegacyStore } from "./opportunity-journey-legacy.store";
import { OpportunityHomeService } from "./opportunity-home.service";
import { OpportunityIntentService } from "./opportunity-intent.service";
import {
  applyOpportunityJourneyMigration,
  createOpportunityJourneyTestDatabase,
} from "../../test/task-opportunity-pipeline/opportunity-journey-schema-pglite-runner";

const opportunityId = "11111111-1111-4111-8111-111111111111";
// Clerk itself is covered by auth tests. These requests use a test principal
// while exercising actual HTTP validation, domain logic and PostgreSQL writes.
describe("My Plan HTTP → PostgreSQL lifecycle", () => {
  let app: INestApplication;
  let database: Awaited<
    ReturnType<typeof createOpportunityJourneyTestDatabase>
  >;
  beforeAll(async () => {
    database = await createOpportunityJourneyTestDatabase();
    await database.exec(`
      alter table opportunities add column deadline timestamptz;
      insert into opportunities(id,title,deadline) values('${opportunityId}','Test scholarship',now()+interval '90 days');
      create table opportunity_bookmarks(user_id text, opportunity_id uuid, saved_at timestamptz, priority text, notes text, primary key(user_id,opportunity_id));
      create table opportunity_applications(id uuid primary key, user_id text, opportunity_id uuid, status text check(status in ('draft','submitted','interview','offer','rejected','withdrawn','no_response')), submitted_at timestamptz, updated_at timestamptz, notes text, metadata jsonb, unique(user_id, opportunity_id));
    `);
    const identityMigration = await readFile(
      "supabase/migrations/20260707150000_clerk_uuid_rls_alignment.sql",
      "utf8",
    );
    const functionSql = identityMigration.slice(
      identityMigration.indexOf(
        "create or replace function public.clerk_id_to_uuid",
      ),
      identityMigration.indexOf(
        "revoke all on function public.clerk_id_to_uuid",
      ),
    );
    await database.exec(functionSql);
    await applyOpportunityJourneyMigration(database);
    await database.exec("create role service_role");
    await database.exec(
      await readFile(
        "supabase/migrations/20261204090200_first_save_preparation_cohort.sql",
        "utf8",
      ),
    );
    const connection = drizzle(database, { schema });
    const repository = new OpportunityJourneyOperationsRepository(connection);
    const intent = {
      ensureActiveIntent: async () => ({ id: null, weeklyHours: 4 }),
      getProfileSnapshot: async () => ({}),
    };
    const opportunities = {
      findOne: async (id: string) =>
        id === opportunityId
          ? {
              id,
              title: "Test scholarship",
              category: "scholarship",
              deadline: new Date(Date.now() + 90 * 86400000),
              applyUrl: "https://example.org/apply",
            }
          : null,
      recordUserOpportunitySignal: async () => ({ recorded: true }),
    };
    const service = new OpportunityJourneysService(
      repository,
      opportunities as never,
      intent as never,
    );
    const compatibility = new OpportunityJourneyCompatibilityService(
      repository,
      new DatabaseOpportunityJourneyLegacyStore(connection),
    );
    // Route the small PostgREST subset used by MeService to the same local
    // PostgreSQL database as the journey API. The real SDK builds each request.
    const client = createClient("http://fixture.invalid", "fixture", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: async (input, init) => {
          const url = new URL(String(input));
          const body = init?.body ? JSON.parse(String(init.body)) : {};
          if (
            url.pathname.endsWith("/opportunity_journey_events") &&
            init?.method === "POST"
          ) {
            await database.query(
              `insert into opportunity_journey_events(user_id, source, event_type, idempotency_key, metadata)
            values ($1,$2,$3,$4,$5) on conflict (user_id,idempotency_key) do nothing`,
              [
                body.user_id,
                body.source,
                body.event_type,
                body.idempotency_key,
                JSON.stringify(body.metadata),
              ],
            );
            return new Response(null, { status: 201 });
          }
          if (url.pathname.endsWith("/opportunity_bookmarks")) {
            if (init?.method === "POST") {
              expect(url.searchParams.get("on_conflict")).toBe(
                "user_id,opportunity_id",
              );
              const result = await database.query(
                `insert into opportunity_bookmarks
              (user_id,opportunity_id,saved_at,source_platform,onboarding_variant) values ($1,$2,$3,$4,$5)
              on conflict(user_id,opportunity_id) do update set saved_at=excluded.saved_at returning *`,
                [
                  body.user_id,
                  body.opportunity_id,
                  body.saved_at,
                  body.source_platform,
                  body.onboarding_variant,
                ],
              );
              return Response.json(result.rows[0], { status: 201 });
            }
            const filter = url.searchParams
              .get("user_id")
              ?.replace(/^eq\./, "");
            const result = await database.query(
              "select * from opportunity_bookmarks where user_id=$1",
              [filter],
            );
            return Response.json(result.rows);
          }
          if (
            url.pathname.endsWith("/opportunities") &&
            url.searchParams.has("id")
          ) {
            const result = await database.query(
              "select * from opportunities where id=$1",
              [opportunityId],
            );
            return Response.json(result.rows);
          }
          throw new Error("Unexpected request in bookmark integration fixture");
        },
      },
    });
    const me = Object.assign(Object.create(MeService.prototype), {
      supabase: client,
    });
    const module = await Test.createTestingModule({
      controllers: [OpportunityJourneysController, MeController],
      providers: [
        { provide: MeService, useValue: me },
        { provide: ApplicationHistoryService, useValue: {} },
        { provide: ApplicationListService, useValue: {} },
        { provide: OpportunityJourneysService, useValue: service },
        { provide: OpportunityIntentService, useValue: intent },
        { provide: OpportunityHomeService, useValue: {} },
        {
          provide: OpportunityJourneyCompatibilityService,
          useValue: compatibility,
        },
      ],
    }).compile();
    app = module.createNestApplication();
    app.use(
      (
        req: { user?: { id: string }; headers: Record<string, string> },
        _res: unknown,
        next: () => void,
      ) => {
        req.user = { id: req.headers["x-test-user"] ?? "user_plan_owner" };
        next();
      },
    );
    await app.init();
  }, 60000);
  afterAll(async () => {
    await app?.close();
    await database?.close();
  });

  it("saves, prepares, confirms, records outcomes, reloads and isolates another account", async () => {
    const http = request(app.getHttpServer());
    await http
      .post("/me/onboarding/exposure")
      .send({ variant: "quick" })
      .expect(201);
    const bookmark = `/me/opportunities/${opportunityId}/bookmark`;
    // The first response is retried on reconnect. Both clients use the same
    // authenticated API and only the first confirmed save enters the cohort.
    for (let i = 0; i < 2; i++) {
      await http
        .post(bookmark)
        .send({ platform: "mobile", onboardingVariant: "quick" })
        .expect(201);
    }
    const webSaved = await http.get("/me/opportunities/bookmarks").expect(200);
    expect(webSaved.body).toMatchObject([
      { opportunity_id: opportunityId, opportunity_title: "Test scholarship" },
    ]);
    const otherBookmarks = await http
      .get("/me/opportunities/bookmarks")
      .set("x-test-user", "user_someone_else")
      .expect(200);
    expect(otherBookmarks.body).toEqual([]);
    const create = {
      opportunityId,
      action: "shortlist",
      idempotencyKey: "e2e-shortlist",
    };
    let response = await http
      .post("/me/opportunity-journeys")
      .send(create)
      .expect(201);
    const id = response.body.journey.id;
    await http
      .get(`/me/opportunity-journeys/${id}`)
      .set("x-test-user", "user_someone_else")
      .expect(404);
    const retry = await http
      .post("/me/opportunity-journeys")
      .send(create)
      .expect(201);
    expect(retry.body.journey.id).toBe(id);
    response = await http
      .post("/me/opportunity-journeys")
      .send({ ...create, action: "pursue", idempotencyKey: "e2e-pursue" })
      .expect(201);
    let view = response.body;
    expect(view.tasks.length).toBeGreaterThan(0);
    await http
      .patch(`/me/opportunity-journeys/${id}/transition`)
      .send({
        state: "ready_to_apply",
        expectedVersion: view.journey.version,
        idempotencyKey: "e2e-premature-ready",
      })
      .expect(422);
    for (const task of view.tasks) {
      const update = {
        status: "completed",
        expectedVersion: view.journey.version,
        idempotencyKey: `e2e-task-${task.id}`,
      };
      response = await http
        .patch(`/me/opportunity-journeys/${id}/tasks/${task.id}`)
        .send(update)
        .expect(200);
      view = response.body;
      const repeated = await http
        .patch(`/me/opportunity-journeys/${id}/tasks/${task.id}`)
        .send(update)
        .expect(200);
      expect(repeated.body.journey.version).toBe(view.journey.version);
    }
    const firstSave = await database.query(
      `select source, metadata->>'onboardingVariant' as variant from opportunity_journey_events
      where event_type = 'first_bookmark_saved' and user_id = (select user_id from user_opportunity_journeys where id = $1)`,
      [id],
    );
    expect(firstSave.rows).toEqual([{ source: "mobile", variant: "quick" }]);
    const required = await database.query(
      `select id from opportunity_journey_events
      where journey_id = $1 and event_type = 'task_completed' and metadata->>'required' = 'true'`,
      [id],
    );
    expect(required.rows.length).toBeGreaterThan(0);
    // The cohort only matures after the learner has had a full seven days.
    expect(
      (await database.query("select * from first_save_preparation_cohorts"))
        .rows,
    ).toEqual([]);
    expect(view.journey.state).toBe("ready_to_apply");
    response = await http
      .post(`/me/opportunity-journeys/${id}/application-opened`)
      .send({
        expectedVersion: view.journey.version,
        idempotencyKey: "e2e-opened",
      })
      .expect(201);
    view = response.body;
    expect(view.journey.appliedAt).toBeNull();
    expect(
      (await database.query("select * from opportunity_applications")).rows,
    ).toHaveLength(0);
    const confirmation = {
      expectedVersion: view.journey.version,
      idempotencyKey: "e2e-confirmed",
    };
    response = await http
      .post(`/me/opportunity-journeys/${id}/application-confirmed`)
      .send(confirmation)
      .expect(201);
    view = response.body;
    expect(view.journey.appliedAt).toBeTruthy();
    const replay = await http
      .post(`/me/opportunity-journeys/${id}/application-confirmed`)
      .send(confirmation)
      .expect(201);
    expect(replay.body.journey.version).toBe(view.journey.version);
    expect(
      (await database.query("select status from opportunity_applications"))
        .rows,
    ).toEqual([{ status: "submitted" }]);
    await http
      .patch(`/me/opportunity-journeys/${id}/tasks/${view.tasks[0].id}`)
      .send({
        status: "pending",
        expectedVersion: view.journey.version,
        idempotencyKey: "e2e-illegal-task",
      })
      .expect(422);
    response = await http
      .patch(`/me/opportunity-journeys/${id}/transition`)
      .send({
        state: "interview",
        expectedVersion: view.journey.version,
        idempotencyKey: "e2e-interview",
      })
      .expect(200);
    view = response.body;
    response = await http
      .post(`/me/opportunity-journeys/${id}/outcome`)
      .send({
        outcome: "offer",
        expectedVersion: view.journey.version,
        idempotencyKey: "e2e-offer",
      })
      .expect(201);
    expect(response.body.journey.state).toBe("offer");
    expect(
      (await database.query("select status from opportunity_applications"))
        .rows,
    ).toEqual([{ status: "offer" }]);
    const closed = await http
      .get("/me/opportunity-journeys?stage=outcome")
      .expect(200);
    expect(closed.body[0].journey.state).toBe("offer");
    const other = await http
      .get("/me/opportunity-journeys?stage=outcome")
      .set("x-test-user", "user_someone_else")
      .expect(200);
    expect(other.body).toEqual([]);
  }, 60000);
  it("includes exposed non-savers and counts only required tasks within the mature seven-day window", async () => {
    const learner = (i: number) => `820477f8-693a-4000-8000-00000000000${i}`;
    const event = async (
      i: number,
      kind: string,
      key: string,
      ageHours: number,
      metadata: object,
    ) =>
      database.query(
        `insert into opportunity_journey_events
        (user_id, source, event_type, idempotency_key, created_at, metadata)
        values ($1, 'mobile', $2, $3, now() - $4 * interval '1 hour', $5::jsonb)`,
        [learner(i), kind, key, ageHours, JSON.stringify(metadata)],
      );
    for (const i of [1, 2, 3]) {
      await event(i, "onboarding_exposed", "mobile_quick_onboarding_v1", 240, {
        variant: "control",
      });
    }
    for (const i of [1, 2]) {
      await event(i, "first_bookmark_saved", "first_bookmark_saved", 200, {});
    }
    await event(1, "task_completed", "first", 50, { required: true });
    await event(1, "task_completed", "second", 49, { required: true });
    await event(2, "task_completed", "optional", 150, { required: false });
    await event(2, "task_completed", "late", 28, { required: true });
    await event(4, "onboarding_exposed", "mobile_quick_onboarding_v1", 48, {
      variant: "quick",
    });
    await event(4, "first_bookmark_saved", "first_bookmark_saved", 44, {
      onboardingVariant: "quick",
    });
    expect(
      (
        await database.query(
          "select * from mobile_onboarding_first_save_cohorts",
        )
      ).rows,
    ).toEqual([
      { variant: "control", exposed: 3, first_savers_in_seven_days: 2 },
    ]);
    expect(
      (await database.query("select * from first_save_preparation_cohorts"))
        .rows,
    ).toEqual([
      {
        platform: "mobile",
        variant: "control",
        first_savers: 2,
        completed_in_seven_days: 1,
      },
    ]);
  });
});
