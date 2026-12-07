import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { toDatabaseUserId } from "../common/user-id";
import { pool } from "../db";
import type {
  CreateApplicationDto,
  SaveBookmarkDto,
  UpdateApplicationDto,
  ApplicationEventDto,
} from "./dto/me.dto";

type TableRow = Record<string, unknown>;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// NOTE: every name here must be a real column on `opportunities`. PostgREST
// rejects the ENTIRE select if one is unknown, which silently blanks out all
// hydration (saved/applied screens then render "Opportunity"/"Unknown"). There
// is deliberately no `match_score` — match is computed per user by the ranking
// engine and is not stored on the row; `quality_score` is the stored score.
const OPPORTUNITY_FIELDS = [
  "id",
  "title",
  "category",
  "organization",
  "location",
  "deadline",
  "close_date",
  "image_url",
  "quality_score",
].join(",");

@Injectable()
export class MeService {
  private readonly logger = new Logger(MeService.name);
  private readonly supabase: SupabaseClient | null = null;
  private readonly notificationCountWarnings = new Set<string>();

  constructor() {
    const url = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (url && key) {
      this.supabase = createClient(url, key, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
        },
      });
    }
  }

  async recordOnboardingExposure(userId: string, variant: "control" | "quick") {
    const { error } = await this.client
      .from("opportunity_journey_events")
      .upsert(
        {
          user_id: toDatabaseUserId(userId),
          source: "mobile",
          event_type: "onboarding_exposed",
          idempotency_key: "mobile_quick_onboarding_v1",
          metadata: { variant },
        },
        { onConflict: "user_id,idempotency_key", ignoreDuplicates: true },
      );
    this.throwIfSupabaseError(error, "Could not record onboarding exposure");
    return { recorded: true };
  }

  async listBookmarks(userId: string) {
    const dbUserId = toDatabaseUserId(userId);
    const bookmarks = await this.fetchBookmarkRows(dbUserId);
    const opportunities = await this.fetchOpportunityMap(
      bookmarks.map((bookmark) => this.asString(bookmark.opportunity_id)),
    );

    return bookmarks.map((bookmark) =>
      this.toBookmarkResponse(bookmark, opportunities),
    );
  }

  async getBookmarkStatus(userId: string, opportunityId: string) {
    this.assertUuid(opportunityId, "Opportunity id");
    const dbUserId = toDatabaseUserId(userId);
    const { data, error } = await this.client
      .from("opportunity_bookmarks")
      .select("opportunity_id,saved_at,priority,notes")
      .eq("user_id", dbUserId)
      .eq("opportunity_id", opportunityId)
      .maybeSingle();

    this.throwIfSupabaseError(error, "Could not read bookmark status");

    return {
      saved: Boolean(data),
      bookmark: data ?? null,
    };
  }

  async saveBookmark(
    userId: string,
    opportunityId: string,
    dto: SaveBookmarkDto,
  ) {
    this.assertUuid(opportunityId, "Opportunity id");
    const dbUserId = toDatabaseUserId(userId);
    const now = new Date().toISOString();
    const payload: TableRow = {
      user_id: dbUserId,
      opportunity_id: opportunityId,
      saved_at: now,
      ...(dto.platform && { source_platform: dto.platform }),
      ...(dto.platform === "mobile" &&
        dto.onboardingVariant && { onboarding_variant: dto.onboardingVariant }),
    };

    if (Object.prototype.hasOwnProperty.call(dto, "priority")) {
      payload.priority = dto.priority ?? null;
    }
    if (Object.prototype.hasOwnProperty.call(dto, "notes")) {
      payload.notes = dto.notes ?? null;
    }

    const { data, error } = await this.client
      .from("opportunity_bookmarks")
      .upsert(payload, { onConflict: "user_id,opportunity_id" })
      .select("*")
      .single();

    this.throwIfSupabaseError(error, "Could not save opportunity");

    const opportunities = await this.fetchOpportunityMap([opportunityId]);
    return this.toBookmarkResponse(data as TableRow, opportunities);
  }

  async removeBookmark(userId: string, opportunityId: string) {
    this.assertUuid(opportunityId, "Opportunity id");
    const dbUserId = toDatabaseUserId(userId);
    const { error } = await this.client
      .from("opportunity_bookmarks")
      .delete()
      .eq("user_id", dbUserId)
      .eq("opportunity_id", opportunityId);

    this.throwIfSupabaseError(error, "Could not remove saved opportunity");
    return { success: true };
  }

  async listApplications(userId: string) {
    const applications = await this.fetchApplicationRows(userId);
    if (!applications.length) return [];
    const [hydrated, attempts] = await Promise.all([
      this.hydrateApplications(applications),
      this.loadAutoApplySummaries(
        userId,
        applications.map(({ id }) => this.asString(id)),
      ),
    ]);
    return hydrated.map((application) => {
      const attempt = attempts.get(this.asString(application.id));
      return attempt ? { ...application, auto_apply: attempt } : application;
    });
  }

  private async loadAutoApplySummaries(
    userId: string,
    applicationIds: string[],
  ) {
    const attempts = new Map<
      string,
      {
        id: string;
        state: string;
        receipt: string | null;
        receiptStatus:
          | "confirmed"
          | "self_reported"
          | "pending"
          | "sending"
          | null;
      }
    >();
    if (!process.env.DATABASE_URL) return attempts;
    try {
      const { rows } = await pool.query<{
        application_id: string;
        id: string;
        state: string;
        receipt: string | null;
        receiptStatus:
          | "confirmed"
          | "self_reported"
          | "pending"
          | "sending"
          | null;
      }>(
        `select application_id, id, state, provider_receipt as receipt,
           case when state = 'submitted' and provider_receipt is not null then 'confirmed'
             when state = 'submitted' then 'self_reported'
             when state = 'unconfirmed' then 'pending'
             when state = 'submitting' then 'sending'
             else null end as "receiptStatus"
         from private.auto_apply_attempts
         where application_id = any($1::uuid[]) and owner_id in ($2, $3)`,
        [applicationIds, userId, toDatabaseUserId(userId)],
      );
      for (const {
        application_id,
        id,
        state,
        receipt,
        receiptStatus,
      } of rows) {
        attempts.set(application_id, { id, state, receipt, receiptStatus });
      }
    } catch (error) {
      const code = (error as { code?: string }).code;
      this.logger.warn(
        `Could not load Auto Apply summaries (${code ?? "unknown"})`,
      );
    }
    return attempts;
  }

  async getApplication(userId: string, applicationId: string) {
    this.assertUuid(applicationId, "Application id");
    const { data, error } = await this.client
      .from("opportunity_applications")
      .select("*")
      .in("user_id", [userId, toDatabaseUserId(userId)])
      .eq("id", applicationId)
      .maybeSingle();
    this.throwIfSupabaseError(error, "Could not load application");
    if (!data) throw new NotFoundException("Application not found");
    const [application] = await this.hydrateApplications([data as TableRow]);
    return application;
  }

  async recordApplicationEvent(
    userId: string,
    applicationId: string,
    dto: ApplicationEventDto,
  ) {
    await this.getApplication(userId, applicationId);
    const { error } = await this.client.from("application_events").upsert(
      {
        id: dto.eventId,
        application_id: applicationId,
        user_id: toDatabaseUserId(userId),
        event: dto.event,
      },
      { onConflict: "id", ignoreDuplicates: true },
    );
    this.throwIfSupabaseError(error, "Could not record application event");
    return { recorded: true };
  }

  async createApplication(userId: string, dto: CreateApplicationDto) {
    const dbUserId = toDatabaseUserId(userId);
    // Legacy applications can use the raw authenticated Clerk subject. Find
    // them before inserting the canonical derived ID for a new application.
    const prior = await this.client
      .from("opportunity_applications")
      .select("*")
      .in("user_id", [userId, dbUserId])
      .eq("opportunity_id", dto.opportunityId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    this.throwIfSupabaseError(
      prior.error,
      "Could not read existing application",
    );
    if (prior.data) {
      const [existing] = await this.hydrateApplications([
        prior.data as TableRow,
      ]);
      return existing;
    }
    const now = new Date().toISOString();
    const status = dto.status ?? "draft";
    const payload: TableRow = {
      user_id: dbUserId,
      opportunity_id: dto.opportunityId,
      status,
      metadata: {
        ...(dto.metadata ?? {}),
        ...(dto.metadata?.application_opened_at
          ? { application_opened_at: now }
          : {}),
      },
      updated_at: now,
    };

    if (status === "submitted") {
      payload.submitted_at = now;
    }
    if (Object.prototype.hasOwnProperty.call(dto, "notes")) {
      payload.notes = dto.notes ?? null;
    }

    const { data: inserted, error } = await this.client
      .from("opportunity_applications")
      .upsert(payload, {
        onConflict: "user_id,opportunity_id",
        ignoreDuplicates: true,
      })
      .select("*")
      .maybeSingle();

    this.throwIfSupabaseError(error, "Could not create application");

    // Opening an external form again must never overwrite an existing outcome,
    // notes, or submission timestamp. Status changes use the PATCH endpoint.
    let data = inserted;
    if (!data) {
      const existing = await this.client
        .from("opportunity_applications")
        .select("*")
        .in("user_id", [userId, dbUserId])
        .eq("opportunity_id", dto.opportunityId)
        .maybeSingle();
      this.throwIfSupabaseError(
        existing.error,
        "Could not read existing application",
      );
      data = existing.data;
      if (!data)
        throw new ServiceUnavailableException("Could not create application");
    }

    if (inserted)
      await this.recordOutcomeSignal(dbUserId, dto.opportunityId, status);

    const [application] = await this.hydrateApplications([data as TableRow]);
    return application;
  }

  async updateApplication(
    userId: string,
    applicationId: string,
    dto: UpdateApplicationDto,
  ) {
    this.assertUuid(applicationId, "Application id");
    const dbUserId = toDatabaseUserId(userId);
    const patch: TableRow = {
      updated_at: new Date().toISOString(),
    };

    if (Object.prototype.hasOwnProperty.call(dto, "status")) {
      patch.status = dto.status;
      if (dto.status === "submitted") {
        patch.submitted_at = new Date().toISOString();
      }
    }
    if (Object.prototype.hasOwnProperty.call(dto, "notes")) {
      patch.notes = dto.notes ?? null;
    }
    if (Object.prototype.hasOwnProperty.call(dto, "metadata")) {
      patch.metadata = dto.metadata ?? {};
    }

    let update = this.client
      .from("opportunity_applications")
      .update(patch)
      .eq("id", applicationId)
      .in("user_id", [userId, dbUserId]);
    if (dto.expectedVersion !== undefined)
      update = update.eq("version", dto.expectedVersion);
    const { data, error } = await update.select("*").maybeSingle();

    if (error?.code === "55P03") {
      throw new ConflictException(
        "Auto Apply is updating this application. Check its status before marking it submitted.",
      );
    }
    this.throwIfSupabaseError(error, "Could not update application");
    if (!data) {
      if (dto.expectedVersion !== undefined) {
        const existing = await this.client
          .from("opportunity_applications")
          .select("id,version")
          .eq("id", applicationId)
          .in("user_id", [userId, dbUserId])
          .maybeSingle();
        this.throwIfSupabaseError(
          existing.error,
          "Could not verify application version",
        );
        if (existing.data)
          throw new ConflictException(
            "This application changed in another session. Refresh and review its latest status before trying again.",
          );
      }
      throw new NotFoundException("Application not found");
    }

    if (typeof dto.status === "string") {
      await this.recordOutcomeSignal(
        dbUserId,
        String((data as TableRow).opportunity_id ?? ""),
        dto.status,
        dto.reflection ? { reflection: dto.reflection } : undefined,
      );
    }

    const [application] = await this.hydrateApplications([data as TableRow]);
    return application;
  }

  /**
   * Resolved application outcomes are the only signals that teach the
   * recommendation engine what this user actually WINS (not just what they
   * click). Recorded fire-and-forget — an analytics miss must never fail
   * the user's status update.
   */
  private async recordOutcomeSignal(
    dbUserId: string,
    opportunityId: string,
    status: string,
    details?: Record<string, unknown>,
  ) {
    const signalByStatus: Record<string, string> = {
      offer: "outcome_offer",
      rejected: "outcome_rejected",
      withdrawn: "outcome_withdrawn",
      no_response: "outcome_ghosted",
    };
    const signalType = signalByStatus[status];
    if (!signalType || !opportunityId) return;

    // One outcome signal per (user, opportunity, outcome): repeated saves of
    // the same status (e.g. adding a reflection after marking rejected) merge
    // details into the existing row instead of inflating the signal ledger.
    const { data: existing } = await this.client
      .from("user_opportunity_signals")
      .select("id, details")
      .eq("user_id", dbUserId)
      .eq("opportunity_id", opportunityId)
      .eq("signal_type", signalType)
      .limit(1)
      .maybeSingle();

    if (existing) {
      if (details) {
        await this.client
          .from("user_opportunity_signals")
          .update({
            details: {
              ...((existing.details as Record<string, unknown>) ?? {}),
              ...details,
            },
          })
          .eq("id", existing.id);
      }
      return;
    }

    const { error } = await this.client
      .from("user_opportunity_signals")
      .insert({
        user_id: dbUserId,
        opportunity_id: opportunityId,
        signal_type: signalType,
        signal_value: 1,
        source: "applications",
        context: "application_status_change",
        ...(details ? { details } : {}),
      });
    if (error) {
      this.logger?.warn?.(
        `Could not record ${signalType} signal: ${error.message}`,
      );
    }
  }

  async deleteApplication(
    userId: string,
    applicationId: string,
    discardUnconfirmed = false,
  ) {
    this.assertUuid(applicationId, "Application id");
    const dbUserId = toDatabaseUserId(userId);
    const client = await pool.connect();
    try {
      await client.query("begin");
      // Starting Auto Apply takes the tracker lock before creating an attempt.
      const tracker = await client.query(
        `select id from public.opportunity_applications
         where id = $1 and user_id::text in ($2, $3) for update`,
        [applicationId, userId, dbUserId],
      );
      if (tracker.rowCount) {
        // The worker may already hold the attempt lock while updating the tracker.
        const {
          rows: [attempt],
        } = await client.query<{ state: string }>(
          `select state from private.auto_apply_attempts where application_id = $1 for update nowait`,
          [applicationId],
        );
        if (attempt?.state === "submitting") {
          throw new ConflictException(
            "Auto Apply is submitting this application. Check its status before removing it.",
          );
        }
        if (attempt?.state === "unconfirmed" && !discardUnconfirmed) {
          throw new ConflictException({
            code: "auto_apply_unconfirmed",
            message:
              "The provider may have received this application. Check the provider first. Removing it will stop Edutu from checking for a receipt.",
          });
        }
        await client.query(
          "delete from public.opportunity_applications where id = $1",
          [applicationId],
        );
      }
      await client.query("commit");
      return { success: true };
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      if (
        typeof error === "object" &&
        error &&
        "code" in error &&
        error.code === "55P03"
      ) {
        throw new ConflictException(
          "Auto Apply is updating this application. Refresh its status before removing it.",
        );
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async listDeadlines(userId: string) {
    const dbUserId = toDatabaseUserId(userId);
    const [bookmarks, applications, goals] = await Promise.all([
      this.fetchBookmarkRows(dbUserId),
      this.fetchApplicationRows(userId),
      this.fetchGoalRows(dbUserId),
    ]);
    const opportunities = await this.fetchOpportunityMap([
      ...bookmarks.map((bookmark) => this.asString(bookmark.opportunity_id)),
      ...applications.map((application) =>
        this.asString(application.opportunity_id),
      ),
    ]);

    const deadlines = [
      ...bookmarks.map((bookmark) =>
        this.toOpportunityDeadline("bookmark", bookmark, opportunities),
      ),
      ...applications.map((application) =>
        this.toOpportunityDeadline("application", application, opportunities),
      ),
      ...goals.map((goal) => this.toGoalDeadline(goal)),
    ].filter((deadline): deadline is NonNullable<typeof deadline> =>
      Boolean(deadline),
    );

    deadlines.sort((left, right) => left.daysUntil - right.daysUntil);

    return {
      summary: {
        total: deadlines.length,
        overdue: deadlines.filter((deadline) => deadline.urgency === "overdue")
          .length,
        urgent: deadlines.filter((deadline) => deadline.urgency === "urgent")
          .length,
        soon: deadlines.filter((deadline) => deadline.urgency === "soon")
          .length,
      },
      groups: {
        overdue: deadlines.filter((deadline) => deadline.urgency === "overdue"),
        urgent: deadlines.filter((deadline) => deadline.urgency === "urgent"),
        soon: deadlines.filter((deadline) => deadline.urgency === "soon"),
        later: deadlines.filter((deadline) => deadline.urgency === "later"),
      },
      items: deadlines,
    };
  }

  async getStatusPanel(userId: string, authUserId?: string) {
    const dbUserId = toDatabaseUserId(userId);
    const [bookmarks, applications, goals, notifications] = await Promise.all([
      this.fetchBookmarkRows(dbUserId),
      this.fetchApplicationRows(authUserId || userId),
      this.fetchGoalRows(dbUserId),
      this.fetchNotificationCounts(dbUserId, authUserId),
    ]);

    const opportunities = await this.fetchOpportunityMap([
      ...bookmarks.map((bookmark) => this.asString(bookmark.opportunity_id)),
      ...applications.map((application) =>
        this.asString(application.opportunity_id),
      ),
    ]);

    const deadlines = [
      ...bookmarks.map((bookmark) =>
        this.toOpportunityDeadline("bookmark", bookmark, opportunities),
      ),
      ...applications.map((application) =>
        this.toOpportunityDeadline("application", application, opportunities),
      ),
      ...goals.map((goal) => this.toGoalDeadline(goal)),
    ].filter((deadline): deadline is NonNullable<typeof deadline> =>
      Boolean(deadline),
    );

    deadlines.sort((left, right) => left.daysUntil - right.daysUntil);

    return {
      generatedAt: new Date().toISOString(),
      notifications,
      opportunities: {
        savedCount: bookmarks.length,
        applicationCount: applications.length,
        submittedApplications: applications.filter(
          (application) => application.status === "submitted",
        ).length,
        draftApplications: applications.filter(
          (application) => application.status === "draft",
        ).length,
      },
      goals: {
        totalCount: goals.length,
        activeCount: goals.filter((goal) => goal.status !== "completed").length,
        completedCount: goals.filter((goal) => goal.status === "completed")
          .length,
      },
      deadlines: {
        summary: {
          total: deadlines.length,
          overdue: deadlines.filter(
            (deadline) => deadline.urgency === "overdue",
          ).length,
          urgent: deadlines.filter((deadline) => deadline.urgency === "urgent")
            .length,
          soon: deadlines.filter((deadline) => deadline.urgency === "soon")
            .length,
        },
        next: deadlines.slice(0, 5),
      },
    };
  }

  private get client() {
    if (!this.supabase) {
      throw new ServiceUnavailableException(
        "Supabase service role is not configured",
      );
    }

    return this.supabase;
  }

  private async fetchBookmarkRows(userId: string): Promise<TableRow[]> {
    const { data, error } = await this.client
      .from("opportunity_bookmarks")
      .select("*")
      .eq("user_id", userId)
      .order("saved_at", { ascending: false });

    this.throwIfSupabaseError(error, "Could not load saved opportunities");
    return (data ?? []) as TableRow[];
  }

  private async fetchApplicationRows(userId: string): Promise<TableRow[]> {
    const { data, error } = await this.client
      .from("opportunity_applications")
      .select("*")
      .in("user_id", [userId, toDatabaseUserId(userId)])
      .order("created_at", { ascending: false });

    this.throwIfSupabaseError(error, "Could not load applications");
    return (data ?? []) as TableRow[];
  }

  private async fetchGoalRows(userId: string): Promise<TableRow[]> {
    const { data, error } = await this.client
      .from("goals")
      .select("*")
      .eq("user_id", userId);

    this.throwIfSupabaseError(error, "Could not load goals for deadlines");
    return (data ?? []) as TableRow[];
  }

  private async fetchNotificationCounts(dbUserId: string, authUserId?: string) {
    const userNotificationIds = [
      ...new Set(
        [authUserId, dbUserId].filter((id): id is string => Boolean(id)),
      ),
    ];
    const [
      backendTotal,
      backendUnread,
      userNotificationTotals,
      userNotificationUnread,
    ] = await Promise.all([
      this.countNotifications("notifications", dbUserId),
      this.countNotifications("notifications", dbUserId, true),
      Promise.all(
        userNotificationIds.map((id) =>
          this.countNotifications("user_notifications", id),
        ),
      ),
      Promise.all(
        userNotificationIds.map((id) =>
          this.countNotifications("user_notifications", id, true),
        ),
      ),
    ]);

    return {
      totalCount:
        backendTotal +
        userNotificationTotals.reduce((total, count) => total + count, 0),
      unreadCount:
        backendUnread +
        userNotificationUnread.reduce((total, count) => total + count, 0),
    };
  }

  private async countNotifications(
    table: "notifications" | "user_notifications",
    userId: string,
    unreadOnly = false,
  ) {
    let query = this.client
      .from(table)
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId);

    if (unreadOnly) {
      query = query.is("read_at", null);
    }

    const { count, error } = await query;
    if (!error) return count ?? 0;

    const warningKey = `${table}:${error.message}`;
    if (!this.notificationCountWarnings.has(warningKey)) {
      this.notificationCountWarnings.add(warningKey);
      this.logger.warn(`Could not count ${table}: ${error.message}`);
    }

    return 0;
  }

  private async fetchOpportunityMap(ids: string[]) {
    const uniqueIds = [...new Set(ids.filter(Boolean))];
    if (!uniqueIds.length) return new Map<string, TableRow>();

    let { data, error } = await this.client
      .from("opportunities")
      .select(OPPORTUNITY_FIELDS)
      .in("id", uniqueIds);

    // A single unknown column makes PostgREST reject the whole select, which
    // would blank out every hydrated title/deadline at once. Retry with "*" so
    // schema drift degrades into "slightly wider payload" instead of "every
    // saved card says Opportunity/Unknown".
    if (error) {
      this.logger.warn(
        `Could not hydrate opportunities with explicit fields (${error.message}); retrying with "*"`,
      );
      ({ data, error } = await this.client
        .from("opportunities")
        .select("*")
        .in("id", uniqueIds));
    }

    if (error) {
      this.logger.warn(`Could not hydrate opportunities: ${error.message}`);
      return new Map<string, TableRow>();
    }

    return new Map(
      ((data ?? []) as unknown as TableRow[]).map((opportunity) => [
        this.asString(opportunity.id),
        opportunity,
      ]),
    );
  }

  private async hydrateApplications(applications: TableRow[]) {
    const opportunities = await this.fetchOpportunityMap(
      applications.map((application) =>
        this.asString(application.opportunity_id),
      ),
    );

    return applications.map((application) =>
      this.toApplicationResponse(application, opportunities),
    );
  }

  private toBookmarkResponse(
    bookmark: TableRow,
    opportunities: Map<string, TableRow>,
  ) {
    const opportunityId = this.asString(bookmark.opportunity_id);
    const opportunity = opportunities.get(opportunityId);

    return {
      id: `${this.asString(bookmark.user_id)}:${opportunityId}`,
      user_id: bookmark.user_id,
      opportunity_id: opportunityId,
      saved_at: bookmark.saved_at ?? bookmark.created_at ?? null,
      created_at: bookmark.saved_at ?? bookmark.created_at ?? null,
      priority: bookmark.priority ?? null,
      notes: bookmark.notes ?? null,
      opportunity_title: this.asString(opportunity?.title) || "Opportunity",
      opportunity_category: this.asString(opportunity?.category) || "General",
      opportunity_deadline:
        opportunity?.deadline ?? opportunity?.close_date ?? null,
      opportunity_location:
        this.asString(opportunity?.location) ||
        this.asString(opportunity?.organization) ||
        "Worldwide",
      match_percentage: this.toNumber(
        opportunity?.match_score ?? opportunity?.quality_score,
      ),
      opportunity,
    };
  }

  private toApplicationResponse(
    application: TableRow,
    opportunities: Map<string, TableRow>,
  ) {
    const opportunityId = this.asString(application.opportunity_id);
    const opportunity = opportunities.get(opportunityId);

    return {
      ...application,
      id: application.id,
      opportunity_id: opportunityId,
      opportunity_title: this.asString(opportunity?.title) || "Opportunity",
      opportunity_category: this.asString(opportunity?.category) || "General",
      opportunity_deadline:
        opportunity?.deadline ?? opportunity?.close_date ?? null,
      opportunity_location:
        this.asString(opportunity?.location) ||
        this.asString(opportunity?.organization) ||
        "Worldwide",
      opportunity,
    };
  }

  private toOpportunityDeadline(
    type: "bookmark" | "application",
    row: TableRow,
    opportunities: Map<string, TableRow>,
  ) {
    const opportunityId = this.asString(row.opportunity_id);
    const opportunity = opportunities.get(opportunityId);
    const deadline = opportunity?.deadline ?? opportunity?.close_date;
    if (!deadline) return null;

    const daysUntil = this.daysUntil(deadline);
    return {
      id: `${type}:${opportunityId}`,
      type,
      title: this.asString(opportunity?.title) || "Opportunity",
      organization: this.asString(opportunity?.organization) || undefined,
      category: this.asString(opportunity?.category) || "General",
      deadline,
      daysUntil,
      urgency: this.deadlineUrgency(daysUntil),
      sourceId: opportunityId,
      status: type === "application" ? row.status : undefined,
    };
  }

  private toGoalDeadline(goal: TableRow) {
    const status = this.asString(goal.status);
    if (status === "completed" || status === "archived") return null;

    const deadline = goal.target_date ?? goal.deadline;
    if (!deadline) return null;

    const daysUntil = this.daysUntil(deadline);
    return {
      id: `goal:${this.asString(goal.id)}`,
      type: "goal" as const,
      title: this.asString(goal.title) || "Goal",
      category: this.asString(goal.category) || "Goal",
      deadline,
      daysUntil,
      urgency: this.deadlineUrgency(daysUntil),
      sourceId: this.asString(goal.id),
      status,
    };
  }

  private daysUntil(value: unknown) {
    const date = new Date(String(value));
    if (Number.isNaN(date.getTime())) return Number.MAX_SAFE_INTEGER;

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    date.setHours(0, 0, 0, 0);

    return Math.ceil((date.getTime() - today.getTime()) / 86_400_000);
  }

  private deadlineUrgency(daysUntil: number) {
    if (daysUntil < 0) return "overdue";
    if (daysUntil <= 7) return "urgent";
    if (daysUntil <= 30) return "soon";
    return "later";
  }

  private assertUuid(value: string, label: string) {
    if (!UUID_PATTERN.test(value)) {
      throw new BadRequestException(`${label} must be a UUID`);
    }
  }

  private throwIfSupabaseError(
    error: { message?: string } | null,
    fallback: string,
  ) {
    if (!error) return;
    throw new BadRequestException(error.message || fallback);
  }

  private asString(value: unknown) {
    return typeof value === "string" ? value : "";
  }

  private toNumber(value: unknown) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
}
