import { Injectable } from "@nestjs/common";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { pool } from "../db";
import type { MessagingProvider } from "../messaging/messaging-channel";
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
  full_name?: string | null;
  timezone?: string | null;
  major?: string | null;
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
  | "listing"
  | "reminder"
  | "autoapply"
  | "call"
  | "fit";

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

function providerKeys(provider: MessagingProvider) {
  return provider === "telegram"
    ? "^telegram:[1-9][0-9]{0,15}$"
    : "^[0-9]{1,30}$";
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
         ), fresh as (
           select distinct on (r.id) r.*,
             coalesce(lower(r.payload->>'text') in ('stop','updates off','reminders off','voice off','unlink'),false) as privacy
           from resolved r where not exists (
             select 1 from edutu_whatsapp_inbox i where i.phone_id=$1 and i.message_id=r.id
           ) order by r.id,r.at
         ), ranked as (
           select f.*, row_number() over (partition by sender,privacy order by at,id) as seq from fresh f
         ), admitted as (
           insert into edutu_chat_ingress as q (phone_id,sender,minute,used,admitted)
             select $1,sender,date_trunc('minute',now()), least(24,count(*))::int,least(24,count(*))::int
             from fresh where not privacy group by sender order by sender
           on conflict(phone_id,sender) do update set minute=excluded.minute,
             admitted=case when q.minute=excluded.minute then least(24-q.used,excluded.used) else excluded.used end,
             used=case when q.minute=excluded.minute then least(24,q.used+excluded.used) else excluded.used end
           returning sender, admitted
         ), inserted as (
           insert into edutu_whatsapp_inbox (phone_id, message_id, sender, message_at, payload, received_binding_id)
           select $1, m.id, m.sender, to_timestamp(m.at / 1000.0),
             jsonb_set(m.payload, '{sender}', to_jsonb(m.sender)), a.binding_id
           from ranked m left join admitted q on q.sender=m.sender
           left join edutu_whatsapp_accounts a on a.phone_id=$1 and a.sender=m.sender
           where (m.privacy or m.seq<=q.admitted)
             and (a.binding_id is null or to_timestamp(m.at/1000.0)>=a.linked_at)
           on conflict (phone_id, message_id) do nothing
           returning sender, message_at, payload, received_binding_id
         ), stops as (
           select sender, received_binding_id, max(message_at) filter (where lower(payload->>'text') in ('stop','reminders off')) as stopped_at,
             max(message_at) filter (where lower(payload->>'text') in ('stop','updates off')) as updates_off from inserted
           where lower(payload->>'text') in ('stop', 'reminders off','updates off')
           group by sender, received_binding_id
         )
         update edutu_whatsapp_accounts a set
           updates_stopped_at=greatest(a.updates_stopped_at,stops.updates_off),
           updates_since=case when a.updates_since <= stops.updates_off then null else a.updates_since end,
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

  async linkStatus(
    provider: MessagingProvider,
    currentKey: string | null,
    userId: string,
  ) {
    const { rows } = await pool.query<{
      connected: boolean;
      can_disconnect: boolean;
    }>(
      `select coalesce(bool_or(phone_id=$2 and user_id=$3::uuid),false) as connected,
              count(*)>0 as can_disconnect
       from edutu_whatsapp_accounts where phone_id ~ $1 and
         (user_id=$3::uuid or (user_id is null and pending_user_id=$3::uuid and link_expires_at>now()))`,
      [providerKeys(provider), currentKey, userId],
    );
    return {
      connected: rows[0].connected,
      canDisconnect: rows[0].can_disconnect,
    };
  }

  async binding(phone: string, sender: string) {
    const { rows } = await pool.query<Binding>(
      `select a.user_id, a.auth_id, a.binding_id, a.thread_id, a.upload_id, a.cv_consent, a.voice_consent, a.reminders_opted_in_at,
         p.full_name, p.timezone, p.major
       from edutu_whatsapp_accounts a left join lateral (
         select full_name, timezone, major from profiles
         where user_id::text in (a.auth_id, a.user_id::text)
         order by (user_id::text=a.auth_id) desc limit 1
       ) p on true where a.phone_id=$1 and a.sender=$2 and a.user_id is not null`,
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
         user_id=pending_user_id, auth_id=pending_auth_id, binding_id=$4, linked_at=date_trunc('second',now()),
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
        ? "(user_id=$2::uuid or (user_id is null and pending_user_id=$2::uuid))"
        : "sender=$2";
    await this.clearLinks("phone_id=$1 and " + predicate, [
      phone,
      "userId" in owner ? owner.userId : owner.sender,
    ]);
  }

  async disconnectProvider(provider: MessagingProvider, userId: string) {
    await this.clearLinks(
      "phone_id ~ $1 and (user_id=$2::uuid or (user_id is null and pending_user_id=$2::uuid))",
      [providerKeys(provider), userId],
    );
  }

  private async clearLinks(predicate: string, params: string[]) {
    await pool.query(
      `update edutu_whatsapp_accounts set
         user_id=null, auth_id=null, binding_id=null, linked_at=null, thread_id=null, upload_id=null, cv_consent=false, voice_consent=false,
         reminders_opted_in_at=null, reminders_stopped_at=null,
         link_token_hash=null, proof_hash=null, link_expires_at=null, pending_user_id=null, pending_auth_id=null,
         recent_opportunities='{}', focused_opportunity=null, choice_kind=null, choice_time=null, choice_expires_at=null, recent_expires_at=null, action_kind=null, action_target_id=null,
         action_proof_hash=null, action_expires_at=null, action_text=null
       where ${predicate}`,
      params,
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
         focused_opportunity=null, choice_kind=null, choice_time=null, choice_expires_at=null, recent_opportunities=excluded.recent_opportunities, recent_expires_at=excluded.recent_expires_at`,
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

  async askWhich(
    bindingId: string,
    kind: "reminder" | "autoapply",
    when?: string,
  ) {
    const { rowCount } = await pool.query(
      `update edutu_whatsapp_accounts set choice_kind=$2, choice_time=$3,
      choice_expires_at=now()+interval '10 minutes' where binding_id=$1 and recent_expires_at>now()
      and cardinality(recent_opportunities)>1`,
      [bindingId, kind, when ?? null],
    );
    return !!rowCount;
  }

  async choose(bindingId: string, n: number) {
    const { rows } = await pool.query<{
      choice_kind: string;
      choice_time: string | null;
    }>(
      `with prior as (
      select binding_id,choice_kind,choice_time from edutu_whatsapp_accounts where binding_id=$1 and choice_kind is not null
      and choice_expires_at>now() and recent_expires_at>now() and recent_opportunities[$2] is not null for update)
      update edutu_whatsapp_accounts a set choice_kind=null,choice_time=null,choice_expires_at=null from prior
      where a.binding_id=prior.binding_id returning prior.choice_kind,prior.choice_time`,
      [bindingId, n],
    );
    const choice = rows[0];
    if (choice?.choice_kind === "reminder")
      return "REMIND " + n + " " + choice.choice_time;
    return choice?.choice_kind === "autoapply" ? "AUTO APPLY " + n : null;
  }

  async focusOpportunity(bindingId: string, id: string) {
    await pool.query(
      "update edutu_whatsapp_accounts set focused_opportunity=$2, choice_kind=null, choice_time=null, choice_expires_at=null where binding_id=$1 and $2=any(recent_opportunities)",
      [bindingId, id],
    );
  }

  async selectedOpportunity(
    bindingId: string,
    index?: number,
  ): Promise<string | null> {
    const { rows } = await pool.query<{ id: string | null }>(
      `select case when $2::int is not null then recent_opportunities[$2]
         else coalesce(focused_opportunity, case when cardinality(recent_opportunities)=1 then recent_opportunities[1] end) end as id
       from edutu_whatsapp_accounts where binding_id=$1 and recent_expires_at > now()`,
      [bindingId, index ?? null],
    );
    return rows[0]?.id ?? null;
  }

  // Transport fair use is account-wide. The paid feature meters run separately.
  async takeTurn(userId: string): Promise<"ok" | "minute" | "day" | "silent"> {
    const { rows } = await pool.query<{
      day_count: number;
      minute_count: number;
    }>(
      `insert into edutu_chat_usage as u (user_id, day, minute, day_count, minute_count)
       values ($1, timezone('UTC', now())::date, date_trunc('minute',now()), 1, 1)
       on conflict (user_id,day) do update set
         day_count=u.day_count+1, minute=excluded.minute,
         minute_count=case when u.minute=excluded.minute then u.minute_count+1 else 1 end
       where u.day_count<151 and (u.minute<>excluded.minute or u.minute_count<11)
       returning day_count, minute_count`,
      [userId],
    );
    if (!rows.length) return "silent";
    if (rows[0].day_count > 150) return "day";
    return rows[0].minute_count > 10 ? "minute" : "ok";
  }

  async requestAction(
    bindingId: string,
    kind: ConfirmedAction,
    targetId: string,
    actionText?: string,
  ) {
    const proof = randomBytes(6).toString("hex");
    const { rowCount } = await pool.query(
      `update edutu_whatsapp_accounts set choice_kind=null, choice_time=null, choice_expires_at=null, action_target_id=$2, action_proof_hash=$3,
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
      await client.query(
        "delete from edutu_chat_usage where day < timezone('UTC', now())::date - 2",
      );
      await client.query(
        "delete from edutu_chat_ingress where phone_id=$1 and minute<now()-interval '10 minutes'",
        [phone],
      );
      await client.query(
        `update edutu_whatsapp_accounts set action_kind=null,action_text=null,action_target_id=null,action_proof_hash=null,
        action_expires_at=null where phone_id=$1 and action_expires_at<now()`,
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
    retryAfterSeconds = 30,
  ) {
    const { rowCount } = await client.query(
      `update edutu_whatsapp_inbox set state='ready', reply=$3, binding_id=$4,
        attempts=attempts+1, retry_after=now()+$5::int * interval '1 second'
       where phone_id=$1 and message_id=$2 and attempts<2`,
      [
        phone,
        id,
        reply,
        bindingId,
        Math.min(86_400, Math.max(1, retryAfterSeconds)),
      ],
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
