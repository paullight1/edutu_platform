begin;

alter table public.billing_review_cases add column if not exists reconciliation_resource_id text;

-- Old scanners kept the resource in details. Preserve every case and its audit
-- trail, keeping the earliest open case as the one operators can act on.
with ranked as (
  select id, details->>'providerResourceId' as resource_id,
    row_number() over (
      partition by provider, environment, case_type, details->>'providerResourceId'
      order by created_at, id
    ) as position
  from public.billing_review_cases
  where status = 'open' and event_id is null and provider is not null
    and environment is not null and nullif(details->>'providerResourceId', '') is not null
)
update public.billing_review_cases c
set reconciliation_resource_id = ranked.resource_id,
    status = case when ranked.position = 1 then c.status else 'resolved' end,
    resolved_at = case when ranked.position = 1 then c.resolved_at else now() end,
    resolution_reason = case when ranked.position = 1 then c.resolution_reason
      else 'Duplicate of an existing open reconciliation case for this payment and reason.' end
from ranked where ranked.id = c.id;

create unique index if not exists billing_review_cases_open_reconciliation_uidx
on public.billing_review_cases(provider, environment, reconciliation_resource_id, case_type)
where status = 'open' and reconciliation_resource_id is not null;
commit;
