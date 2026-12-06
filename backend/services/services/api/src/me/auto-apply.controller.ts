import {
  AutoApplyLaunchService,
  applicationPhone,
} from "./auto-apply-launch.service";
import {
  BadRequestException,
  Body,
  Put,
  ConflictException,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpException,
  HttpStatus,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  PayloadTooLargeException,
  Post,
  Query,
  ServiceUnavailableException,
  UnprocessableEntityException,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { Throttle } from "@nestjs/throttler";
import { memoryStorage } from "multer";
import { extractText } from "../uploads/extract-text";
import { UploadsService } from "../uploads/uploads.service";
import { CvEditorService } from "../cv/cv-editor.service";
import { CurrentUser } from "../auth";
import { BillingService } from "../billing/billing.service";
import { toDatabaseUserId } from "../common/user-id";
import {
  AutoApplyWorker,
  autoApplyProviderConfig,
  maxSupportingPdfBytes,
  validProviderChoice,
  type SupportingDocument,
} from "./auto-apply-worker.service";
import { pool } from "../db";
import { z } from "zod";
import { ZodValidationPipe } from "../common/zod-validation.pipe";

const answerSchema = z
  .object({
    answer: z.string().trim().min(1).max(4000),
    rememberPhone: z.literal(true).optional(),
    version: z.number().int().positive(),
  })
  .strict();

const attachmentSchema = z
  .object({
    uploadId: z.string().uuid(),
    version: z.number().int().positive(),
    fieldIndex: z.number().int().min(0).max(59).optional(),
  })
  .strict();

const cvSelectionSchema = z
  .object({ cvId: z.string().uuid(), version: z.number().int().positive() })
  .strict();

const cvPreviewSchema = z
  .object({
    version: z.number().int().positive(),
    fieldIndex: z.number().int().min(0).max(59),
  })
  .strict();
const maxCvPreviewBytes = 512 * 1024;

const controlSchema = z
  .object({
    action: z.enum(["cancel", "retry", "reset_documents", "pause", "resume"]),
    version: z.number().int().positive(),
  })
  .strict();

const reviewSchema = z
  .object({
    version: z.number().int().positive(),
    values: z.array(z.string().trim().max(16000)).min(1).max(60),
  })
  .strict();

const activitySchema = z
  .object({
    activityId: z.string().min(1).max(128),
    token: z.string().max(256),
    platform: z.enum(["ios", "android"]).default("ios"),
  })
  .strict()
  .refine(
    ({ token, platform }) =>
      platform === "ios"
        ? /^[a-f0-9]{64,256}$/i.test(token)
        : /^(?:ExponentPushToken|ExpoPushToken)\[[\w-]+\]$/.test(token),
    "Invalid activity token",
  );

const applicationName = z.string().trim().max(200);
const applicationEmail = z
  .string()
  .trim()
  .max(254)
  .pipe(z.union([z.literal(""), z.email()]));
const educationText = z.string().trim().max(160);
const educationSchema = z
  .object({
    school: educationText,
    degree: educationText,
    major: educationText,
    graduationYear: z
      .string()
      .trim()
      .regex(/^(?:[1-9]\d{3})?$/),
  })
  .strict();
const emptyEducation = {
  school: "",
  degree: "",
  major: "",
  graduationYear: "",
};

const profileSchema = z
  .object({
    background: z.string().trim().max(8000),
    statement: z.string().trim().max(16000),
    version: z.number().int().nonnegative(),
    contact: z
      .object({
        name: applicationName,
        email: applicationEmail,
        phone: applicationPhone.optional(),
      })
      .strict()
      .optional(),
    education: educationSchema.optional(),
  })
  .strict();

@Controller("me/auto-apply")
export class AutoApplyController {
  constructor(
    private readonly billing: BillingService,
    private readonly cvs: CvEditorService,
    private readonly worker: AutoApplyWorker,
    private readonly uploads: UploadsService,
    private readonly launch: AutoApplyLaunchService = new AutoApplyLaunchService(
      billing,
      cvs,
      worker,
    ),
  ) {}

  @Post("profile/statement-import")
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @UseInterceptors(
    FileInterceptor("file", {
      storage: memoryStorage(),
      limits: { fileSize: 2 * 1024 * 1024, files: 1, fields: 0 },
    }),
  )
  async importStatement(
    @UploadedFile() file?: { buffer: Buffer; mimetype: string },
  ) {
    if (!file?.buffer?.length)
      throw new BadRequestException("Choose a statement file");
    if (
      ![
        "text/plain",
        "application/pdf",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      ].includes(file.mimetype)
    ) {
      throw new BadRequestException(
        "Choose a PDF, DOCX or plain text statement",
      );
    }
    let statement: string;
    try {
      statement = await extractText(file.buffer, file.mimetype);
    } catch {
      throw new UnprocessableEntityException("The file could not be read");
    }
    if (!statement || statement.length > 16000) {
      throw new UnprocessableEntityException(
        "Choose a readable statement with up to 16,000 characters",
      );
    }
    return { statement };
  }

  @Get("profile")
  async profile(
    @CurrentUser("authId") owner: string,
    @Query("includeSavedDetails") includeSavedDetails?: string,
  ) {
    const { rows } = await pool.query<{
      background: string;
      statement: string;
      version: number;
      contact_name: string;
      contact_email: string;
      contact_phone: string;
      education: z.infer<typeof educationSchema> | null;
    }>(
      `select background, statement, version, contact_name, contact_email, contact_phone, education
       from private.auto_apply_profiles where user_id=$1`,
      [owner],
    );
    if (rows[0]) {
      const {
        contact_name,
        contact_email,
        contact_phone,
        education,
        ...profile
      } = rows[0];
      if (includeSavedDetails !== "true") return profile;
      const saved =
        education ??
        (
          await pool.query<{ education: Partial<typeof emptyEducation> }>(
            "select private.auto_apply_saved_education($1,$2) as education",
            [owner, toDatabaseUserId(owner)],
          )
        ).rows[0]?.education;
      return {
        ...profile,
        contact: {
          name: contact_name,
          email: contact_email,
          phone: contact_phone,
        },
        education: { ...emptyEducation, ...saved },
      };
    }
    const empty = { background: "", statement: "", version: 0 };
    if (includeSavedDetails !== "true") return empty;

    const { rows: learnerProfiles } = await pool.query<{
      school: string | null;
      major: string | null;
      degree: string | null;
      grad_year: number | null;
      skills: (string | null)[] | null;
      interests: (string | null)[] | null;
      full_name: string | null;
      email: string | null;
    }>(
      `select school, major, degree, grad_year, skills, interests, full_name, email
       from public.profiles where user_id in ($1, $2)
       order by (user_id = $1) desc limit 1`,
      [owner, toDatabaseUserId(owner)],
    );
    const learner = learnerProfiles[0];
    const name = applicationName.safeParse(learner?.full_name);
    const email = applicationEmail.safeParse(learner?.email);
    const list = (items: (string | null)[] | null) =>
      (items ?? [])
        .slice(0, 20)
        .map((item) => item?.trim())
        .filter(Boolean)
        .join(", ");
    const facts = learner
      ? [
          ["School", learner.school],
          ["Degree", learner.degree],
          ["Field of study", learner.major],
          ["Graduation year", learner.grad_year?.toString()],
          ["Skills", list(learner.skills)],
          ["Interests", list(learner.interests)],
        ].flatMap(([label, value]) =>
          value?.trim() ? [`${label}: ${value.trim()}`] : [],
        )
      : [];
    return {
      ...empty,
      suggestedBackground: facts.join("\n").slice(0, 8000),
      suggestedExperience: facts
        .filter((fact) => /^(Skills|Interests): /.test(fact))
        .join("\n")
        .slice(0, 8000),
      education: {
        school: learner?.school?.trim().slice(0, 160) ?? "",
        degree: learner?.degree?.trim().slice(0, 160) ?? "",
        major: learner?.major?.trim().slice(0, 160) ?? "",
        graduationYear:
          learner?.grad_year &&
          learner.grad_year >= 1000 &&
          learner.grad_year <= 9999
            ? String(learner.grad_year)
            : "",
      },
      contact: {
        name: name.success ? name.data : "",
        email: email.success ? email.data : "",
        phone: "",
      },
    };
  }

  @Put("profile")
  async saveProfile(
    @CurrentUser("authId") owner: string,
    @Body(new ZodValidationPipe(profileSchema))
    body: z.infer<typeof profileSchema>,
  ) {
    const query =
      body.version === 0
        ? `insert into private.auto_apply_profiles(user_id, background, statement, contact_name, contact_email, education, contact_phone)
         values ($1,$2,$3,coalesce($4,''),coalesce($5,''),$6::jsonb,coalesce($7,'')) on conflict do nothing returning version`
        : `update private.auto_apply_profiles set background=$2, statement=$3, version=version+1,
         contact_name=coalesce($4,contact_name), contact_email=coalesce($5,contact_email),
         education=coalesce($6::jsonb,education), contact_phone=coalesce($7,contact_phone)
         where user_id=$1 and version=$8 returning version`;
    const values: (string | number | null)[] = [
      owner,
      body.background,
      body.statement,
      body.contact?.name ?? null,
      body.contact?.email ?? null,
      body.education ? JSON.stringify(body.education) : null,
      body.contact?.phone ?? null,
    ];
    if (body.version) values.push(body.version);
    const { rows } = await pool.query(query, values);
    if (!rows.length)
      throw new ConflictException(
        "Your application profile changed on another device",
      );
    return rows[0];
  }

  @Delete("profile")
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  async clearProfile(
    @CurrentUser("authId") owner: string,
    @Body(
      new ZodValidationPipe(
        z.object({ version: z.number().int().positive() }).strict(),
      ),
    )
    body: { version: number },
  ) {
    // Keep the version increasing so a stale edit cannot recreate cleared details.
    // An attempt already holds its own snapshot of the details reviewed for that run.
    const { rows } = await pool.query<{ version: number }>(
      `update private.auto_apply_profiles
       set background = '', statement = '', contact_name = '', contact_email = '', contact_phone = '',
         education = '{}'::jsonb, version = version + 1
       where user_id = $1 and version = $2 returning version`,
      [owner, body.version],
    );
    if (!rows.length)
      throw new ConflictException(
        "Your application profile changed on another device",
      );
    return rows[0];
  }

  @Get("allowance")
  async allowance(@CurrentUser("authId") owner: string) {
    return this.launch.allowance(owner);
  }

  @Get("cvs")
  listCvs(@CurrentUser("authId") owner: string) {
    return this.launch.listCvs(owner);
  }

  @Get("opportunities/:id/suggested-cv")
  async suggestedCv(
    @CurrentUser("authId") owner: string,
    @Param("id", new ParseUUIDPipe()) id: string,
  ) {
    const { rows } = await pool.query(
      "select title, left(eligibility_criteria, 2500) as criteria, skills from opportunities where id = $1 and status = 'active'",
      [id],
    );
    if (!rows[0]) throw new NotFoundException("Active opportunity not found");
    return {
      cv: await this.cvs.suggestForListing(
        owner,
        rows[0].title,
        rows[0].criteria ?? "",
        rows[0].skills ?? [],
      ),
    };
  }

  @Get("opportunities/:id")
  async opportunity(
    @CurrentUser("authId") owner: string,
    @Param("id", new ParseUUIDPipe()) id: string,
  ) {
    return this.launch.opportunity(owner, id);
  }

  private pilotOpportunityIds() {
    return autoApplyProviderConfig()?.pilotIds ?? [];
  }

  @Get("attempts/:id")
  async attempt(
    @CurrentUser("authId") owner: string,
    @Param("id", new ParseUUIDPipe()) id: string,
  ) {
    return this.launch.attempt(owner, id);
  }

  @Get("attempts/:id/previous-answers")
  @Header("Cache-Control", "no-store")
  async previousAnswers(
    @CurrentUser("authId") owner: string,
    @Param("id", new ParseUUIDPipe()) id: string,
  ) {
    const { rows } = await pool.query<{
      version: number;
      answers: { label: string; value: string }[];
    }>(
      `select attempt.version, coalesce((
         select jsonb_agg(saved.answer order by saved.position)
         from jsonb_array_elements(attempt.previous_answers) with ordinality as saved(answer, position)
         where not exists (
           select 1 from jsonb_array_elements(attempt.review) as active_field(answer)
           where attempt.state = 'needs_review'
             and active_field.answer ->> 'label' = saved.answer ->> 'label'
             and active_field.answer ->> 'value' = saved.answer ->> 'value'
         )
       ), '[]'::jsonb) as answers
       from private.auto_apply_attempts attempt
       join public.opportunity_applications application on application.id = attempt.application_id
       where attempt.id = $1 and application.user_id in ($2,$3) and application.status = 'draft'
         and attempt.previous_answers is not null
         and (attempt.state = 'needs_review' or (attempt.state = 'failed' and attempt.failure_reason = 'mapping_changed'))`,
      [id, owner, toDatabaseUserId(owner)],
    );
    if (!rows.length)
      throw new NotFoundException("Previous answers are unavailable");
    return rows[0];
  }

  @Post("attempts/:id/cv-preview")
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  async previewCv(
    @CurrentUser("authId") owner: string,
    @Param("id", new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(cvPreviewSchema))
    body: z.infer<typeof cvPreviewSchema>,
  ) {
    const attempt = await this.attempt(owner, id);
    if (attempt.state !== "needs_review" || attempt.version !== body.version)
      throw new ConflictException(
        "Refresh the application before opening the CV.",
      );
    const field = attempt.review?.[body.fieldIndex];
    if (
      field?.attachment?.type !== "pdf" ||
      field.attachment.uploadId ||
      typeof field.value !== "string" ||
      !field.value.trim()
    )
      throw new NotFoundException("Generated CV not found");
    const config = autoApplyProviderConfig();
    if (!attempt.canPreviewCv || !config?.cvPreviewEndpoint)
      throw new ServiceUnavailableException(
        "CV preview is temporarily unavailable.",
      );

    try {
      const response = await fetch(config.cvPreviewEndpoint, {
        method: "POST",
        redirect: "error",
        headers: {
          Authorization: `Bearer ${config.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ value: field.value }),
        signal: AbortSignal.timeout(12_000),
      });
      if (
        !response.ok ||
        response.headers.get("content-type") !== "application/pdf" ||
        !response.body
      ) {
        await response.body?.cancel();
        throw new Error();
      }
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        for (;;) {
          const part = await reader.read();
          if (part.done) break;
          size += part.value.length;
          if (size > maxCvPreviewBytes) {
            await reader.cancel();
            throw new Error();
          }
          chunks.push(part.value);
        }
      } finally {
        reader.releaseLock();
      }
      const pdf = Buffer.concat(chunks, size);
      if (pdf.subarray(0, 5).toString("ascii") !== "%PDF-") throw new Error();
      return { pdf: pdf.toString("base64") };
    } catch {
      throw new ServiceUnavailableException(
        "CV preview is temporarily unavailable.",
      );
    }
  }

  @Post("attempts/:id/check-receipt")
  @Throttle({ default: { limit: 4, ttl: 60_000 } })
  async checkReceipt(
    @CurrentUser("authId") owner: string,
    @Param("id", new ParseUUIDPipe()) id: string,
  ) {
    const current = await this.attempt(owner, id);
    if (!current.canCheckReceipt) return current;
    await this.worker.reconcileReceipt(id, current.version);
    return this.attempt(owner, id);
  }

  @Post("attempts/:id/manual-review")
  @HttpCode(200)
  async setManualReview(
    @CurrentUser("authId") owner: string,
    @Param("id", new ParseUUIDPipe()) id: string,
    @Body(
      new ZodValidationPipe(
        z
          .object({
            version: z.number().int().positive(),
            enabled: z.boolean(),
          })
          .strict(),
      ),
    )
    body: { version: number; enabled: boolean },
  ) {
    const current = await this.attempt(owner, id);
    if (
      current.version !== body.version ||
      !(body.enabled
        ? current.canStartManualSubmission
        : current.reviewingOnProvider)
    ) {
      throw new ConflictException(
        "Refresh the draft before switching how to submit.",
      );
    }
    const { rows } = await pool.query(
      `update private.auto_apply_attempts attempt
       set reviewing_on_provider = $5, version = attempt.version + 1
       from public.opportunity_applications application
       join public.opportunities opportunity on opportunity.id = application.opportunity_id
       where attempt.id = $1 and application.id = attempt.application_id
         and application.user_id in ($2,$3) and application.status = 'draft'
         and attempt.state = 'needs_review' and attempt.version = $4
         and (not $5::boolean or private.auto_apply_block_reason(opportunity) is null)
       returning attempt.id`,
      [id, owner, toDatabaseUserId(owner), body.version, body.enabled],
    );
    if (!rows.length)
      throw new ConflictException(
        "Refresh the draft before switching how to submit.",
      );
    return this.attempt(owner, id);
  }

  @Post("attempts/:id/manual-submission")
  async recordManualSubmission(
    @CurrentUser("authId") owner: string,
    @Param("id", new ParseUUIDPipe()) id: string,
    @Body(
      new ZodValidationPipe(
        z.object({ version: z.number().int().positive() }).strict(),
      ),
    )
    body: { version: number },
  ) {
    try {
      await pool.query(
        `with tracker as materialized (
           select application.id
           from public.opportunity_applications application
           join private.auto_apply_attempts attempt on attempt.application_id = application.id
           where attempt.id = $1 and application.user_id in ($2,$3) and application.status = 'draft'
           for update of application nowait
         ), eligible as materialized (
           select attempt.application_id
           from tracker
           join private.auto_apply_attempts attempt on attempt.application_id = tracker.id
           join public.opportunity_applications application on application.id = tracker.id
           join public.opportunities opportunity on opportunity.id = application.opportunity_id
           where attempt.version = $4 and (
             attempt.state = 'unconfirmed'
             or (attempt.state = 'needs_review' and attempt.reviewing_on_provider)
             or (attempt.state = 'needs_input' and attempt.handoff_required)
             or (attempt.state = 'failed' and (
               attempt.failure_reason = 'mapping_changed'
               or (attempt.failure_reason in ('provider_busy','provider_unavailable')
                 and private.auto_apply_block_reason(opportunity) is null)
               or private.auto_apply_block_reason(opportunity) = 'applicant_only'
             ))
           )
           for update of attempt nowait
         )
         update public.opportunity_applications application
         set status = 'submitted', submitted_at = coalesce(application.submitted_at, now())
         from eligible where application.id = eligible.application_id`,
        [id, owner, toDatabaseUserId(owner), body.version],
      );
    } catch (error) {
      if (
        !(
          typeof error === "object" &&
          error &&
          "code" in error &&
          error.code === "55P03"
        )
      )
        throw error;
      throw new ConflictException(
        "Auto Apply is updating this application. Refresh its status before recording the submission.",
      );
    }
    const current = await this.attempt(owner, id);
    if (current.state === "submitted") return current;
    throw new ConflictException(
      "Refresh the application status before recording the submission.",
    );
  }

  @Post("attempts/:id/control")
  async controlAttempt(
    @CurrentUser("authId") owner: string,
    @Param("id", new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(controlSchema))
    body: z.infer<typeof controlSchema>,
  ) {
    if (body.action === "pause" || body.action === "resume") {
      const pause = body.action === "pause";
      const config = autoApplyProviderConfig();
      const { rows } = await pool.query(
        `update private.auto_apply_attempts attempt
         set state = case when $5::boolean then 'paused' else 'queued' end,
           lease_until = null, version = attempt.version + 1
         from public.opportunity_applications application
         join public.opportunities opportunity on opportunity.id = application.opportunity_id
         where attempt.id = $1 and application.id = attempt.application_id
           and application.user_id in ($2,$3) and application.status = 'draft'
           and attempt.version = $4
           and (
             ($5::boolean and attempt.state in ('queued','running'))
             or (not $5::boolean and attempt.state = 'paused'
               and application.opportunity_id::text = any($6::text[])
               and private.auto_apply_block_reason(opportunity) is null)
           )
         returning attempt.id, attempt.state, attempt.version`,
        [
          id,
          owner,
          toDatabaseUserId(owner),
          body.version,
          pause,
          config?.pilotIds ?? [],
        ],
      );
      if (rows.length) return rows[0];
      await this.attempt(owner, id);
      throw new ConflictException(
        "The attempt changed. Refresh to see whether it can still be changed.",
      );
    }
    const resetDocuments = body.action === "reset_documents";
    const retry = body.action !== "cancel";
    const { rows } = await pool.query(
      `update private.auto_apply_attempts attempt
       set state = case when $5::boolean then 'queued' else 'cancelled' end,
         question = null, question_choices = null, question_selection_mode = null, question_save_phone = false, question_attachment = false, question_cv = false,
         handoff_required = false, handoff_step_url = null, handoff_catalog_fingerprint = null,
         review = case when $5::boolean and attempt.handoff_required then attempt.review end,
         mapping_revision = case when $5::boolean and attempt.handoff_required then attempt.mapping_revision end,
         supporting_document = case when not $7::boolean then attempt.supporting_document end,
         supporting_documents = case when not $7::boolean then attempt.supporting_documents end,
         destination_host = null, failure_reason = null,
         lease_until = null, version = attempt.version + 1, provider_busy_retries = 0, provider_retry_after = null
       from public.opportunity_applications application
       join public.opportunities opportunity on opportunity.id = application.opportunity_id
       where attempt.id = $1 and application.id = attempt.application_id
         and application.user_id in ($2,$3) and application.status = 'draft'
         and attempt.version = $4
         and not attempt.reviewing_on_provider
         and (
           ($5::boolean and (
             (not $7::boolean and (
               (attempt.state = 'failed' and (attempt.has_usable_progress or attempt.allowance_month is not null))
               or attempt.state = 'cancelled'
               or (attempt.state = 'needs_input' and attempt.handoff_required)))
             or ($7::boolean and attempt.state = 'needs_input' and attempt.question_attachment
               and (attempt.supporting_documents is not null or attempt.supporting_document is not null))
           )
             and application.opportunity_id::text = any($6::text[]) and private.auto_apply_block_reason(opportunity) is null)
           or (not $5::boolean and (
             attempt.state in ('queued','running','paused','needs_input','needs_review')
             or (attempt.state = 'submitting' and attempt.lease_until is null)
           ))
         )
       returning attempt.id, attempt.state, attempt.version`,
      [
        id,
        owner,
        toDatabaseUserId(owner),
        body.version,
        retry,
        this.pilotOpportunityIds(),
        resetDocuments,
      ],
    );
    if (rows.length) return rows[0];
    const current = await this.attempt(owner, id);
    if (
      body.action === "retry" &&
      current.version === body.version &&
      current.canRetry &&
      current.allowanceRestored
    ) {
      const config = autoApplyProviderConfig();
      if (config) {
        const { planTier } = await this.billing.getStatus(owner);
        try {
          const retried = await pool.query(
            "select * from private.retry_refunded_auto_apply($1,$2,$3,$4,$5,$6)",
            [
              id,
              body.version,
              owner,
              toDatabaseUserId(owner),
              config.pilotIds,
              planTier,
            ],
          );
          if (retried.rows[0]) return retried.rows[0];
        } catch (error) {
          if (
            error instanceof Error &&
            error.message === "auto_apply_monthly_limit"
          ) {
            throw new HttpException(
              { code: "limit", message: "Monthly Auto Apply limit reached" },
              HttpStatus.TOO_MANY_REQUESTS,
            );
          }
          throw error;
        }
      }
    }
    throw new ConflictException(
      "The attempt changed. Refresh to see whether it can still be changed.",
    );
  }

  @Put("attempts/:id/activity")
  async registerActivity(
    @CurrentUser("authId") owner: string,
    @Param("id", new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(activitySchema))
    body: z.infer<typeof activitySchema>,
  ) {
    const legacy = toDatabaseUserId(owner);
    if (body.platform === "android") {
      const result = await pool.query(
        `insert into private.auto_apply_android_activities (attempt_id, token)
         select attempt.id, $4 from private.auto_apply_attempts attempt
         join public.opportunity_applications application on application.id = attempt.application_id
         join public.notification_push_tokens push on push.token = $4 and push.provider = 'expo'
           and push.user_id::text = $3 and push.device->>'platform' = 'android'
         where attempt.id = $1 and application.user_id in ($2,$3)
           and attempt.state not in ('submitted','failed','cancelled','unconfirmed')
         on conflict (attempt_id, token) do update
           set expires_at = greatest(auto_apply_android_activities.expires_at, excluded.expires_at)`,
        [id, owner, legacy, body.token],
      );
      return this.activityRegistrationResult(
        id,
        owner,
        legacy,
        Boolean(result.rowCount),
      );
    }
    const result = await pool.query(
      `insert into private.auto_apply_live_activities (attempt_id, activity_id, token)
       select attempt.id, $4, $5 from private.auto_apply_attempts attempt
       join public.opportunity_applications application on application.id = attempt.application_id
       where attempt.id = $1 and application.user_id in ($2,$3)
         and attempt.state not in ('submitted','failed','cancelled','unconfirmed')
       on conflict (attempt_id, activity_id) do update
         set token = excluded.token, delivered_version = 0, retry_after = now()
         where auto_apply_live_activities.token <> excluded.token`,
      [id, owner, legacy, body.activityId, body.token],
    );
    return this.activityRegistrationResult(
      id,
      owner,
      legacy,
      Boolean(result.rowCount),
    );
  }

  private async activityRegistrationResult(
    id: string,
    owner: string,
    legacy: string,
    updated: boolean,
  ) {
    if (updated) return { updated };
    // A device can finish registering just after the attempt ends, before it has a push binding.
    const { rows } = await pool.query<{
      id: string;
      state: string;
      version: number;
    }>(
      `select attempt.id, attempt.state, attempt.version
       from private.auto_apply_attempts attempt
       join public.opportunity_applications application on application.id = attempt.application_id
       where attempt.id = $1 and application.user_id in ($2,$3)
         and attempt.state in ('submitted','failed','cancelled','unconfirmed')`,
      [id, owner, legacy],
    );
    return { updated, ...(rows[0] ? { progress: rows[0] } : {}) };
  }

  @Put("attempts/:id/review")
  async saveReview(
    @CurrentUser("authId") owner: string,
    @Param("id", new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(reviewSchema))
    body: z.infer<typeof reviewSchema>,
  ) {
    const { rows } = await pool.query(
      `update private.auto_apply_attempts attempt
       set review = (
         select jsonb_agg(
           jsonb_set(case when (field.value -> 'value') is distinct from ($5::jsonb -> ((field.ordinality - 1)::integer))
               then field.value - 'validationHint' else field.value end,
             '{value}', $5::jsonb -> ((field.ordinality - 1)::integer))
           order by field.ordinality
         )
         from jsonb_array_elements(attempt.review) with ordinality as field(value, ordinality)
       ), version = attempt.version + 1
       from public.opportunity_applications application
       where attempt.id = $1 and application.id = attempt.application_id
         and application.user_id in ($2,$3) and application.status = 'draft'
         and attempt.state = 'needs_review' and attempt.version = $4
         and jsonb_array_length(attempt.review) = jsonb_array_length($5::jsonb)
         and not exists (
           select 1 from jsonb_array_elements(attempt.review) with ordinality as field(value, ordinality)
           where (field.value ? 'choices'
             and not private.auto_apply_choices_value_allowed(field.value -> 'choices',
               $5::jsonb ->> ((field.ordinality - 1)::integer), field.value ->> 'selectionMode'))
             or (not (field.value @> '{"optional":true}'::jsonb)
               and ($5::jsonb ->> ((field.ordinality - 1)::integer)) = '')
             or not private.auto_apply_review_value_fits(field.value, $5::jsonb ->> ((field.ordinality - 1)::integer))
             or ((field.value -> 'attachment') ? 'uploadId' and (field.value ->> 'value') is distinct from
               ($5::jsonb ->> ((field.ordinality - 1)::integer)))
         )
       returning attempt.id, attempt.version, attempt.review`,
      [
        id,
        owner,
        toDatabaseUserId(owner),
        body.version,
        JSON.stringify(body.values),
      ],
    );
    if (rows.length) return rows[0];
    const current = await this.attempt(owner, id);
    if (
      current.state === "needs_review" &&
      current.version === body.version &&
      current.review?.length === body.values.length &&
      current.review.some(
        (field: { optional?: boolean }, index: number) =>
          !field.optional && !body.values[index],
      )
    )
      throw new UnprocessableEntityException(
        "Fill in the required answers before saving the draft.",
      );
    if (
      current.state === "needs_review" &&
      current.version === body.version &&
      current.review?.length === body.values.length &&
      current.review.some(
        (field: { maxLength?: number }, index: number) =>
          field.maxLength !== undefined &&
          body.values[index]!.length > field.maxLength,
      )
    )
      throw new UnprocessableEntityException(
        "Shorten answers that exceed the provider's character limits.",
      );
    if (
      current.state === "needs_review" &&
      current.version === body.version &&
      current.review?.length === body.values.length &&
      current.review.some(
        (
          field: {
            choices?: string[];
            selectionMode?: "multiple_required" | "multiple_optional";
          },
          index: number,
        ) =>
          field.choices &&
          !validProviderChoice(
            field.choices,
            body.values[index]!,
            field.selectionMode,
          ),
      )
    ) {
      throw new UnprocessableEntityException(
        "Check your selections against the provider's available options.",
      );
    }
    throw new ConflictException(
      "This draft has changed. Refresh it before editing.",
    );
  }

  @Post("attempts/:id/approve")
  approve(): never {
    throw new ConflictException(
      "Review your application and submit it on the provider’s website.",
    );
  }

  @Post("attempts/:id/retry-statement")
  @HttpCode(200)
  @Throttle({ default: { limit: 4, ttl: 60_000 } })
  async retryStatement(
    @CurrentUser("authId") owner: string,
    @Param("id", new ParseUUIDPipe()) id: string,
    @Body(
      new ZodValidationPipe(
        z.object({ version: z.number().int().positive() }).strict(),
      ),
    )
    body: { version: number },
  ) {
    const { rows } = await pool.query<{ id: string }>(
      `update private.auto_apply_attempts attempt
       set state = 'queued', question = null, question_statement = false, question_max_length = null,
         question_statement_retryable = false, statement_retry_used = true, version = attempt.version + 1
       from public.opportunity_applications application
       join public.opportunities opportunity on opportunity.id = application.opportunity_id
       where attempt.id = $1 and application.id = attempt.application_id
         and application.user_id in ($2,$3) and application.status = 'draft'
         and application.opportunity_id::text = any($5::text[])
         and attempt.state = 'needs_input' and attempt.version = $4
         and attempt.question_statement and attempt.question_statement_retryable and not attempt.statement_retry_used
         and private.auto_apply_block_reason(opportunity) is null
       returning attempt.id`,
      [
        id,
        owner,
        toDatabaseUserId(owner),
        body.version,
        this.pilotOpportunityIds(),
      ],
    );
    if (rows[0]) return rows[0];
    await this.attempt(owner, id);
    throw new ConflictException(
      "This statement draft can no longer be retried. Refresh the application to continue.",
    );
  }

  @Post("attempts/:id/answer")
  async answer(
    @CurrentUser("authId") owner: string,
    @Param("id", new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(answerSchema))
    body: z.infer<typeof answerSchema>,
  ) {
    return this.launch.answer(owner, id, body);
  }

  @Post("attempts/:id/cv")
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  async selectAttemptCv(
    @CurrentUser("authId") owner: string,
    @Param("id", new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(cvSelectionSchema))
    body: z.infer<typeof cvSelectionSchema>,
  ) {
    const current = await this.attempt(owner, id);
    if (
      current.state !== "needs_input" ||
      !current.cvRequested ||
      current.version !== body.version ||
      current.listingClosed ||
      current.applicantOnly
    ) {
      throw new ConflictException(
        "Refresh the application before choosing a CV.",
      );
    }
    const cv = await this.launch.applicationCvSnapshot(owner, body.cvId);
    const { rows } = await pool.query(
      `update private.auto_apply_attempts attempt
       set cv_snapshot = $5::jsonb, state = 'queued', question = null, question_cv = false,
         version = attempt.version + 1
       from public.opportunity_applications application
       join public.opportunities opportunity on opportunity.id = application.opportunity_id
       where attempt.id = $1 and application.id = attempt.application_id
         and application.user_id in ($2,$3) and application.status = 'draft'
         and attempt.state = 'needs_input' and attempt.version = $4 and attempt.question_cv
         and private.auto_apply_block_reason(opportunity) is null
       returning attempt.id, attempt.state, attempt.version`,
      [id, owner, toDatabaseUserId(owner), body.version, cv],
    );
    if (!rows.length)
      throw new ConflictException(
        "Refresh the application before choosing a CV.",
      );
    return rows[0];
  }

  @Post("attempts/:id/attachment")
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  async attachPdf(
    @CurrentUser("authId") owner: string,
    @Param("id", new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(attachmentSchema))
    body: z.infer<typeof attachmentSchema>,
  ) {
    const current = await this.attempt(owner, id);
    if (body.fieldIndex !== undefined) {
      const field = current.review?.[body.fieldIndex];
      if (
        current.state !== "needs_review" ||
        current.version !== body.version ||
        current.listingClosed ||
        current.applicantOnly ||
        field?.attachment?.type !== "pdf" ||
        !field.attachment.uploadId
      ) {
        throw new ConflictException(
          "Refresh the review before replacing a document.",
        );
      }
      return this.replaceReviewedPdf(
        owner,
        id,
        body.version,
        body.fieldIndex,
        field,
        body.uploadId,
      );
    }
    if (
      current.state !== "needs_input" ||
      !current.attachmentRequired ||
      current.version !== body.version ||
      current.listingClosed ||
      current.applicantOnly
    ) {
      throw new ConflictException(
        "Refresh the application before choosing a document.",
      );
    }
    const ownerId = toDatabaseUserId(owner);
    const { name, sha256, bytes } = await this.uploads.getApplicationPdf(
      ownerId,
      body.uploadId,
    );
    if (
      bytes.length > (current.attachmentBytesRemaining ?? maxSupportingPdfBytes)
    )
      throw new PayloadTooLargeException(
        "Supporting PDFs can total up to 10 MB. Choose a smaller PDF.",
      );
    const { rows } = await pool.query(
      `update private.auto_apply_attempts attempt
       set supporting_document = jsonb_build_object('uploadId', $5::text, 'name', $6::text,
         'sha256', $7::text, 'question', attempt.question, 'bytes', $8::int),
         supporting_documents = coalesce(attempt.supporting_documents,
           case when attempt.supporting_document->>'question' is not null then
             jsonb_build_object(attempt.supporting_document->>'question', attempt.supporting_document)
           else '{}'::jsonb end)
           || jsonb_build_object(attempt.question, jsonb_build_object(
             'uploadId', $5::text, 'name', $6::text, 'sha256', $7::text, 'question', attempt.question, 'bytes', $8::int)),
         state = 'queued', question = null, question_attachment = false, version = attempt.version + 1
       from public.opportunity_applications application
       join public.opportunities opportunity on opportunity.id = application.opportunity_id
       where attempt.id = $1 and attempt.application_id = application.id
         and application.user_id in ($2,$3) and application.status = 'draft'
         and attempt.state = 'needs_input' and attempt.version = $4 and attempt.question_attachment
         and private.auto_apply_block_reason(opportunity) is null
       returning attempt.id`,
      [
        id,
        owner,
        ownerId,
        body.version,
        body.uploadId,
        name,
        sha256,
        bytes.length,
      ],
    );
    if (!rows.length)
      throw new ConflictException("The application question has changed.");
    return rows[0];
  }

  private async replaceReviewedPdf(
    owner: string,
    id: string,
    version: number,
    index: number,
    field: {
      value: string;
      attachment: { uploadId: string; question?: string };
    },
    uploadId: string,
  ) {
    const ownerId = toDatabaseUserId(owner);
    const changed = new ConflictException(
      "This review changed. Refresh before replacing a document.",
    );
    const {
      rows: [selection],
    } = await pool.query<{
      document: SupportingDocument | null;
      documents: Record<string, SupportingDocument> | null;
    }>(
      `select attempt.supporting_document as document, attempt.supporting_documents as documents
       from private.auto_apply_attempts attempt
       join public.opportunity_applications application on application.id = attempt.application_id
       where attempt.id = $1 and application.user_id in ($2,$3) and application.status = 'draft'
         and attempt.version = $4 and attempt.state = 'needs_review'`,
      [id, owner, ownerId, version],
    );
    if (!selection) throw changed;
    const candidates = selection.documents
      ? Object.values(selection.documents)
      : selection.document
        ? [selection.document]
        : [];
    const matches = candidates.filter(
      (document) =>
        document.uploadId === field.attachment.uploadId &&
        document.name === field.value &&
        (!field.attachment.question ||
          document.question === field.attachment.question),
    );
    if (matches.length !== 1) throw changed;
    const [previous] = matches;

    const replacement = await this.uploads.getApplicationPdf(ownerId, uploadId);
    const documents = field.attachment.question
      ? { ...selection.documents }
      : {};
    let bytes = replacement.bytes.length;
    for (const document of Object.values(documents)) {
      if (document.question === previous.question) continue;
      bytes +=
        document.bytes ??
        (await this.uploads.getApplicationPdf(ownerId, document.uploadId)).bytes
          .length;
      if (bytes > maxSupportingPdfBytes)
        throw new PayloadTooLargeException(
          "Supporting PDFs can total up to 10 MB. Choose a smaller PDF.",
        );
    }
    const updated = {
      uploadId,
      question: previous.question,
      name: replacement.name,
      bytes: replacement.bytes.length,
      sha256: replacement.sha256,
    };
    documents[updated.question] = updated;
    const { rows } = await pool.query(
      `update private.auto_apply_attempts attempt
       set supporting_document = $6::jsonb, supporting_documents = $7::jsonb,
         review = jsonb_set(attempt.review, array[$5::text],
           (attempt.review -> $5::int) || jsonb_build_object('value', $8::text, 'attachment',
             (attempt.review -> $5::int -> 'attachment') || jsonb_build_object('uploadId', $9::text))),
         version = attempt.version + 1
       from public.opportunity_applications application
       join public.opportunities opportunity on opportunity.id = application.opportunity_id
       where attempt.id = $1 and application.id = attempt.application_id
         and application.user_id in ($2,$3) and application.status = 'draft'
         and attempt.state = 'needs_review' and attempt.version = $4
         and private.auto_apply_block_reason(opportunity) is null
       returning attempt.id, attempt.version`,
      [
        id,
        owner,
        ownerId,
        version,
        index,
        JSON.stringify(updated),
        JSON.stringify(documents),
        updated.name,
        uploadId,
      ],
    );
    if (!rows.length) throw changed;
    return rows[0];
  }

  @Post("applications/:id")
  async start(
    @CurrentUser("authId") owner: string,
    @Param("id", new ParseUUIDPipe()) id: string,
    @Body(
      new ZodValidationPipe(
        z.object({ cvId: z.string().uuid().optional() }).strict().default({}),
      ),
    )
    body: { cvId?: string },
  ) {
    return this.launch.start(owner, id, body);
  }
}
