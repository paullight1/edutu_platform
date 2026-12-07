import { WhatsAppApplicationUpdates } from "./whatsapp-application-updates.service";
import type { MeService } from "../me/me.service";
import { callMediaConfig } from "./whatsapp-call-media";
import {
  MediaStreamTrack,
  RTCPeerConnection,
  RtpPacket,
  RtpHeader,
} from "werift";
import { MetaWhatsApp } from "./whatsapp-meta";
import type { MonetizationService } from "../monetization/monetization.service";
import type { WebPaidToolsGuard } from "../monetization/web-paid-tools.guard";
import { RealtimeVoiceService } from "../voice/realtime-voice.service";
import type { OpportunitiesService } from "../opportunities/opportunities.service";
import type { MessagingChannel } from "../messaging/messaging-channel";
import { conversationalCommand } from "../messaging/chat-actions";
import { WhatsAppCallingService } from "./whatsapp-calling.service";
import { ScheduledRemindersService } from "../messaging/scheduled-reminders.service";
import { ChatAutoApplyService } from "../messaging/chat-auto-apply.service";
import { randomUUID } from "node:crypto";
import { createHmac } from "node:crypto";
import { Test } from "@nestjs/testing";
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import type { NextFunction, Request, Response } from "express";
import { pool } from "../db";
import type { DocumentsService } from "../documents/documents.service";
import { MessagingChannels } from "../messaging/messaging-channels";
import { ChatSendRejected } from "../messaging/messaging-channel";
import { OpportunityEmbeddingService } from "../opportunities/opportunity-embedding.service";
import { ProfileService } from "../profile/profile.service";
import { TelegramConfig } from "../telegram/telegram-config";
import { TelegramController } from "../telegram/telegram.controller";
import { WhatsAppAccountService } from "./whatsapp-account.service";
import { WhatsAppCommunityService } from "./whatsapp-community.service";
import { WhatsAppEventsService } from "./whatsapp-events.service";
import { WhatsAppMarketplaceService } from "./whatsapp-marketplace.service";
import { WhatsAppPlanningService } from "./whatsapp-planning.service";
import { WhatsAppStudyService } from "./whatsapp-study.service";
import { WhatsAppVoiceService } from "./whatsapp-voice.service";
import { WhatsAppConfig } from "./whatsapp-config";
import { WhatsAppController } from "./whatsapp.controller";
import { WhatsAppRemindersService } from "./whatsapp-reminders.service";
import { WhatsAppStore } from "./whatsapp-store";
import { WhatsAppTurnService } from "./whatsapp-turn.service";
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
  let at = Date.now();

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
    at = Date.now();
    await pool.query(
      "truncate edutu_chat_ingress, edutu_chat_reminder_sends, edutu_chat_usage, edutu_chat_reminders, edutu_chat_calls, edutu_chat_call_signals, edutu_whatsapp_accounts, edutu_whatsapp_sender_aliases, edutu_whatsapp_inbox, edutu_whatsapp_reminder_receipts, edutu_whatsapp_delivery_statuses, profiles, notifications, notification_preferences",
    );
  });

  afterAll(async () => pool.end());

  async function link(key = phone, who = sender, owner = user, subject = auth) {
    const token = (await store.startLink(key, who))!;
    const proof = (await store.claim(key, token, owner, subject))!;
    await store.confirm(key, who, proof);
    await pool.query(
      "update edutu_whatsapp_accounts set linked_at=now()-interval '1 minute' where phone_id=$1 and sender=$2",
      [key, who],
    );
    return store.binding(key, who);
  }

  it("delivers opted-in tracker and Auto Apply transitions once, and honors STOP before sending", async () => {
    const binding = await link();
    const app = randomUUID(),
      opp = randomUUID(),
      attempt = randomUUID();
    const send = jest.fn().mockResolvedValue("wamid.update");
    const channel = {
      provider: "whatsapp",
      key: phone,
      sendApplicationUpdate: send,
    } as unknown as MessagingChannel;
    const config = { get: () => channel } as unknown as WhatsAppConfig;
    const worker = new WhatsAppApplicationUpdates(config, store);
    const other = new WhatsAppApplicationUpdates(config, store);
    const settings = new WhatsAppRemindersService(
      {} as MessagingChannels,
      store,
    );
    await pool.query(
      "insert into notification_preferences(user_id,quiet_hours) values ($1,$2)",
      [user, { start: "00:00", end: "00:00" }],
    );
    await pool.query(
      "insert into opportunities values($1,'Example Fellowship')",
      [opp],
    );
    await pool.query(
      "insert into opportunity_applications values($1,$2,$3,'draft')",
      [app, auth, opp],
    );
    await pool.query(
      "update opportunity_applications set status='submitted' where id=$1",
      [app],
    );
    await worker.drain();
    expect(send).not.toHaveBeenCalled();
    await settings.settings(
      channel,
      { id: "on", sender, at: Date.now() - 1000, text: "UPDATES ON" },
      binding,
    );
    expect(
      (
        await settings.settings(
          channel,
          { id: "status", sender, at: Date.now(), text: "UPDATES" },
          binding,
        )
      )?.text,
    ).toContain("updates are on");
    await pool.query(
      "update opportunity_applications set status='interview' where id=$1",
      [app],
    );
    await pool.query(
      "update opportunity_applications set status='interview' where id=$1",
      [app],
    );
    await Promise.all([worker.drain(), other.drain()]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(
      sender,
      "Example Fellowship",
      "interview",
      app,
    );
    await pool.query(
      "insert into private.auto_apply_attempts values ($1,$2,$3,'running')",
      [attempt, app, auth],
    );
    await pool.query(
      "update private.auto_apply_attempts set state='needs_review' where id=$1",
      [attempt],
    );
    await worker.drain();
    expect(send).toHaveBeenLastCalledWith(
      sender,
      "Example Fellowship",
      "needs review",
      app,
    );
    await pool.query(
      "update private.auto_apply_attempts set state='submitted' where id=$1",
      [attempt],
    );
    await store.enqueue(phone, [
      { id: "stop-updates", at: Date.now(), sender, text: "STOP" },
    ]);
    await worker.drain();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("resolves a follow-up, saves a zoned reminder once, and delivers it once across replicas", async () => {
    await pool.query(
      "insert into profiles (user_id,full_name,timezone) values ($1,'Ada Okeke','Africa/Lagos')",
      [auth],
    );
    const b = await link(),
      ids = [randomUUID(), randomUUID()];
    expect(b.full_name).toBe("Ada Okeke");
    await store.rememberOpportunities(phone, sender, ids);
    const send = jest.fn().mockResolvedValue("provider-receipt");
    const channel = {
      key: phone,
      provider: "whatsapp",
      sendScheduledReminder: send,
    } as unknown as MessagingChannel;
    const channels = {
      enabled: () => [channel],
    } as unknown as MessagingChannels;
    const listings = {
      findOne: jest.fn((id: string) =>
        Promise.resolve({
          id,
          title: id === ids[1] ? "Nursing Fellowship" : "Other",
          status: "active",
          verification_status: "verified",
        }),
      ),
    };
    const service = new ScheduledRemindersService(
      store,
      channels,
      listings as unknown as OpportunitiesService,
    );
    const run = (text: string) =>
      service.reply(
        channel,
        { id: randomUUID(), sender, at: Date.now(), text },
        b,
      );
    expect(
      (
        await run(
          conversationalCommand(
            "remind me to apply for this opportunity by next month",
          ),
        )
      )?.text,
    ).toContain("Reply with its number");
    const next = (await store.choose(b.binding_id, 2))!;
    expect(next).toBe("REMIND 2 next month");
    expect(await store.choose(b.binding_id, 1)).toBeNull();
    const preview = (await run(next))!.text;
    expect(preview).toContain("Nursing Fellowship");
    expect(preview).toContain("09:00 Africa/Lagos");
    const confirm = /CONFIRM REMINDER [a-f0-9]{12}/.exec(preview)![0];
    expect((await run(confirm))?.text).toContain("Scheduled");
    expect((await run(confirm))?.text).toContain("expired");
    const list = (await run("REMINDERS LIST"))!.text;
    const code = list.slice(0, 8);
    const moved = (await run("MOVE REMINDER " + code + " tomorrow at 14:30"))!
      .text;
    expect(moved).toContain("14:30 Africa/Lagos");
    expect(
      (await run(moved.match(/CONFIRM REMINDER [a-f0-9]{12}/)![0]))?.text,
    ).toContain("14:30 Africa/Lagos");
    expect(
      (await pool.query("select id from edutu_chat_reminders")).rowCount,
    ).toBe(1);
    const other = await link(
      "telegram:77",
      otherSender,
      randomUUID(),
      "user_other",
    );
    expect(
      (
        await service.reply(
          channel,
          {
            id: "wrong",
            sender: otherSender,
            at: Date.now(),
            text: "CANCEL REMINDER " + code,
          },
          other,
        )
      )?.text,
    ).toContain("couldn't identify");
    await pool.query(
      "insert into notification_preferences (user_id,quiet_hours) values ($1,$2)",
      [user, { start: "00:00", end: "00:00" }],
    );
    await pool.query(
      "update edutu_chat_reminders set due_at=now()-interval '1 minute',next_attempt_at=now()",
    );
    await Promise.all([
      service.drain(),
      new ScheduledRemindersService(
        store,
        channels,
        listings as unknown as OpportunitiesService,
      ).drain(),
    ]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(sender, "Nursing Fellowship", ids[1]);
    expect(
      (await pool.query("select state,provider_id from edutu_chat_reminders"))
        .rows,
    ).toEqual([{ state: "sent", provider_id: "provider-receipt" }]);
  });

  it("honors STOP, quiet hours, retries and unlink on one-time reminders", async () => {
    const b = await link(),
      id = randomUUID();
    await store.rememberOpportunities(phone, sender, [id]);
    const send = jest.fn();
    const channel = {
      key: phone,
      provider: "telegram",
      sendScheduledReminder: send,
    } as unknown as MessagingChannel;
    const channels = {
      enabled: () => [channel],
    } as unknown as MessagingChannels;
    const listings = {
      findOne: jest.fn().mockResolvedValue({
        id,
        title: "Fellowship",
        status: "active",
        verification_status: "verified",
      }),
    };
    const service = new ScheduledRemindersService(
      store,
      channels,
      listings as unknown as OpportunitiesService,
    );
    const run = (text: string, at = Date.now()) =>
      service.reply(channel, { id: randomUUID(), sender, at, text }, b);
    const create = async (at = Date.now()) => {
      const preview = (await run("REMIND this tomorrow", at))!.text;
      return (await run(preview.match(/CONFIRM REMINDER [a-f0-9]{12}/)![0]))!
        .text;
    };
    expect(await create(Date.now() - 2000)).toContain("Scheduled");
    const stale = (await run(
      "REMIND this next month",
      Date.now() - 1500,
    ))!.text.match(/CONFIRM REMINDER [a-f0-9]{12}/)![0];
    await store.enqueue(phone, [
      { id: "stop", sender, at: Date.now() - 1000, text: "STOP" },
    ]);
    expect((await run(stale))?.text).toContain("expired or reminders are off");
    expect((await run("REMINDERS LIST"))?.text).toContain("no scheduled");
    expect(await create()).toContain("Scheduled");
    const due = () =>
      pool.query(
        "update edutu_chat_reminders set next_attempt_at=now(),due_at=now()-interval '1 minute' where state='pending'",
      );
    await due();
    const hour = (offset: number) =>
      new Date(Date.now() + offset * 60_000).toISOString().slice(11, 16);
    await pool.query(
      "insert into notification_preferences(user_id,quiet_hours) values($1,$2)",
      [user, { start: hour(-5), end: hour(5) }],
    );
    await service.drain();
    expect(send).not.toHaveBeenCalled();
    await pool.query("update notification_preferences set quiet_hours=$1", [
      { start: "00:00", end: "00:00" },
    ]);
    await due();
    send
      .mockRejectedValueOnce(new ChatSendRejected(429, 90))
      .mockRejectedValueOnce(new Error("outcome unknown"));
    await service.drain();
    expect(
      (
        await pool.query(
          "select next_attempt_at>now() as delayed from edutu_chat_reminders where state='pending'",
        )
      ).rows,
    ).toEqual([{ delayed: true }]);
    await due();
    await service.drain();
    await service.drain();
    expect(send).toHaveBeenCalledTimes(2);
    expect(
      (
        await pool.query(
          "select id from edutu_chat_reminders where state='uncertain'",
        )
      ).rowCount,
    ).toBe(1);
    await create();
    await store.unlink(phone, { sender });
    expect(
      (await pool.query("select id from edutu_chat_reminders")).rowCount,
    ).toBe(0);
  });

  it("enforces account-wide limits concurrently and keeps opted-out controls available", async () => {
    const b = await link();
    await link("telegram:11", otherSender);
    const results = await Promise.all(
      Array.from({ length: 20 }, () => store.takeTurn(user)),
    );
    expect(results.filter((x) => x === "ok")).toHaveLength(10);
    expect(results.filter((x) => x === "minute")).toHaveLength(1);
    expect(await store.takeTurn(randomUUID())).toBe("ok");
    await pool.query(
      "update edutu_chat_usage set day_count=149,minute=now()-interval '2 minutes' where user_id=$1",
      [user],
    );
    expect(await store.takeTurn(user)).toBe("ok");
    expect(await store.takeTurn(user)).toBe("day");
    expect(await store.takeTurn(user)).toBe("silent");
    await store.optInReminders(b.binding_id, Date.now() - 5000);
    await store.enqueue(phone, [
      { id: "stop-over-limit", sender, at: Date.now(), text: "STOP" },
    ]);
    expect(
      (await store.binding(phone, sender))?.reminders_opted_in_at,
    ).toBeNull();
  });

  it("sends native call permission once, waits for acceptance before metering and handles hangup across replicas", async () => {
    const env = process.env;
    process.env = {
      ...env,
      WHATSAPP_CALLING_ENABLED: "true",
      WHATSAPP_CALL_BIND_IP: "127.0.0.1",
      OPENAI_API_KEY: "mock",
    };
    const b = await link();
    const meta = new MetaWhatsApp("v1.0", phone, "mock");
    const channel = {
      key: phone,
      provider: "whatsapp" as const,
      appUrl: "https://www.edutu.org",
      transport: meta,
    };
    const guard = { assertAccess: jest.fn() } as unknown as WebPaidToolsGuard;
    const billing = {
      authorizeVoicePremium: jest.fn(),
      getActionPolicy: jest
        .fn()
        .mockResolvedValue({ voiceMinutesRemaining: 3 }),
      refund: jest.fn(),
    } as unknown as MonetizationService;
    const realtime = { createSession: jest.fn() };
    const service = new WhatsAppCallingService(
      store,
      {} as WhatsAppConfig,
      guard,
      billing,
      realtime as unknown as RealtimeVoiceService,
      {} as MeService,
    );
    const run = (text: string) =>
      service.reply(
        channel,
        { id: randomUUID(), at: Date.now(), sender, text },
        b,
      );
    const confirm = async () => {
      const preview = await run("CALL ME");
      return run(preview!.text.match(/CONFIRM CALL [a-f0-9]{12}/)![0]);
    };
    try {
      const permission = jest
        .spyOn(meta, "callPermission")
        .mockResolvedValue({ call: false, request: true });
      const request = jest
        .spyOn(meta, "requestCallPermission")
        .mockResolvedValue("permission");
      const dial = jest.spyOn(meta, "dial").mockResolvedValue("wacid.test");
      const hangup = jest.spyOn(meta, "hangup").mockResolvedValue();
      expect((await confirm())?.text).toContain("permission request");
      expect((await confirm())?.text).toContain("limit");
      expect(request).toHaveBeenCalledTimes(1);
      expect(dial).not.toHaveBeenCalled();
      permission.mockResolvedValue({ call: true, request: false });
      expect((await confirm())?.text).toContain("accepted your call request");
      expect(dial).toHaveBeenCalledWith(
        sender,
        expect.stringContaining("m=audio"),
        expect.any(String),
      );
      const replica = new WhatsAppCallingService(
        store,
        {} as WhatsAppConfig,
        guard,
        billing,
        realtime as unknown as RealtimeVoiceService,
        {} as MeService,
      );
      await replica.signals(phone, [
        { id: "wacid.test", ended: true },
        { id: "wacid.test", accepted: true },
      ]);
      const state = await pool.query(
        "select ended,accepted from edutu_chat_call_signals",
      );
      expect(state.rows).toEqual([{ ended: true, accepted: true }]);
      for (let i = 0; i < 35 && !hangup.mock.calls.length; i++)
        await new Promise((r) => setTimeout(r, 50));
      expect(hangup).toHaveBeenCalledWith("wacid.test");
      expect(realtime.createSession).not.toHaveBeenCalled();
    } finally {
      service.onModuleDestroy();
      process.env = env;
      jest.restoreAllMocks();
    }
  });

  it("shares reminder capacity across channels and keeps the delivery ceiling after relinking", async () => {
    const b = await link(),
      second = await link("telegram:55", otherSender);
    const listing = {
      id: randomUUID(),
      title: "Scholarship",
      status: "active",
      verification_status: "verified",
    };
    const service = new ScheduledRemindersService(
      store,
      {} as MessagingChannels,
      {
        findOne: jest.fn().mockResolvedValue(listing),
      } as unknown as OpportunitiesService,
    );
    const channel = {
      key: phone,
      provider: "whatsapp",
      sendScheduledReminder: jest.fn(),
    } as unknown as MessagingChannel;
    await store.rememberOpportunities(phone, sender, [listing.id]);
    await store.rememberOpportunities("telegram:55", otherSender, [listing.id]);
    const run = (text: string, other = false) =>
      service.reply(
        { ...channel, key: other ? "telegram:55" : phone },
        {
          id: randomUUID(),
          at: Date.now(),
          sender: other ? otherSender : sender,
          text,
        },
        other ? second : b,
      );
    const create = async (hour: number, other = false) => {
      const preview = await run(
        "REMIND this tomorrow at " + hour + ":00",
        other,
      );
      return run(
        preview!.text.match(/CONFIRM REMINDER [a-f0-9]{12}/)![0],
        other,
      );
    };
    for (const [i, hour] of [10, 11, 12].entries())
      expect((await create(hour, i === 1))?.text).toContain("Scheduled");
    expect((await create(13, true))?.text).toContain("three for any UTC date");
    const { rows } = await pool.query(
      "select id,due_at from edutu_chat_reminders",
    );
    for (const [i, r] of rows.entries())
      await pool.query(
        "insert into edutu_chat_reminder_sends(user_id,day,slot,reminder_id) values($1,($2::timestamptz at time zone 'UTC')::date,$3,$4)",
        [user, r.due_at, i + 1, r.id],
      );
    await store.unlink(phone, { sender });
    expect((await create(13, true))?.text).toContain("three for any UTC date");
  });

  it("bounds fresh inbound work before the queue and honors STOP above the ceiling", async () => {
    const b = await link();
    await store.optInReminders(b.binding_id, Date.now() - 5000);
    const batch = Array.from({ length: 60 }, (_, i) => ({
      id: "burst" + i,
      sender,
      at: Date.now(),
      text: "hello",
    }));
    await store.enqueue(phone, batch);
    await store.enqueue(phone, batch);
    expect(
      (await pool.query("select count(*)::int as n from edutu_whatsapp_inbox"))
        .rows[0].n,
    ).toBe(24);
    await store.enqueue(phone, [
      { id: "stop", sender, at: Date.now(), text: "STOP" },
    ]);
    expect(
      (await store.binding(phone, sender))?.reminders_opted_in_at,
    ).toBeNull();
  });

  it("connects an accepted call to a metered coaching session and tears down both peers on unlink", async () => {
    const env = process.env;
    process.env = {
      ...env,
      WHATSAPP_CALLING_ENABLED: "true",
      WHATSAPP_CALL_BIND_IP: "127.0.0.1",
      OPENAI_API_KEY: "mock",
    };
    const config = callMediaConfig()!;
    const learnerPeer = new RTCPeerConnection(config),
      coachPeer = new RTCPeerConnection(config);
    const agentAudio = new MediaStreamTrack({ kind: "audio" });
    coachPeer.addTransceiver(agentAudio, { direction: "sendrecv" });
    learnerPeer.addTransceiver(new MediaStreamTrack({ kind: "audio" }), {
      direction: "sendrecv",
    });
    let heard = false,
      greeted = false;
    learnerPeer.onTrack.subscribe((track) =>
      track.onReceiveRtp.subscribe(() => {
        heard = true;
      }),
    );
    coachPeer.onDataChannel.subscribe((ch) =>
      ch.onMessage.subscribe((msg) => {
        if (JSON.parse(String(msg)).type === "response.create") greeted = true;
      }),
    );
    const negotiate = async (peer: RTCPeerConnection, offer: string) => {
      await peer.setRemoteDescription({ type: "offer", sdp: offer });
      await peer.setLocalDescription(await peer.createAnswer());
      return peer.localDescription!.sdp;
    };
    const billing = {
      authorizeVoicePremium: jest.fn(),
      getActionPolicy: jest
        .fn()
        .mockResolvedValue({ voiceMinutesRemaining: 3 }),
      meter: jest.fn().mockResolvedValue({ charged: 0 }),
      refund: jest.fn(),
    };
    const upstream = jest.fn(
      async (_url: RequestInfo | URL, request?: RequestInit) => {
        const form = request?.body as FormData;
        const config = JSON.parse(String(form.get("session")));
        expect(config.instructions).toContain("Ada");
        expect(config.instructions).toContain("Nursing Fellowship");
        expect(config.tools).toEqual([]);
        return new Response(
          await negotiate(coachPeer, String(form.get("sdp"))),
        );
      },
    );
    const b = await link();
    const meta = new MetaWhatsApp("v1.0", phone, "test");
    const channel = {
      key: phone,
      provider: "whatsapp" as const,
      appUrl: "https://www.edutu.org",
      transport: meta,
    };
    const service = new WhatsAppCallingService(
      store,
      {} as WhatsAppConfig,
      { assertAccess: jest.fn() } as unknown as WebPaidToolsGuard,
      billing as unknown as MonetizationService,
      new RealtimeVoiceService(
        billing as unknown as MonetizationService,
        upstream,
      ),
      {
        listDeadlines: jest.fn().mockResolvedValue({
          items: [
            {
              title: "Nursing Fellowship",
              deadline: "2027-01-01",
              daysUntil: 12,
            },
          ],
        }),
      } as unknown as MeService,
    );
    const providerId = "wacid.local";
    try {
      jest
        .spyOn(meta, "callPermission")
        .mockResolvedValue({ call: true, request: false });
      jest.spyOn(meta, "dial").mockImplementation(async (_recipient, sdp) => {
        // Both signed signals can arrive before the response to Graph's connect request.
        await service.signals(phone, [
          { id: providerId, accepted: true },
          { id: providerId, answer: await negotiate(learnerPeer, sdp) },
        ]);
        return providerId;
      });
      const end = jest.spyOn(meta, "hangup").mockResolvedValue();
      const run = (text: string) =>
        service.reply(
          channel,
          { id: randomUUID(), at: Date.now(), sender, text },
          { ...b, full_name: "Ada Okeke" },
        );
      const preview = await run("CALL ME");
      expect(
        (await run(preview!.text.match(/CONFIRM CALL [a-f0-9]{12}/)![0]))?.text,
      ).toContain("accepted");
      for (let i = 0; i < 150 && (!heard || !greeted); i++) {
        if (coachPeer.connectionState === "connected")
          agentAudio.writeRtp(
            new RtpPacket(
              new RtpHeader({
                sequenceNumber: i,
                timestamp: i * 960,
                payloadType: 96,
                ssrc: 99,
              }),
              Buffer.from([0xf8, 0xff, 0xfe]),
            ),
          );
        await new Promise((r) => setTimeout(r, 40));
      }
      expect(greeted).toBe(true);
      expect(heard).toBe(true);
      expect(billing.meter).toHaveBeenCalledWith(user, "voicePerMinute", 1);
      expect(upstream).toHaveBeenCalledTimes(1);
      await store.unlink(phone, { sender });
      for (let i = 0; i < 40 && !end.mock.calls.length; i++)
        await new Promise((r) => setTimeout(r, 50));
      expect(end).toHaveBeenCalledWith(providerId);
      expect(billing.refund).not.toHaveBeenCalled();
    } finally {
      service.onModuleDestroy();
      await Promise.allSettled([learnerPeer.close(), coachPeer.close()]);
      process.env = env;
      jest.restoreAllMocks();
    }
  }, 15000);

  it("clears consent at webhook enqueue and rejects stale opt-ins and STOP replays", async () => {
    const token = (await store.startLink(phone, sender))!;
    const proof = (await store.claim(phone, token, user, auth))!;
    const bindingId = (await store.confirm(phone, sender, proof))!;
    const now = Date.now();
    await pool.query(
      "update edutu_whatsapp_accounts set linked_at=now()-interval '1 minute' where binding_id=$1",
      [bindingId],
    );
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
      enabled: () => [
        {
          key: phone,
          sendDeadlineReminder: (recipient: string) =>
            sendTemplate(recipient, "edutu_deadline", "en_US"),
        },
      ],
    } as unknown as MessagingChannels;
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
    at = Date.now();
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

  it("drops first-time delivery of private requests sent before the current account was linked", async () => {
    const token = (await store.startLink(phone, sender))!;
    const proof = (await store.claim(phone, token, user, auth))!;
    const id = (await store.confirm(phone, sender, proof))!;
    await store.optInReminders(id, Date.now());
    await store.enqueue(phone, [
      { id: "late", sender, at: Date.now() - 10_000, text: "STOP" },
      { id: "late-profile", sender, at: Date.now() - 10_000, text: "PROFILE" },
    ]);
    expect(
      (await pool.query("select id from edutu_chat_reminders")).rowCount,
    ).toBe(0);
    expect(
      (await pool.query("select message_id from edutu_whatsapp_inbox"))
        .rowCount,
    ).toBe(0);
    expect(
      (await store.binding(phone, sender))?.reminders_opted_in_at,
    ).toBeTruthy();
  });

  it("deduplicates provider messages and snapshots the binding when received", async () => {
    const message = { id: "wamid.1", sender, at, text: "Find scholarships" };
    await store.enqueue(phone, [message, message]);
    const token = (await store.startLink(phone, sender))!;
    const code = (await store.claim(phone, token, user, auth))!;
    const bindingId = await store.confirm(phone, sender, code);
    await store.enqueue(phone, [{ ...message, id: "wamid.2", at: Date.now() }]);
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

  it("retries a rate-limited Telegram reply without repeating the Edutu action", async () => {
    const key = "telegram:123";
    const send = jest
      .fn()
      .mockRejectedValueOnce(new ChatSendRejected(429, 78))
      .mockResolvedValueOnce("55/7");
    const channels = {
      enabled: () => [{ key, provider: "telegram", transport: { send } }],
    } as unknown as MessagingChannels;
    const reply = jest
      .fn()
      .mockResolvedValue({ text: "Your change was saved." });
    const worker = new WhatsAppWorker(
      channels,
      store,
      { reply } as unknown as WhatsAppTurnService,
      {} as DocumentsService,
    );
    await store.enqueue(key, [
      { id: "17", sender: "55", at: Date.now(), text: "HELP" },
    ]);
    await worker.drain();
    const row = await pool.query(
      "select state, payload, retry_after > now()+interval '70 seconds' as backed_off from edutu_whatsapp_inbox where phone_id=$1 and message_id='17'",
      [key],
    );
    expect(row.rows[0]).toEqual({
      state: "ready",
      payload: null,
      backed_off: true,
    });
    await worker.drain();
    expect(send).toHaveBeenCalledTimes(1);
    await pool.query(
      "update edutu_whatsapp_inbox set retry_after=now() where phone_id=$1 and message_id='17'",
      [key],
    );
    await worker.drain();
    expect(send).toHaveBeenCalledTimes(2);
    expect(reply).toHaveBeenCalledTimes(1);
    expect(
      (
        await pool.query(
          "select state, reply from edutu_whatsapp_inbox where phone_id=$1 and message_id='17'",
          [key],
        )
      ).rows[0],
    ).toEqual({ state: "sent", reply: null });
  });

  it("links through both HTTP callbacks, shares the canonical profile, and isolates a second learner and queued work", async () => {
    const learner = { id: user, authId: auth };
    const second = { id: randomUUID(), authId: "user_second" };
    const waSend = jest.fn().mockResolvedValue("wa-out");
    const tgSend = jest.fn().mockResolvedValue("tg-out");
    const wa = {
      key: phone,
      provider: "whatsapp",
      appUrl: "https://www.edutu.org",
      secret: "meta-test",
      transport: { send: waSend },
    };
    const tg = {
      key: "telegram:" + phone,
      provider: "telegram",
      appUrl: wa.appUrl,
      username: "EdutuTestBot",
      secret: "telegram-test",
      transport: { send: tgSend },
    };
    let activeTelegram: typeof tg | null = tg;
    const module = await Test.createTestingModule({
      controllers: [WhatsAppController, TelegramController],
      providers: [
        {
          provide: WhatsAppConfig,
          useValue: { get: () => wa, publicChatNumber: () => phone },
        },
        { provide: TelegramConfig, useValue: { get: () => activeTelegram } },
        { provide: WhatsAppStore, useValue: store },
        {
          provide: OpportunityEmbeddingService,
          useValue: { refreshProfileEmbedding: jest.fn() },
        },
        MessagingChannels,
        WhatsAppCallingService,
        ScheduledRemindersService,
        ChatAutoApplyService,
        ProfileService,
        WhatsAppAccountService,
        WhatsAppCommunityService,
        WhatsAppEventsService,
        WhatsAppMarketplaceService,
        WhatsAppPlanningService,
        WhatsAppStudyService,
        WhatsAppVoiceService,
        WhatsAppRemindersService,
        WhatsAppTurnService,
        WhatsAppWorker,
      ],
    })
      .useMocker(() => ({}))
      .compile();
    const app = module.createNestApplication<NestExpressApplication>({
      rawBody: true,
    });
    // The HTTP sessions stand in for Clerk; the normal decorators and domain services run.
    app.use(
      (
        req: Request & { user?: typeof learner },
        _res: Response,
        next: NextFunction,
      ) => {
        if (req.headers.authorization === "Bearer learner") req.user = learner;
        if (req.headers.authorization === "Bearer second") req.user = second;
        next();
      },
    );
    await app.init();
    const http = request(app.getHttpServer());
    const worker = module.get(WhatsAppWorker);
    let sequence = 0;
    const timestamp = () => Math.floor(Date.now() / 1000);
    const telegramPost = (text: string, who = sender, id = ++sequence) => ({
      update_id: id,
      message: {
        date: timestamp(),
        from: { id: Number(who), is_bot: false },
        chat: { id: Number(who), type: "private" },
        text,
      },
    });
    const tgIn = (body: object) =>
      http
        .post("/telegram/webhook")
        .set("X-Telegram-Bot-Api-Secret-Token", tg.secret)
        .send(body)
        .expect(200);
    const telegram = async (text: string, who = sender) => {
      await tgIn(telegramPost(text, who));
      await worker.drain();
      return String(tgSend.mock.lastCall?.[1]);
    };
    const whatsapp = async (text: string) => {
      const body = JSON.stringify({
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
                      id: "wa." + ++sequence,
                      from: sender,
                      timestamp: String(timestamp()),
                      type: "text",
                      text: { body: text },
                    },
                  ],
                },
              },
            ],
          },
        ],
      });
      const signature =
        "sha256=" + createHmac("sha256", wa.secret).update(body).digest("hex");
      await http
        .post("/whatsapp/webhook")
        .type("json")
        .set("x-hub-signature-256", signature)
        .send(body)
        .expect(200);
      await worker.drain();
      return String(waSend.mock.lastCall?.[1]);
    };
    const claim = async (provider: string, account: string, token: string) => {
      const res = await http
        .post("/" + provider + "/claim")
        .set("Authorization", "Bearer " + account)
        .send({ token })
        .expect(200);
      return String(res.body.command);
    };
    const tokenFrom = (reply: string, provider: string) => {
      expect(reply).toContain("/" + provider + "#link=");
      return reply.split("#link=")[1];
    };
    try {
      await http
        .post("/telegram/webhook")
        .send(telegramPost("PROFILE"))
        .expect(403);
      await http.get("/telegram/link").expect(401);
      expect(await telegram("show me my profile")).toContain("Reply LINK");
      const waToken = tokenFrom(await whatsapp("LINK"), "whatsapp");
      await http
        .post("/telegram/claim")
        .set("Authorization", "Bearer learner")
        .send({ token: waToken })
        .expect(409);
      expect(
        await whatsapp(await claim("whatsapp", "learner", waToken)),
      ).toContain("Account linked");
      const tgToken = tokenFrom(await telegram("/start link"), "telegram");
      const proof = await claim("telegram", "learner", tgToken);
      expect(await telegram(proof, otherSender)).toContain(
        "invalid or expired",
      );
      expect(await telegram("/start link_" + proof.slice(5))).toContain(
        "Account linked",
      );
      const secondToken = tokenFrom(
        await telegram("LINK", otherSender),
        "telegram",
      );
      await telegram(
        await claim("telegram", "second", secondToken),
        otherSender,
      );

      expect(await whatsapp("Change my major to Nursing")).toContain(
        "Updated major",
      );
      expect(await telegram("show me my profile")).toContain(
        "Field of study: Nursing",
      );
      expect(await telegram("show me my profile", otherSender)).toContain(
        "Field of study: Not set",
      );
      expect(await whatsapp("Change my name to Ada Okeke")).toContain(
        "Updated name",
      );
      expect(await telegram("Hello")).toContain("Hi, Ada!");
      expect(await whatsapp("Hi")).toContain("in Nursing");
      expect(await telegram("Hello", otherSender)).not.toContain("Ada");
      const update = telegramPost("Set my country to Ghana");
      const before = tgSend.mock.calls.length;
      await tgIn(update);
      await worker.drain();
      await tgIn(update);
      await worker.drain();
      expect(tgSend.mock.calls.length).toBe(before + 1);
      expect(
        (await module.get(ProfileService).getProfile(learner)).country,
      ).toBe("Ghana");
      expect(
        (await module.get(ProfileService).getProfile(second)).country,
      ).toBeNull();

      await tgIn(telegramPost("Set my country to Kenya"));
      const pendingKey = "telegram:778";
      const pendingToken = (await store.startLink(pendingKey, sender))!;
      const pendingProof = (await store.claim(
        pendingKey,
        pendingToken,
        learner.id,
        learner.authId,
      ))!;
      activeTelegram = { ...tg, key: "telegram:999" };
      const rotated = await http
        .get("/telegram/link")
        .set("Authorization", "Bearer learner")
        .expect(200);
      expect(rotated.body).toMatchObject({
        available: true,
        connected: false,
        canDisconnect: true,
      });
      activeTelegram = null;
      const disabled = await http
        .get("/telegram/link")
        .set("Authorization", "Bearer learner")
        .expect(200);
      expect(disabled.body).toMatchObject({
        available: false,
        connected: false,
        canDisconnect: true,
      });
      await http.delete("/telegram/link").expect(401);
      await http
        .delete("/telegram/link")
        .set("Authorization", "Bearer learner")
        .expect(204);
      expect(await store.confirm(pendingKey, sender, pendingProof)).toBeNull();
      activeTelegram = tg;
      const restored = await http
        .get("/telegram/link")
        .set("Authorization", "Bearer learner")
        .expect(200);
      expect(restored.body).toMatchObject({
        available: true,
        connected: false,
        canDisconnect: false,
      });
      await worker.drain();
      expect(tgSend.mock.calls.length).toBe(before + 1);
      expect(await store.isLinked(wa.key, learner.id)).toBe(true);
      expect(await store.isLinked(tg.key, second.id)).toBe(true);
      expect(await whatsapp("PROFILE")).toContain("Country: Ghana");
    } finally {
      await app.close();
    }
  });

  it("delivers a signed inbound message once even when Meta replays the event", async () => {
    const send = jest.fn().mockResolvedValue("wamid.reply");
    const config = {
      get: () => ({
        key: phone,
        provider: "whatsapp",
        secret: "test-secret",
        verifyToken: "verify",
        transport: { send },
      }),
    } as unknown as WhatsAppConfig;
    const reply = jest.fn().mockResolvedValue({ text: "Matching fellowship" });
    const module = await Test.createTestingModule({
      controllers: [WhatsAppController],
      providers: [
        { provide: WhatsAppCallingService, useValue: { signals: jest.fn() } },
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
      { enabled: () => [config.get()] } as unknown as MessagingChannels,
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
      expect(send).toHaveBeenCalledWith(usernameSender, "Matching fellowship");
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
