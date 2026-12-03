import { Injectable, Logger } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { deferForQuietHours, type QuietHours } from "../common/quiet-hours";
import { pool } from "../db";
import { WhatsAppConfig } from "./whatsapp-config";
import {
  MetaMessageRejected,
  type InboundMessage,
  type WhatsAppReply,
} from "./whatsapp-meta";
import { WhatsAppStore, type Binding } from "./whatsapp-store";

type Candidate = {
  sender: string;
  binding_id: string;
  reminder_date: string;
  reminders_opted_in_at: Date;
  quiet_hours: QuietHours;
  timezone: string | null;
};

type Channel = NonNullable<ReturnType<WhatsAppConfig["get"]>>;
type Template = NonNullable<ReturnType<WhatsAppConfig["deadlineTemplate"]>>;

@Injectable()
export class WhatsAppRemindersService {
  private running = false;
  private readonly logger = new Logger(WhatsAppRemindersService.name);

  constructor(
    private readonly config: WhatsAppConfig,
    private readonly store: WhatsAppStore,
  ) {}

  async settings(
    message: InboundMessage,
    binding: Binding | null,
  ): Promise<WhatsAppReply | null> {
    const text = message.text ?? "";
    if (/^(stop|reminders off)$/i.test(text)) {
      // The signed webhook clears consent before acknowledging STOP.
      return {
        text: "WhatsApp deadline reminders are off. Your other Edutu notification settings are unchanged.",
      };
    }
    if (!/^reminders(?: (?:help|on))?$/i.test(text)) return null;
    if (!binding)
      return {
        text: "Reply LINK before managing WhatsApp deadline reminders.",
      };
    if (!this.config.deadlineTemplate()) {
      return {
        text: "WhatsApp deadline reminders are temporarily unavailable. Reply DEADLINES to check your dates.",
      };
    }
    if (/^reminders on$/i.test(text)) {
      const optedIn = await this.store.optInReminders(
        binding.binding_id,
        message.at,
      );
      return {
        text: optedIn
          ? "WhatsApp deadline reminders are on for your saved and tracked opportunities. You'll get at most one reminder per day. Reply STOP to turn them off."
          : "Reminders are still off. Send REMINDERS ON again if you want to opt in.",
      };
    }
    return {
      text: `WhatsApp deadline reminders are ${binding.reminders_opted_in_at ? "on" : "off"}. Edutu can send up to one reminder per day about opportunities you save or track. Reply REMINDERS ON to opt in or STOP to opt out.`,
    };
  }

  @Cron("15 * * * * *")
  async drain() {
    const channel = this.config.get();
    const template = this.config.deadlineTemplate();
    if (!channel || !template || this.running) return;
    this.running = true;
    try {
      await this.cleanReceipts(channel.phoneId);
      const candidates = await this.candidates(channel.phoneId);
      let attempted = 0;
      for (const candidate of candidates) {
        if (deferForQuietHours(candidate.quiet_hours, candidate.timezone))
          continue;
        if (await this.deliver(channel, template, candidate)) attempted++;
        if (attempted >= 20) break;
      }
    } catch {
      this.logger.error("WhatsApp deadline reminder worker failed");
    } finally {
      this.running = false;
    }
  }

  private async candidates(phoneId: string) {
    const { rows } = await pool.query<Candidate>(
      `select a.sender, a.binding_id, a.reminders_opted_in_at, latest.reminder_date,
         prefs.quiet_hours, profile.timezone
       from edutu_whatsapp_accounts a
       left join notification_preferences prefs on prefs.user_id=a.user_id
       left join lateral (
         select p.timezone from profiles p
         where p.user_id::text in (a.auth_id, a.user_id::text)
         order by (p.user_id::text=a.auth_id) desc limit 1
       ) profile on true
       join lateral (
         select n.created_at::date::text as reminder_date
         from notifications n
         where n.user_id=a.user_id and n.kind='deadline-reminder'
           and n.metadata->>'source'='opportunity-deadline-reminders'
           and n.opened_at is null and n.dismissed_at is null
           and n.created_at between timezone('UTC', now()-interval '18 hours') and timezone('UTC', now())
           and n.created_at >= timezone('UTC', a.reminders_opted_in_at)
           and not exists (
             select 1 from edutu_whatsapp_reminder_receipts r
             where r.phone_id=a.phone_id and r.binding_id=a.binding_id
               and (r.reminder_date=n.created_at::date or r.send_date=timezone('UTC', now())::date)
           )
         order by n.created_at desc limit 1
       ) latest on true
       where a.phone_id=$1 and a.reminders_opted_in_at is not null
         and coalesce(prefs.deadline_reminders, true)
       order by latest.reminder_date, a.binding_id limit 500`,
      [phoneId],
    );
    return rows;
  }

  private async deliver(
    channel: Channel,
    template: Template,
    candidate: Candidate,
  ) {
    const key = [
      channel.phoneId,
      candidate.binding_id,
      candidate.reminder_date,
    ];
    const { rowCount } = await pool.query(
      `insert into edutu_whatsapp_reminder_receipts (phone_id, binding_id, reminder_date, send_date)
       values ($1, $2, $3, timezone('UTC', now())::date) on conflict do nothing`,
      key,
    );
    if (!rowCount) return false;
    let providerId: string | null = null;
    let state: "sent" | "failed" | "skipped" | "uncertain";
    const client = await pool.connect();
    try {
      providerId = await this.store.whileLinked(
        client,
        channel.phoneId,
        candidate.sender,
        candidate.binding_id,
        (recipient) =>
          channel.meta.sendTemplate(
            recipient,
            template.name,
            template.language,
          ),
        candidate.reminders_opted_in_at,
      );
      state = providerId ? "sent" : "skipped";
    } catch (error) {
      state =
        error instanceof MetaMessageRejected && error.status < 500
          ? "failed"
          : "uncertain";
      this.logger.warn("WhatsApp deadline reminder delivery failed");
    } finally {
      client.release();
    }
    await pool.query(
      `update edutu_whatsapp_reminder_receipts set state=$4, provider_reply_id=$5
       where phone_id=$1 and binding_id=$2 and reminder_date=$3`,
      [...key, state, providerId],
    );
    return true;
  }

  private async cleanReceipts(phoneId: string) {
    await pool.query(
      `update edutu_whatsapp_reminder_receipts set state='uncertain'
       where phone_id=$1 and state='claimed' and attempted_at < now()-interval '10 minutes'`,
      [phoneId],
    );
    await pool.query(
      `delete from edutu_whatsapp_reminder_receipts
       where phone_id=$1 and reminder_date < timezone('UTC', now())::date - 30`,
      [phoneId],
    );
  }
}
