-- Server-only. No chat text or credentials are duplicated in these tables.
create table if not exists public.coach_daily_tokens (
  user_id text not null,
  usage_day date not null,
  tokens bigint not null check (tokens >= 0),
  primary key (user_id, usage_day)
);
-- Returning the amount granted by each upsert also permits smaller last turns.
alter table public.coach_daily_tokens add column if not exists reservation integer not null default 0;
create table if not exists public.coach_turn_requests (
  user_id text not null,
  client_id uuid not null,
  fingerprint text not null,
  user_message_id uuid not null default gen_random_uuid(),
  assistant_message_id uuid not null default gen_random_uuid(),
  started_at timestamptz not null default now(),
  finished boolean not null default false,
  primary key (user_id, client_id)
);
alter table public.coach_daily_tokens enable row level security;
alter table public.coach_turn_requests enable row level security;
revoke all on public.coach_daily_tokens, public.coach_turn_requests from public;
