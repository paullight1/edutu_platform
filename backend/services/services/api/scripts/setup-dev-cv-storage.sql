-- Local web development uses Clerk subjects and profiles.user_id (text).
-- The shared editor reads the mobile-compatible user_cvs format.
\set ON_ERROR_STOP on
begin;
do $$
begin
  if current_database() <> 'edutu_web_dev' or inet_server_addr() is not null then
    raise exception 'Run this script on edutu_web_dev through the local PostgreSQL socket';
  end if;
end $$;

create table if not exists public.cv_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  category text not null default 'general',
  description text,
  structure_json jsonb not null default '{"sections":[]}',
  is_premium boolean not null default false,
  thumbnail_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.user_cvs (
  id uuid primary key default gen_random_uuid(),
  user_id text not null references public.profiles(user_id) on delete cascade,
  template_id uuid references public.cv_templates(id) on delete set null,
  name text not null,
  data_json jsonb not null default '{}',
  is_primary boolean not null default false,
  match_score integer not null default 0,
  target_opportunity_id uuid references public.opportunities(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists user_cvs_owner_updated_idx on public.user_cvs(user_id, updated_at desc);

alter table public.cv_templates enable row level security;
alter table public.user_cvs enable row level security;
revoke all on public.cv_templates, public.user_cvs from public, anon, authenticated;
grant select on public.cv_templates to edutu_tracker_service;
grant select, insert, update, delete on public.user_cvs to edutu_tracker_service;
drop policy if exists dev_cv_templates_read on public.cv_templates;
create policy dev_cv_templates_read on public.cv_templates for select to edutu_tracker_service using (true);
drop policy if exists dev_cv_editor_storage on public.user_cvs;
create policy dev_cv_editor_storage on public.user_cvs to edutu_tracker_service using (true) with check (true);

notify pgrst, 'reload schema';
commit;
