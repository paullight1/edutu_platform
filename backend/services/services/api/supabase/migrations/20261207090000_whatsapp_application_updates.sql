-- Opt-in is specific to a verified chat binding. Re-linking requires new consent.
create schema if not exists private;

alter table public.edutu_whatsapp_accounts
  add column updates_since timestamptz,
  add column updates_stopped_at timestamptz;

create function private.reset_whatsapp_update_consent() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updates_since := null;
  new.updates_stopped_at := null;
  return new;
end;
$$;
create trigger reset_whatsapp_update_consent before update of binding_id on public.edutu_whatsapp_accounts
  for each row when (new.binding_id is distinct from old.binding_id)
  execute function private.reset_whatsapp_update_consent();

create table private.whatsapp_application_updates (
  id bigint generated always as identity primary key,
  binding_id uuid not null, user_id uuid not null, phone_id text not null,
  consent_at timestamptz not null, application_id uuid not null, status text not null,
  transition_tx bigint not null default txid_current(),
  created_at timestamptz not null default now(), due_at timestamptz not null default now(),
  state text not null default 'pending' check (state in ('pending','sending','sent','failed','uncertain','skipped')),
  attempts integer not null default 0, attempted_at timestamptz, provider_id text,
  unique(binding_id,application_id,status,transition_tx)
);
alter table private.whatsapp_application_updates enable row level security;
revoke all on private.whatsapp_application_updates from public, anon, authenticated;
create index whatsapp_updates_due on private.whatsapp_application_updates(phone_id,due_at,id) where state='pending';
create index whatsapp_updates_usage on private.whatsapp_application_updates(user_id,attempted_at);

create function private.queue_whatsapp_application_update() returns trigger
language plpgsql security definer set search_path = '' as $$
declare tracker uuid; owner_key text; next_status text;
begin
  if tg_table_schema='private' then
    tracker := new.application_id; owner_key := new.owner_id; next_status := new.state;
  else
    tracker := new.id; owner_key := new.user_id::text; next_status := new.status;
  end if;
  insert into private.whatsapp_application_updates(binding_id,user_id,phone_id,consent_at,application_id,status)
    select a.binding_id,a.user_id,a.phone_id,a.updates_since,tracker,next_status
    from public.edutu_whatsapp_accounts a
    where a.phone_id ~ '^[0-9]+$' and a.binding_id is not null and a.updates_since is not null
      and owner_key in (a.auth_id,a.user_id::text)
    on conflict(binding_id,application_id,status,transition_tx) do nothing;
  return new;
end;
$$;
revoke all on function private.queue_whatsapp_application_update() from public, anon, authenticated;
create trigger whatsapp_tracker_transition after update of status on public.opportunity_applications
  for each row when (new.status is distinct from old.status) execute function private.queue_whatsapp_application_update();
-- Auto Apply may be rolled out after the application tracker.
create function private.attach_whatsapp_attempt_trigger() returns void
language plpgsql set search_path = '' as $$
begin
  if to_regclass('private.auto_apply_attempts') is not null and not exists (
    select from pg_trigger where tgrelid=to_regclass('private.auto_apply_attempts') and tgname='whatsapp_attempt_transition'
  ) then
    create trigger whatsapp_attempt_transition after update of state on private.auto_apply_attempts
      for each row when (new.state is distinct from old.state) execute function private.queue_whatsapp_application_update();
  end if;
end;
$$;
revoke all on function private.attach_whatsapp_attempt_trigger() from public, anon, authenticated;
select private.attach_whatsapp_attempt_trigger();
