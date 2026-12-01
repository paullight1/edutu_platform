begin;

-- Auto Apply v2 alerts are the durable, reason-specific handoff between the
-- worker and the learner. The attempt page remains the source of truth. The
-- notification contains only an action code and a deep link, never answers,
-- CV content, or other application data.
--
-- Existing rows are deliberately left untouched during a rolling deploy. The
-- v2 marker scopes the unique index to alerts written by this function.
create unique index if not exists auto_apply_action_queue_dedupe_idx
  on public.notification_queue ((payload->>'dedupeKey'), (payload#>>'{targetUserIds,0}'))
  where payload#>>'{metadata,source}' = 'auto-apply-action'
    and payload#>>'{metadata,alertVersion}' = '2'
    and nullif(payload->>'dedupeKey', '') is not null
    and nullif(payload#>>'{targetUserIds,0}', '') is not null;

create or replace function private.queue_auto_apply_action()
returns trigger
language plpgsql
set search_path = ''
set timezone = 'UTC'
as $$
declare
  owner_id text;
  opportunity_id uuid;
  opportunity_title text;
  action text;
  action_body text;
  notification_title text;
  notification_body text;
  notification_severity text;
  review_correction boolean;
  old_review_correction boolean;
  safe_failure_reason text;
  dedupe_key text;
begin
  if new.state not in ('needs_input', 'needs_review', 'unconfirmed', 'failed') then
    return new;
  end if;

  review_correction := new.state = 'needs_review'
    and coalesce(new.review @? '$[*].validationHint', false);
  old_review_correction := tg_op = 'UPDATE' and old.state = 'needs_review'
    and coalesce(old.review @? '$[*].validationHint', false);

  -- A state/version transition is an alert. Repeated status reads and routine
  -- review edits must not wake the learner again. A correction alert is the
  -- exception: it is emitted once when validation first appears or clears.
  if tg_op = 'UPDATE' and old.state = new.state then
    if new.state = 'needs_review' then
      if old_review_correction = review_correction then return new; end if;
    elsif old.version = new.version then
      return new;
    end if;
  end if;

  select application.user_id, application.opportunity_id, left(opportunity.title, 120)
    into strict owner_id, opportunity_id, opportunity_title
    from public.opportunity_applications application
    left join public.opportunities opportunity on opportunity.id = application.opportunity_id
    where application.id = new.application_id;

  safe_failure_reason := case when new.failure_reason in (
    'opportunity_closed', 'applicant_only', 'attachment_changed',
    'mapping_changed', 'provider_busy', 'provider_unavailable', 'attachment_size_limit'
  ) then new.failure_reason else null end;

  action := case new.state
    when 'needs_input' then case
      when new.handoff_required then 'provider_step'
      when new.question_attachment then 'pdf'
      when new.question_cv then 'cv'
      when new.question_statement then 'statement'
      when new.question_answer_hint is not null then 'answer_format'
      else 'answer'
    end
    when 'needs_review' then case when review_correction then 'correction' else 'review' end
    when 'unconfirmed' then 'check_receipt'
    when 'failed' then case safe_failure_reason
      when 'applicant_only' then 'open_provider'
      when 'mapping_changed' then 'review_options'
      when 'attachment_changed' then 'pdf'
      when 'attachment_size_limit' then 'pdf'
      when 'opportunity_closed' then 'view_status'
      else 'retry'
    end
  end;

  notification_title := case new.state
    when 'needs_input' then case action
      when 'provider_step' then 'Action needed on the provider’s website'
      when 'pdf' then 'Auto Apply needs a PDF'
      when 'cv' then 'Auto Apply needs a CV'
      when 'statement' then 'Statement of purpose needed'
      when 'answer_format' then 'Check your answer format'
      else 'Auto Apply needs your help'
    end
    when 'needs_review' then case when review_correction then 'Correct your application' else 'Review your application' end
    when 'unconfirmed' then 'Check your application submission'
    when 'failed' then case safe_failure_reason
      when 'opportunity_closed' then 'This opportunity has closed'
      when 'applicant_only' then 'Apply on the provider’s website'
      when 'attachment_changed' then 'Choose a PDF again'
      when 'attachment_size_limit' then 'Choose smaller PDFs'
      when 'mapping_changed' then 'The provider form changed'
      when 'provider_busy' then 'The provider is busy'
      when 'provider_unavailable' then 'The provider form is unavailable'
      else 'Auto Apply could not continue'
    end
  end;

  action_body := case new.state
    when 'needs_input' then case action
      when 'provider_step' then 'needs you to continue on the provider’s website.'
      when 'pdf' then 'needs a PDF to continue.'
      when 'cv' then 'needs a CV to continue.'
      when 'statement' then 'needs your statement of purpose to continue.'
      when 'answer_format' then 'needs an answer in the provider’s format.'
      else 'needs an answer to continue.'
    end
    when 'needs_review' then case when review_correction
      then 'needs a correction before you continue.'
      else 'is ready for you to review.'
    end
    when 'unconfirmed' then 'needs a receipt check. Open the application to check the provider.'
    when 'failed' then case safe_failure_reason
      when 'opportunity_closed' then 'has closed. Open the application for its status.'
      when 'applicant_only' then 'needs you to submit it on the provider’s website.'
      when 'attachment_changed' then 'needs you to choose the PDF again.'
      when 'attachment_size_limit' then 'needs smaller PDF attachments to continue.'
      when 'mapping_changed' then 'has a changed provider form. Open the application to review your options.'
      when 'provider_busy' then 'could not finish because the provider stayed busy. Open it to retry.'
      when 'provider_unavailable' then 'could not reach the provider form. Open it to retry.'
      else 'needs attention. Open it to retry or see what happened.'
    end
  end;

  notification_severity := case
    when new.state = 'failed' and safe_failure_reason in ('opportunity_closed', 'applicant_only') then 'info'
    when new.state in ('failed', 'unconfirmed') or review_correction then 'warning'
    else 'info'
  end;
  dedupe_key := 'auto-apply:' || new.id::text || ':' || new.version::text || ':' || new.state;

  insert into public.notification_queue (payload, scheduled_for, created_by)
  values (jsonb_build_object(
    'title', notification_title,
    'body', coalesce(opportunity_title, 'Your application') || ' ' || action_body,
    'kind', 'application-status',
    'severity', notification_severity,
    'audience', 'specific',
    'targetUserIds', jsonb_build_array(owner_id),
    'channels', jsonb_build_object('inApp', true, 'push', true, 'email', false),
    'dedupeKey', dedupe_key,
    'metadata', jsonb_build_object(
      'attemptId', new.id,
      'opportunityId', opportunity_id,
      'source', 'auto-apply-action',
      'alertVersion', '2',
      'state', new.state,
      'attemptVersion', new.version,
      'action', action,
      'reason', coalesce(safe_failure_reason, 'unknown'),
      'url', '/auto-apply/' || new.id::text
    ) || case when new.state = 'needs_review'
      then jsonb_build_object('reviewCorrection', review_correction)
      else '{}'::jsonb
    end
  ), now(), null)
  on conflict do nothing;
  return new;
end;
$$;

revoke all on function private.queue_auto_apply_action() from public, anon, authenticated;

commit;
