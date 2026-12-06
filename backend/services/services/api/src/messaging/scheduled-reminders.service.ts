import { Injectable, Logger } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { DateTime } from "luxon";
import type { PoolClient } from "pg";
import { z } from "zod";
import { deferForQuietHours, type QuietHours } from "../common/quiet-hours";
import { pool } from "../db";
import { OpportunitiesService } from "../opportunities/opportunities.service";
import { WhatsAppStore, type Binding } from "../whatsapp/whatsapp-store";
import {
  ChatSendRejected,
  type InboundMessage,
  type MessagingChannel,
} from "./messaging-channel";
import { MessagingChannels } from "./messaging-channels";
import { openOpportunity } from "./open-opportunity";
import {
  displayReminderTime,
  reminderTime,
  reminderZone,
} from "./reminder-time";

const payload = z.object({
  due: z.string().datetime(),
  zone: z.string(),
  requestedAt: z.number().int(),
  move: z.string().uuid().optional(),
});
const dateHelp =
  "Send a future date within one year, for example REMIND 1 next month or REMIND 1 tomorrow at 14:30. For a clock change, choose an unambiguous local time.";
const ref = "([a-f0-9]{8})";
const cancel = new RegExp("^cancel reminder " + ref + "$", "i");
const move = new RegExp("^move reminder " + ref + " (.{1,80})$", "i");

type DeliveryOutcome = {
  state: "pending" | "cancelled" | "sent" | "failed" | "uncertain";
  receipt?: string;
  next?: string | null;
};

type Reminder = {
  id: string;
  user_id: string;
  binding_id: string;
  opportunity_id: string;
  title: string;
  timezone: string;
  due_at: Date;
  confirmed_at: Date;
  attempts: number;
};

@Injectable()
export class ScheduledRemindersService {
  private readonly logger = new Logger(ScheduledRemindersService.name);
  constructor(
    private readonly store: WhatsAppStore,
    private readonly channels: MessagingChannels,
    private readonly opportunities: OpportunitiesService,
  ) {}

  async reply(
    channel: MessagingChannel,
    message: InboundMessage,
    binding: Binding,
  ) {
    const text = message.text ?? "";
    if (/^reminders list$/i.test(text)) {
      const { rows } = await pool.query<Reminder>(
        "select * from edutu_chat_reminders where binding_id=$1 and state='pending' order by due_at,id limit 12",
        [binding.binding_id],
      );
      return {
        text: rows.length
          ? rows
              .map(
                (r) =>
                  r.id.slice(0, 8) +
                  " · " +
                  r.title +
                  "\n" +
                  displayReminderTime(r.due_at, r.timezone),
              )
              .join("\n\n") +
            "\n\nUse CANCEL REMINDER or MOVE REMINDER followed by its eight-character code."
          : "You have no scheduled reminders in this chat.",
      };
    }
    const removing = cancel.exec(text);
    const moving = move.exec(text);
    const scheduling = /^remind (this|[1-3]) (.{1,80})$/iu.exec(text);
    const confirming = /^confirm reminder ([a-f0-9]{12})$/i.exec(text);
    if (!removing && !moving && !scheduling && !confirming) return null;
    let previous: Reminder | undefined;
    if (removing || moving) {
      const { rows } = await pool.query<Reminder>(
        "select * from edutu_chat_reminders where binding_id=$1 and left(id::text,8)=$2 and state='pending' limit 2",
        [binding.binding_id, (removing ?? moving)![1].toLowerCase()],
      );
      if (rows.length !== 1)
        return {
          text: "I couldn't identify a pending reminder with that code. Send REMINDERS LIST.",
        };
      previous = rows[0];
      if (removing) {
        const changed = await pool.query(
          "update edutu_chat_reminders set state='cancelled',updated_at=now() where id=$1 and binding_id=$2 and state='pending'",
          [previous.id, binding.binding_id],
        );
        return {
          text: changed.rowCount
            ? "Cancelled your reminder for " + previous.title + "."
            : "That reminder has already left the queue.",
        };
      }
    }
    if (!channel.sendScheduledReminder)
      return {
        text: "Scheduled reminders are unavailable on this channel. Your Edutu deadlines are available with DEADLINES.",
      };
    if (confirming) {
      const action = await this.store.consumeAction(
        binding.binding_id,
        "reminder",
        confirming[1].toLowerCase(),
      );
      if (!action?.action_text)
        return {
          text: "That reminder confirmation expired. Ask me to schedule it again.",
        };
      const data = payload.parse(JSON.parse(action.action_text));
      const due = new Date(data.due);
      const opportunity = await this.opportunities.findOne(
        action.action_target_id,
      );
      if (
        !openOpportunity(opportunity) ||
        this.afterDeadline(opportunity, due, data.zone)
      )
        return {
          text: "The listing or deadline has changed. Check the opportunity and choose a new reminder.",
        };
      return {
        text: await this.schedule(
          channel.key,
          binding,
          action.action_target_id,
          this.title(opportunity.title),
          due,
          data,
        ),
      };
    }
    const result = scheduling?.[1].toLowerCase();
    const id =
      previous?.opportunity_id ??
      (await this.store.selectedOpportunity(
        binding.binding_id,
        result === "this" ? undefined : Number(result),
      ));
    const when = (moving?.[2] ?? scheduling![2]).trim();
    if (
      !id &&
      (await this.store.askWhich(binding.binding_id, "reminder", when))
    )
      return {
        text:
          "Which of your recent results should I remind you about " +
          when +
          "? Reply with its number.",
      };
    if (!id)
      return {
        text:
          "Which opportunity do you mean? Send MATCHES to see your choices, then REMIND followed by its number and " +
          when +
          ".",
      };
    const opportunity = await this.opportunities.findOne(id);
    if (!openOpportunity(opportunity))
      return {
        text: "That opportunity is no longer open. Send MATCHES to pick another.",
      };
    const zone = reminderZone(binding.timezone);
    const due = reminderTime(when, zone, new Date(message.at));
    if (!due || due.getTime() <= Date.now()) return { text: dateHelp };
    if (this.afterDeadline(opportunity, due, zone))
      return {
        text: "That reminder would arrive after the published deadline. Choose an earlier date.",
      };
    const code = await this.store.requestAction(
      binding.binding_id,
      "reminder",
      id,
      JSON.stringify({
        due: due.toISOString(),
        zone,
        requestedAt: message.at,
        move: previous?.id,
      }),
    );
    return {
      text: code
        ? "Remind you in this chat to apply for " +
          this.title(opportunity.title) +
          " on " +
          displayReminderTime(due, zone) +
          "? Your quiet hours apply. Reply CONFIRM REMINDER " +
          code +
          " within 10 minutes."
        : "Reconnect your Edutu account to set a reminder.",
    };
  }

  private title(value: string) {
    return value.replace(/\s+/gu, " ").trim().slice(0, 150);
  }

  private afterDeadline(
    opportunity: Record<string, unknown>,
    due: Date,
    zone: string,
  ) {
    const deadline =
      opportunity.close_date ?? opportunity.closeDate ?? opportunity.deadline;
    const day =
      deadline instanceof Date
        ? deadline.toISOString().slice(0, 10)
        : typeof deadline === "string"
          ? deadline.slice(0, 10)
          : "";
    return (
      /^\d{4}-\d{2}-\d{2}$/.test(day) &&
      DateTime.fromJSDate(due, { zone }).toISODate()! > day
    );
  }

  private async schedule(
    phone: string,
    b: Binding,
    id: string,
    title: string,
    due: Date,
    data: z.infer<typeof payload>,
  ) {
    const client = await pool.connect();
    let committed = false;
    try {
      await client.query("begin");
      await client.query(
        "select pg_advisory_xact_lock(hashtextextended($1,0))",
        ["edutu-reminder:" + b.user_id],
      );
      const current = await client.query(
        `select 1 from edutu_whatsapp_accounts a where a.binding_id=$1 and a.user_id=$2
         and (a.reminders_stopped_at is null or a.reminders_stopped_at < to_timestamp($3/1000.0))
         and $4::timestamptz > now() and not exists (
           select 1 from notification_preferences p where p.user_id=a.user_id and not p.deadline_reminders) for update`,
        [b.binding_id, b.user_id, data.requestedAt, due],
      );
      if (!current.rowCount)
        return "That request expired or reminders are off. Check your notification preferences and request a new time.";
      const capacity = await client.query(
        `select (select count(*) from edutu_chat_reminders where user_id=$1 and state in ('pending','sending')
           and id is distinct from $3::uuid) < 12 and (select count(*) from (
           select id from edutu_chat_reminders where user_id=$1 and state in ('pending','sending') and id is distinct from $3::uuid
             and (due_at at time zone 'UTC')::date=($2::timestamptz at time zone 'UTC')::date
           union select reminder_id from edutu_chat_reminder_sends where user_id=$1
             and day=($2::timestamptz at time zone 'UTC')::date) scheduled) < 3 as available`,
        [b.user_id, due, data.move ?? null],
      );
      if (!capacity.rows[0].available)
        return "You can have 12 pending reminders and three for any UTC date across both chats. Move or cancel one with REMINDERS LIST.";
      const args = [
        b.binding_id,
        b.user_id,
        phone,
        id,
        title,
        due,
        data.zone,
        new Date(data.requestedAt),
      ];
      const changed = data.move
        ? await client.query(
            `update edutu_chat_reminders set due_at=$2, next_attempt_at=$2, timezone=$3, confirmed_at=$4, updated_at=now()
         where id=$5 and binding_id=$1 and state='pending'`,
            [b.binding_id, due, data.zone, args[7], data.move],
          )
        : await client.query(
            `insert into edutu_chat_reminders(binding_id,user_id,phone_id,opportunity_id,title,due_at,next_attempt_at,timezone,confirmed_at)
         values($1,$2,$3,$4,$5,$6,$6,$7,$8) on conflict do nothing`,
            args,
          );
      await client.query("commit");
      committed = true;
      return changed.rowCount
        ? "Scheduled your reminder for " +
            title +
            " on " +
            displayReminderTime(due, data.zone) +
            ". Send REMINDERS LIST to change it."
        : "That reminder already exists or has left the queue. Send REMINDERS LIST.";
    } catch (error) {
      if ((error as { code?: string }).code === "23505")
        return "That reminder already exists. Send REMINDERS LIST.";
      throw error;
    } finally {
      // Releases the account lock on early returns and failures.
      try {
        if (!committed) await client.query("rollback");
      } finally {
        client.release();
      }
    }
  }

  @Cron("25 * * * * *", { waitForCompletion: true })
  async drain() {
    for (const channel of this.channels.enabled()) {
      try {
        await pool.query(
          `update edutu_chat_reminders set state='uncertain', updated_at=now()
          where phone_id=$1 and state='sending' and updated_at<now()-interval '10 minutes'`,
          [channel.key],
        );
        await pool.query(
          `delete from edutu_chat_reminders where phone_id=$1 and state<>'pending' and updated_at<now()-interval '30 days'`,
          [channel.key],
        );
        await pool.query(
          "delete from edutu_chat_reminder_sends where day < timezone('UTC',now())::date - 2",
        );
        if (!channel.sendScheduledReminder) continue;
        for (let i = 0; i < 20; i++) {
          const { rows } = await pool.query<Reminder>(
            `update edutu_chat_reminders set state='sending',updated_at=now(),attempts=attempts+1 where id=(
               select id from edutu_chat_reminders where phone_id=$1 and state='pending' and next_attempt_at<=now()
               order by next_attempt_at, id limit 1 for update skip locked) returning *`,
            [channel.key],
          );
          if (!rows[0]) break;
          await this.deliver(channel, rows[0]);
        }
      } catch {
        this.logger.error(
          channel.provider + " scheduled reminder worker failed",
        );
      }
    }
  }

  private async reserveDelivery(client: PoolClient, r: Reminder) {
    for (let slot = 1; slot <= 3; slot++) {
      const { rowCount } = await client.query(
        `insert into edutu_chat_reminder_sends as s(user_id,day,slot,reminder_id)
        values($1,timezone('UTC',now())::date,$2,$3) on conflict(user_id,day,slot) do update
        set reminder_id=s.reminder_id where s.reminder_id=excluded.reminder_id`,
        [r.user_id, slot, r.id],
      );
      if (rowCount) return true;
    }
    return false;
  }

  private async send(
    channel: MessagingChannel,
    r: Reminder,
    recipient: string,
    title: string,
  ): Promise<DeliveryOutcome> {
    try {
      const receipt = await channel.sendScheduledReminder!(
        recipient,
        title,
        r.opportunity_id,
      );
      return { state: "sent", receipt };
    } catch (error) {
      if (
        error instanceof ChatSendRejected &&
        error.status === 429 &&
        r.attempts < 4
      ) {
        const seconds = Math.max(60, Math.min(error.retryAfter ?? 60, 3600));
        return {
          state: "pending",
          next: new Date(Date.now() + seconds * 1000).toISOString(),
        };
      }
      return {
        state:
          error instanceof ChatSendRejected && error.status < 500
            ? "failed"
            : "uncertain",
      };
    }
  }

  private async destination(
    client: PoolClient,
    phone: string,
    r: Reminder,
  ): Promise<{ recipient: string } | DeliveryOutcome> {
    const { rows } = await client.query<{
      recipient: string;
      quiet_hours: QuietHours;
      timezone: string | null;
    }>(
      `select coalesce(alias.scoped_sender,a.sender) as recipient, p.quiet_hours,
           coalesce((select timezone from profiles where user_id::text in (a.auth_id,a.user_id::text)
             order by (user_id::text=a.auth_id) desc limit 1), $5::text) as timezone
         from edutu_whatsapp_accounts a left join edutu_whatsapp_sender_aliases alias on
           alias.phone_id=a.phone_id and alias.legacy_sender=a.sender
         left join notification_preferences p on p.user_id=a.user_id where a.phone_id=$1 and a.binding_id=$2
         and a.user_id=$3 and coalesce(p.deadline_reminders,true)
         and coalesce(a.reminders_stopped_at,'-infinity') < $4 for update of a`,
      [phone, r.binding_id, r.user_id, r.confirmed_at, r.timezone],
    );
    const owner = rows[0];
    if (!owner || Date.now() - r.due_at.getTime() > 86400_000)
      return { state: "cancelled" };
    const deferred = deferForQuietHours(owner.quiet_hours, owner.timezone);
    return deferred
      ? { state: "pending", next: deferred }
      : { recipient: owner.recipient };
  }

  private async deliver(channel: MessagingChannel, r: Reminder) {
    // Directory lookups may use the same pool. Finish the lookup before taking a client.
    const listing = await this.opportunities
      .findOne(r.opportunity_id)
      .catch(() => undefined);
    const client = await pool.connect();
    try {
      // Each query here commits independently. A crash after provider acceptance
      // must leave the learner's daily delivery slot reserved.
      let target = await this.destination(client, channel.key, r);
      let title = "";
      if ("recipient" in target) {
        if (listing === undefined) {
          target = {
            state: "pending",
            next: new Date(Date.now() + 5 * 60_000).toISOString(),
          };
        } else if (
          !openOpportunity(listing) ||
          this.afterDeadline(listing, new Date(), r.timezone)
        ) {
          target = { state: "cancelled" };
        } else if (!(await this.reserveDelivery(client, r))) {
          target = {
            state: "pending",
            next: DateTime.utc().plus({ days: 1 }).startOf("day").toISO(),
          };
        } else {
          title = this.title(listing.title);
        }
      }

      await client.query("begin");
      // Recheck STOP, unlink and quiet hours under the account lock at the send boundary.
      if ("recipient" in target)
        target = await this.destination(client, channel.key, r);
      const outcome =
        "recipient" in target
          ? await this.send(channel, r, target.recipient, title)
          : target;
      await client.query(
        `update edutu_chat_reminders set state=$2,provider_id=$3,next_attempt_at=coalesce($4,next_attempt_at),
        updated_at=now() where id=$1 and state='sending'`,
        [r.id, outcome.state, outcome.receipt ?? null, outcome.next ?? null],
      );
      await client.query("commit");
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      client.release();
    }
  }
}
