import { Injectable } from "@nestjs/common";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { pool } from "../db";
import type {
  InboundMessage,
  WhatsAppDeliveryStatus,
  WhatsAppReply,
} from "./whatsapp-meta";

export type Binding = {
  user_id: string;
  auth_id: string;
  binding_id: string;
  thread_id: string | null;
  upload_id: string | null;
  cv_consent: boolean;
  voice_consent?: boolean;
  reminders_opted_in_at?: Date | null;
};

type ConfirmedAction =
  | "cv"
  | "submitted"
  | "event"
  | "join"
  | "leave"
  | "post"
  | "enroll"
  | "listing";

export type InboxRow = {
  message_id: string;
  sender: string;
  message_at: Date;
  payload: InboundMessage | null;
  reply: WhatsAppReply | null;
  binding_id: string | null;
  received_binding_id: string | null;
  state: "queued" | "ready";
};

function hash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

@Injectable()
export class WhatsAppStore {
  async recordDeliveryStatuses(
    phone: string,
    statuses: WhatsAppDeliveryStatus[],
  ) {
    if (!statuses.length) return;
    await pool.query(
      `insert into edutu_whatsapp_delivery_statuses (phone_id, provider_reply_id, status, occurred_at)
       select $1, s.id, s.status, to_timestamp(s.at / 1000.0)
       from jsonb_to_recordset($2::jsonb) as s(id text, status text, at bigint)
       on conflict (phone_id, provider_reply_id, status) do nothing`,
      [phone, JSON.stringify(statuses)],
    );
  }

  async enqueue(phone: string, messages: InboundMessage[]) {
    if (!messages.length) return;
    const batch = JSON.stringify(
      messages.map(({ legacySender, ...message }) => ({
        id: message.id,
        sender: message.sender,
        legacy_sender: legacySender,
        at: message.at,
        payload: message,
      })),
    );
    const hasPairs = messages.some((message) => message.legacySender);
    const client = hasPairs ? await pool.connect() : null;
    try {
      if (client) {
        await client.query("begin");
        // A fresh signed message containing both IDs is the only source of a pairing.
        await client.query(
          `with pairs as (
             select distinct m.sender, m.legacy_sender
             from jsonb_to_recordset($2::jsonb) as m(id text, sender text, legacy_sender text, at bigint)
             where m.legacy_sender is not null
             and to_timestamp(m.at / 1000.0) between now() - interval '24 hours' and now() + interval '5 minutes'
             and not exists (
               select 1 from edutu_whatsapp_inbox i where i.phone_id=$1 and i.message_id=m.id
             )
           ), unambiguous as (
             select sender, legacy_sender,
               count(*) over (partition by sender) as scoped_count,
               count(*) over (partition by legacy_sender) as legacy_count
             from pairs
           )
           insert into edutu_whatsapp_sender_aliases (phone_id, scoped_sender, legacy_sender)
           select $1, p.sender, p.legacy_sender
           from unambiguous p join edutu_whatsapp_accounts a on a.phone_id=$1 and a.sender=p.legacy_sender
           where p.scoped_count=1 and p.legacy_count=1
           and (a.binding_id is not null or a.link_expires_at>now())
           and not exists (
             select 1 from edutu_whatsapp_accounts b where b.phone_id=$1 and b.sender=p.sender
           )
           and not exists (
             select 1 from edutu_whatsapp_inbox i where i.phone_id=$1 and i.sender=p.sender
             and i.state in ('queued', 'processing', 'ready', 'sending')
           )
           order by p.sender
           on conflict do nothing`,
          [phone, batch],
        );
      }
      await (client ?? pool).query(
        `with resolved as (
           select m.id, coalesce(alias.legacy_sender, m.sender) as sender, m.at, m.payload
           from jsonb_to_recordset($2::jsonb) as m(id text, sender text, at bigint, payload jsonb)
           left join edutu_whatsapp_sender_aliases alias on alias.phone_id=$1 and alias.scoped_sender=m.sender
           where not exists (
             select 1 from edutu_whatsapp_sender_aliases claimed
             where claimed.phone_id=$1 and claimed.legacy_sender=m.sender
           )
         ), inserted as (
           insert into edutu_whatsapp_inbox (phone_id, message_id, sender, message_at, payload, received_binding_id)
           select $1, m.id, m.sender, to_timestamp(m.at / 1000.0),
             jsonb_set(m.payload, '{sender}', to_jsonb(m.sender)), a.binding_id
           from resolved m
           left join edutu_whatsapp_accounts a on a.phone_id=$1 and a.sender=m.sender
           on conflict (phone_id, message_id) do nothing
           returning sender, message_at, payload, received_binding_id
         ), stops as (
           select sender, received_binding_id, max(message_at) as stopped_at from inserted
           where lower(payload->>'text') in ('stop', 'reminders off')
           group by sender, received_binding_id
         )
         update edutu_whatsapp_accounts a set
           reminders_stopped_at=greatest(a.reminders_stopped_at, stops.stopped_at),
           reminders_opted_in_at=case when a.reminders_opted_in_at <= stops.stopped_at
             then null else a.reminders_opted_in_at end
         from stops where a.phone_id=$1 and a.sender=stops.sender and a.binding_id=stops.received_binding_id`,
        [phone, batch],
      );
      if (client) await client.query("commit");
    } catch (error) {
      if (client) await client.query("rollback");
      throw error;
    } finally {
      client?.release();
    }
  }

  async isLinked(phoneId: string, userId: string): Promise<boolean> {
    const result = await pool.query<{ linked: boolean }>(
      "select exists(select 1 from edutu_whatsapp_accounts where phone_id=$1 and user_id=$2::uuid) as linked",
      [phoneId, userId],
    );
    return result.rows[0].linked;
  }

  async binding(phone: string, sender: string) {
    const { rows } = await pool.query<Binding>(
      `select user_id, auth_id, binding_id, thread_id, upload_id, cv_consent, voice_consent, reminders_opted_in_at
       from edutu_whatsapp_accounts where phone_id=$1 and sender=$2 and user_id is not null`,
      [phone, sender],
    );
    return rows[0] ?? null;
  }

  async startLink(phone: string, sender: string) {
    const token = randomBytes(32).toString("hex");
    const { rowCount } = await pool.query(
      `insert into edutu_whatsapp_accounts (phone_id, sender, link_token_hash, link_expires_at)
       values ($1, $2, $3, now() + interval '10 minutes')
       on conflict (phone_id, sender) do update set
         link_token_hash=excluded.link_token_hash, link_expires_at=excluded.link_expires_at,
         proof_hash=null, pending_user_id=null, pending_auth_id=null
       where edutu_whatsapp_accounts.user_id is null`,
      [phone, sender, hash(token)],
    );
    return rowCount ? token : null;
  }

  async claim(phone: string, token: string, userId: string, authId: string) {
    const proof = randomBytes(12).toString("hex");
    const { rowCount } = await pool.query(
      `update edutu_whatsapp_accounts as a
       set pending_user_id=$3, pending_auth_id=$4, proof_hash=$5, link_token_hash=null
       where phone_id=$1 and link_token_hash=$2 and link_expires_at>now() and user_id is null
       and not exists (
         select 1 from edutu_whatsapp_accounts b where b.phone_id=a.phone_id and b.user_id=$3
       ) and not exists (
         select 1 from profiles p where p.user_id::text in ($3::uuid::text, $4)
         and p.settings #>> '{security,deletionRequested}' = 'true'
       )`,
      [phone, hash(token), userId, authId, hash(proof)],
    );
    return rowCount ? proof : null;
  }

  async confirm(phone: string, sender: string, proof: string) {
    try {
      const { rows } = await pool.query<{ binding_id: string }>(
        `update edutu_whatsapp_accounts as a set
         user_id=pending_user_id, auth_id=pending_auth_id, binding_id=$4,
         pending_user_id=null, pending_auth_id=null, proof_hash=null, link_expires_at=null
         where phone_id=$1 and sender=$2 and proof_hash=$3 and pending_user_id is not null
         and link_expires_at>now() and user_id is null
         and not exists (
           select 1 from profiles p where p.user_id::text in (a.pending_user_id::text, a.pending_auth_id)
           and p.settings #>> '{security,deletionRequested}' = 'true'
         ) returning binding_id`,
        [phone, sender, hash(proof), randomUUID()],
      );
      return rows[0]?.binding_id ?? null;
    } catch (error) {
      if ((error as { code?: string }).code === "23505") return null;
      throw error;
    }
  }

  async unlink(phone: string, owner: { userId: string } | { sender: string }) {
    const predicate =
      "userId" in owner
        ? "(user_id=$2::uuid or pending_user_id=$2::uuid)"
        : "sender=$2";
    await pool.query(
      `update edutu_whatsapp_accounts set
         user_id=null, auth_id=null, binding_id=null, thread_id=null, upload_id=null, cv_consent=false, voice_consent=false,
         reminders_opted_in_at=null, reminders_stopped_at=null,
         link_token_hash=null, proof_hash=null, link_expires_at=null, pending_user_id=null, pending_auth_id=null,
         recent_opportunities='{}', recent_expires_at=null, action_kind=null, action_target_id=null,
         action_proof_hash=null, action_expires_at=null, action_text=null
       where phone_id=$1 and ${predicate}`,
      [phone, "userId" in owner ? owner.userId : owner.sender],
    );
  }

  async setContext(
    bindingId: string,
    input: { threadId?: string; uploadId?: string; consent?: boolean },
  ) {
    await pool.query(
      `update edutu_whatsapp_accounts set
         thread_id=coalesce($2, thread_id), upload_id=coalesce($3, upload_id),
         cv_consent=coalesce($4, cv_consent),
         action_proof_hash=case when $3::uuid is not null and action_kind='cv' then null else action_proof_hash end
       where binding_id=$1`,
      [
        bindingId,
        input.threadId ?? null,
        input.uploadId ?? null,
        input.consent ?? null,
      ],
    );
  }

  async setVoiceConsent(bindingId: string, consent: boolean) {
    const { rowCount } = await pool.query(
      "update edutu_whatsapp_accounts set voice_consent=$2 where binding_id=$1",
      [bindingId, consent],
    );
    return Boolean(rowCount);
  }

  async optInReminders(bindingId: string, messageAt: number) {
    const { rowCount } = await pool.query(
      `update edutu_whatsapp_accounts set reminders_opted_in_at=coalesce(reminders_opted_in_at,to_timestamp($2 / 1000.0))
       where binding_id=$1 and (reminders_stopped_at is null or reminders_stopped_at < to_timestamp($2 / 1000.0))
       and (reminders_opted_in_at is null or reminders_opted_in_at <= to_timestamp($2 / 1000.0))`,
      [bindingId, messageAt],
    );
    return Boolean(rowCount);
  }

  async rememberOpportunities(phone: string, sender: string, ids: string[]) {
    await pool.query(
      `insert into edutu_whatsapp_accounts (phone_id, sender, recent_opportunities, recent_expires_at)
       values ($1, $2, $3, now() + interval '24 hours')
       on conflict (phone_id, sender) do update set
         recent_opportunities=excluded.recent_opportunities, recent_expires_at=excluded.recent_expires_at`,
      [phone, sender, ids],
    );
  }

  async recentOpportunity(phone: string, sender: string, index: number) {
    const { rows } = await pool.query<{ id: string | null }>(
      `select recent_opportunities[$3::int] as id from edutu_whatsapp_accounts
       where phone_id=$1 and sender=$2 and recent_expires_at>now()`,
      [phone, sender, index],
    );
    return rows[0]?.id ?? null;
  }

  async requestAction(
    bindingId: string,
    kind: ConfirmedAction,
    targetId: string,
    actionText?: string,
  ) {
    const proof = randomBytes(6).toString("hex");
    const { rowCount } = await pool.query(
      `update edutu_whatsapp_accounts set action_target_id=$2, action_proof_hash=$3,
       action_kind=$4, action_text=$5, action_expires_at=now() + interval '10 minutes'
       where binding_id=$1 and ($4<>'cv' or upload_id is not null)`,
      [bindingId, targetId, hash(proof), kind, actionText ?? null],
    );
    return rowCount ? proof : null;
  }

  async consumeAction(bindingId: string, kind: ConfirmedAction, proof: string) {
    const { rows } = await pool.query<{
      action_target_id: string;
      upload_id: string | null;
      action_text: string | null;
    }>(
      `with pending as (
         select phone_id, sender, action_target_id, upload_id, action_text
         from edutu_whatsapp_accounts where binding_id=$1 and action_proof_hash=$2
         and action_expires_at>now() and action_kind=$3 for update
       )
       update edutu_whatsapp_accounts as account set action_proof_hash=null,
         action_expires_at=null, action_text=null, action_kind=null, action_target_id=null
       from pending where account.phone_id=pending.phone_id and account.sender=pending.sender
       returning pending.action_target_id, pending.upload_id, pending.action_text`,
      [bindingId, hash(proof), kind],
    );
    return rows[0] ?? null;
  }

  async overRate(phone: string, job: InboxRow) {
    const { rows } = await pool.query<{ total: number }>(
      `select count(*)::int as total from edutu_whatsapp_inbox as i
       join edutu_whatsapp_inbox as j on j.phone_id=i.phone_id and j.sender=i.sender
       where j.phone_id=$1 and j.message_id=$2
       and i.received_at between j.received_at - interval '1 minute' and j.received_at
       and (i.received_at, i.message_id) <= (j.received_at, j.message_id)`,
      [phone, job.message_id],
    );
    return rows[0].total > 10;
  }

  async hasNewerTurn(client: PoolClient, phone: string, job: InboxRow) {
    const { rowCount } = await client.query(
      `select 1 from edutu_whatsapp_inbox where phone_id=$1 and sender=$2
       and message_at>$3 and state in ('ready','sending','sent','uncertain') limit 1`,
      [phone, job.sender, job.message_at],
    );
    return Boolean(rowCount);
  }

  async withWorker(phone: string, run: (client: PoolClient) => Promise<void>) {
    const client = await pool.connect();
    let locked = false;
    try {
      const result = await client.query<{ locked: boolean }>(
        "select pg_try_advisory_lock(hashtextextended($1, 0)) as locked",
        ["edutu-whatsapp:" + phone],
      );
      locked = result.rows[0].locked;
      if (!locked) return;
      await client.query(
        `update edutu_whatsapp_accounts set action_text=null, action_proof_hash=null,
          action_expires_at=null, action_kind=null, action_target_id=null
         where phone_id=$1 and action_expires_at<=now()`,
        [phone],
      );
      await client.query(
        `update edutu_whatsapp_inbox set state='uncertain', payload=null, reply=null
         where phone_id=$1 and state in ('processing', 'sending')`,
        [phone],
      );
      await client.query(
        `delete from edutu_whatsapp_accounts
         where phone_id=$1 and user_id is null
           and greatest(link_expires_at, recent_expires_at, '-infinity') < now()`,
        [phone],
      );
      await client.query(
        `delete from edutu_whatsapp_inbox where phone_id=$1 and received_at<now()-interval '30 days'`,
        [phone],
      );
      await client.query(
        `delete from edutu_whatsapp_delivery_statuses where phone_id=$1 and occurred_at<now()-interval '30 days'`,
        [phone],
      );
      await run(client);
    } finally {
      try {
        if (locked)
          await client.query(
            "select pg_advisory_unlock(hashtextextended($1, 0))",
            ["edutu-whatsapp:" + phone],
          );
        client.release();
      } catch {
        client.release(true);
      }
    }
  }

  async next(client: PoolClient, phone: string) {
    const { rows } = await client.query<InboxRow>(
      `select message_id, sender, message_at, payload, reply, binding_id, received_binding_id, state
       from edutu_whatsapp_inbox i where i.phone_id=$1 and i.state in ('queued', 'ready')
       and coalesce(i.retry_after, '-infinity') <= now()
       and not exists (
         select 1 from edutu_whatsapp_inbox j where j.phone_id=i.phone_id and j.sender=i.sender
         and j.state='ready' and j.retry_after>now()
         and (j.message_at,j.received_at,j.message_id)<(i.message_at,i.received_at,i.message_id)
       )
       order by message_at, received_at, message_id limit 1`,
      [phone],
    );
    return rows[0] ?? null;
  }

  async retryRejectedSend(
    client: PoolClient,
    phone: string,
    id: string,
    reply: WhatsAppReply,
    bindingId: string | null,
  ) {
    const { rowCount } = await client.query(
      `update edutu_whatsapp_inbox set state='ready', reply=$3, binding_id=$4,
        attempts=attempts+1, retry_after=now()+interval '30 seconds'
       where phone_id=$1 and message_id=$2 and attempts<2`,
      [phone, id, reply, bindingId],
    );
    return Boolean(rowCount);
  }

  async update(
    client: PoolClient,
    phone: string,
    id: string,
    state: string,
    data?: {
      reply?: WhatsAppReply;
      bindingId?: string | null;
      providerId?: string;
    },
  ) {
    await client.query(
      `update edutu_whatsapp_inbox set state=$3, reply=$4, binding_id=$5, provider_reply_id=$6,
        outcome=coalesce($7, outcome),
        payload=case when $3='processing' then payload else null end,
        sender=case when $3='sent' and received_at < now()-interval '1 minute' then null else sender end
       where phone_id=$1 and message_id=$2`,
      [
        phone,
        id,
        state,
        data?.reply ?? null,
        data?.bindingId ?? null,
        data?.providerId ?? null,
        data?.reply?.outcome ?? null,
      ],
    );
  }

  async deliveryRecipient(client: PoolClient, phone: string, sender: string) {
    const { rows } = await client.query<{ scoped_sender: string }>(
      `select scoped_sender from edutu_whatsapp_sender_aliases where phone_id=$1 and legacy_sender=$2`,
      [phone, sender],
    );
    return rows[0]?.scoped_sender ?? sender;
  }

  async whileLinked<T>(
    client: PoolClient,
    phone: string,
    sender: string,
    bindingId: string,
    send: (recipient: string) => Promise<T>,
    expectedReminderConsentAt?: Date,
  ) {
    await client.query("begin");
    try {
      const { rows } = await client.query<{ recipient: string }>(
        `select coalesce(alias.scoped_sender, a.sender) as recipient
         from edutu_whatsapp_accounts a
         left join edutu_whatsapp_sender_aliases alias on alias.phone_id=a.phone_id and alias.legacy_sender=a.sender
         where a.phone_id=$1 and a.sender=$2 and a.binding_id=$3
         and ($4::timestamptz is null or (a.reminders_opted_in_at=$4 and not exists (
           select 1 from notification_preferences p where p.user_id=a.user_id and not p.deadline_reminders
         ))) for update of a`,
        [phone, sender, bindingId, expectedReminderConsentAt ?? null],
      );
      const result = rows[0] ? await send(rows[0].recipient) : null;
      await client.query("commit");
      return result;
    } catch (error) {
      await client.query("rollback");
      throw error;
    }
  }
}
