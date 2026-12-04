-- Separate one-time products preserve renewal terms for existing subscribers.
begin;
insert into public.billing_products (
  product_key, fulfillment_kind, feature_key, renewal_mode, payment_method_policy,
  expected_amount_minor, currency, cadence, entitlement_duration, credit_quantity, enabled, catalog_version
)
select feature_key || '_annual_pass_2026', 'one_time_pass', feature_key, 'one_time',
       payment_method_policy, ceil(expected_amount_minor::numeric / 2)::bigint, currency, 'yearly', interval '365 days', 0, false, 1
from public.billing_products
where product_key in ('lite_yearly_pass','pro_yearly_pass','scholar_yearly_pass')
on conflict (product_key) do update
set expected_amount_minor = excluded.expected_amount_minor,
    enabled = false,
    catalog_version = billing_products.catalog_version + 1
where billing_products.expected_amount_minor is distinct from excluded.expected_amount_minor;

-- Adjacent windows are continuous access. An unrelated future grant cannot
-- push a renewal beyond a gap, and a revoked grant never contributes time.
create or replace function public.billing_pass_coverage_end(
  p_user text, p_environment text, p_feature text, p_at timestamptz
) returns timestamptz language sql stable set search_path = '' as $$
  select upper(period) from unnest((
    select range_agg(tstzrange(g.valid_from, g.valid_until, '[)'))
    from public.billing_entitlement_grants g
    where g.user_id = p_user and g.environment = p_environment
      and g.feature_key = p_feature and g.status = 'active' and g.revoked_at is null
      and g.valid_until > p_at
  )) as coverage(period)
  where period @> p_at;
$$;
revoke all on function public.billing_pass_coverage_end(text, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.billing_pass_coverage_end(text, text, text, timestamptz) to service_role;

create or replace function public.billing_fulfill_one_time_purchase(
  p_provider text,
  p_environment text,
  p_provider_resource_id text,
  p_user_id text,
  p_product_key text,
  p_amount_minor bigint,
  p_currency char(3),
  p_occurred_at timestamptz,
  p_checkout_intent_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_intent public.billing_checkout_intents%rowtype;
  v_snapshot jsonb;
  v_validity_days integer;
  v_feature_key text;
  v_ledger_id uuid;
  v_previous public.billing_payment_ledger%rowtype;
  v_period tstzrange;
  v_valid_from timestamptz;
  v_valid_until timestamptz;
begin
  if p_checkout_intent_id is null then
    raise exception 'verified checkout intent is required';
  end if;

  select * into strict v_intent
  from public.billing_checkout_intents
  where id = p_checkout_intent_id
    and provider = p_provider
    and environment = p_environment
    and user_id = p_user_id
  for update;

  v_snapshot := v_intent.product_snapshot;
  v_validity_days := nullif(v_snapshot->>'validityDays', 'null')::numeric::integer;
  v_feature_key := case
    when p_product_key in ('lite_weekly_pass', 'lite_monthly_pass', 'lite_yearly_pass', 'lite_annual_pass_2026') then 'lite'
    when p_product_key in ('scholar_weekly_pass', 'scholar_monthly_pass', 'scholar_yearly_pass', 'scholar_annual_pass_2026') then 'scholar'
    when p_product_key in ('pro_weekly_pass', 'pro_monthly_pass', 'pro_yearly_pass', 'pro_annual_pass_2026') then 'pro'
    else null
  end;

  if p_provider <> 'bachs'
     or p_environment not in ('sandbox', 'live')
     or v_snapshot->>'productKey' is distinct from p_product_key
     or v_snapshot->>'fulfillmentKind' is distinct from 'pro'
     or v_snapshot->>'renewalMode' is distinct from 'one_time'
     or coalesce(v_snapshot->>'expectedAmountMinor', v_snapshot->>'amountMinor') is distinct from p_amount_minor::text
     or upper(v_snapshot->>'currency') is distinct from upper(p_currency::text)
     or v_intent.expected_amount_minor is distinct from p_amount_minor
     or upper(v_intent.currency) is distinct from upper(p_currency::text)
     or v_validity_days is null or v_validity_days <= 0
     or v_feature_key is null
     or v_intent.status not in ('open', 'processing', 'paid', 'fulfilled') then
    raise exception 'checkout snapshot does not match one-time entitlement';
  end if;

  insert into public.billing_payment_ledger (
    provider, environment, provider_resource_id, checkout_intent_id,
    user_id, entry_kind, amount_minor, currency,
    customer_amount_minor, customer_currency, status, occurred_at, metadata
  ) values (
    p_provider, p_environment, p_provider_resource_id, p_checkout_intent_id,
    p_user_id, 'charge', p_amount_minor, upper(p_currency)::char(3),
    p_amount_minor, upper(p_currency)::char(3), 'succeeded', p_occurred_at,
    jsonb_build_object('product_key', p_product_key)
  )
  on conflict (provider, environment, provider_resource_id) do nothing
  returning id into v_ledger_id;

  if v_ledger_id is null then
    select * into strict v_previous from public.billing_payment_ledger
    where provider = p_provider and environment = p_environment and provider_resource_id = p_provider_resource_id;
    if v_previous.checkout_intent_id is distinct from p_checkout_intent_id
       or v_previous.user_id is distinct from p_user_id or v_previous.amount_minor is distinct from p_amount_minor
       or v_previous.currency is distinct from p_currency then
      raise exception 'payment already belongs to a different checkout';
    end if;
    return jsonb_build_object('fulfilled', false, 'duplicate', true);
  end if;

  if v_intent.status = 'fulfilled' then
    raise exception 'fulfilled checkout already has a different payment';
  end if;

  -- Different receipts have different intent locks. Serialize allocations
  -- on the shared paid tier before reading its latest continuous coverage.
  perform pg_advisory_xact_lock(hashtextextended(
    jsonb_build_array(p_user_id, p_environment, v_feature_key)::text, 0));
  v_valid_from := p_occurred_at;
  -- A receipt may arrive after a newer charge. Reserve a whole paid term
  -- without overlapping an existing interval, even in reverse delivery order.
  for v_period in
    select period from unnest((
      select range_agg(tstzrange(g.valid_from, g.valid_until, '[)'))
      from public.billing_entitlement_grants g
      where g.user_id = p_user_id and g.environment = p_environment and g.feature_key = v_feature_key
        and g.status = 'active' and g.revoked_at is null and g.valid_until > p_occurred_at
    )) as coverage(period) order by lower(period)
  loop
    exit when lower(v_period) >= v_valid_from + v_validity_days * interval '24 hours';
    v_valid_from := greatest(v_valid_from, upper(v_period));
  end loop;
  v_valid_until := v_valid_from + v_validity_days * interval '24 hours';
  insert into public.billing_entitlement_grants (
    provider, environment, source_kind, source_resource_id,
    user_id, feature_key, valid_from, valid_until, status
  ) values (
    p_provider, p_environment, 'payment', p_provider_resource_id,
    p_user_id, v_feature_key, v_valid_from, v_valid_until, 'active'
  ) on conflict (
    provider, environment, source_kind, source_resource_id, feature_key
  ) do nothing;

  return jsonb_build_object(
    'fulfilled', true, 'ledger_id', v_ledger_id, 'valid_until', v_valid_until
  );
end;
$$;
revoke all on function public.billing_fulfill_one_time_purchase(
  text, text, text, text, text, bigint, char, timestamptz, uuid
) from public, anon, authenticated;
grant execute on function public.billing_fulfill_one_time_purchase(
  text, text, text, text, text, bigint, char, timestamptz, uuid
) to service_role;
-- Wallet and legacy projections must include abutting future grants while
-- retaining the current-access checks for expired or disconnected intervals.
create or replace function public.billing_refresh_entitlement_projection(
  p_user_id text,
  p_feature_key text default 'pro',
  p_as_of timestamptz default now()
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_active boolean;
  v_has_unbounded boolean;
  v_expires_at timestamptz;
  v_has_is_pro boolean;
  v_has_pro_expires_at boolean;
begin
  select
    exists (
      select 1
      from public.billing_entitlement_grants active_grant
      where active_grant.environment = 'live' and active_grant.user_id = p_user_id
        and active_grant.feature_key = p_feature_key
        and active_grant.status = 'active'
        and active_grant.revoked_at is null
        and active_grant.valid_from <= p_as_of
        and (
          active_grant.valid_until is null
          or active_grant.valid_until > p_as_of
        )
    ),
    bool_or(g.valid_until is null) filter (
      where g.status = 'active'
        and g.revoked_at is null
        and g.valid_from <= p_as_of
        and (g.valid_until is null or g.valid_until > p_as_of)
    )
  into v_active, v_has_unbounded
  from public.billing_entitlement_grants g
  where g.environment = 'live' and g.user_id = p_user_id
    and g.feature_key = p_feature_key;

  v_expires_at := case when v_has_unbounded then null else
    public.billing_pass_coverage_end(p_user_id, 'live', p_feature_key, p_as_of) end;

  insert into public.billing_entitlements as entitlement (
    user_id,
    feature_key,
    status,
    expires_at,
    source,
    metadata,
    updated_at
  ) values (
    p_user_id,
    p_feature_key,
    case when coalesce(v_active, false) then 'active' else 'expired' end,
    v_expires_at,
    'derived_grants',
    jsonb_build_object('derived_at', p_as_of),
    now()
  )
  on conflict (user_id, feature_key) do update
  set status = excluded.status,
      expires_at = excluded.expires_at,
      source = excluded.source,
      metadata = excluded.metadata,
      updated_at = excluded.updated_at;

  -- profiles.is_pro is only a cache. Do not write it unless the installation
  -- also has an explicit expiry column that can be updated in the same write.
  if to_regclass('public.profiles') is not null then
    select
      exists (
        select 1
        from pg_catalog.pg_attribute
        where attrelid = to_regclass('public.profiles')
          and attname = 'is_pro'
          and not attisdropped
      ),
      exists (
        select 1
        from pg_catalog.pg_attribute
        where attrelid = to_regclass('public.profiles')
          and attname = 'pro_expires_at'
          and not attisdropped
      )
    into v_has_is_pro, v_has_pro_expires_at;

    if v_has_is_pro and v_has_pro_expires_at and p_feature_key = 'pro' then
      update public.profiles
      set is_pro = coalesce(v_active, false),
          pro_expires_at = v_expires_at
      where user_id::text = p_user_id;
    end if;
  end if;
end;
$$;

create or replace function public.billing_current_account_summary()
returns table (
  user_id text,
  feature_key text,
  valid_until timestamptz,
  active boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    g.user_id,
    g.feature_key,
    case
      when bool_or(
        g.status = 'active'
        and g.revoked_at is null
        and g.valid_from <= now()
        and g.valid_until is null
      ) then null
      else public.billing_pass_coverage_end(g.user_id, 'live', g.feature_key, now())
    end as valid_until,
    bool_or(
      g.status = 'active'
      and g.revoked_at is null
        and g.valid_from <= now()
      and (g.valid_until is null or g.valid_until > now())
    ) as active
  from public.billing_entitlement_grants g
  where g.environment = 'live' and g.user_id = (select auth.jwt() ->> 'sub')
  group by g.user_id, g.feature_key;
$$;


revoke all on function public.billing_refresh_entitlement_projection(text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.billing_refresh_entitlement_projection(text, text, timestamptz) to service_role;
revoke all on function public.billing_current_account_summary() from public, anon;
grant execute on function public.billing_current_account_summary() to authenticated, service_role;
commit;
