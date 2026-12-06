import {
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import type { ClerkClient } from "@clerk/backend";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { eq, desc, sql } from "drizzle-orm";
import { AuditService } from "../common/audit";
import { toDatabaseUserId } from "../common/user-id";
import { db } from "../db";
import { creatorApplications, opportunities, profiles } from "../db/schema";
import {
  type AdminAiUsageSummaryResponse,
  type AdminVoiceUsageResponse,
  type AdminDashboardActivity,
  type AdminDashboardResponse,
  type AdminDashboardStats,
  type AdminInvitation,
  type AdminAssignableRole,
  type AdminCurrentUser,
  type AdminInviteResponse,
  type AdminInviteUserDto,
  type AdminUpdateUserRoleDto,
  type AdminUpdateUserRoleResponse,
  type AdminUserRecord,
  type AdminUsersResponse,
  type AdminUsersStats,
  type AdminFunnelStage,
  type AdminFunnelResponse,
} from "./admin.dto";

type ProfileRow = typeof profiles.$inferSelect;

export type AdminActor = {
  id?: string | null;
  email?: string | null;
  role?: string | null;
};

type OpportunityApplicationRow = {
  id: string;
  user_id: string | null;
  opportunity_id: string | null;
  submitted_at: string | Date;
};

type SupabaseProfileRow = {
  user_id: string;
  full_name: string | null;
  email: string | null;
  role: string | null;
  country: string | null;
  skills: string[] | null;
  credits_balance: number | null;
  creator_status: string | null;
  creator_metadata: Record<string, unknown> | null;
  creator_rejection_reason: string | null;
  created_at: string | null;
  updated_at: string | null;
};

const WEEK_IN_MS = 7 * 24 * 60 * 60 * 1000;
const PROTECTED_ROLE = "super_admin";
const ROLE_METADATA_KEY = "role";

@Injectable()
export class AdminService {
  private readonly logger = new Logger(AdminService.name);
  private supabaseAdminClient: SupabaseClient | null | undefined;
  // Users authenticate via TWO systems (Clerk + legacy Supabase auth), but a
  // profiles row only exists after a user's first API hit — so counting
  // profiles alone undercounts. Cache the merged auth directory briefly.
  private authDirectoryCache: { at: number; users: AdminUserRecord[] } | null =
    null;

  constructor(
    @Inject("ClerkClient") private readonly clerkClient: ClerkClient,
    private readonly auditService: AuditService,
  ) {}

  async listUsers(
    adminUser: AdminActor,
    search?: string,
    role?: string,
  ): Promise<AdminUsersResponse> {
    const generatedAt = new Date().toISOString();
    const currentAdmin = this.toCurrentAdmin(adminUser);

    try {
      const rows = await db
        .select()
        .from(profiles)
        .orderBy(desc(profiles.createdAt));

      const normalizedUsers = this.mergeUsersWithAuthDirectory(
        rows.map((row) => this.toUserRecord(row)),
        await this.fetchAuthDirectoryUsers(),
      );
      const users = this.filterUsers(normalizedUsers, search, role);

      return {
        success: true,
        source: "database",
        users,
        stats: this.buildUserStats(normalizedUsers),
        generatedAt,
        currentAdmin,
      };
    } catch (error) {
      const message = this.errorMessage(error);
      this.logger.warn(`Drizzle admin users query failed: ${message}`);

      const supabaseResponse = await this.listUsersFromSupabase(
        currentAdmin,
        generatedAt,
        search,
        role,
      );

      if (supabaseResponse) {
        return supabaseResponse;
      }

      this.logger.warn("Falling back to empty admin users payload.");
      return {
        success: false,
        source: "fallback",
        users: [],
        stats: this.emptyUserStats(),
        generatedAt,
        currentAdmin,
        error: "Unable to load users right now.",
      };
    }
  }

  async inviteUser(
    adminUser: AdminActor,
    dto: AdminInviteUserDto,
  ): Promise<AdminInviteResponse> {
    const emailAddress = dto.email.trim().toLowerCase();
    const assignedRole = dto.role || "user";
    const adminUserId = this.assertCanManageUsers(adminUser);

    try {
      const invitation = await this.clerkClient.invitations.createInvitation({
        emailAddress,
        notify: dto.notify ?? true,
        redirectUrl: dto.redirectUrl,
        ignoreExisting: true,
        ...(assignedRole !== "user"
          ? {
              publicMetadata: {
                [ROLE_METADATA_KEY]: assignedRole,
                invitedBy: adminUserId,
              },
            }
          : {}),
      });

      const updatedUser =
        assignedRole === "user"
          ? null
          : await this.updateExistingProfileRoleByEmail(
              adminUserId,
              emailAddress,
              assignedRole,
            );

      await Promise.all([
        this.syncClerkRoleByEmail(emailAddress, assignedRole),
        this.syncSupabaseRoleByEmail(emailAddress, assignedRole),
      ]);

      await this.auditService.log("user.invite", adminUserId, "user", {
        emailAddress,
        assignedRole,
        invitationId: invitation.id,
        status: invitation.status,
        url: invitation.url || null,
        updatedUserId: updatedUser?.userId || null,
      });

      return {
        success: true,
        invitation: this.toInvitation(invitation),
        assignedRole,
        updatedUser,
      };
    } catch (error) {
      const message = this.errorMessage(error);
      this.logger.warn(`Failed to create admin invitation: ${message}`);
      return {
        success: false,
        invitation: null,
        error: "Unable to create the invitation right now.",
      };
    }
  }

  async updateUserRole(
    adminUser: AdminActor,
    targetUserId: string,
    dto: AdminUpdateUserRoleDto,
  ): Promise<AdminUpdateUserRoleResponse> {
    const adminUserId = this.assertCanManageUsers(adminUser);

    try {
      const user = await this.updateProfileRole(
        adminUserId,
        targetUserId,
        dto.role,
      );

      return {
        success: true,
        user,
      };
    } catch (error) {
      if (
        error instanceof NotFoundException ||
        error instanceof ForbiddenException
      ) {
        throw error;
      }

      const message = this.errorMessage(error);
      this.logger.warn(`Failed to update user role: ${message}`);
      return {
        success: false,
        user: null,
        error: "Unable to update this user's role right now.",
      };
    }
  }

  private assertCanManageUsers(adminUser: AdminActor): string {
    const adminUserId = this.requireAdminActorId(adminUser);

    if (this.canManageUsers(adminUser)) {
      return adminUserId;
    }

    throw new ForbiddenException(
      "Only super admins can invite users or manage platform roles.",
    );
  }

  private canManageUsers(adminUser: AdminActor): boolean {
    const role = adminUser.role?.trim();
    const email = adminUser.email?.trim().toLowerCase();

    return (
      role === PROTECTED_ROLE ||
      Boolean(email && this.adminEmails().includes(email))
    );
  }

  private toCurrentAdmin(adminUser: AdminActor): AdminCurrentUser {
    return {
      userId: adminUser.id?.trim() || null,
      email: adminUser.email?.trim().toLowerCase() || null,
      role: adminUser.role?.trim() || "user",
      canManageUsers: this.canManageUsers(adminUser),
    };
  }

  private requireAdminActorId(adminUser: AdminActor): string {
    const adminUserId = adminUser.id?.trim();
    if (!adminUserId) {
      throw new ForbiddenException("Authenticated admin context required.");
    }

    return adminUserId;
  }

  private adminEmails(): string[] {
    return (
      process.env.ADMIN_EMAILS ||
      "admin@edutu.org,founder@edutu.org,nwosupaul3@gmail.com,nwouspaul3@gmail.com"
    )
      .split(",")
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean);
  }

  async getDashboard(): Promise<AdminDashboardResponse> {
    const generatedAt = new Date().toISOString();

    try {
      const weekAgo = new Date(Date.now() - WEEK_IN_MS);

      const [
        userRows,
        counts,
        creatorApplicationRows,
        recentUsers,
        recentOpportunities,
        recentApplications,
        recentCreatorApplications,
      ] = await Promise.all([
        db.select().from(profiles).orderBy(desc(profiles.createdAt)),
        db
          .execute(
            sql`
          select
            (select count(*)::int from opportunities where status = 'active') as active_opportunities,
            (select count(*)::int from opportunities where created_at >= ${weekAgo.toISOString()}::timestamptz) as new_opportunities,
            (select count(*)::int from opportunity_applications) as applications
        `,
          )
          .then(
            (result) =>
              this.extractRows<{
                active_opportunities: number;
                new_opportunities: number;
                applications: number;
              }>(result)[0],
          ),
        db
          .select()
          .from(creatorApplications)
          .orderBy(desc(creatorApplications.appliedAt))
          .limit(10),
        db
          .select({
            userId: profiles.userId,
            fullName: profiles.fullName,
            email: profiles.email,
            createdAt: profiles.createdAt,
            creatorMetadata: profiles.creatorMetadata,
          })
          .from(profiles)
          .orderBy(desc(profiles.createdAt))
          .limit(5),
        db
          .select({
            id: opportunities.id,
            title: opportunities.title,
            createdAt: opportunities.createdAt,
          })
          .from(opportunities)
          .orderBy(desc(opportunities.createdAt))
          .limit(5),
        db
          .execute(
            sql`
          select id, user_id, opportunity_id, submitted_at
          from opportunity_applications
          where submitted_at is not null
          order by submitted_at desc
          limit 5
        `,
          )
          .then((result) =>
            this.extractRows<OpportunityApplicationRow>(result),
          ),
        db
          .select({
            id: creatorApplications.id,
            userId: creatorApplications.userId,
            displayName: creatorApplications.displayName,
            opportunityTitle: creatorApplications.opportunityTitle,
            status: creatorApplications.status,
            submittedAt: creatorApplications.appliedAt,
            updatedAt: creatorApplications.updatedAt,
          })
          .from(creatorApplications)
          .orderBy(desc(creatorApplications.updatedAt))
          .limit(5),
      ]);

      const users = this.mergeUsersWithAuthDirectory(
        userRows.map((row) => this.toUserRecord(row)),
        await this.fetchAuthDirectoryUsers(),
      );
      const approvedCreators = users.filter(
        (user) => user.creatorStatus === "approved",
      ).length;
      const pendingCreators = creatorApplicationRows.filter(
        (application) => application.status === "pending",
      ).length;

      const opportunityMap = new Map(
        recentOpportunities.map((opportunity) => [
          opportunity.id,
          opportunity.title,
        ]),
      );

      const activity = [
        ...recentUsers.map<AdminDashboardActivity>((user) => ({
          id: `user-${user.userId}`,
          type: "user",
          action: "New user registered",
          detail: this.getUserActivityLabel(user),
          timestamp: this.dateToIso(user.createdAt),
        })),
        ...recentOpportunities.map<AdminDashboardActivity>((opportunity) => ({
          id: `opp-${opportunity.id}`,
          type: "opportunity",
          action: "New opportunity posted",
          detail: opportunity.title,
          timestamp: this.dateToIso(opportunity.createdAt),
        })),
        ...recentApplications.map<AdminDashboardActivity>((application) => ({
          id: `application-${application.id}`,
          type: "application",
          action: "New application submitted",
          detail:
            opportunityMap.get(String(application.opportunity_id)) ||
            "Opportunity application",
          timestamp: this.dateToIso(application.submitted_at),
        })),
        ...recentCreatorApplications.map<AdminDashboardActivity>(
          (application) => ({
            id: `creator-${application.id}`,
            type: "creator",
            action:
              application.status === "approved"
                ? "Creator approved"
                : application.status === "rejected"
                  ? "Creator rejected"
                  : "Creator application submitted",
            detail:
              application.displayName ||
              application.opportunityTitle ||
              "Creator application",
            timestamp: this.dateToIso(
              application.updatedAt || application.submittedAt,
            ),
          }),
        ),
      ]
        .sort(
          (a, b) =>
            new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
        )
        .slice(0, 10);

      return {
        success: true,
        source: "database",
        stats: {
          totalUsers: users.length,
          activeOpportunities: Number(counts.active_opportunities),
          applications: Number(counts.applications),
          approvedCreators,
          pendingCreators,
          newUsersThisWeek: users.filter(
            (user) => new Date(user.createdAt).getTime() >= weekAgo.getTime(),
          ).length,
          newOpportunitiesThisWeek: Number(counts.new_opportunities),
        },
        recentActivity: activity,
        generatedAt,
      };
    } catch (error) {
      const message = this.errorMessage(error);
      this.logger.warn(`Drizzle admin dashboard query failed: ${message}`);

      const supabaseResponse = await this.getDashboardFromSupabase(generatedAt);

      if (supabaseResponse) {
        return supabaseResponse;
      }

      this.logger.warn("Falling back to empty admin dashboard payload.");
      return {
        success: false,
        source: "fallback",
        stats: this.emptyDashboardStats(),
        recentActivity: [],
        generatedAt,
        error: "Dashboard data is temporarily unavailable.",
      };
    }
  }

  private async listUsersFromSupabase(
    currentAdmin: AdminCurrentUser,
    generatedAt: string,
    search?: string,
    role?: string,
  ): Promise<AdminUsersResponse | null> {
    const supabase = this.getSupabaseAdminClient();
    if (!supabase) return null;

    try {
      const { data, error } = await supabase
        .from("profiles")
        .select("*")
        .order("created_at", { ascending: false });

      if (error) throw error;

      const normalizedUsers = this.mergeUsersWithAuthDirectory(
        (data || []).map((row) =>
          this.toUserRecordFromSupabase(row as SupabaseProfileRow),
        ),
        await this.fetchAuthDirectoryUsers(),
      );
      const users = this.filterUsers(normalizedUsers, search, role);

      return {
        success: true,
        source: "database",
        users,
        stats: this.buildUserStats(normalizedUsers),
        generatedAt,
        currentAdmin,
      };
    } catch (error) {
      this.logger.warn(
        `Supabase admin users query failed: ${this.errorMessage(error)}`,
      );
      return null;
    }
  }

  private async getDashboardFromSupabase(
    generatedAt: string,
  ): Promise<AdminDashboardResponse | null> {
    const supabase = this.getSupabaseAdminClient();
    if (!supabase) return null;

    try {
      const weekAgo = new Date(Date.now() - WEEK_IN_MS);
      const weekAgoIso = weekAgo.toISOString();

      const [
        profilesResult,
        activeOpportunitiesResult,
        opportunitiesThisWeekResult,
        opportunityApplicationsResult,
        creatorApplicationsResult,
        recentOpportunitiesResult,
        recentApplicationsResult,
        recentCreatorApplicationsResult,
      ] = await Promise.all([
        supabase
          .from("profiles")
          .select("*")
          .order("created_at", { ascending: false }),
        supabase
          .from("opportunities")
          .select("*", { count: "exact", head: true })
          .eq("status", "active"),
        supabase
          .from("opportunities")
          .select("*", { count: "exact", head: true })
          .gte("created_at", weekAgoIso),
        supabase
          .from("opportunity_applications")
          .select("*", { count: "exact", head: true }),
        supabase
          .from("creator_applications")
          .select("*")
          .order("submitted_at", { ascending: false })
          .limit(10),
        supabase
          .from("opportunities")
          .select("id, title, created_at")
          .order("created_at", { ascending: false })
          .limit(5),
        supabase
          .from("opportunity_applications")
          .select("id, user_id, opportunity_id, submitted_at")
          .not("submitted_at", "is", null)
          .order("submitted_at", { ascending: false })
          .limit(5),
        supabase
          .from("creator_applications")
          .select("id, user_id, display_name, status, submitted_at, updated_at")
          .order("updated_at", { ascending: false })
          .limit(5),
      ]);

      const firstError = [
        profilesResult.error,
        activeOpportunitiesResult.error,
        opportunitiesThisWeekResult.error,
        opportunityApplicationsResult.error,
        creatorApplicationsResult.error,
        recentOpportunitiesResult.error,
        recentApplicationsResult.error,
        recentCreatorApplicationsResult.error,
      ].find(Boolean);

      if (firstError) throw firstError;

      const users = this.mergeUsersWithAuthDirectory(
        (profilesResult.data || []).map((row) =>
          this.toUserRecordFromSupabase(row as SupabaseProfileRow),
        ),
        await this.fetchAuthDirectoryUsers(),
      );
      const creatorApplicationsData = creatorApplicationsResult.data || [];
      const recentOpportunities = recentOpportunitiesResult.data || [];
      const recentApplications = recentApplicationsResult.data || [];
      const recentCreatorApplications =
        recentCreatorApplicationsResult.data || [];

      const opportunityMap = new Map(
        recentOpportunities.map((opportunity) => [
          String(opportunity.id),
          String(opportunity.title || "Opportunity"),
        ]),
      );

      const activity = [
        ...users.slice(0, 5).map<AdminDashboardActivity>((user) => ({
          id: `user-${user.userId}`,
          type: "user",
          action: "New user registered",
          detail: user.email !== "No email" ? user.email : user.fullName,
          timestamp: user.createdAt,
        })),
        ...recentOpportunities.map<AdminDashboardActivity>((opportunity) => ({
          id: `opp-${opportunity.id}`,
          type: "opportunity",
          action: "New opportunity posted",
          detail: String(opportunity.title || "Opportunity"),
          timestamp: this.dateToIso(opportunity.created_at),
        })),
        ...recentApplications.map<AdminDashboardActivity>((application) => ({
          id: `application-${application.id}`,
          type: "application",
          action: "New application submitted",
          detail:
            opportunityMap.get(String(application.opportunity_id)) ||
            "Opportunity application",
          timestamp: this.dateToIso(application.submitted_at),
        })),
        ...recentCreatorApplications.map<AdminDashboardActivity>(
          (application) => ({
            id: `creator-${application.id}`,
            type: "creator",
            action:
              application.status === "approved"
                ? "Creator approved"
                : application.status === "rejected"
                  ? "Creator rejected"
                  : "Creator application submitted",
            detail: String(application.display_name || "Creator application"),
            timestamp: this.dateToIso(
              application.updated_at || application.submitted_at,
            ),
          }),
        ),
      ]
        .sort(
          (a, b) =>
            new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
        )
        .slice(0, 10);

      return {
        success: true,
        source: "database",
        stats: {
          totalUsers: users.length,
          activeOpportunities: activeOpportunitiesResult.count || 0,
          applications: opportunityApplicationsResult.count || 0,
          approvedCreators: users.filter(
            (user) => user.creatorStatus === "approved",
          ).length,
          pendingCreators: creatorApplicationsData.filter(
            (application) => application.status === "pending",
          ).length,
          newUsersThisWeek: users.filter(
            (user) => new Date(user.createdAt).getTime() >= weekAgo.getTime(),
          ).length,
          newOpportunitiesThisWeek: opportunitiesThisWeekResult.count || 0,
        },
        recentActivity: activity,
        generatedAt,
      };
    } catch (error) {
      this.logger.warn(
        `Supabase admin dashboard query failed: ${this.errorMessage(error)}`,
      );
      return null;
    }
  }

  private async updateExistingProfileRoleByEmail(
    adminUserId: string,
    emailAddress: string,
    nextRole: AdminAssignableRole,
  ): Promise<AdminUserRecord | null> {
    const [existing] = await db
      .select()
      .from(profiles)
      .where(sql`lower(${profiles.email}) = ${emailAddress}`)
      .limit(1);

    if (!existing) {
      return null;
    }

    const updated = await this.applyRoleToProfile(
      adminUserId,
      existing,
      nextRole,
    );

    return this.toUserRecord(updated);
  }

  private async updateProfileRole(
    adminUserId: string,
    targetUserId: string,
    nextRole: AdminAssignableRole,
  ): Promise<AdminUserRecord> {
    const [existing] = await db
      .select()
      .from(profiles)
      .where(eq(profiles.userId, targetUserId))
      .limit(1);

    if (!existing) {
      throw new NotFoundException("User profile not found");
    }

    const updated = await this.applyRoleToProfile(
      adminUserId,
      existing,
      nextRole,
    );

    await Promise.all([
      this.syncClerkRoleByEmail(updated.email, nextRole),
      this.syncSupabaseRoleByEmail(updated.email, nextRole),
    ]);

    return this.toUserRecord(updated);
  }

  private async applyRoleToProfile(
    adminUserId: string,
    profile: ProfileRow,
    nextRole: AdminAssignableRole,
  ): Promise<ProfileRow> {
    const previousRole = profile.role?.trim() || "user";

    if (previousRole === PROTECTED_ROLE) {
      throw new ForbiddenException(
        "Super admin roles must be managed manually.",
      );
    }

    if (previousRole === nextRole) {
      return profile;
    }

    const [updated] = await db
      .update(profiles)
      .set({
        role: nextRole,
        updatedAt: new Date(),
      })
      .where(eq(profiles.userId, profile.userId))
      .returning();

    if (!updated) {
      throw new NotFoundException("User profile not found");
    }

    await this.auditService.logUserRoleChange(
      adminUserId,
      profile.userId,
      previousRole,
      nextRole,
    );

    return updated;
  }

  private async syncClerkRoleByEmail(
    emailAddress: string | null | undefined,
    role: AdminAssignableRole,
  ): Promise<void> {
    const email = emailAddress?.trim().toLowerCase();
    if (!email) return;

    try {
      const clerkUsers = await this.clerkClient.users.getUserList({
        emailAddress: [email],
        limit: 10,
      });

      await Promise.all(
        clerkUsers.data.map((user) =>
          this.clerkClient.users.updateUserMetadata(user.id, {
            publicMetadata: {
              ...this.toRecord(user.publicMetadata),
              [ROLE_METADATA_KEY]: role,
            },
          }),
        ),
      );
    } catch (error) {
      this.logger.warn(
        `Unable to sync Clerk role metadata for ${email}: ${this.errorMessage(error)}`,
      );
    }
  }

  private async syncSupabaseRoleByEmail(
    emailAddress: string | null | undefined,
    role: AdminAssignableRole,
  ): Promise<void> {
    const email = emailAddress?.trim().toLowerCase();
    const supabase = this.getSupabaseAdminClient();
    if (!email || !supabase) return;

    try {
      const { data, error } = await supabase.auth.admin.listUsers({
        page: 1,
        perPage: 1000,
      });

      if (error) {
        throw error;
      }

      const matchingUsers = data.users.filter(
        (user) => user.email?.trim().toLowerCase() === email,
      );

      await Promise.all(
        matchingUsers.map(async (user) => {
          const { error: updateError } =
            await supabase.auth.admin.updateUserById(user.id, {
              app_metadata: {
                ...this.toRecord(user.app_metadata),
                [ROLE_METADATA_KEY]: role,
              },
            });

          if (updateError) {
            throw updateError;
          }
        }),
      );
    } catch (error) {
      this.logger.warn(
        `Unable to sync Supabase app metadata for ${email}: ${this.errorMessage(error)}`,
      );
    }
  }

  private getSupabaseAdminClient(): SupabaseClient | null {
    if (this.supabaseAdminClient !== undefined) {
      return this.supabaseAdminClient;
    }

    const url = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

    this.supabaseAdminClient =
      url && key
        ? createClient(url, key, {
            auth: {
              persistSession: false,
              autoRefreshToken: false,
            },
          })
        : null;

    return this.supabaseAdminClient;
  }

  /**
   * Full user directory across both auth systems. Never throws — returns []
   * on failure so the profiles-only view still renders.
   */
  private async fetchAuthDirectoryUsers(): Promise<AdminUserRecord[]> {
    const now = Date.now();
    if (this.authDirectoryCache && now - this.authDirectoryCache.at < 60_000) {
      return this.authDirectoryCache.users;
    }

    const [clerkUsers, supabaseUsers] = await Promise.all([
      this.fetchClerkDirectory(),
      this.fetchSupabaseAuthDirectory(),
    ]);

    const users = [...clerkUsers, ...supabaseUsers];
    this.authDirectoryCache = { at: now, users };
    return users;
  }

  private async fetchClerkDirectory(): Promise<AdminUserRecord[]> {
    const users: AdminUserRecord[] = [];
    try {
      const pageSize = 100;
      for (let offset = 0; offset < 2000; offset += pageSize) {
        const page = await this.clerkClient.users.getUserList({
          limit: pageSize,
          offset,
          orderBy: "-created_at",
        });
        const data = page.data || [];
        for (const user of data) {
          const email =
            user.primaryEmailAddress?.emailAddress ||
            user.emailAddresses?.[0]?.emailAddress ||
            null;
          const metadataRole = this.toRecord(user.publicMetadata)[
            ROLE_METADATA_KEY
          ];
          users.push(
            this.toDirectoryUserRecord({
              userId: user.id,
              fullName:
                [user.firstName, user.lastName]
                  .filter(Boolean)
                  .join(" ")
                  .trim() || null,
              email,
              role: typeof metadataRole === "string" ? metadataRole : null,
              createdAt: new Date(user.createdAt).toISOString(),
              updatedAt: new Date(
                user.updatedAt || user.createdAt,
              ).toISOString(),
            }),
          );
        }
        if (data.length < pageSize) break;
      }
    } catch (error) {
      this.logger.warn(
        `Unable to list Clerk users for admin directory: ${this.errorMessage(error)}`,
      );
    }
    return users;
  }

  private async fetchSupabaseAuthDirectory(): Promise<AdminUserRecord[]> {
    const supabase = this.getSupabaseAdminClient();
    if (!supabase) return [];

    try {
      const { data, error } = await supabase.auth.admin.listUsers({
        page: 1,
        perPage: 1000,
      });
      if (error) throw error;

      return (data.users || []).map((user) => {
        const metadata = this.toRecord(user.user_metadata);
        const fullName =
          (typeof metadata.full_name === "string" && metadata.full_name) ||
          (typeof metadata.name === "string" && metadata.name) ||
          null;
        const appRole = this.toRecord(user.app_metadata)[ROLE_METADATA_KEY];

        return this.toDirectoryUserRecord({
          userId: user.id,
          fullName,
          email: user.email || null,
          role: typeof appRole === "string" ? appRole : null,
          createdAt: this.dateToIso(user.created_at),
          updatedAt: this.dateToIso(user.updated_at || user.created_at),
        });
      });
    } catch (error) {
      this.logger.warn(
        `Unable to list Supabase auth users for admin directory: ${this.errorMessage(error)}`,
      );
      return [];
    }
  }

  private toDirectoryUserRecord(input: {
    userId: string;
    fullName: string | null;
    email: string | null;
    role: string | null;
    createdAt: string;
    updatedAt: string;
  }): AdminUserRecord {
    return {
      userId: input.userId,
      fullName: input.fullName?.trim() || "Anonymous User",
      email: input.email?.trim() || "No email",
      role: input.role?.trim() || "user",
      country: null,
      skills: [],
      creditsBalance: 0,
      creatorStatus: "none",
      creatorRejectionReason: null,
      creatorMetadata: {},
      createdAt: input.createdAt,
      updatedAt: input.updatedAt,
    };
  }

  /**
   * Profiles + auth-directory union. Profiles rows are keyed inconsistently
   * (auth UUIDs, hashed Clerk ids from the guard, raw Clerk ids from older
   * mobile writes), so dedupe by every id variant AND by email.
   */
  private mergeUsersWithAuthDirectory(
    profileUsers: AdminUserRecord[],
    directoryUsers: AdminUserRecord[],
  ): AdminUserRecord[] {
    const ids = new Set(profileUsers.map((user) => user.userId.toLowerCase()));
    const emails = new Set(
      profileUsers
        .map((user) => user.email.toLowerCase())
        .filter((email) => email && email !== "no email"),
    );

    const merged = [...profileUsers];
    const missing: AdminUserRecord[] = [];

    for (const user of directoryUsers) {
      const idVariants = [
        user.userId.toLowerCase(),
        toDatabaseUserId(user.userId).toLowerCase(),
      ];
      const email = user.email.toLowerCase();

      if (idVariants.some((id) => ids.has(id))) continue;
      if (email !== "no email" && emails.has(email)) continue;

      idVariants.forEach((id) => ids.add(id));
      if (email !== "no email") emails.add(email);
      merged.push(user);
      missing.push(user);
    }

    if (missing.length > 0) {
      this.backfillMissingProfiles(missing);
    }

    return merged.sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
  }

  /**
   * Fire-and-forget: give directory-only users a profiles row (same hashed
   * keying as ClerkAuthGuard) so every profiles-based metric — monetization,
   * active users, credits — converges to the real user count.
   */
  private backfillMissingProfiles(users: AdminUserRecord[]): void {
    void Promise.allSettled(
      users.map((user) =>
        db
          .insert(profiles)
          .values({
            userId: toDatabaseUserId(user.userId),
            email: user.email === "No email" ? null : user.email,
            fullName: user.fullName === "Anonymous User" ? null : user.fullName,
            creditsBalance: 0,
            createdAt: new Date(user.createdAt),
          })
          .onConflictDoNothing()
          .execute(),
      ),
    ).catch((error) => {
      this.logger.warn(
        `Profile backfill from auth directory failed: ${this.errorMessage(error)}`,
      );
    });
  }

  private filterUsers(
    users: AdminUserRecord[],
    search?: string,
    role?: string,
  ): AdminUserRecord[] {
    let filtered = [...users];

    if (search?.trim()) {
      const term = search.trim().toLowerCase();
      filtered = filtered.filter((user) => {
        const haystack = [
          user.fullName,
          user.email,
          user.country || "",
          user.role,
          user.creatorStatus,
          user.skills.join(" "),
          user.creditsBalance.toString(),
        ]
          .join(" ")
          .toLowerCase();

        return haystack.includes(term);
      });
    }

    if (role && role !== "all") {
      filtered = filtered.filter((user) => user.role === role);
    }

    return filtered;
  }

  private toUserRecord(row: ProfileRow): AdminUserRecord {
    return {
      userId: row.userId,
      fullName: row.fullName?.trim() || "Anonymous User",
      email: row.email?.trim() || "No email",
      role: row.role?.trim() || "user",
      country: row.country?.trim() || null,
      skills: Array.isArray(row.skills)
        ? row.skills.filter((skill): skill is string => Boolean(skill?.trim()))
        : [],
      creditsBalance: Number(row.creditsBalance ?? 0),
      creatorStatus: row.creatorStatus?.trim() || "none",
      creatorRejectionReason: row.creatorRejectionReason || null,
      creatorMetadata: this.toRecord(row.creatorMetadata),
      createdAt: this.dateToIso(row.createdAt),
      updatedAt: this.dateToIso(row.updatedAt),
    };
  }

  private toUserRecordFromSupabase(row: SupabaseProfileRow): AdminUserRecord {
    const skills = Array.isArray(row.skills)
      ? row.skills.filter((skill): skill is string => Boolean(skill?.trim()))
      : [];

    return {
      userId: row.user_id,
      fullName: row.full_name?.trim() || "Anonymous User",
      email: row.email?.trim() || "No email",
      role: row.role?.trim() || "user",
      country: row.country?.trim() || null,
      skills,
      creditsBalance: Number(row.credits_balance ?? 0),
      creatorStatus: row.creator_status?.trim() || "none",
      creatorRejectionReason: row.creator_rejection_reason || null,
      creatorMetadata: this.toRecord(row.creator_metadata),
      createdAt: this.dateToIso(row.created_at),
      updatedAt: this.dateToIso(row.updated_at),
    };
  }

  private buildUserStats(users: AdminUserRecord[]): AdminUsersStats {
    const roleCounts = users.reduce<Record<string, number>>((acc, user) => {
      acc[user.role] = (acc[user.role] || 0) + 1;
      return acc;
    }, {});

    const creatorStatusCounts = users.reduce<Record<string, number>>(
      (acc, user) => {
        acc[user.creatorStatus] = (acc[user.creatorStatus] || 0) + 1;
        return acc;
      },
      {},
    );

    const countryCounts = users.reduce<Record<string, number>>((acc, user) => {
      if (!user.country) return acc;
      acc[user.country] = (acc[user.country] || 0) + 1;
      return acc;
    }, {});

    const topCountry =
      Object.entries(countryCounts).sort((a, b) => b[1] - a[1])[0]?.[0] ||
      "N/A";

    const totalCredits = users.reduce(
      (sum, user) => sum + Number(user.creditsBalance || 0),
      0,
    );

    return {
      total: users.length,
      roleCounts,
      creatorStatusCounts,
      newThisWeek: users.filter(
        (user) => new Date(user.createdAt).getTime() >= Date.now() - WEEK_IN_MS,
      ).length,
      countryCount: Object.keys(countryCounts).length,
      topCountry,
      totalCredits,
      averageCredits: users.length
        ? Math.round(totalCredits / users.length)
        : 0,
      profilesWithCountry: users.filter((user) => Boolean(user.country)).length,
      profilesWithSkills: users.filter((user) => user.skills.length > 0).length,
    };
  }

  private emptyUserStats(): AdminUsersStats {
    return {
      total: 0,
      roleCounts: {},
      creatorStatusCounts: {},
      newThisWeek: 0,
      countryCount: 0,
      topCountry: "N/A",
      totalCredits: 0,
      averageCredits: 0,
      profilesWithCountry: 0,
      profilesWithSkills: 0,
    };
  }

  private emptyDashboardStats(): AdminDashboardStats {
    return {
      totalUsers: 0,
      activeOpportunities: 0,
      applications: 0,
      approvedCreators: 0,
      pendingCreators: 0,
      newUsersThisWeek: 0,
      newOpportunitiesThisWeek: 0,
    };
  }

  private toInvitation(invitation: {
    id: string;
    emailAddress: string;
    status: string;
    url?: string;
    createdAt: number;
    updatedAt: number;
  }): AdminInvitation {
    return {
      id: invitation.id,
      emailAddress: invitation.emailAddress,
      status: invitation.status,
      url: invitation.url,
      createdAt: new Date(invitation.createdAt).toISOString(),
      updatedAt: new Date(invitation.updatedAt).toISOString(),
    };
  }

  private getUserActivityLabel(
    user: Pick<ProfileRow, "email" | "fullName">,
  ): string {
    if (user.email && user.email !== "No email") {
      return user.email;
    }

    if (user.fullName && user.fullName !== "Anonymous User") {
      return user.fullName;
    }

    return "Anonymous user";
  }

  private extractRows<T>(result: unknown): T[] {
    if (Array.isArray(result)) {
      return result as T[];
    }
    const rows = (result as { rows?: T[] })?.rows;
    return Array.isArray(rows) ? rows : [];
  }

  private dateToIso(value: string | Date | null | undefined): string {
    if (!value) return new Date(0).toISOString();
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime())
      ? new Date(0).toISOString()
      : date.toISOString();
  }

  private toRecord(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return {};
    }

    return value as Record<string, unknown>;
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }

  async getAiUsageSummary(
    daysInput?: string,
  ): Promise<AdminAiUsageSummaryResponse> {
    const parsed = Number(daysInput);
    const days =
      Number.isFinite(parsed) && parsed > 0
        ? Math.min(Math.floor(parsed), 365)
        : 30;

    const empty: AdminAiUsageSummaryResponse = {
      success: true,
      days,
      totals: {
        calls: 0,
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        estimatedCostUsd: 0,
        unpricedCalls: 0,
        errorCount: 0,
      },
      perDay: [],
      perRoute: [],
    };

    try {
      const since = sql`now() - make_interval(days => ${days})`;

      const [totalsResult, perDayResult, perRouteResult] = await Promise.all([
        db.execute(sql`
          select
            count(*)::int as calls,
            coalesce(sum(prompt_tokens), 0)::bigint as prompt_tokens,
            coalesce(sum(completion_tokens), 0)::bigint as completion_tokens,
            coalesce(sum(total_tokens), 0)::bigint as total_tokens,
            sum(estimated_cost_usd)::numeric as estimated_cost_usd,
            count(*) filter (where estimated_cost_usd is null or
              (prompt_tokens is null and completion_tokens is null and total_tokens is null))::int as unpriced_calls,
            count(*) filter (where success = false)::int as error_count
          from ai_usage_events
          where created_at >= ${since}
        `),
        db.execute(sql`
          select
            to_char(date_trunc('day', created_at), 'YYYY-MM-DD') as day,
            coalesce(sum(total_tokens), 0)::bigint as total_tokens,
            sum(estimated_cost_usd)::numeric as estimated_cost_usd,
            count(*) filter (where estimated_cost_usd is null or
              (prompt_tokens is null and completion_tokens is null and total_tokens is null))::int as unpriced_calls,
            count(*)::int as calls
          from ai_usage_events
          where created_at >= ${since}
          group by 1
          order by 1 asc
        `),
        db.execute(sql`
          select
            route,
            count(*)::int as calls,
            coalesce(sum(prompt_tokens), 0)::bigint as prompt_tokens,
            coalesce(sum(completion_tokens), 0)::bigint as completion_tokens,
            coalesce(sum(total_tokens), 0)::bigint as total_tokens,
            sum(estimated_cost_usd)::numeric as estimated_cost_usd,
            count(*) filter (where estimated_cost_usd is null or
              (prompt_tokens is null and completion_tokens is null and total_tokens is null))::int as unpriced_calls,
            count(*) filter (where success = false)::int as error_count,
            round(avg(latency_ms))::int as avg_latency_ms
          from ai_usage_events
          where created_at >= ${since}
          group by route
          order by estimated_cost_usd desc nulls last, total_tokens desc
        `),
      ]);

      const totalsRow =
        this.extractRows<Record<string, unknown>>(totalsResult)[0] || {};

      return {
        success: true,
        days,
        totals: {
          calls: Number(totalsRow.calls ?? 0),
          promptTokens: Number(totalsRow.prompt_tokens ?? 0),
          completionTokens: Number(totalsRow.completion_tokens ?? 0),
          totalTokens: Number(totalsRow.total_tokens ?? 0),
          estimatedCostUsd:
            Number(totalsRow.unpriced_calls ?? 0) > 0
              ? null
              : Number(totalsRow.estimated_cost_usd ?? 0),
          unpricedCalls: Number(totalsRow.unpriced_calls ?? 0),
          errorCount: Number(totalsRow.error_count ?? 0),
        },
        perDay: this.extractRows<Record<string, unknown>>(perDayResult).map(
          (row) => ({
            day: String(row.day ?? ""),
            totalTokens: Number(row.total_tokens ?? 0),
            estimatedCostUsd:
              Number(row.unpriced_calls ?? 0) > 0
                ? null
                : Number(row.estimated_cost_usd ?? 0),
            unpricedCalls: Number(row.unpriced_calls ?? 0),
            calls: Number(row.calls ?? 0),
          }),
        ),
        perRoute: this.extractRows<Record<string, unknown>>(perRouteResult).map(
          (row) => ({
            route: String(row.route ?? "unknown"),
            calls: Number(row.calls ?? 0),
            promptTokens: Number(row.prompt_tokens ?? 0),
            completionTokens: Number(row.completion_tokens ?? 0),
            totalTokens: Number(row.total_tokens ?? 0),
            estimatedCostUsd:
              Number(row.unpriced_calls ?? 0) > 0
                ? null
                : Number(row.estimated_cost_usd ?? 0),
            unpricedCalls: Number(row.unpriced_calls ?? 0),
            errorCount: Number(row.error_count ?? 0),
            avgLatencyMs:
              row.avg_latency_ms === null || row.avg_latency_ms === undefined
                ? null
                : Number(row.avg_latency_ms),
          }),
        ),
      };
    } catch (error) {
      // Table may not exist yet (migration pending) — return an empty summary
      // instead of a 500 so the admin dashboard degrades gracefully.
      this.logger.warn(
        `AI usage summary unavailable: ${this.errorMessage(error)}`,
      );
      return { ...empty, success: false, error: this.errorMessage(error) };
    }
  }

  // Voice AI (TTS synthesis + Whisper STT) global usage, recorded per request
  // by the chat-proxy edge function into ai_voice_usage. Powers the admin
  // Monetization "Usage" section so voice spend is visible next to revenue.
  async getVoiceUsage(daysInput?: string): Promise<AdminVoiceUsageResponse> {
    const parsed = Number(daysInput);
    const days =
      Number.isFinite(parsed) && parsed > 0
        ? Math.min(Math.floor(parsed), 365)
        : 30;

    // USD per minute of audio. Overridable so a provider price change is a
    // config edit, not a deploy.
    const ttsPerMinuteUsd = Number(process.env.VOICE_TTS_USD_PER_MIN || 0.015);
    const sttPerMinuteUsd = Number(process.env.VOICE_STT_USD_PER_MIN || 0.006);

    const empty: AdminVoiceUsageResponse = {
      success: true,
      days,
      pricing: { ttsPerMinuteUsd, sttPerMinuteUsd },
      totals: {
        ttsSeconds: 0,
        sttSeconds: 0,
        ttsRequests: 0,
        sttRequests: 0,
        activeUsers: 0,
        estimatedCostUsd: 0,
      },
      perDay: [],
      perVoice: [],
    };

    try {
      const since = sql`now() - make_interval(days => ${days})`;

      const [totalsResult, perDayResult, perVoiceResult] = await Promise.all([
        db.execute(sql`
          select
            coalesce(sum(seconds) filter (where kind = 'tts'), 0)::numeric as tts_seconds,
            coalesce(sum(seconds) filter (where kind = 'stt'), 0)::numeric as stt_seconds,
            count(*) filter (where kind = 'tts')::int as tts_requests,
            count(*) filter (where kind = 'stt')::int as stt_requests,
            count(distinct user_id)::int as active_users
          from ai_voice_usage
          where created_at >= ${since}
        `),
        db.execute(sql`
          select
            to_char(date_trunc('day', created_at), 'YYYY-MM-DD') as day,
            coalesce(sum(seconds) filter (where kind = 'tts'), 0)::numeric as tts_seconds,
            coalesce(sum(seconds) filter (where kind = 'stt'), 0)::numeric as stt_seconds,
            count(*)::int as requests
          from ai_voice_usage
          where created_at >= ${since}
          group by 1
          order by 1 asc
        `),
        db.execute(sql`
          select
            coalesce(voice, 'unknown') as voice,
            count(*)::int as requests,
            coalesce(sum(seconds), 0)::numeric as tts_seconds
          from ai_voice_usage
          where created_at >= ${since} and kind = 'tts'
          group by 1
          order by 3 desc
        `),
      ]);

      const costOf = (ttsSeconds: number, sttSeconds: number) =>
        Math.round(
          ((ttsSeconds / 60) * ttsPerMinuteUsd +
            (sttSeconds / 60) * sttPerMinuteUsd) *
            10000,
        ) / 10000;

      const totalsRow =
        this.extractRows<Record<string, unknown>>(totalsResult)[0] || {};
      const ttsSeconds = Number(totalsRow.tts_seconds ?? 0);
      const sttSeconds = Number(totalsRow.stt_seconds ?? 0);

      return {
        success: true,
        days,
        pricing: { ttsPerMinuteUsd, sttPerMinuteUsd },
        totals: {
          ttsSeconds,
          sttSeconds,
          ttsRequests: Number(totalsRow.tts_requests ?? 0),
          sttRequests: Number(totalsRow.stt_requests ?? 0),
          activeUsers: Number(totalsRow.active_users ?? 0),
          estimatedCostUsd: costOf(ttsSeconds, sttSeconds),
        },
        perDay: this.extractRows<Record<string, unknown>>(perDayResult).map(
          (row) => {
            const dayTts = Number(row.tts_seconds ?? 0);
            const dayStt = Number(row.stt_seconds ?? 0);
            return {
              day: String(row.day ?? ""),
              ttsSeconds: dayTts,
              sttSeconds: dayStt,
              requests: Number(row.requests ?? 0),
              estimatedCostUsd: costOf(dayTts, dayStt),
            };
          },
        ),
        perVoice: this.extractRows<Record<string, unknown>>(perVoiceResult).map(
          (row) => ({
            voice: String(row.voice ?? "unknown"),
            requests: Number(row.requests ?? 0),
            ttsSeconds: Number(row.tts_seconds ?? 0),
          }),
        ),
      };
    } catch (error) {
      // Table may not exist yet — degrade gracefully like the AI summary.
      this.logger.warn(
        `Voice usage summary unavailable: ${this.errorMessage(error)}`,
      );
      return { ...empty, success: false, error: this.errorMessage(error) };
    }
  }

  private async safeCount(run: () => Promise<unknown>): Promise<number | null> {
    try {
      const rows = this.extractRows<{ count?: number }>(await run());
      return Number(rows[0]?.count ?? 0);
    } catch (error) {
      this.logger.error(`funnel count failed: ${(error as Error).message}`);
      return null;
    }
  }

  /**
   * SQL fragment: (user_id, created_at) for any real activity, one per union member.
   * NOTE: ai_usage_events.created_at is `timestamp` (no tz) in the live DB while the
   * others are `timestamptz`; cast every member to timestamptz so the UNION resolves
   * to one type. All user_id columns are `text` in the live DB (verified), so the
   * downstream join `p.user_id = act.user_id` is a valid text-to-text comparison.
   */
  private activityUnionSql() {
    return sql`
      select user_id, created_at::timestamptz as created_at from user_opportunity_signals
      union all select user_id, created_at::timestamptz from opportunity_applications
      union all select user_id, created_at::timestamptz from opportunity_bookmarks
      union all select user_id, created_at::timestamptz from ai_usage_events
      union all select user_id, created_at::timestamptz from billing_transactions
    `;
  }

  private async buildCohorts(): Promise<AdminFunnelResponse["cohorts"]> {
    const activity = this.activityUnionSql();
    try {
      const rows = this.extractRows<{
        cohort_week: string;
        size: number;
        w1_pct: number | null;
        w2_pct: number | null;
        w4_pct: number | null;
      }>(
        await db.execute(sql`-- funnel:cohorts
          with cohort as (
            select user_id,
                   date_trunc('week', created_at) as wk,
                   created_at as signup_at
            from profiles
            where created_at >= now() - interval '12 weeks'
          ),
          acts as (
            select c.user_id, c.wk, c.signup_at,
                   floor(extract(epoch from (a.created_at - c.signup_at)) / 604800)::int as widx
            from cohort c
            join (${activity}) a on a.user_id = c.user_id
          ),
          per_user as (
            select c.user_id, c.wk, c.signup_at,
                   coalesce(bool_or(a.widx = 1), false) as w1,
                   coalesce(bool_or(a.widx = 2), false) as w2,
                   coalesce(bool_or(a.widx = 4), false) as w4
            from cohort c
            left join acts a on a.user_id = c.user_id
            group by c.user_id, c.wk, c.signup_at
          )
          select to_char(wk, 'IYYY"-W"IW') as cohort_week,
                 count(*)::int as size,
                 case when now() >= max(signup_at) + interval '14 days'
                      then avg((w1)::int) end as w1_pct,
                 case when now() >= max(signup_at) + interval '21 days'
                      then avg((w2)::int) end as w2_pct,
                 case when now() >= max(signup_at) + interval '35 days'
                      then avg((w4)::int) end as w4_pct
          from per_user
          group by wk
          order by wk desc`),
      );
      return rows.map((r) => ({
        cohortWeek: r.cohort_week,
        size: Number(r.size),
        w1Pct: r.w1_pct === null ? null : Number(r.w1_pct),
        w2Pct: r.w2_pct === null ? null : Number(r.w2_pct),
        w4Pct: r.w4_pct === null ? null : Number(r.w4_pct),
      }));
    } catch (error) {
      this.logger.error(`funnel cohorts failed: ${(error as Error).message}`);
      return [];
    }
  }

  async getFunnel(): Promise<AdminFunnelResponse> {
    const generatedAt = new Date().toISOString();
    const activity = this.activityUnionSql();

    const [
      signupTotal,
      onboardedTotal,
      activatedTotal,
      retainedTotal,
      payingTotal,
    ] = await Promise.all([
      this.safeCount(() =>
        db.execute(sql`-- funnel:signup:total
        select count(*)::int as count from profiles`),
      ),
      this.safeCount(() =>
        db.execute(sql`-- funnel:onboarded:total
        select count(*)::int as count from profiles
        where (preferences->'onboarding'->>'completed')::boolean is true`),
      ),
      this.safeCount(() =>
        db.execute(sql`-- funnel:activated:total
        select count(distinct user_id)::int as count from (
          select user_id from opportunity_bookmarks
          union select user_id from opportunity_applications) a`),
      ),
      this.safeCount(() =>
        db.execute(sql`-- funnel:retained:total
        select count(distinct act.user_id)::int as count
        from (${activity}) act
        join profiles p on p.user_id = act.user_id
        where act.created_at >= p.created_at + interval '7 days'`),
      ),
      this.safeCount(() =>
        db.execute(sql`-- funnel:paying:total
        select count(*)::int as count from profiles
        where is_pro is true and (pro_expires_at is null or pro_expires_at > now())`),
      ),
    ]);

    const weekly = async (marker: string, query: any) => {
      try {
        const rows = this.extractRows<{
          this_week?: number;
          last_week?: number;
        }>(await db.execute(query));
        return {
          newThisWeek: Number(rows[0]?.this_week ?? 0),
          newLastWeek: Number(rows[0]?.last_week ?? 0),
        };
      } catch (error) {
        this.logger.error(`funnel weekly failed: ${(error as Error).message}`);
        return { newThisWeek: null, newLastWeek: null };
      }
    };

    const [wSignup, wOnboarded, wActivated, wRetained, wPaying] =
      await Promise.all([
        weekly(
          "signup",
          sql`-- funnel:signup:weekly
        select
          count(*) filter (where created_at >= now() - interval '7 days')::int as this_week,
          count(*) filter (where created_at >= now() - interval '14 days'
                            and created_at < now() - interval '7 days')::int as last_week
        from profiles`,
        ),
        weekly(
          "onboarded",
          sql`-- funnel:onboarded:weekly
        select
          count(*) filter (where ts >= now() - interval '7 days')::int as this_week,
          count(*) filter (where ts >= now() - interval '14 days'
                            and ts < now() - interval '7 days')::int as last_week
        from (select (preferences->'onboarding'->>'completedAt')::timestamptz as ts
              from profiles
              where (preferences->'onboarding'->>'completed')::boolean is true) o
        where ts is not null`,
        ),
        weekly(
          "activated",
          sql`-- funnel:activated:weekly
        select
          count(*) filter (where first_at >= now() - interval '7 days')::int as this_week,
          count(*) filter (where first_at >= now() - interval '14 days'
                            and first_at < now() - interval '7 days')::int as last_week
        from (
          select user_id, min(created_at) as first_at from (
            select user_id, created_at from opportunity_bookmarks
            union all select user_id, created_at from opportunity_applications) a
          group by user_id) f`,
        ),
        weekly(
          "retained",
          sql`-- funnel:retained:weekly
        select
          count(*) filter (where first_ret >= now() - interval '7 days')::int as this_week,
          count(*) filter (where first_ret >= now() - interval '14 days'
                            and first_ret < now() - interval '7 days')::int as last_week
        from (
          select act.user_id, min(act.created_at) as first_ret
          from (${activity}) act
          join profiles p on p.user_id = act.user_id
          where act.created_at >= p.created_at + interval '7 days'
          group by act.user_id) r`,
        ),
        weekly(
          "paying",
          sql`-- funnel:paying:weekly
        select
          count(*) filter (where pro_since >= now() - interval '7 days')::int as this_week,
          count(*) filter (where pro_since >= now() - interval '14 days'
                            and pro_since < now() - interval '7 days')::int as last_week
        from profiles where pro_since is not null`,
        ),
      ]);

    const conv = (num: number | null, den: number | null): number | null =>
      num === null || den === null || den === 0 ? null : num / den;

    const stages: AdminFunnelStage[] = [
      {
        key: "signup",
        label: "Signup",
        total: signupTotal,
        ...wSignup,
        convFromPrev: null,
      },
      {
        key: "onboarded",
        label: "Onboarded",
        total: onboardedTotal,
        ...wOnboarded,
        convFromPrev: conv(onboardedTotal, signupTotal),
      },
      {
        key: "activated",
        label: "Activated",
        total: activatedTotal,
        ...wActivated,
        convFromPrev: conv(activatedTotal, onboardedTotal),
      },
      {
        key: "retained",
        label: "Retained",
        total: retainedTotal,
        ...wRetained,
        convFromPrev: conv(retainedTotal, activatedTotal),
      },
      {
        key: "paying",
        label: "Paying",
        total: payingTotal,
        ...wPaying,
        convFromPrev: conv(payingTotal, retainedTotal),
      },
    ];

    let referral: AdminFunnelResponse["referral"] = {
      invitersTotal: null,
      invitersThisWeek: null,
    };
    try {
      const rows = this.extractRows<{ total?: number; this_week?: number }>(
        await db.execute(sql`-- funnel:referral
          select count(distinct referrer_id)::int as total,
                 count(distinct referrer_id) filter (
                   where created_at >= now() - interval '7 days')::int as this_week
          from referrals`),
      );
      referral = {
        invitersTotal: Number(rows[0]?.total ?? 0),
        invitersThisWeek: Number(rows[0]?.this_week ?? 0),
      };
    } catch (error) {
      this.logger.error(`funnel referral failed: ${(error as Error).message}`);
    }

    const [cohorts, firstSavePreparation, onboardingFirstSave] =
      await Promise.all([
        this.buildCohorts(),
        db
          .execute(
            sql`select platform, variant, first_savers, completed_in_seven_days
                     from public.first_save_preparation_cohorts order by platform, variant`,
          )
          .then((result) =>
            this.extractRows<{
              platform: string;
              variant: string | null;
              first_savers: number;
              completed_in_seven_days: number;
            }>(result).map((row) => ({
              platform: row.platform,
              variant: row.variant,
              firstSavers: Number(row.first_savers),
              completedInSevenDays: Number(row.completed_in_seven_days),
            })),
          )
          .catch(() => null),
        db
          .execute(
            sql`select variant, exposed, first_savers_in_seven_days
                     from public.mobile_onboarding_first_save_cohorts order by variant`,
          )
          .then((result) =>
            this.extractRows<{
              variant: string;
              exposed: number;
              first_savers_in_seven_days: number;
            }>(result).map((row) => ({
              variant: row.variant,
              exposed: Number(row.exposed),
              firstSaversInSevenDays: Number(row.first_savers_in_seven_days),
            })),
          )
          .catch(() => null),
      ]);
    return {
      generatedAt,
      stages,
      referral,
      cohorts,
      firstSavePreparation,
      onboardingFirstSave,
    };
  }
}
