-- The November pilot was applied from the platform root before API migrations
-- were consolidated here. Fresh installations need the same inbox and triggers.
do $bootstrap$
begin
  if to_regclass('public.edutu_whatsapp_accounts') is not null then return; end if;
create table public.edutu_whatsapp_accounts (
  phone_id text not null,
  sender text not null,
  link_token_hash text unique,
  proof_hash text unique,
  link_expires_at timestamptz,
  pending_user_id uuid,
  pending_auth_id text,
  user_id uuid,
  auth_id text,
  binding_id uuid,
  thread_id uuid,
  upload_id uuid,
  cv_consent boolean not null default false,
  voice_consent boolean not null default false,
  reminders_opted_in_at timestamptz,
  reminders_stopped_at timestamptz,
  recent_opportunities uuid[] not null default '{}',
  recent_expires_at timestamptz,
  action_kind text check (action_kind in ('cv', 'submitted', 'event', 'join', 'leave', 'post', 'enroll', 'listing')),
  action_target_id uuid,
  action_proof_hash text,
  action_expires_at timestamptz,
  action_text text check (char_length(action_text) <= 2000),
  primary key (phone_id, sender),
  unique (phone_id, user_id)
);

create table public.edutu_whatsapp_inbox (
  phone_id text not null,
  message_id text not null,
  sender text,
  message_at timestamptz not null,
  received_at timestamptz not null default now(),
  payload jsonb,
  received_binding_id uuid,
  reply jsonb,
  binding_id uuid,
  provider_reply_id text,
  outcome text check (outcome in ('match', 'linked', 'cv', 'saved', 'tracked', 'support')),
  attempts int not null default 0,
  retry_after timestamptz,
  state text not null default 'queued'
    check (state in ('queued', 'processing', 'ready', 'sending', 'sent', 'failed', 'uncertain')),
  primary key (phone_id, message_id)
);

create table public.edutu_whatsapp_sender_aliases (
  phone_id text not null,
  scoped_sender text not null,
  legacy_sender text not null,
  primary key (phone_id, scoped_sender),
  unique (phone_id, legacy_sender),
  foreign key (phone_id, legacy_sender)
    references public.edutu_whatsapp_accounts (phone_id, sender) on delete cascade
);

create index edutu_whatsapp_inbox_active
  on public.edutu_whatsapp_inbox (phone_id, message_at, received_at, message_id)
  where state in ('queued', 'ready', 'processing', 'sending');

create index edutu_whatsapp_inbox_sender_rate
  on public.edutu_whatsapp_inbox (phone_id, sender, received_at);

create table public.edutu_whatsapp_reminder_receipts (
  phone_id text not null,
  binding_id uuid not null,
  reminder_date date not null,
  send_date date not null,
  attempted_at timestamptz not null default now(),
  state text not null default 'claimed'
    check (state in ('claimed', 'sent', 'failed', 'uncertain', 'skipped')),
  provider_reply_id text,
  primary key (phone_id, binding_id, reminder_date),
  unique (phone_id, binding_id, send_date)
);

create table public.edutu_whatsapp_delivery_statuses (
  phone_id text not null,
  provider_reply_id text not null,
  status text not null check (status in ('sent', 'delivered', 'read', 'failed')),
  occurred_at timestamptz not null,
  primary key (phone_id, provider_reply_id, status)
);
create index edutu_whatsapp_delivery_statuses_retention
  on public.edutu_whatsapp_delivery_statuses (phone_id, occurred_at);

alter table public.edutu_whatsapp_accounts enable row level security;
alter table public.edutu_whatsapp_inbox enable row level security;
alter table public.edutu_whatsapp_sender_aliases enable row level security;
alter table public.edutu_whatsapp_reminder_receipts enable row level security;
alter table public.edutu_whatsapp_delivery_statuses enable row level security;
revoke all on public.edutu_whatsapp_accounts, public.edutu_whatsapp_inbox,
  public.edutu_whatsapp_sender_aliases, public.edutu_whatsapp_reminder_receipts,
  public.edutu_whatsapp_delivery_statuses from public, anon, authenticated;

create function public.edutu_revoke_whatsapp_on_profile_deletion()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if TG_OP = 'UPDATE' and
     (new.settings #>> '{security,deletionRequested}') is distinct from 'true' then
    return new;
  end if;

  delete from public.edutu_whatsapp_accounts
  where auth_id = old.user_id::text or user_id::text = old.user_id::text
     or pending_auth_id = old.user_id::text or pending_user_id::text = old.user_id::text;

  return null;
end;
$$;

revoke all on function public.edutu_revoke_whatsapp_on_profile_deletion() from public, anon, authenticated;

create trigger edutu_revoke_whatsapp_on_profile_deletion
after update of settings or delete on public.profiles
for each row execute function public.edutu_revoke_whatsapp_on_profile_deletion();
end;
$bootstrap$;
