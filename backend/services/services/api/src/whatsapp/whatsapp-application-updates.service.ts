import { Injectable, Logger } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { pool } from "../db";
import { deferForQuietHours, type QuietHours } from "../common/quiet-hours";
import {
  ChatSendRejected,
  type MessagingChannel,
} from "../messaging/messaging-channel";
import { WhatsAppConfig } from "./whatsapp-config";
import { WhatsAppStore } from "./whatsapp-store";

type Job = { id: string; sender: string; binding_id: string; attempts: number };
type Context = {
  application_id: string;
  title: string;
  status: string;
  quiet_hours: QuietHours;
  timezone: string | null;
  capped: boolean;
};
const queue = "private.whatsapp_application_updates";

@Injectable()
export class WhatsAppApplicationUpdates {
  private readonly logger = new Logger(WhatsAppApplicationUpdates.name);
  private running = false;

  constructor(
    private readonly config: WhatsAppConfig,
    private readonly store: WhatsAppStore,
  ) {}

  @Cron("35 * * * * *")
  async drain() {
    const channel = this.config.get();
    if (this.running || !channel?.sendApplicationUpdate) return;
    this.running = true;
    try {
      await pool.query(
        `update ${queue} set state='uncertain' where state='sending' and attempted_at < now()-interval '10 minutes'`,
      );
      await pool.query(
        `delete from ${queue} where created_at < now()-interval '30 days'`,
      );
      const { rows } = await pool.query<Job>(
        `with candidates as (
           select distinct on (q.binding_id) q.id,a.sender,q.binding_id
           from ${queue} q join public.edutu_whatsapp_accounts a on a.binding_id=q.binding_id
             and a.phone_id=q.phone_id and a.updates_since=q.consent_at and a.user_id=q.user_id
           where q.phone_id=$1 and q.state='pending' and q.due_at<=now() and q.created_at>now()-interval '1 day'
             and not exists(select from ${queue} earlier where earlier.binding_id=q.binding_id and earlier.id<q.id
               and earlier.state in ('sending','pending') and earlier.created_at>now()-interval '1 day')
           order by q.binding_id,q.id
         ), batch as (select * from candidates order by id limit 20)
         update ${queue} q set state='sending',attempted_at=now(),attempts=q.attempts+1 from batch
         where q.id=batch.id and q.state='pending' returning q.id,q.binding_id,batch.sender,q.attempts`,
        [channel.key],
      );
      for (const job of rows)
        await this.deliver(channel, channel.sendApplicationUpdate, job);
    } catch {
      this.logger.warn("WhatsApp application update worker failed");
    } finally {
      this.running = false;
    }
  }

  private async deliver(
    channel: MessagingChannel,
    send: NonNullable<MessagingChannel["sendApplicationUpdate"]>,
    job: Job,
  ) {
    const client = await pool.connect();
    try {
      const result = await this.store.whileLinked(
        client,
        channel.key,
        job.sender,
        job.binding_id,
        async (recipient) => {
          const { rows } = await client.query<Context>(
            `select q.application_id,o.title,q.status,p.quiet_hours,
            (select timezone from public.profiles where user_id::text in (a.auth_id,a.user_id::text)
             order by (user_id::text=a.auth_id) desc limit 1) as timezone,
            (select count(*)>=6 from ${queue} s where s.user_id=q.user_id and s.id<>q.id
              and s.state in ('sent','sending','uncertain') and s.attempted_at>now()-interval '1 day') as capped
           from ${queue} q join public.edutu_whatsapp_accounts a on a.binding_id=q.binding_id
             and a.phone_id=q.phone_id and a.updates_since=q.consent_at and a.user_id=q.user_id
           join public.opportunity_applications app on app.id=q.application_id and app.user_id::text in(a.auth_id,a.user_id::text)
           join public.opportunities o on o.id=app.opportunity_id
           left join public.notification_preferences p on p.user_id=a.user_id
           where q.id=$1 and q.state='sending'`,
            [job.id],
          );
          const row = rows[0];
          if (!row) return null;
          const quiet = deferForQuietHours(row.quiet_hours, row.timezone);
          if (quiet || row.capped) {
            await client.query(
              `update ${queue} set state='pending',attempts=attempts-1,due_at=coalesce($2::timestamptz,now()+interval '1 hour') where id=$1`,
              [job.id, quiet ?? null],
            );
            return "handled";
          }
          const title =
            row.title.replace(/\s+/gu, " ").trim().slice(0, 140) ||
            "Your opportunity";
          const id = await send(
            recipient,
            title,
            row.status.replace(/_/g, " "),
            row.application_id,
          );
          await client.query(
            `update ${queue} set state='sent',provider_id=$2 where id=$1`,
            [job.id, id],
          );
          return "handled";
        },
      );
      if (!result)
        await client.query(`update ${queue} set state='skipped' where id=$1`, [
          job.id,
        ]);
    } catch (err) {
      const rejected = err instanceof ChatSendRejected;
      const retry = rejected && err.status === 429 && job.attempts < 3;
      await client.query(
        `update ${queue} set state=$2,due_at=now()+interval '10 minutes' where id=$1 and state='sending'`,
        [
          job.id,
          retry
            ? "pending"
            : rejected && err.status < 500
              ? "failed"
              : "uncertain",
        ],
      );
    } finally {
      client.release();
    }
  }
}
