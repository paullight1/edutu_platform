begin;
alter table public.opportunity_bookmarks
  add column if not exists source_platform text check (source_platform in ('web', 'mobile')),
  add column if not exists onboarding_variant text check (onboarding_variant in ('control', 'quick'));

-- A removal or later re-save must not move someone into a second cohort.
create function public.record_first_opportunity_save() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.opportunity_journey_events(user_id, source, event_type, idempotency_key, metadata)
  values (public.clerk_id_to_uuid(new.user_id::text)::uuid, coalesce(new.source_platform, 'backend'), 'first_bookmark_saved',
    'first_bookmark_saved', case when new.source_platform = 'mobile' and new.onboarding_variant is not null
      then jsonb_build_object('onboardingVariant', new.onboarding_variant) else '{}'::jsonb end)
  on conflict (user_id, idempotency_key) do nothing;
  return new;
end;
$$;
revoke all on function public.record_first_opportunity_save() from public, anon, authenticated;
create trigger opportunity_bookmark_first_save after insert on public.opportunity_bookmarks
for each row execute function public.record_first_opportunity_save();

-- Existing savers have no trustworthy starting platform. Keep them out of
-- the prospective experiment even if they subsequently remove every bookmark.
insert into public.opportunity_journey_events(user_id, source, event_type, idempotency_key, created_at)
select public.clerk_id_to_uuid(user_id::text)::uuid, 'migration', 'first_bookmark_saved', 'first_bookmark_saved', coalesce(min(saved_at), now())
from public.opportunity_bookmarks group by public.clerk_id_to_uuid(user_id::text)::uuid
on conflict (user_id, idempotency_key) do nothing;

create view public.first_save_preparation_cohorts with (security_invoker = true) as
with eligible as (
  select s.source, coalesce(e.metadata->>'variant', s.metadata->>'onboardingVariant') as variant,
    exists (
      select 1 from public.opportunity_journey_events t
      where t.user_id = s.user_id and t.event_type = 'task_completed'
        and t.metadata->>'required' = 'true'
        and t.created_at >= s.created_at and t.created_at < s.created_at + interval '168 hours'
    ) as completed
  from public.opportunity_journey_events s
  left join public.opportunity_journey_events e on e.user_id = s.user_id
    and e.idempotency_key = 'mobile_quick_onboarding_v1' and e.created_at <= s.created_at
  where s.event_type = 'first_bookmark_saved' and s.source in ('web', 'mobile')
    and s.created_at <= now() - interval '168 hours'
)
select source as platform, variant, count(*)::int as first_savers,
       count(*) filter (where completed)::int as completed_in_seven_days
from eligible group by source, variant;
revoke all on public.first_save_preparation_cohorts from public, anon, authenticated;
grant select on public.first_save_preparation_cohorts to service_role;
-- Each exposed learner contributes once, including learners who never save.
create view public.mobile_onboarding_first_save_cohorts with (security_invoker = true) as
select e.metadata->>'variant' as variant, count(*)::int as exposed,
       count(s.id)::int as first_savers_in_seven_days
from public.opportunity_journey_events e
left join public.opportunity_journey_events s on s.user_id = e.user_id
  and s.event_type = 'first_bookmark_saved' and s.created_at >= e.created_at
  and s.created_at < e.created_at + interval '168 hours'
where e.idempotency_key = 'mobile_quick_onboarding_v1' and e.created_at <= now() - interval '168 hours'
group by e.metadata->>'variant';
revoke all on public.mobile_onboarding_first_save_cohorts from public, anon, authenticated;
grant select on public.mobile_onboarding_first_save_cohorts to service_role;
commit;
