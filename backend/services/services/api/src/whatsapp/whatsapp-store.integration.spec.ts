import { randomUUID } from "node:crypto";
import { createHmac } from "node:crypto";
import { Test } from "@nestjs/testing";
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { pool } from "../db";
import type { DocumentsService } from "../documents/documents.service";
import { WhatsAppConfig } from "./whatsapp-config";
import { WhatsAppController } from "./whatsapp.controller";
import { WhatsAppRemindersService } from "./whatsapp-reminders.service";
import { WhatsAppStore } from "./whatsapp-store";
import type { WhatsAppTurnService } from "./whatsapp-turn.service";
import { WhatsAppWorker } from "./whatsapp-worker";

const integration =
  process.env.EDUTU_WHATSAPP_TEST_DB === "1" ? describe : describe.skip;

integration("WhatsApp durable inbox and link on Postgres", () => {
  const store = new WhatsAppStore();
  const phone = "123";
  const sender = "2348012345678";
  const otherSender = "2348012345679";
  const user = randomUUID();
  const auth = "user_clerk";
  const at = Date.now();

  beforeAll(() => {
    const url = new URL(process.env.DATABASE_URL ?? "");
    if (
      url.pathname !== "/edutu_wa_test" ||
      !url.searchParams.get("host")?.startsWith("/tmp/edutu-wa.")
    ) {
      throw new Error(
        "This test requires a disposable local WhatsApp database.",
      );
    }
  });

  beforeEach(async () => {
    await pool.query(
      "truncate edutu_whatsapp_accounts, edutu_whatsapp_sender_aliases, edutu_whatsapp_inbox, edutu_whatsapp_reminder_receipts, edutu_whatsapp_delivery_statuses, profiles, notifications, notification_preferences",
    );
  });

  afterAll(async () => pool.end());

  it("clears consent at webhook enqueue and rejects stale opt-ins and STOP replays", async () => {
    const token = (await store.startLink(phone, sender))!;
    const proof = (await store.claim(phone, token, user, auth))!;
    const bindingId = (await store.confirm(phone, sender, proof))!;
    const now = Date.now();
    expect(await store.optInReminders(bindingId, now - 3_000)).toBe(true);
    const stop = { id: "wamid.stop", sender, at: now - 2_000, text: "STOP" };
    await store.enqueue(phone, [stop]);
    expect(await store.binding(phone, sender)).toMatchObject({
      reminders_opted_in_at: null,
    });
    expect(await store.optInReminders(bindingId, now - 2_000)).toBe(false);
    expect(await store.optInReminders(bindingId, now - 1_000)).toBe(true);
    await store.enqueue(phone, [stop]);
    expect(await store.binding(phone, sender)).toMatchObject({
      reminders_opted_in_at: expect.any(Date),
    });
  });

  it("uses only eligible Edutu reminders and claims one send across workers", async () => {
    const token = (await store.startLink(phone, sender))!;
    const proof = (await store.claim(phone, token, user, auth))!;
    const bindingId = (await store.confirm(phone, sender, proof))!;
    const sendTemplate = jest.fn().mockResolvedValue("wamid.reminder");
    const config = {
      get: () => ({ phoneId: phone, meta: { sendTemplate } }),
      deadlineTemplate: () => ({ name: "edutu_deadline", language: "en_US" }),
    } as unknown as WhatsAppConfig;
    const reminders = new WhatsAppRemindersService(config, store);
    const otherWorker = new WhatsAppRemindersService(config, store);
    await pool.query(
      "insert into notification_preferences (user_id, quiet_hours) values ($1, $2)",
      [user, { start: "00:00", end: "00:00" }],
    );
    const insert = (source: string, minutesAgo = 0) =>
      pool.query(
        "insert into notifications (user_id, kind, metadata, created_at) values ($1, 'deadline-reminder', $2, timezone('UTC', now()) - $3::int * interval '1 minute')",
        [user, { source }, minutesAgo],
      );
    await insert("opportunity-deadline-reminders", 5);
    await reminders.drain();
    expect(sendTemplate).not.toHaveBeenCalled();
    expect(await store.optInReminders(bindingId, Date.now() - 60_000)).toBe(
      true,
    );
    await insert("application-ghost-closure");
    await reminders.drain();
    expect(sendTemplate).not.toHaveBeenCalled();
    await insert("opportunity-deadline-reminders");
    const hours = (offset: number) =>
      new Date(Date.now() + offset * 60_000).toISOString().slice(11, 16);
    await pool.query(
      "update notification_preferences set quiet_hours=$2 where user_id=$1",
      [user, { start: hours(-10), end: hours(10) }],
    );
    await reminders.drain();
    expect(sendTemplate).not.toHaveBeenCalled();
    await pool.query(
      "update notification_preferences set quiet_hours=$2, deadline_reminders=false where user_id=$1",
      [user, { start: "00:00", end: "00:00" }],
    );
    await reminders.drain();
    expect(sendTemplate).not.toHaveBeenCalled();
    await pool.query(
      "update notification_preferences set deadline_reminders=true where user_id=$1",
      [user],
    );
    await Promise.all([reminders.drain(), otherWorker.drain()]);
    expect(sendTemplate).toHaveBeenCalledTimes(1);
    expect(sendTemplate).toHaveBeenCalledWith(
      sender,
      "edutu_deadline",
      "en_US",
    );
    expect(
      (
        await pool.query(
          "select state, provider_reply_id from edutu_whatsapp_reminder_receipts",
        )
      ).rows,
    ).toEqual([{ state: "sent", provider_reply_id: "wamid.reminder" }]);
    await reminders.drain();
    expect(sendTemplate).toHaveBeenCalledTimes(1);
  });

  it("preserves a legacy link across a verified sender transition", async () => {
    const scoped = "NG.Learner123";
    const token = (await store.startLink(phone, sender))!;
    const proof = (await store.claim(phone, token, user, auth))!;
    const bindingId = (await store.confirm(phone, sender, proof))!;
    const send = jest.fn().mockResolvedValue("wamid.reply");
    expect(await store.optInReminders(bindingId, at - 1000)).toBe(true);

    await store.enqueue(phone, [
      { id: "paired", sender: scoped, legacySender: sender, at, text: "HELP" },
    ]);
    await store.withWorker(phone, async (client) => {
      expect(await store.next(client, phone)).toMatchObject({
        message_id: "paired",
        sender,
        received_binding_id: bindingId,
      });
      expect(
        await store.whileLinked(client, phone, sender, bindingId, send),
      ).toBe("wamid.reply");
    });
    expect(send).toHaveBeenCalledWith(scoped);

    await store.enqueue(phone, [
      { id: "number-only", sender, at, text: "APPLICATIONS" },
      {
        id: "conflict",
        sender: "NG.Different456",
        legacySender: sender,
        at,
        text: "APPLICATIONS",
      },
      { id: "username-only", sender: scoped, at, text: "STOP" },
    ]);
    const { rows } = await pool.query(
      "select message_id, received_binding_id, payload from edutu_whatsapp_inbox order by message_id",
    );
    expect(
      rows.map((row) => [row.message_id, row.received_binding_id]),
    ).toEqual([
      ["conflict", null],
      ["paired", bindingId],
      ["username-only", bindingId],
    ]);
    expect(rows[1].payload).not.toHaveProperty("legacySender");
    expect(await store.binding(phone, sender)).toMatchObject({
      binding_id: bindingId,
      reminders_opted_in_at: null,
    });
  });

  it("requires the original sender and consumes both steps once", async () => {
    const token = (await store.startLink(phone, sender))!;
    const proof = (await store.claim(phone, token, user, auth))!;
    expect(await store.claim(phone, token, randomUUID(), "other")).toBeNull();
    expect(await store.confirm(phone, otherSender, proof)).toBeNull();
    expect(await store.binding(phone, sender)).toBeNull();
    expect(await store.isLinked(phone, user)).toBe(false);
    const bindingId = await store.confirm(phone, sender, proof);
    expect(await store.isLinked(phone, user)).toBe(true);
    expect(await store.isLinked(phone, randomUUID())).toBe(false);
    expect(bindingId).toBeTruthy();
    expect(await store.confirm(phone, sender, proof)).toBeNull();
    expect(await store.binding(phone, sender)).toMatchObject({
      user_id: user,
      auth_id: auth,
      binding_id: bindingId,
    });
    const otherToken = (await store.startLink(phone, otherSender))!;
    expect(await store.claim(phone, otherToken, user, auth)).toBeNull();
  });

  it("deduplicates provider messages and snapshots the binding when received", async () => {
    const message = { id: "wamid.1", sender, at, text: "Find scholarships" };
    await store.enqueue(phone, [message, message]);
    const token = (await store.startLink(phone, sender))!;
    const code = (await store.claim(phone, token, user, auth))!;
    const bindingId = await store.confirm(phone, sender, code);
    await store.enqueue(phone, [{ ...message, id: "wamid.2", at: at + 1 }]);
    await store.withWorker(phone, async (client) => {
      expect(await store.next(client, phone)).toMatchObject({
        message_id: "wamid.1",
        received_binding_id: null,
      });
      await store.update(client, phone, "wamid.1", "sent");
      expect(await store.next(client, phone)).toMatchObject({
        message_id: "wamid.2",
        received_binding_id: bindingId,
      });
      await store.update(client, phone, "wamid.2", "processing");
    });
    await store.withWorker(phone, async (client) => {
      expect(await store.next(client, phone)).toBeNull();
    });
    const state = await pool.query(
      "select state,payload from edutu_whatsapp_inbox where message_id=$1",
      ["wamid.2"],
    );
    expect(state.rows).toEqual([{ state: "uncertain", payload: null }]);
  });

  it("binds confirmation to the action and stops private delivery after unlink", async () => {
    const token = (await store.startLink(phone, sender))!;
    const proof = (await store.claim(phone, token, user, auth))!;
    const id = (await store.confirm(phone, sender, proof))!;
    const cv = randomUUID();
    const opportunity = randomUUID();
    await store.setContext(id, { consent: true, uploadId: cv });
    expect(await store.setVoiceConsent(id, true)).toBe(true);
    expect(await store.binding(phone, sender)).toMatchObject({
      voice_consent: true,
    });
    const code = (await store.requestAction(id, "cv", opportunity))!;
    expect(await store.consumeAction(id, "submitted", code)).toBeNull();
    expect(await store.consumeAction(id, "cv", code)).toEqual({
      action_target_id: opportunity,
      upload_id: cv,
      action_text: null,
    });
    expect(await store.consumeAction(id, "cv", code)).toBeNull();
    const rsvpCode = (await store.requestAction(id, "event", opportunity))!;
    expect(await store.consumeAction(id, "submitted", rsvpCode)).toBeNull();
    expect(await store.consumeAction(id, "event", rsvpCode)).toMatchObject({
      action_target_id: opportunity,
    });
    const postCode = (await store.requestAction(
      id,
      "post",
      opportunity,
      "A community draft",
    ))!;
    expect(await store.consumeAction(id, "join", postCode)).toBeNull();
    expect(await store.consumeAction(id, "post", postCode)).toMatchObject({
      action_target_id: opportunity,
      action_text: "A community draft",
    });
    const stored = await pool.query(
      "select action_text from edutu_whatsapp_accounts where binding_id=$1",
      [id],
    );
    expect(stored.rows).toEqual([{ action_text: null }]);
    const priceCode = (await store.requestAction(
      id,
      "enroll",
      opportunity,
      "0",
    ))!;
    expect(await store.consumeAction(id, "listing", priceCode)).toBeNull();
    expect(await store.consumeAction(id, "enroll", priceCode)).toMatchObject({
      action_target_id: opportunity,
      action_text: "0",
    });
    await store.unlink(phone, { userId: user });
    expect(await store.setVoiceConsent(id, true)).toBe(false);
    await store.withWorker(phone, async (client) => {
      const send = jest.fn();
      expect(
        await store.whileLinked(client, phone, sender, id, send),
      ).toBeNull();
      expect(send).not.toHaveBeenCalled();
    });
  });

  it("revokes linked accounts on profile deletion requests and prevents relinking", async () => {
    await pool.query(
      "insert into profiles (user_id, settings) values ($1, '{}')",
      [auth],
    );
    const token = (await store.startLink(phone, sender))!;
    const proof = (await store.claim(phone, token, user, auth))!;
    expect(await store.confirm(phone, sender, proof)).toBeTruthy();
    await pool.query("update profiles set settings=$2 where user_id=$1", [
      auth,
      { security: { deletionRequested: true } },
    ]);
    expect(await store.binding(phone, sender)).toBeNull();
    const replacement = (await store.startLink(phone, sender))!;
    expect(await store.claim(phone, replacement, user, auth)).toBeNull();
  });

  it("delivers a signed inbound message once even when Meta replays the event", async () => {
    const send = jest.fn().mockResolvedValue("wamid.reply");
    const config = {
      get: () => ({
        phoneId: phone,
        secret: "test-secret",
        verifyToken: "verify",
        meta: { send },
      }),
    } as unknown as WhatsAppConfig;
    const reply = jest.fn().mockResolvedValue({ text: "Matching fellowship" });
    const module = await Test.createTestingModule({
      controllers: [WhatsAppController],
      providers: [
        { provide: WhatsAppConfig, useValue: config },
        { provide: WhatsAppStore, useValue: store },
      ],
    }).compile();
    const app = module.createNestApplication<NestExpressApplication>({
      rawBody: true,
      bodyParser: false,
    });
    app.useBodyParser("json", { limit: "1mb" });
    await app.init();
    const worker = new WhatsAppWorker(
      config,
      store,
      { reply } as unknown as WhatsAppTurnService,
      {} as DocumentsService,
    );
    const usernameSender = "NG.Learner123";
    const body = {
      object: "whatsapp_business_account",
      entry: [
        {
          changes: [
            {
              field: "messages",
              value: {
                metadata: { phone_number_id: phone },
                messages: [
                  {
                    id: "wamid.turn",
                    from_user_id: usernameSender,
                    timestamp: String(Math.floor(Date.now() / 1000)),
                    type: "text",
                    text: { body: "Find a fellowship" },
                  },
                ],
              },
            },
          ],
        },
      ],
    };
    const rawBody = Buffer.from(JSON.stringify(body));
    const signature =
      "sha256=" +
      createHmac("sha256", "test-secret").update(rawBody).digest("hex");
    try {
      const http = request(app.getHttpServer());
      await http
        .get("/whatsapp/webhook")
        .query({
          "hub.mode": "subscribe",
          "hub.verify_token": "verify",
          "hub.challenge": "123456",
        })
        .expect(200, "123456");
      const sendEvent = (hash: string, event = rawBody) =>
        http
          .post("/whatsapp/webhook")
          .type("json")
          .set("x-hub-signature-256", hash)
          .send(event.toString());
      await sendEvent("sha256=invalid").expect(403);
      await sendEvent(signature).expect(200, { received: true });
      await worker.drain();
      await sendEvent(signature).expect(200, { received: true });
      await worker.drain();
      expect(reply).toHaveBeenCalledTimes(1);
      expect(send).toHaveBeenCalledTimes(1);
      expect(send).toHaveBeenCalledWith(
        usernameSender,
        "Matching fellowship",
        undefined,
      );
      const statusEvent = Buffer.from(
        JSON.stringify({
          object: body.object,
          entry: [
            {
              changes: [
                {
                  field: "messages",
                  value: {
                    metadata: { phone_number_id: phone },
                    statuses: ["read", "delivered", "read"].map((status) => ({
                      id: "wamid.reply",
                      status,
                      timestamp: String(Math.floor(Date.now() / 1000)),
                      recipient_user_id: usernameSender,
                    })),
                  },
                },
              ],
            },
          ],
        }),
      );
      const statusSignature =
        "sha256=" +
        createHmac("sha256", "test-secret").update(statusEvent).digest("hex");
      await sendEvent(statusSignature, statusEvent).expect(200, {
        received: true,
      });
      const phases = await pool.query(
        `select status from edutu_whatsapp_delivery_statuses
         where phone_id=$1 and provider_reply_id=(select provider_reply_id from edutu_whatsapp_inbox where message_id='wamid.turn')
         order by status`,
        [phone],
      );
      expect(phases.rows).toEqual([
        { status: "delivered" },
        { status: "read" },
      ]);
      await store.enqueue(phone, [
        {
          id: "wamid.late",
          sender: usernameSender,
          at: Date.now() - 60_000,
          text: "TRACK 1",
        },
      ]);
      await worker.drain();
      expect(reply).toHaveBeenCalledTimes(1);
    } finally {
      await app.close();
    }
  });
});
