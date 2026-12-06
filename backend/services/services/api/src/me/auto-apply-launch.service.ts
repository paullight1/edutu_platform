import { z } from "zod";
import { autoApplyActivityActionSql } from "./auto-apply-activity-action";
import {
  ConflictException,
  UnprocessableEntityException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  PreconditionFailedException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { BillingService } from "../billing/billing.service";
import { CvEditorService } from "../cv/cv-editor.service";
import { toDatabaseUserId } from "../common/user-id";
import { pool } from "../db";
import {
  externalApplicationForm,
  requiresLearnerWriting,
} from "./external-application-form";
import {
  AutoApplyWorker,
  autoApplyProviderConfig,
  providerHttpsUrl,
  catalogFingerprint,
  providerHandoffStepUrl,
  autoApplyReceiptConfig,
  maxSupportingPdfBytes,
} from "./auto-apply-worker.service";

function knownManualApplication(primary: unknown, fallback: unknown) {
  const url = providerHttpsUrl(primary) ?? providerHttpsUrl(fallback);
  const path = url?.pathname.replace(/\/$/, "");
  if (
    url?.origin === "https://careers.chevron.com" &&
    path ===
      "/job/lekki/nma-undergraduate-internship-jan-2027/38138/103152674816"
  ) {
    return "workday_sign_in";
  }
  if (url?.origin === "https://forms.office.com" && path === "/e/QFZfqEZvWR") {
    return "itu_provider_form";
  }
  return undefined;
}

function scholarsProgramGuide(
  title: string | undefined,
  primary: unknown,
  fallback: unknown,
) {
  const url = providerHttpsUrl(primary) ?? providerHttpsUrl(fallback);
  if (
    url?.origin === "https://edinburgh-global.ed.ac.uk" &&
    /^\/mastercard-foundation-scholars-program(?:\/|$)/.test(url.pathname)
  )
    return "edinburgh";
  if (
    url?.origin === "https://mastercardfdn.org" &&
    /^\/en\/what-we-do\/our-programs\/mastercard-foundation-scholars-program(?:\/|$)/.test(
      url.pathname,
    )
  )
    return "partners";
  // A syndicated headline can point learners to the directory, never identify an official portal.
  if (
    title &&
    /\bmastercard\s+foundation\b/i.test(title) &&
    /\b(?:scholars\s+program(?:me)?|scholarships?)\b/i.test(title)
  )
    return "partners";
  return undefined;
}

function canJoinAutoApplyPilot(owner: string) {
  const configured = process.env.AUTO_APPLY_PILOT_LEARNERS;
  return (
    configured === undefined ||
    configured.split(",").some((id) => id.trim() === owner)
  );
}

export const applicationPhone = z
  .string()
  .trim()
  .max(40)
  .refine((value) => {
    const digits = value.replace(/\D/g, "").length;
    return (
      !value || (/^\+?[\d ().-]+$/.test(value) && digits >= 7 && digits <= 15)
    );
  });

@Injectable()
export class AutoApplyLaunchService {
  constructor(
    private readonly billing: BillingService,
    private readonly cvs: CvEditorService,
    private readonly worker: AutoApplyWorker,
  ) {}

  async allowance(owner: string) {
    const { planTier } = await this.billing.getStatus(owner);
    const { rows } = await pool.query(
      `with current_allowance as (
        select private.auto_apply_limit($1,$2) as monthly_limit,
          date_trunc('month', now() at time zone 'UTC') as month_start
      )
      select allowance.monthly_limit as "monthlyLimit",
        coalesce(usage.attempts, 0) as used,
        (allowance.month_start + interval '1 month') at time zone 'UTC' as "resetAt",
        coalesce((
          select jsonb_agg(jsonb_build_object('tier', plan.plan_tier, 'monthlyLimit', plan.monthly_limit)
            order by array_position(array['lite','pro','scholar'], plan.plan_tier))
          from private.auto_apply_plan_limits plan
          where plan.monthly_limit > greatest(allowance.monthly_limit, coalesce(usage.attempts, 0))
            and array_position(array['none','lite','pro','scholar'], plan.plan_tier) >
                array_position(array['none','lite','pro','scholar'], $2)
        ), '[]'::jsonb) as "upgradeOptions"
      from current_allowance allowance
      left join private.auto_apply_usage usage on usage.user_id = $1 and usage.month_start = allowance.month_start::date`,
      [owner, planTier],
    );
    return rows[0];
  }

  async opportunity(owner: string, id: string) {
    const { rows } = await pool.query(
      `select private.auto_apply_block_reason(opportunity) as "blockReason", to_jsonb(current_attempt) as attempt,
         opportunity.title, opportunity.application_url as "catalogUrl", opportunity.apply_url as "fallbackCatalogUrl"
       from public.opportunities opportunity
       left join lateral (
         select attempt.id, attempt.state, attempt.version
         from private.auto_apply_attempts attempt
         join public.opportunity_applications application on application.id = attempt.application_id
         where application.opportunity_id = opportunity.id and application.user_id in ($2,$3)
         order by attempt.created_at desc limit 1
       ) current_attempt on true
       where opportunity.id = $1`,
      [id, owner, toDatabaseUserId(owner)],
    );
    const config = autoApplyProviderConfig();
    const available =
      rows[0]?.blockReason === null &&
      Boolean(config?.pilotIds.includes(id)) &&
      canJoinAutoApplyPilot(owner);
    const attempt = rows[0]?.attempt ?? null;
    const listing = rows[0];
    const guide =
      listing &&
      !attempt &&
      scholarsProgramGuide(
        listing.title,
        listing.catalogUrl,
        listing.fallbackCatalogUrl,
      );
    const guidance = guide ? { scholarshipGuide: guide } : {};
    const closed =
      listing?.blockReason === "opportunity_closed" && !attempt
        ? { listingClosed: true }
        : {};
    const destination =
      listing?.blockReason === null && !attempt
        ? (providerHttpsUrl(listing.catalogUrl) ??
          providerHttpsUrl(listing.fallbackCatalogUrl))
        : null;
    const external = externalApplicationForm(destination);
    const authorship = requiresLearnerWriting(destination)
      ? { learnerWritingRequired: true }
      : {};
    const externalForm = external
      ? { externalForm: external, ...authorship }
      : {};
    if (rows[0]?.blockReason === "applicant_only")
      return {
        available: false,
        attempt,
        applicantOnly: true,
        ...guidance,
        profileRequired: false,
        allowance: null,
      };
    const manualApplication =
      !attempt && rows[0]?.blockReason === null
        ? knownManualApplication(rows[0].catalogUrl, rows[0].fallbackCatalogUrl)
        : undefined;
    if (!available || attempt)
      return {
        available,
        attempt,
        profileRequired: false,
        allowance: null,
        ...(manualApplication ? { manualApplication } : {}),
        ...guidance,
        ...closed,
        ...externalForm,
      };
    const supported =
      config &&
      (await this.worker.supportsOpportunity(
        id,
        false,
        rows[0].catalogUrl,
        rows[0].fallbackCatalogUrl,
      ));
    const readiness =
      supported && config?.verifyEndpoint
        ? await this.worker.verifyOpportunityForm(
            id,
            rows[0].catalogUrl,
            rows[0].fallbackCatalogUrl,
          )
        : "unavailable";
    if (readiness !== "ready") {
      return {
        available: false,
        attempt,
        profileRequired: false,
        allowance: null,
        ...externalForm,
        ...(readiness === "account"
          ? { providerAccountRequired: true }
          : { providerUnavailable: true }),
        ...guidance,
        ...(manualApplication ? { manualApplication } : {}),
      };
    }
    const [profile, allowance] = await Promise.all([
      pool.query<{ ready: boolean }>(
        "select private.auto_apply_has_profile($1) as ready",
        [owner],
      ),
      this.allowance(owner),
    ]);
    return {
      available,
      attempt,
      profileRequired: !profile.rows[0]?.ready,
      allowance,
      ...authorship,
    };
  }

  listCvs(owner: string) {
    return this.cvs.listSummaries(owner);
  }

  async applicationCvSnapshot(owner: string, cvId: string) {
    const { id, name, data } = await this.cvs.get(owner, cvId);
    return JSON.stringify({ id, name, data });
  }

  async start(owner: string, id: string, body: { cvId?: string }) {
    const config = autoApplyProviderConfig();
    const eligibleConfig = canJoinAutoApplyPilot(owner) ? config : null;
    const verifyForm = eligibleConfig?.verifyEndpoint !== undefined;
    const planTier = eligibleConfig
      ? (await this.billing.getStatus(owner)).planTier
      : "none";
    if (eligibleConfig) {
      const { rows } = await pool.query<{
        opportunityId: string;
        catalogUrl: string | null;
        fallbackCatalogUrl: string | null;
        allowanceExhausted: boolean;
      }>(
        `select application.opportunity_id as "opportunityId",
           opportunity.application_url as "catalogUrl", opportunity.apply_url as "fallbackCatalogUrl",
           coalesce(usage.attempts, 0) >= private.auto_apply_limit($2,$5) as "allowanceExhausted"
         from public.opportunity_applications application
         join public.opportunities opportunity on opportunity.id = application.opportunity_id
         left join private.auto_apply_usage usage
           on usage.user_id = $2 and usage.month_start = date_trunc('month', now() at time zone 'UTC')::date
         where application.id = $1 and application.user_id in ($2,$3) and application.status = 'draft'
           and application.opportunity_id::text = any($4::text[])
           and private.auto_apply_block_reason(opportunity) is null
           and not exists (select 1 from private.auto_apply_attempts attempt where attempt.application_id = application.id)`,
        [id, owner, toDatabaseUserId(owner), eligibleConfig.pilotIds, planTier],
      );
      // Avoid calling the browser for a new attempt when the learner has no runs left.
      // The start transaction below still owns the charge and checks concurrent starts.
      if (rows[0]?.allowanceExhausted) {
        throw new HttpException(
          "Monthly Auto Apply limit reached",
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      if (rows[0]) {
        const { opportunityId, catalogUrl, fallbackCatalogUrl } = rows[0];
        const supported =
          verifyForm &&
          (await this.worker.supportsOpportunity(
            opportunityId,
            true,
            catalogUrl,
            fallbackCatalogUrl,
          ));
        const readiness = supported
          ? await this.worker.verifyOpportunityForm(
              opportunityId,
              catalogUrl,
              fallbackCatalogUrl,
              true,
            )
          : "unavailable";
        if (readiness === "account")
          throw new ConflictException(
            "Sign in on the provider’s website to continue this application.",
          );
        if (readiness !== "ready")
          throw new ServiceUnavailableException(
            "Auto Apply is temporarily unavailable for this opportunity",
          );
      }
    }
    const cv =
      eligibleConfig && body.cvId
        ? await this.applicationCvSnapshot(owner, body.cvId)
        : null;
    try {
      const { rows } = await pool.query<{ id: string }>(
        "select private.start_auto_apply($1,$2,$3,$4,$5,$6::jsonb) as id",
        [
          owner,
          id,
          planTier,
          toDatabaseUserId(owner),
          eligibleConfig?.pilotIds ?? [],
          cv,
        ],
      );
      const snapshot = await pool.query(
        "select id, state, version from private.auto_apply_attempts where id = $1",
        [rows[0].id],
      );
      if (!snapshot.rows[0])
        throw new NotFoundException("Application not found");
      return snapshot.rows[0];
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      switch (error.message) {
        case "application_not_found":
          throw new NotFoundException("Application not found");
        case "auto_apply_unavailable":
          throw new ConflictException(
            "Auto Apply is unavailable for this opportunity",
          );
        case "auto_apply_opportunity_closed":
          throw new ConflictException("This opportunity has closed.");
        case "auto_apply_applicant_only":
          throw new ConflictException(
            "This provider asks applicants to complete and submit their own applications.",
          );
        case "application_already_progressed":
          throw new ConflictException("Application is no longer a draft");
        case "auto_apply_profile_required":
          throw new PreconditionFailedException(
            "Complete your application profile to continue",
          );
        case "auto_apply_monthly_limit":
          throw new HttpException(
            "Monthly Auto Apply limit reached",
            HttpStatus.TOO_MANY_REQUESTS,
          );
        default:
          throw error;
      }
    }
  }

  async attempt(owner: string, id: string) {
    const { rows } = await pool.query(
      `select attempt.id, attempt.state, attempt.version,
        application.id as "applicationId", application.opportunity_id as "opportunityId",
        (attempt.state in ('queued','running') and
          coalesce(attempt.provider_retry_after > now(), false)) as "waitingForProvider",
        case when attempt.state in ('queued','running') and attempt.provider_retry_after > now()
          then ceil(extract(epoch from attempt.provider_retry_after - now()))::int end as "retryAfterSeconds",
        (attempt.state = 'failed' and not attempt.has_usable_progress and
          attempt.allowance_month is null) as "allowanceRestored",
        ${autoApplyActivityActionSql} as "activityAction",
        case when attempt.state = 'needs_input' then attempt.question end as question,
        case when attempt.state = 'needs_input' then attempt.question_max_length end as "answerMaxLength",
        case when attempt.state = 'needs_input' then attempt.question_answer_hint end as "answerHint",
        (attempt.state = 'needs_input' and attempt.question_save_phone) as "savePhoneOffered",
        (attempt.state = 'needs_input' and attempt.question_statement) as "statementRequested",
        (attempt.state = 'needs_input' and attempt.question_statement and attempt.question_statement_retryable
          and not attempt.statement_retry_used) as "statementRetryAvailable",
        case when attempt.state = 'needs_input' then attempt.question_choices end as choices,
        case when attempt.state = 'needs_input' then attempt.question_selection_mode end as "selectionMode",
        attempt.question_attachment as "attachmentRequired",
        case when attempt.state = 'needs_input' and (attempt.question_attachment or attempt.question_cv) then (
          select coalesce(sum((selected.value->>'bytes')::int), 0)::int
          from jsonb_each(coalesce(attempt.supporting_documents, '{}'::jsonb)) selected
          where selected.key <> attempt.question
        ) end as "earlierDocumentBytes",
        (attempt.supporting_documents is not null or attempt.supporting_document is not null) as "hasDocuments",
        attempt.question_cv as "cvRequested",
        case when attempt.state = 'needs_review' then attempt.review end as review,
        (attempt.state = 'needs_review' and attempt.reviewing_on_provider) as "reviewingOnProvider",
        (application.status = 'draft' and attempt.previous_answers is not null
          and (attempt.state = 'needs_review' or (attempt.state = 'failed' and attempt.failure_reason = 'mapping_changed')))
          as "hasPreviousAnswers",
        attempt.provider_receipt as receipt,
        case when attempt.state = 'submitted' and attempt.provider_receipt is not null then 'confirmed'
          when attempt.state = 'submitted' then 'self_reported'
          when attempt.state = 'unconfirmed' then 'pending'
          when attempt.state = 'submitting' then 'sending'
          else null end as "receiptStatus",
        opportunity.title,
        (attempt.state = 'submitted' and attempt.provider_receipt is null) as "manuallySubmitted",
        attempt.handoff_required as "handoffRequired",
        attempt.handoff_step_url as "handoffStepUrl",
        attempt.handoff_catalog_fingerprint as "handoffCatalogFingerprint",
        opportunity.application_url as "providerUrl", opportunity.apply_url as "fallbackProviderUrl",
        attempt.destination_host as "destinationHost", attempt.failure_reason as "failureReason",
        private.auto_apply_block_reason(opportunity) as "blockReason",
        (attempt.mapping_revision is not null) as "hasMapping",
        (application.status = 'draft') as "applicationIsDraft",
        (attempt.lease_until is null) as "submissionNotClaimed"
       from private.auto_apply_attempts attempt
       join public.opportunity_applications application on application.id = attempt.application_id
       left join public.opportunities opportunity on opportunity.id = application.opportunity_id
       where attempt.id = $1 and application.user_id in ($2,$3)`,
      [id, owner, toDatabaseUserId(owner)],
    );
    if (!rows.length) throw new NotFoundException("Attempt not found");
    const {
      applicationIsDraft,
      submissionNotClaimed,
      hasMapping,
      providerUrl,
      fallbackProviderUrl,
      handoffStepUrl,
      handoffCatalogFingerprint,
      earlierDocumentBytes,
      hasDocuments,
      blockReason,
      ...attempt
    } = rows[0];
    const config = autoApplyProviderConfig();
    const applicantOnly = blockReason === "applicant_only";
    const awaitingReceipt = attempt.state === "unconfirmed";
    const needsProvider =
      attempt.state === "needs_input" && attempt.handoffRequired;
    const providerFallback =
      blockReason === null &&
      applicationIsDraft &&
      attempt.state === "failed" &&
      ["mapping_changed", "provider_busy", "provider_unavailable"].includes(
        attempt.failureReason,
      );
    const readyReview =
      applicationIsDraft &&
      blockReason === null &&
      hasMapping &&
      attempt.state === "needs_review";
    const listing =
      awaitingReceipt ||
      needsProvider ||
      applicantOnly ||
      providerFallback ||
      readyReview ||
      attempt.reviewingOnProvider
        ? (providerHttpsUrl(providerUrl) ??
          providerHttpsUrl(fallbackProviderUrl))
        : null;
    const step =
      listing && needsProvider && !applicantOnly
        ? providerHandoffStepUrl(handoffStepUrl)
        : null;
    const exactStep =
      listing &&
      step &&
      (handoffCatalogFingerprint
        ? handoffCatalogFingerprint ===
          catalogFingerprint(providerUrl, fallbackProviderUrl)
        : step.origin === listing.origin) &&
      step.href !== listing.href
        ? step
        : null;
    return {
      ...attempt,
      ...(attempt.state === "needs_input" &&
      (attempt.attachmentRequired || attempt.cvRequested)
        ? {
            attachmentBytesRemaining: Math.max(
              0,
              maxSupportingPdfBytes - (earlierDocumentBytes ?? 0),
            ),
            canResetDocuments:
              applicationIsDraft &&
              blockReason === null &&
              Boolean(hasDocuments),
          }
        : {}),
      statementRetryAvailable: Boolean(
        attempt.statementRetryAvailable &&
        applicationIsDraft &&
        blockReason === null &&
        config?.pilotIds.includes(attempt.opportunityId),
      ),
      listingClosed: blockReason === "opportunity_closed",
      applicantOnly,
      handoffUrl: exactStep?.href ?? listing?.href ?? null,
      exactHandoff: Boolean(exactStep),
      canPreviewCv:
        applicationIsDraft &&
        blockReason === null &&
        hasMapping &&
        attempt.state === "needs_review" &&
        Boolean(
          config?.cvPreviewEndpoint &&
          config.pilotIds.includes(attempt.opportunityId),
        ),
      canCheckReceipt: awaitingReceipt && Boolean(autoApplyReceiptConfig()),
      canStartManualSubmission:
        readyReview && Boolean(listing) && !attempt.reviewingOnProvider,
      canRecordManualSubmission:
        applicationIsDraft &&
        (awaitingReceipt ||
          needsProvider ||
          attempt.reviewingOnProvider ||
          (attempt.state === "failed" &&
            (providerFallback ||
              applicantOnly ||
              attempt.failureReason === "mapping_changed"))),
      canCancel:
        applicationIsDraft &&
        !attempt.reviewingOnProvider &&
        ([
          "queued",
          "running",
          "paused",
          "needs_input",
          "needs_review",
        ].includes(attempt.state) ||
          (attempt.state === "submitting" && submissionNotClaimed)),
      canPause:
        applicationIsDraft && ["queued", "running"].includes(attempt.state),
      canResume:
        applicationIsDraft &&
        blockReason === null &&
        attempt.state === "paused" &&
        Boolean(config?.pilotIds.includes(attempt.opportunityId)),
      canRetry:
        applicationIsDraft &&
        blockReason === null &&
        (["failed", "cancelled"].includes(attempt.state) || needsProvider) &&
        Boolean(config?.pilotIds.includes(attempt.opportunityId)),
      canSubmit: false,
      submissionUnavailable: false,
    };
  }

  async answer(
    owner: string,
    id: string,
    body: { answer: string; version: number; rememberPhone?: true },
  ) {
    const phone = body.rememberPhone
      ? body.answer.replace(/[ ().-]/g, "")
      : null;
    if (
      phone !== null &&
      (!applicationPhone.safeParse(body.answer).success ||
        !/^\+[1-9]\d{6,14}$/.test(phone))
    ) {
      throw new UnprocessableEntityException(
        "Use an international phone number beginning with + to save it.",
      );
    }
    const { rows } = await pool.query(
      `with answered as (
       update private.auto_apply_attempts attempt
       set answers = attempt.answers || jsonb_build_object(attempt.version::text,
         jsonb_build_object('question', attempt.question, 'answer', $4::text)),
         state = 'queued', question = null, question_choices = null, question_selection_mode = null, question_save_phone = false, question_cv = false,
         question_max_length = null, question_statement = false, question_statement_retryable = false, question_answer_hint = null, version = attempt.version + 1
       from public.opportunity_applications application
       join public.opportunities opportunity on opportunity.id = application.opportunity_id
       where attempt.id = $1 and application.id = attempt.application_id
         and application.user_id in ($2,$3) and application.status = 'draft'
         and attempt.state = 'needs_input' and attempt.version = $5 and not attempt.handoff_required and not attempt.question_attachment
         and (attempt.question_choices is null or private.auto_apply_choices_value_allowed(attempt.question_choices, $4::text, attempt.question_selection_mode))
         and (attempt.question_max_length is null or
           private.auto_apply_review_value_fits(jsonb_build_object('maxLength', attempt.question_max_length), $4::text))
         and ($6::text is null or attempt.question_save_phone)
         and private.auto_apply_block_reason(opportunity) is null
       returning attempt.id, attempt.owner_id
       ), saved_phone as (
         update private.auto_apply_profiles profile
         set contact_phone = $6::text, version = profile.version + 1
         from answered
         where profile.user_id = answered.owner_id and $6::text is not null
           and btrim(profile.contact_phone) = ''
         returning profile.user_id
       )
       select answered.id,
         case when $6::text is not null then exists (select 1 from saved_phone) end as "phoneSaved"
       from answered`,
      [id, owner, toDatabaseUserId(owner), body.answer, body.version, phone],
    );
    if (!rows.length) {
      const current = await this.attempt(owner, id);
      if (current.listingClosed)
        throw new ConflictException("This opportunity has closed.");
      if (current.applicantOnly)
        throw new ConflictException(
          "Complete and submit your own application on the provider’s website.",
        );
      if (
        current.state === "needs_input" &&
        current.version === body.version &&
        current.answerMaxLength &&
        body.answer.length > current.answerMaxLength
      ) {
        throw new UnprocessableEntityException(
          `Enter up to ${current.answerMaxLength} characters for this answer.`,
        );
      }
      if (
        current.state === "needs_input" &&
        current.version === body.version &&
        current.choices
      ) {
        throw new UnprocessableEntityException(
          "Check your selections against the provider's available options.",
        );
      }
      throw new ConflictException(
        "This question has changed. Refresh the attempt.",
      );
    }
    return phone === null ? { id: rows[0].id } : rows[0];
  }
}
