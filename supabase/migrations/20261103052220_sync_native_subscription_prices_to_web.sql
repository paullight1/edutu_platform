-- Keep canonical native subscription prices aligned with the current web
-- catalogue. Store charges must still be configured in Apple/Google consoles.
-- This updates catalogue rows only; balances and entitlement grants are untouched.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '15s';

do $$
begin
  if (
    select count(*)
    from public.billing_products native
    join public.billing_products web
      on web.product_key = native.product_key || '_pass'
    where native.product_key in (
      'lite_weekly', 'lite_monthly', 'lite_yearly',
      'pro_weekly', 'pro_monthly', 'pro_yearly',
      'scholar_weekly', 'scholar_monthly', 'scholar_yearly'
    )
      and native.fulfillment_kind = 'subscription'
      and native.cadence = web.cadence
      and web.enabled = true
      and web.expected_amount_minor > 0
      and web.currency = 'USD'
  ) <> 9 then
    raise exception 'Expected all nine enabled USD web plans and matching native cadences';
  end if;
end;
$$;

update public.billing_products native
set expected_amount_minor = web.expected_amount_minor,
    currency = web.currency,
    catalog_version = native.catalog_version + 1,
    updated_at = now()
from public.billing_products web
where web.product_key = native.product_key || '_pass'
  and native.product_key in (
    'lite_weekly', 'lite_monthly', 'lite_yearly',
    'pro_weekly', 'pro_monthly', 'pro_yearly',
    'scholar_weekly', 'scholar_monthly', 'scholar_yearly'
  )
  and (native.expected_amount_minor, native.currency)
      is distinct from (web.expected_amount_minor, web.currency);

commit;
