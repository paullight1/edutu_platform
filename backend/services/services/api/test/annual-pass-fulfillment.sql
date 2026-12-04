-- Run via psql -v ON_ERROR_STOP=1 against a migrated disposable database.
begin;
do $$
declare
  subject text := 'fixture-' || gen_random_uuid()::text;
  product record;
  intent uuid;
  receipt text;
  outcome jsonb;
  paid_at timestamptz;
  start_at timestamptz := '2026-12-04 12:00:00+00';
  i int;
  tiers int := 0;
begin
  for product in select * from public.billing_products where product_key in
    ('lite_annual_pass_2026', 'pro_annual_pass_2026', 'scholar_annual_pass_2026')
  loop
    tiers := tiers + 1;
    for i in 0..1 loop
      intent := gen_random_uuid();
      receipt := 'charge_' || intent::text;
      -- Deliver the later Lite receipt first to cover out-of-order webhooks.
      paid_at := start_at + (case when product.feature_key = 'lite' then 1-i else i end) * interval '24 hours';
      insert into public.billing_checkout_intents(id, public_token_hash, user_id, provider,
        environment, product_key, product_snapshot, expected_amount_minor, currency, status, expires_at, idempotency_key)
      values(intent, md5(intent::text), subject, 'bachs', 'sandbox', product.product_key,
        jsonb_build_object('productKey',product.product_key,'validityDays',365,'renewalMode','one_time',
          'fulfillmentKind','pro','currency',product.currency,'expectedAmountMinor',product.expected_amount_minor),
        product.expected_amount_minor, product.currency, 'open', paid_at + interval '1 hour', intent::text);
      outcome := public.billing_fulfill_one_time_purchase('bachs','sandbox',receipt,subject,product.product_key,
        product.expected_amount_minor,product.currency,paid_at,intent);
      if (outcome->>'valid_until')::timestamptz is distinct from start_at + (case when product.feature_key = 'lite' then 1 else 0 end + (i+1)*365)*interval '24 hours' then
        raise exception 'paid coverage failure for %: %', product.product_key, outcome;
      end if;
      update public.billing_checkout_intents set status = 'fulfilled' where id = intent;
      outcome := public.billing_fulfill_one_time_purchase('bachs','sandbox',receipt,subject,product.product_key,
        product.expected_amount_minor,product.currency,paid_at,intent);
      if outcome->>'duplicate' is distinct from 'true' then raise exception 'receipt replay was not deduplicated'; end if;
    end loop;
    if public.billing_pass_coverage_end(subject,'sandbox',product.feature_key,start_at + interval '24 hours')
      is distinct from start_at + (case when product.feature_key = 'lite' then 731 else 730 end)*interval '24 hours' then raise exception 'incorrect continuous coverage'; end if;
    if public.billing_pass_coverage_end(subject,'live',product.feature_key,start_at) is not null
      then raise exception 'sandbox coverage crossed environments'; end if;
  end loop;
  if tiers <> 3 then raise exception 'expected three annual passes, found %', tiers; end if;
end $$;
rollback;
