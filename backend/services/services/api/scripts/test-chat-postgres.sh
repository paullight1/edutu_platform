#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
pg_bin="$(pg_config --bindir)"
if [[ ! -x "$pg_bin/initdb" ]]; then
  echo "A PostgreSQL server installation with initdb is required." >&2
  exit 1
fi
test_dir="$(mktemp -d /tmp/edutu-wa.XXXXXX)"
cleanup() {
  if [[ -f "$test_dir/data/postmaster.pid" ]]; then
    "$pg_bin/pg_ctl" -D "$test_dir/data" -m fast -w stop >/dev/null || return 1
  fi
  rm -rf -- "$test_dir"
}
trap cleanup EXIT
export PGHOST="$test_dir" PGPORT=54633 PGUSER=edutu_chat_test PGDATABASE=edutu_wa_test
"$pg_bin/initdb" -D "$test_dir/data" -U "$PGUSER" -A trust --no-locale --encoding=UTF8 > /dev/null
"$pg_bin/pg_ctl" -D "$test_dir/data" -l "$test_dir/postgres.log" -o "-k $test_dir -p $PGPORT -c listen_addresses='' -c unix_socket_permissions=0700" -w start > /dev/null
"$pg_bin/createdb" "$PGDATABASE"
"$pg_bin/psql" -X -v ON_ERROR_STOP=1 -q <<'SQL'
create schema private;
create table opportunities(id uuid primary key, title text);
create table opportunity_applications(id uuid primary key, user_id text, opportunity_id uuid, status text);
create table private.auto_apply_attempts(id uuid primary key, application_id uuid, owner_id text, state text);
create role anon;
create role authenticated;
create table profiles (
  user_id text primary key, full_name text, email text, role text default 'user', age integer, country text,
  school text, major text, degree text, cgpa numeric, grad_year integer, date_of_birth date,
  interested_countries text[], interests text[], skills text[], preferences jsonb default '{}',
  credits integer not null default 0, creator_status text default 'none', mentor_status text default 'none',
  creator_metadata jsonb default '{}', settings jsonb default '{}', creator_rejection_reason text, timezone text,
  last_seen_at timestamptz, created_at timestamp default now(), updated_at timestamp default now()
);
create table notifications(id uuid primary key default gen_random_uuid(), user_id uuid, kind text, metadata jsonb, opened_at timestamp, dismissed_at timestamp, created_at timestamp default now());
create table notification_preferences(user_id uuid primary key, quiet_hours jsonb, deadline_reminders boolean default true);
SQL
for migration in 20261206085900_chat_inbox_baseline 20261206090000_chat_assistant 20261207090000_whatsapp_application_updates; do
  "$pg_bin/psql" -X -q -v ON_ERROR_STOP=1 -f "supabase/migrations/$migration.sql"
done
export EDUTU_WHATSAPP_TEST_DB=1 DATABASE_POOL_MAX=2 DATABASE_SSL_REJECT_UNAUTHORIZED=true
export DATABASE_URL="postgresql://$PGUSER@localhost:$PGPORT/$PGDATABASE?host=$test_dir"
if [[ $# -eq 0 ]]; then set -- --runTestsByPath src/whatsapp/whatsapp-store.integration.spec.ts; fi
npm test -- --runInBand "$@"
