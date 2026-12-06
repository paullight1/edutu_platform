import { MeService } from "../me/me.service";
import { Injectable, Logger, type OnModuleDestroy } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { setTimeout as delay } from "node:timers/promises";
import type { PoolClient } from "pg";
import { pool } from "../db";
import type {
  InboundMessage,
  MessagingChannel,
} from "../messaging/messaging-channel";
import {
  MonetizationService,
  type MeterCharge,
} from "../monetization/monetization.service";
import { WebPaidToolsGuard } from "../monetization/web-paid-tools.guard";
import { learnerName } from "../profile/learner-name";
import { RealtimeVoiceService } from "../voice/realtime-voice.service";
import { WhatsAppCallMedia, callMediaConfig } from "./whatsapp-call-media";
import { WhatsAppConfig } from "./whatsapp-config";
import { MetaWhatsApp, type CallSignal } from "./whatsapp-meta";
import { WhatsAppStore, type Binding } from "./whatsapp-store";

@Injectable()
export class WhatsAppCallingService implements OnModuleDestroy {
  private readonly logger = new Logger(WhatsAppCallingService.name);
  private readonly sessions = new Set<AbortController>();
  constructor(
    private readonly store: WhatsAppStore,
    private readonly config: WhatsAppConfig,
    private readonly guard: WebPaidToolsGuard,
    private readonly billing: MonetizationService,
    private readonly realtime: RealtimeVoiceService,
    private readonly me: MeService,
  ) {}

  onModuleDestroy() {
    for (const session of this.sessions) session.abort();
  }

  async reply(channel: MessagingChannel, msg: InboundMessage, b: Binding) {
    const text = msg.text ?? "";
    const confirm = /^confirm call ([a-f0-9]{12})$/i.exec(text);
    if (!/^call me$/i.test(text) && !confirm) return null;
    const config = callMediaConfig();
    if (
      channel.provider !== "whatsapp" ||
      !(channel.transport instanceof MetaWhatsApp) ||
      !config
    )
      return {
        text: "Live calls are unavailable in this chat. Send VOICE HELP to use a voice note.",
      };
    await this.guard.assertAccess(b.user_id, "/chat/messages");
    await this.billing.authorizeVoicePremium(b.user_id);
    if (!confirm) {
      const code = await this.store.requestAction(
        b.binding_id,
        "call",
        b.binding_id,
      );
      return {
        text: code
          ? "Call this WhatsApp account now for up to 55 seconds of Edutu coaching? OpenAI processes live audio, your given name, field of study and next three Edutu deadlines. A connected coaching session uses one voice minute. Reply CONFIRM CALL " +
            code +
            " within 10 minutes. WhatsApp may first ask for calling permission."
          : "Reconnect your Edutu account before requesting a call.",
      };
    }
    const proof = await this.store.consumeAction(
      b.binding_id,
      "call",
      confirm[1].toLowerCase(),
    );
    if (proof?.action_target_id !== b.binding_id)
      return {
        text: "That call confirmation expired. Send CALL ME for a new one.",
      };
    const policy = await this.billing.getActionPolicy(b.user_id);
    if (policy.voiceMinutesRemaining < 1)
      return {
        text: "You have no voice minutes left today. You can continue in text or request a call after your allowance resets.",
      };
    const meta = channel.transport;
    const client = await pool.connect();
    let media: WhatsAppCallMedia | undefined, id: string | undefined;
    let dialAttempted = false;
    try {
      const linked = <T>(run: (to: string) => Promise<T>) =>
        this.store.whileLinked(
          client,
          channel.key,
          msg.sender,
          b.binding_id,
          run,
        );
      const permission = await linked((to) => meta.callPermission(to));
      if (!permission)
        return {
          text: "Reconnect your Edutu account before requesting a call.",
        };
      if (!permission.call && !permission.request)
        return {
          text: "WhatsApp is currently restricting calls or permission requests for this chat. You can send a voice note instead.",
        };
      const kind = permission.call ? "call" : "permission";
      id = await this.reserve(client, channel.key, b, kind);
      if (!id)
        return {
          text: "The calling limit has been reached. Edutu allows two dial attempts and one permission request per rolling 24 hours per learner, with one active call per learner. Try later or use a voice note.",
        };
      if (kind === "permission") {
        const sent = await linked((to) => meta.requestCallPermission(to));
        return {
          text: sent
            ? "I sent a WhatsApp permission request. After allowing calls, send CALL ME again when you’re ready."
            : "Your chat was disconnected.",
        };
      }
      media = new WhatsAppCallMedia(config);
      const offer = await media.offer("meta");
      dialAttempted = true;
      const providerId = await linked((to) => meta.dial(to, offer, id!));
      if (!providerId) {
        dialAttempted = false;
        return { text: "Your chat was disconnected before dialing." };
      }
      await client.query(
        "update edutu_chat_calls set provider_id=$2 where id=$1",
        [id, providerId],
      );
      void this.conversation(meta, channel.key, id, providerId, b, media).catch(
        () => this.logger.warn("WhatsApp coaching call ended early"),
      );
      media = undefined; // The bounded conversation now owns both peers.
      return {
        text: "WhatsApp accepted your call request. You can hang up at any time.",
      };
    } catch {
      // A transport timeout can follow provider acceptance. The cleanup worker
      // terminates any recovered call ID instead of dialing a second time.
      return {
        text: "I couldn’t confirm the call with WhatsApp. You can use a voice note or try later.",
      };
    } finally {
      client.release();
      if (media) await media.close();
      if (id && !dialAttempted)
        await pool.query("update edutu_chat_calls set ended=true where id=$1", [
          id,
        ]);
    }
  }

  private async reserve(
    client: PoolClient,
    phone: string,
    b: Binding,
    kind: "call" | "permission",
  ): Promise<string | undefined> {
    try {
      await client.query("begin");
      // The deployment also has a hard concurrent media limit across replicas.
      await client.query(
        "select pg_advisory_xact_lock(hashtextextended('edutu:call-admission',0))",
      );
      const { rows } = await client.query<{ id: string }>(
        `insert into edutu_chat_calls (user_id,binding_id,phone_id,kind,expires_at)
         select $1,$2,$3,$4,now()+interval '90 seconds' from edutu_whatsapp_accounts a
         where a.binding_id=$2 and a.user_id=$1 and a.phone_id=$3
         and (select count(*) from edutu_chat_calls where user_id=$1 and kind=$4 and created_at>now()-interval '24 hours') < $5
         and (select count(*) from edutu_chat_calls where created_at>now()-interval '24 hours') < 200
         and not exists (select 1 from edutu_chat_calls where user_id=$1 and not ended and expires_at>now())
         and (select count(*) from edutu_chat_calls where not ended and expires_at>now()) < 4 returning id`,
        [b.user_id, b.binding_id, phone, kind, kind === "call" ? 2 : 1],
      );
      await client.query("commit");
      return rows[0]?.id;
    } catch (error) {
      await client.query("rollback");
      throw error;
    }
  }

  async signals(phone: string, signals: CallSignal[]) {
    for (const signal of signals) {
      // A signed provider webhook can beat the response to the outbound POST.
      // Store monotonic flags so that duplicate or reordered events are harmless.
      await pool.query(
        `insert into edutu_chat_call_signals as s(phone_id,provider_id,answer_sdp,accepted,ended)
         values($1,$2,$3,$4,$5) on conflict(phone_id,provider_id) do update set
         ended=s.ended or excluded.ended, accepted=s.accepted or excluded.accepted,
         answer_sdp=case when s.ended or excluded.ended then null else coalesce(s.answer_sdp,excluded.answer_sdp) end,
         updated_at=now()`,
        [
          phone,
          signal.id,
          signal.ended ? null : (signal.answer ?? null),
          !!signal.accepted,
          !!signal.ended,
        ],
      );
      if (signal.localId)
        await pool.query(
          "update edutu_chat_calls set provider_id=$3 where phone_id=$1 and id=$2 and provider_id is null and kind='call'",
          [phone, signal.localId, signal.id],
        );
    }
  }

  private async conversation(
    meta: MetaWhatsApp,
    phone: string,
    id: string,
    providerId: string,
    b: Binding,
    media: WhatsAppCallMedia,
  ) {
    const controller = new AbortController();
    this.sessions.add(controller);
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(85_000),
    ]);
    // Closing the peers interrupts negotiation as well as already-flowing audio.
    const closePeers = () => {
      void media.close();
    };
    signal.addEventListener("abort", closePeers, { once: true });
    let durationTimer: NodeJS.Timeout | undefined;
    let attached = false,
      sessionEnd = 0,
      charge: MeterCharge | undefined;
    const ringUntil = Date.now() + 30_000;
    try {
      while (!signal.aborted && Date.now() < (sessionEnd || ringUntil)) {
        const { rows } = await pool.query(
          `select s.answer_sdp,s.accepted,s.ended from edutu_chat_calls c join edutu_whatsapp_accounts a
           on a.binding_id=c.binding_id and a.user_id=c.user_id
           left join edutu_chat_call_signals s on s.phone_id=c.phone_id and s.provider_id=c.provider_id
           where c.id=$1 and c.phone_id=$2 and not c.ended and c.expires_at>now()`,
          [id, phone],
        );
        const state = rows[0];
        if (!state || state.ended) break;
        if (!attached && state.answer_sdp) {
          await media.answer("meta", state.answer_sdp);
          attached = true;
        }
        if (attached && state.accepted && !sessionEnd) {
          await this.billing.authorizeVoicePremium(b.user_id);
          const offer = await media.offer("coach");
          const agenda = await this.me.listDeadlines(b.auth_id);
          const deadlines = agenda.items
            .filter((item) => item.daysUntil >= 0)
            .slice(0, 3)
            .map((item) => ({
              title: String(item.title).slice(0, 100),
              date: String(item.deadline).slice(0, 10),
            }));
          const opened = await this.realtime.createSession(
            b.user_id,
            { sdp: offer },
            {
              profile: {
                name: learnerName(b.full_name),
                field: b.major?.slice(0, 80) ?? null,
                deadlines,
              },
              signal,
              onReady: (value) => {
                charge = value;
              },
            },
          );
          await media.answer("coach", opened.sdp);
          sessionEnd = Math.min(
            Date.now() + 55_000,
            Date.parse(opened.expiresAt),
          );
          durationTimer = setTimeout(
            () => controller.abort(),
            Math.max(0, sessionEnd - Date.now()),
          );
        }
        await delay(750, undefined, { signal });
      }
    } finally {
      clearTimeout(durationTimer);
      signal.removeEventListener("abort", closePeers);
      this.sessions.delete(controller);
      try {
        await Promise.all([media.close(), this.end(meta, id, providerId)]);
      } finally {
        if (charge && !media.heardCoach) await this.billing.refund(charge);
      }
    }
  }

  private async end(meta: MetaWhatsApp, id: string, providerId: string) {
    try {
      await meta.hangup(providerId);
      await pool.query("update edutu_chat_calls set ended=true where id=$1", [
        id,
      ]);
    } catch {
      this.logger.warn("WhatsApp call termination pending");
    }
  }

  @Cron("*/30 * * * * *", { waitForCompletion: true })
  async expire() {
    const channel = this.config.get();
    if (!channel) return;
    try {
      const { rows } = await pool.query<{ id: string; provider_id: string }>(
        `select c.id,c.provider_id from edutu_chat_calls c where c.phone_id=$1 and not c.ended and c.expires_at<=now()
         and c.provider_id is not null and c.created_at>now()-interval '10 minutes' limit 8`,
        [channel.key],
      );
      for (const call of rows)
        await this.end(channel.transport, call.id, call.provider_id);
      await pool.query(
        "delete from edutu_chat_call_signals where updated_at<now()-interval '10 minutes'",
      );
      await pool.query(
        "delete from edutu_chat_calls where created_at<now()-interval '25 hours'",
      );
    } catch {
      this.logger.error("WhatsApp call cleanup failed");
    }
  }
}
