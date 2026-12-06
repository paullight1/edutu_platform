import type { AiService } from "../ai";
import { pool } from "../db";
import { UploadsService } from "../uploads/uploads.service";
import { AutoApplyWorker } from "./auto-apply-worker.service";
import { createHash } from "node:crypto";

jest.mock("../db", () => ({ pool: { query: jest.fn() } }));
const query = jest.mocked(pool.query);
const mappingRevision = "a".repeat(64);
const destinationHost = "provider.example";
const ai = { generateJson: jest.fn() };
const worker = () =>
  new AutoApplyWorker(ai as unknown as AiService, {} as UploadsService);

describe("AutoApplyWorker", () => {
  const env = process.env;

  beforeEach(() => {
    process.env = {
      ...env,
      AUTO_APPLY_PILOT_OPPORTUNITIES: "pilot",
      AUTO_APPLY_PROVIDER_PREPARE_URL: "https://provider.example/prepare",
      AUTO_APPLY_PROVIDER_TOKEN: "test-token",
    };
    query.mockReset();
    ai.generateJson.mockReset();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    process.env = env;
  });

  it("prepares drafts without invoking provider submission", async () => {
    const service = worker();
    const submit = jest.spyOn(service, "submitApproved");
    const prepare = jest.spyOn(service, "process").mockResolvedValue(false);

    await service.runScheduledBatch();
    await service.runScheduledBatch();

    expect(submit).not.toHaveBeenCalled();
    expect(prepare).toHaveBeenCalledTimes(2);
  });

  it("processes a bounded configured batch in one scheduled tick", async () => {
    process.env.AUTO_APPLY_WORKER_BATCH_SIZE = "3";
    const service = worker();
    const prepare = jest.spyOn(service, "process").mockResolvedValue(true);

    await service.runScheduledBatch();

    expect(prepare).toHaveBeenCalledTimes(3);
  });

  it("falls back to one job for invalid or excessive batch settings", async () => {
    for (const value of ["0", "5", "2oops", "2.5"]) {
      process.env.AUTO_APPLY_WORKER_BATCH_SIZE = value;
      const service = worker();
      const prepare = jest.spyOn(service, "process").mockResolvedValue(true);

      await service.runScheduledBatch();

      expect(prepare).toHaveBeenCalledTimes(1);
      jest.restoreAllMocks();
    }
  });

  it("shares the pending capability check across simultaneous starts and rechecks a later start", async () => {
    process.env.AUTO_APPLY_PROVIDER_CAPABILITIES_URL = "https://provider.example/capabilities";
    const service = worker();
    let respond!: (response: Response) => void;
    const fetchMock = jest.spyOn(global, "fetch")
      .mockReturnValueOnce(new Promise(resolve => { respond = resolve; }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }));
    const catalog = "https://opportunity.example/fellowship";
    const matched = service.supportsOpportunity("pilot", true, catalog);
    const mismatched = service.supportsOpportunity("pilot", true, catalog + "/different");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    respond(Response.json({ status: "ready", opportunityId: "pilot",
      catalogFingerprint: createHash("sha256").update(catalog).digest("hex") }));
    await expect(Promise.all([matched, mismatched])).resolves.toEqual([true, false]);
    await expect(service.supportsOpportunity("pilot", true, catalog)).resolves.toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("caches the provider capability for browsing and rechecks before starting", async () => {
    process.env.AUTO_APPLY_PROVIDER_CAPABILITIES_URL =
      "https://provider.example/capabilities/";
    const fetchMock = jest
      .spyOn(global, "fetch")
      .mockResolvedValueOnce(
        Response.json({ status: "ready", opportunityId: "pilot" }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 404 }));
    const service = worker();
    await expect(service.supportsOpportunity("pilot")).resolves.toBe(true);
    await expect(service.supportsOpportunity("pilot")).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await expect(service.supportsOpportunity("pilot", true)).resolves.toBe(
      false,
    );
    expect(fetchMock).toHaveBeenLastCalledWith(
      "https://provider.example/capabilities/pilot",
      expect.objectContaining({
        redirect: "error",
        headers: { Authorization: "Bearer test-token" },
      }),
    );
  });

  it("compares each catalog link even when the provider capability is cached", async () => {
    process.env.AUTO_APPLY_PROVIDER_CAPABILITIES_URL = "https://provider.example/capabilities";
    const approved = "https://catalog.example/application?cycle=2027";
    const fetchMock = jest.spyOn(global, "fetch").mockResolvedValueOnce(Response.json({
      status: "ready", opportunityId: "pilot",
      catalogFingerprint: createHash("sha256").update(approved).digest("hex"),
    }));
    const service = worker();
    await expect(service.supportsOpportunity("pilot", false, approved + "#details")).resolves.toBe(true);
    await expect(service.supportsOpportunity("pilot", false, "https://catalog.example/application?cycle=2028")).resolves.toBe(false);
    await expect(service.supportsOpportunity("pilot", false, undefined, approved)).resolves.toBe(true);
    await expect(service.supportsOpportunity("pilot")).resolves.toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("accepts a verified form or a bound learner handoff and rejects stale preflight results", async () => {
    process.env.AUTO_APPLY_PROVIDER_VERIFY_URL = "https://provider.example/verify/";
    const catalogUrl = "https://catalog.example/apply";
    const catalogFingerprint = createHash("sha256").update(catalogUrl).digest("hex");
    const fetchMock = jest.spyOn(global, "fetch")
      .mockResolvedValueOnce(Response.json({ status: "verified", opportunityId: "pilot", mappingRevision, catalogFingerprint }))
      .mockResolvedValueOnce(Response.json({ code: "provider_handoff", opportunityId: "pilot", catalogFingerprint }, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ code: "provider_account", opportunityId: "pilot", catalogFingerprint }, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ code: "provider_handoff", opportunityId: "pilot", catalogFingerprint }, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ code: "mapping_changed" }, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ code: "provider_busy" }, { status: 503 }));
    const service = worker();

    await expect(service.verifyOpportunityForm("pilot", catalogUrl, null, true)).resolves.toBe("ready");
    await expect(service.verifyOpportunityForm("pilot", catalogUrl, null, true)).resolves.toBe("ready");
    await expect(service.verifyOpportunityForm("pilot", catalogUrl, null, true)).resolves.toBe("account");
    await expect(service.verifyOpportunityForm("pilot", catalogUrl + "?changed=1", null)).resolves.toBe("unavailable");
    await expect(service.verifyOpportunityForm("pilot", catalogUrl, null, true)).resolves.toBe("unavailable");
    await expect(service.verifyOpportunityForm("pilot", catalogUrl, null, true)).resolves.toBe("unavailable");
    expect(fetchMock).toHaveBeenCalledWith("https://provider.example/verify/pilot", expect.objectContaining({
      redirect: "error", headers: { Authorization: "Bearer test-token" },
    }));
    expect(fetchMock.mock.calls[0]?.[1]).not.toHaveProperty("body");
    process.env.AUTO_APPLY_PROVIDER_VERIFY_URL = "https://other.example/verify";
    await expect(service.verifyOpportunityForm("pilot", catalogUrl, null)).resolves.toBe("unavailable");
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });

  it("fails closed without verification and requires a catalog binding before a fresh start", async () => {
    const service = worker();
    delete process.env.AUTO_APPLY_PROVIDER_VERIFY_URL;
    await expect(service.verifyOpportunityForm("pilot", "https://catalog.example/apply", null)).resolves.toBe("unavailable");

    process.env.AUTO_APPLY_PROVIDER_VERIFY_URL = "https://provider.example/verify";
    jest.spyOn(global, "fetch").mockResolvedValue(Response.json({
      status: "verified", opportunityId: "pilot", mappingRevision,
    }));
    await expect(service.verifyOpportunityForm("pilot", "https://catalog.example/apply", null)).resolves.toBe("unavailable");
    await expect(service.verifyOpportunityForm("pilot", "https://catalog.example/apply", null, true)).resolves.toBe("unavailable");
  });

  it("shares an in-flight bound check between discovery and start without caching a provider outage", async () => {
    process.env.AUTO_APPLY_PROVIDER_VERIFY_URL = "https://provider.example/verify";
    const catalogUrl = "https://catalog.example/apply";
    const catalogFingerprint = createHash("sha256").update(catalogUrl).digest("hex");
    let finish!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    const fetchMock = jest.spyOn(global, "fetch").mockReturnValueOnce(pending)
      .mockResolvedValueOnce(Response.json({ status: "verified", opportunityId: "pilot", mappingRevision, catalogFingerprint }));
    const service = worker();
    const discovery = service.verifyOpportunityForm("pilot", catalogUrl, null);
    const start = service.verifyOpportunityForm("pilot", catalogUrl, null, true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    finish(Response.json({ code: "provider_busy" }, { status: 503 }));
    await expect(Promise.all([discovery, start])).resolves.toEqual(["unavailable", "unavailable"]);
    await expect(service.verifyOpportunityForm("pilot", catalogUrl, null)).resolves.toBe("ready");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("resumes with stored answers and saves the new review using the claimed version", async () => {
    const answers = { "2": { question: "Field of study?", answer: "Physics" } };
    query.mockResolvedValueOnce({
      rows: [
        {
          id: "attempt",
          version: 4,
          answers,
          contactName: "Example Learner",
          contactEmail: "learner@example.test",
          contactPhone: "+234 800 555 0100",
        },
      ],
    } as never);
    query.mockResolvedValueOnce({ rows: [] } as never);
    const fields = [
      {
        label: "Field of study",
        providerLabel: "Current degree subject",
        value: "Physics",
        choices: ["Physics", "Engineering"],
      },
      {
        label: "CV attachment",
        value: "Example CV text",
        attachment: { type: "pdf", sourceName: "Academic CV" },
      },
    ];
    const fetchMock = jest.spyOn(global, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          state: "needs_review",
          fields,
          mappingRevision,
          destinationHost,
        }),
      ),
    );
    await worker().process();
    expect(
      JSON.parse(fetchMock.mock.calls[0]![1]!.body as string),
    ).toMatchObject({
      answers,
      contact: { name: "Example Learner", email: "learner@example.test", phone: "+234 800 555 0100" },
    });
    expect(query).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining("version = $2"),
      [
        "attempt",
        4,
        "needs_review",
        null,
        JSON.stringify(fields),
        mappingRevision,
        destinationHost,
        null,
        false,
        null,
        false,
        false,
        null,
        false,
        null,
        null,
        null,
        false,
        false,
      ],
    );
  });

  it("leaves the queue alone without a configured HTTPS endpoint", async () => {
    process.env.AUTO_APPLY_PROVIDER_PREPARE_URL =
      "http://provider.example/prepare";
    await worker().process();
    expect(query).not.toHaveBeenCalled();
  });
  it("defers preparation when the adapter reports capacity contention", async () => {
    query.mockResolvedValueOnce({
      rows: [{ id: "attempt", version: 4 }],
    } as never);
    query.mockResolvedValueOnce({ rows: [] } as never);
    jest
      .spyOn(global, "fetch")
      .mockResolvedValue(
        Response.json({ code: "provider_busy" }, { status: 503 }),
      );

    await worker().process();

    expect(query).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining("attempt.provider_retry_after <= now()"),
      [["pilot"]],
    );
    expect(query).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining("provider_busy_retries < 4"),
      ["attempt", 4, "running", "provider_busy"],
    );
  });

  it.each([408, 429, 502, 503, 504, null])(
    "defers a temporary preparation failure (%s)",
    async (status) => {
      query.mockResolvedValueOnce({
        rows: [{ id: "attempt", version: 4 }],
      } as never);
      query.mockResolvedValueOnce({ rows: [] } as never);
      const request = jest.spyOn(global, "fetch");
      if (status) request.mockResolvedValue(Response.json({}, { status }));
      else
        request.mockRejectedValue(new TypeError("fixture connection failed"));

      await worker().process();

      expect(query).toHaveBeenNthCalledWith(
        2,
        expect.stringContaining("provider_retry_after"),
        ["attempt", 4, "running", "provider_unavailable"],
      );
      expect(ai.generateJson).not.toHaveBeenCalled();
    },
  );

  it("ends preparation on an unavailable mapping without scheduling another attempt", async () => {
    query.mockResolvedValueOnce({
      rows: [{ id: "attempt", version: 4 }],
    } as never);
    query.mockResolvedValueOnce({ rows: [] } as never);
    jest
      .spyOn(global, "fetch")
      .mockResolvedValue(Response.json({}, { status: 404 }));

    await worker().process();

    expect(query).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining("set state = $3"),
      [
        "attempt",
        4,
        "failed",
        null,
        null,
        null,
        null,
        null,
        false,
        null,
        false,
        false,
        null,
        false,
        null,
        null,
        null,
        false,
        false,
      ],
    );
  });

  it("records a changed form during preparation so the learner can continue on the portal", async () => {
    query.mockResolvedValueOnce({ rows: [{ id: "attempt", version: 4 }] } as never);
    query.mockResolvedValueOnce({ rows: [] } as never);
    jest.spyOn(global, "fetch").mockResolvedValue(
      Response.json({ code: "mapping_changed" }, { status: 409 }),
    );
    await worker().process();
    expect(query).toHaveBeenNthCalledWith(
      2, expect.stringContaining("failure_reason = 'mapping_changed'"),
      ["attempt", 4, "running"],
    );
    expect(query).toHaveBeenCalledTimes(2);
  });

  it("stores a CV request for the existing attempt", async () => {
    query.mockResolvedValueOnce({ rows: [{ id: "attempt", version: 4 }] } as never);
    query.mockResolvedValueOnce({ rows: [] } as never);
    jest.spyOn(global, "fetch").mockResolvedValue(Response.json({
      state: "needs_input", question: "Choose your CV.", cvRequested: true,
    }));
    await worker().process();
    expect(query).toHaveBeenNthCalledWith(
      2, expect.stringContaining("question_cv = $12"),
      ["attempt", 4, "needs_input", "Choose your CV.", null, null, null, null, false, null, false, true, null, false, null, null, null, false, false],
    );
  });

  it("never submits a reviewed application to a provider", async () => {
    process.env.AUTO_APPLY_PROVIDER_SUBMIT_URL = "https://provider.example/submit";
    const fetchMock = jest.spyOn(global, "fetch");
    query.mockResolvedValueOnce({ rows: [] } as never);

    await worker().submitApproved();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(query).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("or (submission_dispatched is null and lease_until is null) then 'needs_review'"),
    );
    expect(query.mock.calls[0]?.[0]).toEqual(expect.stringContaining("reviewing_on_provider = false"));
  });

  it("recovers legacy leases without resubmitting or losing an already-dispatched receipt check", async () => {
    const fetchMock = jest.spyOn(global, "fetch");
    query.mockResolvedValueOnce({ rows: [] } as never);

    await worker().submitApproved();

    expect(fetchMock).not.toHaveBeenCalled();
    const sql = query.mock.calls[0]?.[0] as string;
    expect(sql).toContain("submission_dispatched is false");
    expect(sql).toContain("submission_dispatched is null and lease_until is null");
    expect(sql).toContain("or (submission_dispatched is null and lease_until is null) then null");
    expect(sql).toContain("NULL is the legacy marker");
    expect(sql).toContain("submission_dispatched = null");
    expect(sql).toContain("where state = 'submitting' and (lease_until is null or lease_until <= now())");
  });
  it("drafts a missing statement from saved facts and forwards it for review", async () => {
    const job = {
      id: "attempt",
      version: 4,
      opportunityId: "pilot",
      ownerId: "learner",
      opportunityTitle: "Research scholarship",
      opportunityOrganization: "Example Field Lab",
      opportunityDescription:
        "A field research placement focused on water quality.",
      opportunityCriteria: "Experience collecting field samples",
      background: "",
      education: { school: "Edutu School", degree: "BSc", major: "Physics", graduationYear: "2027" },
      statement: "In my last placement I surveyed village wells for the Old Foundation.",
      draftedStatement: null,
      contactEmail: "private-contact@example.test",
      cv: {
        id: "cv-id",
        name: "Academic CV",
        data: {
          header: { email: "private-cv@example.test", phone: "5551234" },
          education: [{ field: "Physics", institution: "Example University" }],
          achievements: [{ title: "Community water award", issuer: "Engineering society" }],
          research: [{ title: "Groundwater monitoring", role: "Lab assistant", description: "Collected weekly samples" }],
          publications: [{ title: "Seasonal well quality", journal: "Student Science", coauthors: ["Private coauthor"], url: "https://private.example/paper" }],
          experience: [null, { role: "Research assistant", highlights: ["Calibrated sample instruments"] }],
          projects: [
            { name: "Old project one" }, { name: "Old project two" }, { name: "Old project three" },
            {
              name: "Water sample analysis",
              url: "https://private.example/path",
            },
          ],
          references: [{ name: "Private reference" }],
        },
      },
      answers: {
        1: { question: "What other topic interests you?", answer: "Older topic" },
        2: { question: "What topic interests you", answer: "Student access to rural broadband" },
        3: { question: "What is your identification number?", answer: "ID-DO-NOT-INCLUDE" },
      },
    };
    query.mockResolvedValueOnce({ rows: [job] } as never);
    query.mockResolvedValueOnce({ rowCount: 1 } as never);
    query.mockResolvedValueOnce({ rows: [] } as never);
    const statement = "My studies in Physics motivated me to apply.";
    ai.generateJson.mockResolvedValueOnce({ statement });
    const fields = [{ label: "Statement of purpose", value: statement }];
    const fetchMock = jest
      .spyOn(global, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            state: "needs_input",
            question: "Tell us why you are applying.",
            draftStatement: true,
            statementMaxLength: 180,
            statementContextQuestions: ["What topic interests you?"],
          }),
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            state: "needs_review",
            fields,
            mappingRevision,
            destinationHost,
          }),
        ),
      );

    await worker().process();

    expect(ai.generateJson).toHaveBeenCalledWith(
      expect.objectContaining({
        feature: "docs.sop",
        userId: "learner",
        sensitiveContent: true,
        metadata: { source: "auto-apply" },
        systemInstructionMode: "replace",
        systemInstruction: expect.stringContaining("two or three strongest relevant facts"),
        prompt: expect.stringContaining(job.education.school),
      }),
    );
    const prompt = ai.generateJson.mock.calls[0]![0].prompt as string;
    expect(prompt).toContain(job.opportunityDescription);
    expect(prompt).toContain(job.opportunityCriteria);
    expect(prompt).toContain(job.opportunityOrganization);
    expect(prompt).toContain("Water sample analysis");
    expect(prompt).toContain("Calibrated sample instruments");
    expect(prompt).toContain("Community water award");
    expect(prompt).toContain("Collected weekly samples");
    expect(prompt).toContain("Seasonal well quality");
    expect(prompt).toContain(job.statement);
    expect(JSON.parse(String(fetchMock.mock.calls[0]![1]!.body)).statement).toBe("");
    expect(prompt).toContain("Student access to rural broadband");
    expect(prompt).not.toMatch(/Older topic|ID-DO-NOT-INCLUDE/);
    expect(prompt).not.toMatch(/private|5551234|cv-id/i);
    expect(query).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining("set answers = answers ||"),
      ["attempt", 4, JSON.stringify({ question: "Tell us why you are applying.", answer: statement, generatedByAi: true })],
    );
    const forwarded = JSON.parse(fetchMock.mock.calls[1]![1]!.body as string);
    expect(forwarded.statement).toBe("");
    expect(forwarded.answers[4]).toEqual({ question: "Tell us why you are applying.", answer: statement, generatedByAi: true });
    expect(forwarded.education).toEqual(job.education);
    expect(forwarded).not.toHaveProperty("ownerId");
    expect(query).toHaveBeenNthCalledWith(
      3,
      expect.stringContaining("version = $2"),
      [
        "attempt",
        4,
        "needs_review",
        null,
        JSON.stringify(fields),
        mappingRevision,
        destinationHost,
        null,
        false,
        null,
        false,
        false,
        null,
        false,
        null,
        null,
        null,
        false,
        false,
      ],
    );
  });

  it("asks for the learner’s own writing on a reviewed entry even if an older adapter requests AI", async () => {
    const question = "Why do you want to join?";
    query.mockResolvedValueOnce({ rows: [{ id: "attempt", version: 2, opportunityId: "pilot", ownerId: "learner",
      catalogUrl: "https://tally.so/r/Ar7QeB?utm_source=listing", background: "Learner facts",
      draftedStatement: "Old generic draft", answers: {
        1: { question, answer: "Generated earlier", generatedByAi: true },
        2: { question: "Field of study?", answer: "Physics" },
      },
    }] } as never).mockResolvedValueOnce({ rows: [] } as never);
    const prepare = jest.spyOn(global, "fetch").mockResolvedValueOnce(Response.json({
      state: "needs_input", question, draftStatement: true,
    }));
    await worker().process();
    expect(ai.generateJson).not.toHaveBeenCalled();
    expect(JSON.parse(String(prepare.mock.calls[0][1]?.body))).toMatchObject({
      writingPolicy: "learner_only", statement: "", answers: { 2: { question: "Field of study?", answer: "Physics" } },
    });
    expect(String(prepare.mock.calls[0][1]?.body)).not.toContain("Generated earlier");
    expect(query.mock.calls.at(-1)?.[1]).toContain("The provider requires your own writing. Enter your answer in your own words.");
  });

  it("reuses a saved learner answer when provider punctuation changes", async () => {
    const job = {
      id: "attempt",
      version: 4,
      opportunityId: "pilot",
      ownerId: "learner",
      opportunityTitle: "Research scholarship",
      opportunityOrganization: "Example Field Lab",
      opportunityDescription: "A field research placement.",
      background: "Physics student",
      education: { degree: "BSc", major: "Physics" },
      statement: "",
      draftedStatement: null,
      contactName: "Example Learner",
      contactEmail: "learner@example.test",
      contactPhone: "",
      cv: null,
      answers: {
        2: { question: "Tell us why you are applying?", answer: "I want to learn from this placement." },
      },
    };
    query.mockResolvedValueOnce({ rows: [job] } as never);
    query.mockResolvedValueOnce({ rows: [] } as never);
    const fetchMock = jest.spyOn(global, "fetch").mockResolvedValueOnce(
      Response.json({
        state: "needs_input",
        question: "Tell us why you are applying",
        draftStatement: true,
        statementMaxLength: 500,
      }),
    );

    await worker().process();

    expect(ai.generateJson).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenLastCalledWith(
      expect.stringContaining("set state = $3"),
      expect.arrayContaining(["attempt", 4, "needs_input", "Tell us why you are applying"]),
    );
  });

  it("leaves a conflicting normalized question for learner input", async () => {
    const job = {
      id: "attempt",
      version: 4,
      opportunityId: "pilot",
      ownerId: "learner",
      opportunityTitle: "Research scholarship",
      opportunityOrganization: "Example Field Lab",
      opportunityDescription: "A field research placement.",
      background: "Physics student",
      education: { degree: "BSc", major: "Physics" },
      statement: "",
      draftedStatement: null,
      contactName: "Example Learner",
      contactEmail: "learner@example.test",
      contactPhone: "",
      cv: null,
      answers: {
        2: { question: "Tell us why you are applying?", answer: "I want to learn from this placement." },
        3: { question: "tell us why you are applying", answer: "I want a different placement." },
      },
    };
    query.mockResolvedValueOnce({ rows: [job] } as never);
    query.mockResolvedValueOnce({ rows: [] } as never);
    const fetchMock = jest.spyOn(global, "fetch").mockResolvedValueOnce(
      Response.json({
        state: "needs_input",
        question: "Tell us why you are applying",
        draftStatement: true,
        statementMaxLength: 500,
      }),
    );

    await worker().process();

    expect(ai.generateJson).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenLastCalledWith(
      expect.stringContaining("set state = $3"),
      expect.arrayContaining(["attempt", 4, "needs_input", "Tell us why you are applying"]),
    );
  });

  it("can draft from a reference statement alone", async () => {
    query.mockResolvedValueOnce({ rows: [{ id: "attempt", ownerId: "owner", version: 2,
      opportunityId: "pilot", statement: "I mapped accessible entrances for my university.",
      background: "", answers: {}, cv: null }] } as never);
    query.mockResolvedValueOnce({ rows: [] } as never);
    jest.spyOn(global, "fetch").mockResolvedValueOnce(Response.json({
      state: "needs_input", draftStatement: true, question: "Describe your community project.",
    }));
    ai.generateJson.mockResolvedValueOnce({ statement: null });
    await worker().process();
    expect(ai.generateJson).toHaveBeenCalledWith(expect.objectContaining({
      prompt: expect.stringContaining("I mapped accessible entrances"),
    }));
    expect(query).toHaveBeenLastCalledWith(expect.stringContaining("set state = $3"),
      expect.arrayContaining(["needs_input", "Describe your community project."]));
  });

  it.each([
    { statement: null },
    { statement: " " },
    { text: "Malformed draft" },
    { statement: "🙂".repeat(91) },
    { statement: "This answer has four words." },
    new Error("AI provider unavailable"),
  ])(
    "preserves the manual statement question when the model has no usable draft",
    async (result) => {
      const question = "Tell us why you are applying (maximum 3 words).";
      query.mockResolvedValueOnce({
        rows: [
          {
            id: "attempt",
            version: 4,
            opportunityId: "pilot",
            ownerId: "learner",
            background: "",
            statement: "",
            draftedStatement: null,
            cv: { data: { summary: "I studied Physics." } },
            answers: {},
          },
        ],
      } as never);
      query.mockResolvedValueOnce({ rows: [] } as never);
      if (result instanceof Error)
        ai.generateJson.mockRejectedValueOnce(result);
      else ai.generateJson.mockResolvedValueOnce(result);
      const prepare = jest.spyOn(global, "fetch").mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            state: "needs_input",
            question,
            draftStatement: true,
            statementMaxLength: 180,
          }),
        ),
      );

      await worker().process();

      expect(ai.generateJson).toHaveBeenCalledTimes(1);
      expect(prepare).toHaveBeenCalledTimes(1);
      expect(query).toHaveBeenCalledTimes(2);
      expect(query).toHaveBeenLastCalledWith(
        expect.stringContaining("lease_until = null"),
        [
          "attempt",
          4,
          "needs_input",
          question,
          null,
          null,
          null,
          null,
          false,
          null,
          false,
          false,
          180,
          true,
          null,
          null,
          null,
          false,
          result instanceof Error,
        ],
      );
    },
  );
  it.each([true, false])(
    "only reads the existing provider receipt during reconciliation (%s)",
    async (found) => {
      delete process.env.AUTO_APPLY_PILOT_OPPORTUNITIES;
      process.env.AUTO_APPLY_PROVIDER_CAPABILITIES_URL = "https://other.example/capabilities";
      process.env.AUTO_APPLY_PROVIDER_RECEIPT_URL =
        "https://provider.example/receipt";
      query.mockResolvedValueOnce({
        rows: [{ application_id: "tracker" }],
      } as never);
      const fetchMock = jest
        .spyOn(global, "fetch")
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify(found ? { receipt: "RECOVERED-1" } : {}),
            { status: found ? 200 : 404 },
          ),
        );
      await expect(worker().reconcileReceipt("attempt", 7)).resolves.toBe(
        found,
      );
      expect(fetchMock).toHaveBeenCalledWith(
        "https://provider.example/receipt/attempt",
        expect.objectContaining({ method: "GET" }),
      );
      if (found)
        expect(query).toHaveBeenCalledWith(
          expect.stringContaining("receipt_check_after"),
          ["attempt", 7, "RECOVERED-1", "unconfirmed"],
        );
      else expect(query).not.toHaveBeenCalled();
    },
  );
  it("recovers expired dispatched work and checks due receipts after the pilot is disabled", async () => {
    delete process.env.AUTO_APPLY_PILOT_OPPORTUNITIES;
    process.env.AUTO_APPLY_PROVIDER_RECEIPT_URL = "https://provider.example/receipt";
    query.mockResolvedValueOnce({ rows: [] } as never)
      .mockResolvedValueOnce({ rows: [{ id: "attempt", version: 7 }] } as never)
      .mockResolvedValueOnce({ rows: [{ application_id: "tracker" }] } as never);
    const fetchMock = jest.spyOn(global, "fetch").mockResolvedValueOnce(Response.json({ receipt: "RESTORED-1" }));
    await worker().reconcileUnconfirmed();
    expect(query).toHaveBeenNthCalledWith(1, expect.stringContaining("lease_until <= now()"));
    expect(query).toHaveBeenNthCalledWith(2, expect.stringContaining("receipt_check_after <= now()"));
    expect(fetchMock).toHaveBeenCalledWith("https://provider.example/receipt/attempt", expect.objectContaining({ method: "GET" }));
    expect(query).toHaveBeenNthCalledWith(3, expect.stringContaining("provider_receipt = $3"),
      ["attempt", 7, "RESTORED-1", "unconfirmed"]);
  });
  it.each([true, false])("records a cross-origin handoff only for the matching catalog binding (%s)", async (matches) => {
    const catalogUrl = "https://listing.example/opportunity";
    const fingerprint = createHash("sha256").update(catalogUrl).digest("hex");
    const handoffUrl = "https://forms.example/verify#documents";
    query.mockResolvedValueOnce({ rows: [{ id: "attempt", version: 4, catalogUrl }] } as never)
      .mockResolvedValueOnce({ rows: [] } as never);
    jest.spyOn(global, "fetch").mockResolvedValueOnce(Response.json({
      state: "needs_input", handoffRequired: true, question: "Complete verification.", handoffUrl,
      handoffCatalogFingerprint: matches ? fingerprint : "a".repeat(64),
    }));
    await worker().process();
    const [, params] = query.mock.calls[1]!;
    expect(params?.[9]).toBe(matches ? handoffUrl : null);
    expect(params?.[14]).toBe(matches ? fingerprint : null);
  });
  it("persists allowed provider choices with the pending question", async () => {
    query.mockResolvedValueOnce({
      rows: [{ id: "attempt", version: 4, background: "Physics" }],
    } as never);
    query.mockResolvedValueOnce({ rows: [] } as never);
    jest.spyOn(global, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          state: "needs_input",
          question: "Field of study?",
          choices: ["Physics", "Engineering"],
        }),
      ),
    );
    await worker().process();
    expect(query).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining("question_choices"),
      [
        "attempt",
        4,
        "needs_input",
        "Field of study?",
        null,
        null,
        null,
        '["Physics","Engineering"]',
        false,
        null,
        false,
        false,
        null,
        false,
        null,
        null,
        null,
        false,
        false,
      ],
    );
  });
  it.each([
    [
      "https://provider.example/docs#references",
      "https://provider.example/docs#references",
    ],
    ["https://provider.example/docs?session=test", null],
    ["https://user:password@provider.example/docs", null],
  ])(
    "pauses for a provider handoff without drafting an answer (%s)",
    async (handoffUrl, savedUrl) => {
      query.mockResolvedValueOnce({
        rows: [{ id: "attempt", version: 4, background: "Physics" }],
      } as never);
      query.mockResolvedValueOnce({ rows: [] } as never);
      jest.spyOn(global, "fetch").mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            state: "needs_input",
            question: "Continue on the provider website.",
            handoffRequired: true,
            handoffUrl,
          }),
        ),
      );
      await worker().process();
      expect(ai.generateJson).not.toHaveBeenCalled();
      expect(query).toHaveBeenNthCalledWith(
        2,
        expect.stringContaining("handoff_required"),
        [
          "attempt",
          4,
          "needs_input",
          "Continue on the provider website.",
          null,
          null,
          null,
          null,
          true,
          savedUrl,
          false,
          false,
          null,
          false,
          null,
          null,
          null,
          false,
          false,
        ],
      );
    },
  );
});
