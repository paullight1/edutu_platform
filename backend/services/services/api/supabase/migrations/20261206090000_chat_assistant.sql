-- Extends the shared inbox installed by 20261109150000_edutu_whatsapp.
alter table public.edutu_whatsapp_accounts add column linked_at timestamptz, add column focused_opportunity uuid,
  add column choice_kind text check(choice_kind in ('reminder','autoapply')),
  add column choice_time varchar(80), add column choice_expires_at timestamptz;
update public.edutu_whatsapp_accounts set linked_at=date_trunc('second',now()) where binding_id is not null;
alter table public.edutu_whatsapp_accounts drop constraint edutu_whatsapp_accounts_action_kind_check,
  add constraint edutu_whatsapp_accounts_action_kind_check check (action_kind in
    ('cv','submitted','event','join','leave','post','enroll','listing','autoapply','reminder','call','fit'));

alter table public.edutu_whatsapp_inbox drop constraint edutu_whatsapp_inbox_state_check,
  add constraint edutu_whatsapp_inbox_state_check check(state in
    ('queued','processing','ready','sending','sent','failed','uncertain','handled'));
create index edutu_chat_expired_proofs on public.edutu_whatsapp_accounts(phone_id,action_expires_at) where action_expires_at is not null;
create index edutu_chat_link_owner on public.edutu_whatsapp_accounts(user_id) where user_id is not null;
create index edutu_chat_pending_owner on public.edutu_whatsapp_accounts(pending_user_id) where pending_user_id is not null;

create table public.edutu_chat_ingress (
  phone_id text not null, sender text not null, minute timestamptz not null,
  used integer not null, admitted integer not null, primary key(phone_id,sender)
);
alter table public.edutu_chat_ingress enable row level security;
revoke all on public.edutu_chat_ingress from public, anon, authenticated;

create table public.edutu_chat_usage (
  user_id uuid not null, day date not null, minute timestamptz not null,
  day_count integer not null, minute_count integer not null,
  primary key (user_id, day)
);
create index edutu_chat_usage_retention on public.edutu_chat_usage(day);

create table public.edutu_chat_reminders (
  id uuid primary key default gen_random_uuid(), binding_id uuid not null, user_id uuid not null,
  phone_id text not null, opportunity_id uuid not null, title text not null,
  confirmed_at timestamptz not null, due_at timestamptz not null, timezone text not null, next_attempt_at timestamptz not null,
  state text not null default 'pending' check (state in ('pending','sending','sent','failed','uncertain','cancelled')),
  attempts int not null default 0, updated_at timestamptz not null default now(), provider_id text
);
create unique index edutu_chat_reminders_duplicate on public.edutu_chat_reminders(binding_id, opportunity_id, due_at)
  where state in ('pending','sending');
create index edutu_chat_reminders_due on public.edutu_chat_reminders(phone_id, next_attempt_at) where state='pending';
create index edutu_chat_reminders_owner on public.edutu_chat_reminders(user_id, due_at);

-- Delivery slots survive unlink/relink. A known provider rejection may retry the
-- same reminder; switching channels or unlinking cannot buy extra template sends.
create table public.edutu_chat_reminder_sends (
  user_id uuid not null, day date not null, slot smallint not null check (slot between 1 and 3),
  reminder_id uuid not null, primary key(user_id,day,slot)
);
alter table public.edutu_chat_reminder_sends enable row level security;
revoke all on public.edutu_chat_reminder_sends from public, anon, authenticated;

-- Webhook signaling reaches any replica. The dialing replica owns the media until expiry.
create table public.edutu_chat_calls (
  id uuid primary key default gen_random_uuid(), user_id uuid not null, binding_id uuid not null,
  phone_id text not null, provider_id text, kind text not null check (kind in ('call','permission')), ended boolean not null default false,
  created_at timestamptz not null default now(), expires_at timestamptz not null,
  unique (phone_id, provider_id)
);
create index edutu_chat_calls_owner on public.edutu_chat_calls(user_id, created_at);
create index edutu_chat_calls_expiry on public.edutu_chat_calls(expires_at) where not ended;

create table public.edutu_chat_call_signals (
  phone_id text not null, provider_id text not null, answer_sdp text,
  accepted boolean not null, ended boolean not null,
  updated_at timestamptz not null default now(), primary key(phone_id,provider_id),
  check (octet_length(answer_sdp) <= 65536)
);
alter table public.edutu_chat_call_signals enable row level security;
alter table public.edutu_chat_usage enable row level security;
alter table public.edutu_chat_reminders enable row level security;
alter table public.edutu_chat_calls enable row level security;
revoke all on public.edutu_chat_reminders, public.edutu_chat_usage, public.edutu_chat_calls, public.edutu_chat_call_signals from public, anon, authenticated;

create function public.edutu_clear_chat_actions() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if old.binding_id is null then return null; end if;
  if tg_op='DELETE' or new.binding_id is distinct from old.binding_id then
    delete from public.edutu_chat_reminders where binding_id=old.binding_id;
    update public.edutu_chat_calls set expires_at=now() where binding_id=old.binding_id and not ended;
  elsif new.reminders_stopped_at is distinct from old.reminders_stopped_at then
    update public.edutu_chat_reminders set state='cancelled', updated_at=now()
      where binding_id=old.binding_id and state='pending' and confirmed_at<=new.reminders_stopped_at;
  end if;
  return null;
end $$;
revoke all on function public.edutu_clear_chat_actions() from public, anon, authenticated;
create trigger edutu_clear_chat_actions after update of binding_id, reminders_stopped_at or delete
  on public.edutu_whatsapp_accounts for each row execute function public.edutu_clear_chat_actions();
