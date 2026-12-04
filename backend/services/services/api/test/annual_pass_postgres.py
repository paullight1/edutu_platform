"""Run with python3 and PostgreSQL 16 server tools installed (PG_BINDIR or pg_config)."""
from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import Path
import subprocess
import tempfile

API = Path(__file__).resolve().parents[1]
LEGACY = API.parents[3] / "supabase/migrations"
MIGRATIONS = API / "supabase/migrations"


def run(args, source=None):
    completed = subprocess.run(args, input=source, text=True, capture_output=True)
    if completed.returncode:
        raise RuntimeError(completed.stderr.strip() or completed.stdout.strip())
    return completed.stdout.strip()


def verify(client):
    def sql(query):
        return run(client, query)

    sql("""
        create role anon; create role authenticated; create role service_role;
        create schema auth;
        create function auth.jwt() returns jsonb language sql as
          $$select jsonb_build_object('sub', 'shared-learner')$$;
    """)
    for migration in [
        "20260811120000_bachs_unified_billing_core.sql",
        "20260811123000_derived_entitlements.sql",
        "20260815173025_lite_pro_consumer_plans.sql",
        "20261005220804_bachs_recurring_consumer_plans.sql",
        "20261005223143_isolate_live_billing_entitlements.sql",
    ]:
        run([*client, "-f", LEGACY / migration])
    run([*client, "-f", MIGRATIONS / "20261204090000_year_end_annual_passes.sql"])
    assert sql("""
        select count(*) from billing_products p join billing_products r
          on r.product_key = p.feature_key || '_yearly_pass'
        where p.product_key like '%annual_pass_2026'
          and p.expected_amount_minor = ceil(r.expected_amount_minor::numeric / 2) and not p.enabled
    """) == "3"
    run([*client, "-f", API / "test/annual-pass-fulfillment.sql"])
    sql("""
        insert into billing_review_cases(provider,environment,case_type,details)
        select 'bachs','sandbox','amount_mismatch','{"providerResourceId":"receipt"}'::jsonb
        from generate_series(1,2);
    """)
    run([*client, "-f", MIGRATIONS / "20261204090100_deduplicate_open_reconciliation_cases.sql"])
    sql("""
        insert into billing_review_cases(provider,environment,case_type,reconciliation_resource_id)
        values('bachs','sandbox','amount_mismatch','receipt') on conflict do nothing;
    """)
    assert sql("select count(*) from billing_review_cases where status='open'") == "1"
    assert sql("select count(*) from billing_review_cases where status='resolved'") == "1"

    ids = sql("""
        insert into billing_checkout_intents(id, public_token_hash, user_id, provider, environment, product_key,
          product_snapshot, expected_amount_minor, currency, status, expires_at, idempotency_key)
        select gen_random_uuid(), md5(i::text), 'shared-learner','bachs','live',product_key,
          jsonb_build_object('productKey', product_key, 'fulfillmentKind','pro','validityDays',365,
            'renewalMode','one_time','expectedAmountMinor',expected_amount_minor,'currency',currency),
          expected_amount_minor,currency,'open',now()+interval '1 hour',i::text
        from billing_products cross join generate_series(1,2) i where product_key='pro_annual_pass_2026'
        returning id;
    """).splitlines()
    # Both transactions buy the same tier at one instant, using distinct receipts.
    paid_at = sql("select date_trunc('minute', now())")
    def pay(intent):
        run([*client, "-v", f"intent={intent}", "-v", f"paid={paid_at}"], """
            begin;
            select public.billing_fulfill_one_time_purchase('bachs','live','receipt_' || :'intent',
              'shared-learner',product_key,expected_amount_minor,currency,:'paid',:'intent')
            from billing_products where product_key='pro_annual_pass_2026';
            select pg_sleep(0.2);
            commit;
        """)
    with ThreadPoolExecutor(max_workers=2) as executor:
        list(executor.map(pay, ids))
    assert run([*client, "-v", f"paid={paid_at}"], """
        select (valid_until - :'paid'::timestamptz = interval '17520 hours') and active
        from billing_current_account_summary() where feature_key = 'pro';
    """) == "t"
    assert sql("""
        select e.expires_at = a.valid_until from billing_entitlements e
        join billing_current_account_summary() a using(user_id,feature_key)
        where e.user_id = 'shared-learner' and e.feature_key = 'pro'
    """) == "t"


def main():
    binaries = Path(os.environ.get("PG_BINDIR") or run(["pg_config", "--bindir"]))
    with tempfile.TemporaryDirectory(prefix="edutu-pg-") as directory:
        root = Path(directory)
        data, socket = root / "data", root / "socket"
        socket.mkdir()
        run([binaries / "initdb", "--no-sync", "-A", "trust", "-U", "fixture", "-D", data])
        run([binaries / "pg_ctl", "-D", data, "-l", root / "server.log", "-o",
             f"-F -k '{socket}' -c listen_addresses='' -c shared_buffers=8MB", "-w", "start"])
        try:
            verify([binaries / "psql", "-X", "-qAt", "-h", socket, "-U", "fixture",
                    "-d", "postgres", "-v", "ON_ERROR_STOP=1"])
        finally:
            run([binaries / "pg_ctl", "-D", data, "-m", "immediate", "-w", "stop"])
    print("Pass prices, replay, concurrent coverage, live projections and review-case deduplication passed.")


if __name__ == "__main__":
    main()
