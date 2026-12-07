import { Injectable, Logger } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { deferForQuietHours, type QuietHours } from "../common/quiet-hours";
import { pool } from "../db";
import {
  ChatSendRejected,
  type MessagingChannel,
} from "../messaging/messaging-channel";
import { MessagingChannels } from "../messaging/messaging-channels";
import { type InboundMessage, type WhatsAppReply } from "./whatsapp-meta";
import { WhatsAppStore, type Binding } from "./whatsapp-store";

type Candidate = {
  sender: string;
  binding_id: string;
  reminder_date: string;
  reminders_opted_in_at: Date;
  quiet_hours: QuietHours;
  timezone: string | null;
};

@Injectable()
export class WhatsAppRemindersService {
  private running = false;
  private readonly logger = new Logger(WhatsAppRemindersService.name);

  constructor(
    private readonly channels: MessagingChannels,
    private readonly store: WhatsAppStore,
  ) {}

  async settings(
    channel: MessagingChannel,
    message: InboundMessage,
    binding: Binding | null,
  ): Promise<WhatsAppReply | null> {
    const name = channel.provider === "telegram" ? "Telegram" : "WhatsApp";
    const text = message.text ?? "";
    if (
      channel.provider === "whatsapp" &&
      /^updates(?: on| off)?$/i.test(text)
    ) {
      if (!binding) return { text: "Send LINK to manage application updates." };
      if (/ off$/i.test(text))
        return { text: "WhatsApp application status updates are off." };
      if (!channel.sendApplicationUpdate)
        return {
          text: "Automatic updates are unavailable. Use AUTO STATUS with your attempt ID.",
        };
      if (/ on$/i.test(text)) {
        const result = await pool.query(
          `update edutu_whatsapp_accounts set updates_since=coalesce(updates_since,to_timestamp($2/1000.0))
           where binding_id=$1 and (updates_stopped_at is null or updates_stopped_at<to_timestamp($2/1000.0))`,
          [binding.binding_id, message.at],
        );
        return {
          text: result.rowCount
            ? "Application updates are on for this WhatsApp chat. Reply UPDATES OFF to stop."
            : "Send UPDATES ON again to enable application updates.",
        };
      }
      const current = await pool.query<{ enabled: boolean }>(
        "select updates_since is not null as enabled from edutu_whatsapp_accounts where binding_id=$1",
        [binding.binding_id],
      );
      return {
        text: current.rows[0]?.enabled
          ? "Application updates are on. Reply UPDATES OFF to stop."
          : "Application updates are off. Reply UPDATES ON to receive changes to your tracked and Auto Apply applications.",
      };
    }
    if (channel.provider === "whatsapp" && /^stop$/i.test(text))
      return {
        text: "Application updates and reminders are off. Pending reminders were cancelled.",
      };
    if (/^(stop|reminders off)$/i.test(text)) {
      // The signed webhook clears consent before acknowledging STOP.
      return {
        text:
          name +
          " deadline reminders are off. Your pending scheduled reminders in this chat were cancelled.",
      };
    }
    if (!/^reminders(?: (?:help|on))?$/i.test(text)) return null;
    if (!binding)
      return {
        text: "Reply LINK before managing deadline reminders in this chat.",
      };
    if (!channel.sendDeadlineReminder) {
      return {
        text:
          name +
          " deadline reminders are temporarily unavailable. Reply DEADLINES to check your dates.",
      };
    }
    if (/^reminders on$/i.test(text)) {
      const optedIn = await this.store.optInReminders(
        binding.binding_id,
        message.at,
      );
      return {
        text: optedIn
          ? name +
            " deadline reminders are on for your saved and tracked opportunities. You'll get at most one reminder per day. Reply STOP to turn them off."
          : "Reminders are still off. Send REMINDERS ON again if you want to opt in.",
      };
    }
    return {
      text: `${name} deadline reminders are ${binding.reminders_opted_in_at ? "on" : "off"}. Edutu can send up to one reminder per day about opportunities you save or track. Reply REMINDERS ON to opt in or STOP to opt out. For a one-time reminder, send REMIND 1 next month. Send REMINDERS LIST to see or change your reminders.`,
    };
  }

  @Cron("15 * * * * *")
  async drain() {
    if (this.running) return;
    this.running = true;
    try {
      for (const channel of this.channels.enabled()) {
        const send = channel.sendDeadlineReminder;
        if (!send) continue;
        try {
          await this.cleanReceipts(channel.key);
          const candidates = await this.candidates(channel.key);
          let attempted = 0;
          for (const candidate of candidates) {
            if (deferForQuietHours(candidate.quiet_hours, candidate.timezone))
              continue;
            if (await this.deliver(channel, send, candidate)) attempted++;
            if (attempted >= 20) break;
          }
        } catch {
          this.logger.error(
            channel.provider + " deadline reminder worker failed",
          );
        }
      }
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
    channel: MessagingChannel,
    send: (recipient: string) => Promise<string>,
    candidate: Candidate,
  ) {
    const key = [channel.key, candidate.binding_id, candidate.reminder_date];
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
        channel.key,
        candidate.sender,
        candidate.binding_id,
        send,
        candidate.reminders_opted_in_at,
      );
      state = providerId ? "sent" : "skipped";
    } catch (error) {
      state =
        error instanceof ChatSendRejected && error.status < 500
          ? "failed"
          : "uncertain";
      this.logger.warn(channel.provider + " deadline reminder delivery failed");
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
