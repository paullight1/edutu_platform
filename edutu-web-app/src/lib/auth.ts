import type { AppUser } from "../types/user";
import type { OnboardingState } from "../types/onboarding";

const POST_AUTH_REDIRECT_KEY = "edutu_post_auth_from";

async function getSupabaseClient() {
  return (await import("./supabaseClient")).supabase;
}

export interface AuthRedirectSource {
  pathname?: string | null;
  search?: string | null;
  hash?: string | null;
}

type ClerkLikeUser = {
  id: string;
  fullName?: string | null;
  username?: string | null;
  primaryEmailAddress?: { emailAddress?: string | null } | null;
  unsafeMetadata?: Record<string, unknown>;
  update?: (params: {
    firstName?: string;
    lastName?: string;
    unsafeMetadata?: Record<string, unknown>;
  }) => Promise<unknown>;
};

type ClerkLike = {
  user?: ClerkLikeUser | null;
  signOut?: (options?: { redirectUrl?: string }) => Promise<void>;
  openUserProfile?: () => void;
  setActive?: (params: { session: string }) => Promise<void>;
  signIn?: {
    create: (params: {
      strategy: "reset_password_email_code";
      identifier: string;
    }) => Promise<unknown>;
    attemptFirstFactor: (params: {
      strategy: "reset_password_email_code";
      code: string;
      password: string;
    }) => Promise<{
      status?: string;
      createdUserId?: string | null;
      createdSessionId?: string | null;
    }>;
  };
  signUp?: {
    attemptEmailAddressVerification: (params: {
      code: string;
    }) => Promise<{
      status?: string;
      createdUserId?: string | null;
      createdSessionId?: string | null;
    }>;
    prepareEmailAddressVerification: (params: {
      strategy: "email_code";
    }) => Promise<unknown>;
  };
};

declare global {
  interface Window {
    Clerk?: ClerkLike;
  }
}

export interface ProfilePreferences {
  onboarding?: OnboardingState;
  [key: string]: unknown;
}

export interface Profile {
  user_id: string;
  full_name?: string | null;
  name?: string | null;
  age?: number | null;
  email?: string | null;
  bio?: string | null;
  avatar_url?: string | null;
  credits?: number | null;
  is_pro?: boolean | null;
  preferences?: ProfilePreferences;
  pro_since?: string | null;
  pro_expires_at?: string | null;
  subscription_id?: string | null;
  last_seen_at?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  [key: string]: unknown;
}

export type UserProfileUpdate = {
  name?: string;
  full_name?: string;
  age?: number;
  course_of_study?: string;
  [key: string]: unknown;
};

// Keep browser writes in lockstep with the column-level grants applied to
// public.profiles. Insert and update permissions are intentionally different:
// user_id is insert-only; updated_at is update-only; created_at and protected
// account state (credits, role, Pro/subscription, creator review, etc.) remain
// database/backend-owned.
const SELF_SERVICE_PROFILE_INSERT_COLUMNS = [
  "user_id",
  "email",
  "full_name",
  "age",
  "avatar_url",
  "bio",
  "preferences",
  "last_seen_at",
  "school",
  "country",
  "major",
  "cgpa",
  "grad_year",
  "degree",
  "cv_trial_used",
  "date_of_birth",
  "interested_countries",
  "interests",
] as const;

const SELF_SERVICE_PROFILE_UPDATE_COLUMNS = [
  "email",
  "full_name",
  "age",
  "avatar_url",
  "bio",
  "preferences",
  "last_seen_at",
  "updated_at",
  "school",
  "country",
  "major",
  "cgpa",
  "grad_year",
  "degree",
  "cv_trial_used",
  "date_of_birth",
  "interested_countries",
  "interests",
] as const;

function pickProfileColumns(
  input: Partial<Profile>,
  columns: readonly string[],
): Partial<Profile> {
  const out: Record<string, unknown> = {};
  for (const key of columns) {
    if (key in input) out[key] = input[key];
  }
  return out as Partial<Profile>;
}

export function buildSelfServiceProfileInsert(
  profile: Profile,
): Partial<Profile> {
  return pickProfileColumns(profile, SELF_SERVICE_PROFILE_INSERT_COLUMNS);
}

export function buildSelfServiceProfileUpdate(
  profile: Partial<Profile>,
): Partial<Profile> {
  return pickProfileColumns(profile, SELF_SERVICE_PROFILE_UPDATE_COLUMNS);
}

function splitFullName(fullName: string) {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  const firstName = parts.shift();
  const lastName = parts.length > 0 ? parts.join(" ") : undefined;
  return { firstName, lastName };
}

function normalizeRelativePath(
  path: string | null | undefined,
  fallback = "/opportunities",
): string {
  const trimmed = typeof path === "string" ? path.trim() : "";

  if (!trimmed || !trimmed.startsWith("/")) {
    return fallback;
  }

  if (trimmed.startsWith("/auth")) {
    return fallback;
  }

  return trimmed;
}

export function resolvePostAuthRedirectPath(
  source?: AuthRedirectSource | null,
  fallback = "/opportunities",
): string {
  const pathname =
    typeof source?.pathname === "string" ? source.pathname.trim() : "";

  if (!pathname || !pathname.startsWith("/")) {
    return fallback;
  }

  if (pathname.startsWith("/auth")) {
    return fallback;
  }

  const search = typeof source?.search === "string" ? source.search : "";
  const hash = typeof source?.hash === "string" ? source.hash : "";
  const rawPath = `${pathname}${search}${hash}`;
  const shareMatch = rawPath.match(/^\/share\/opportunity\/([^/?#]+)/);

  if (shareMatch?.[1]) {
    return `/opportunity/${shareMatch[1]}`;
  }

  return normalizeRelativePath(rawPath, fallback);
}

export function rememberPostAuthRedirect(
  source?: AuthRedirectSource | null,
): string | null {
  const target = resolvePostAuthRedirectPath(source, "");

  if (!target) {
    if (typeof window !== "undefined") {
      window.sessionStorage.removeItem(POST_AUTH_REDIRECT_KEY);
    }
    return null;
  }

  if (typeof window !== "undefined") {
    window.sessionStorage.setItem(POST_AUTH_REDIRECT_KEY, target);
  }

  return target;
}

export function consumePostAuthRedirect(fallback = "/opportunities"): string {
  if (typeof window === "undefined") {
    return fallback;
  }

  const stored = window.sessionStorage.getItem(POST_AUTH_REDIRECT_KEY);
  window.sessionStorage.removeItem(POST_AUTH_REDIRECT_KEY);

  return normalizeRelativePath(stored, fallback);
}

function appUserFromClerkUser(user: ClerkLikeUser): AppUser {
  const email = user.primaryEmailAddress?.emailAddress ?? undefined;
  const metadata = user.unsafeMetadata ?? {};
  const rawAge = metadata.age;
  const parsedAge =
    typeof rawAge === "number" && Number.isFinite(rawAge)
      ? rawAge
      : typeof rawAge === "string" && rawAge.trim()
        ? Number.parseInt(rawAge, 10)
        : null;

  const courseOfStudy =
    typeof metadata.course_of_study === "string" &&
    metadata.course_of_study.trim()
      ? metadata.course_of_study.trim()
      : undefined;

  return {
    id: user.id,
    name:
      user.fullName ||
      user.username ||
      (email ? email.split("@")[0] : "New Edutu member"),
    email,
    ...(Number.isFinite(parsedAge) && parsedAge !== null
      ? { age: parsedAge as number }
      : {}),
    ...(courseOfStudy ? { courseOfStudy } : {}),
  };
}

export const authService = {
  async getCurrentUser(): Promise<AppUser | null> {
    const clerkUser = window.Clerk?.user;
    return clerkUser ? appUserFromClerkUser(clerkUser) : null;
  },

  async updateUserProfile(updates: UserProfileUpdate): Promise<void> {
    const clerkUser = window.Clerk?.user;
    if (!clerkUser?.update) {
      throw new Error("Clerk user profile is not available.");
    }

    const nextMetadata = {
      ...(clerkUser.unsafeMetadata ?? {}),
      ...updates,
    };

    const displayName = updates.full_name ?? updates.name;
    const nameParts =
      typeof displayName === "string" ? splitFullName(displayName) : {};

    await clerkUser.update({
      ...nameParts,
      unsafeMetadata: nextMetadata,
    });
  },

  async signOut(): Promise<void> {
    await window.Clerk?.signOut?.();
  },

  async getProfile(userId: string): Promise<Profile | null> {
    const supabase = await getSupabaseClient();
    const { data, error } = await supabase
      .from("profiles")
      .select("*")
      .eq("user_id", userId)
      .single();
    if (error) {
      if ("code" in error && error.code === "PGRST116") return null;
      throw error;
    }
    return data as Profile | null;
  },

  async upsertProfile(profile: Profile) {
    const supabase = await getSupabaseClient();
    const profileInsert = buildSelfServiceProfileInsert(profile);
    const profileUpdate = {
      ...buildSelfServiceProfileUpdate(profile),
      updated_at: profile.updated_at ?? new Date().toISOString(),
    };

    const { error: createError } = await supabase
      .from("profiles")
      .upsert(profileInsert, { onConflict: "user_id", ignoreDuplicates: true });
    if (createError) throw createError;

    const { data, error } = await supabase
      .from("profiles")
      .update(profileUpdate)
      .eq("user_id", profile.user_id)
      .select()
      .single();
    if (error) throw error;
    return data as Profile;
  },

  async updateProfile(userId: string, updates: Partial<Profile>) {
    const supabase = await getSupabaseClient();
    const rest = buildSelfServiceProfileUpdate(updates);
    delete rest.updated_at;
    const { data, error } = await supabase
      .from("profiles")
      .update({ ...rest, updated_at: new Date().toISOString() })
      .eq("user_id", userId)
      .select()
      .single();
    if (error) throw error;
    return data as Profile;
  },
};

/**
 * The subset of an auth user this module actually reads. Structural on purpose
 * so both a Supabase user and a mapped Clerk one satisfy it.
 */
export interface AuthUserLike {
  id: string;
  email?: string | null;
  created_at?: string | null;
  user_metadata?: Record<string, unknown> | null;
}

export function getProfileFromUser(user: AuthUserLike | null): AppUser | null {
  if (!user) return null;
  const metadata = user.user_metadata ?? {};
  const resolvedName =
    (typeof metadata.full_name === "string" && metadata.full_name.trim()) ||
    (typeof metadata.name === "string" && metadata.name.trim()) ||
    (user.email ? user.email.split("@")[0] : null) ||
    "New Edutu member";
  const rawAge = metadata.age;
  const parsedAge =
    typeof rawAge === "number" && Number.isFinite(rawAge)
      ? rawAge
      : typeof rawAge === "string" && rawAge.trim()
        ? Number.parseInt(rawAge, 10)
        : null;
  const rawCourse =
    typeof metadata.course_of_study === "string" &&
    metadata.course_of_study.trim()
      ? metadata.course_of_study.trim()
      : undefined;
  return {
    id: user.id,
    name: resolvedName,
    email: user.email ?? undefined,
    ...(Number.isFinite(parsedAge) && parsedAge !== null
      ? { age: parsedAge as number }
      : {}),
    ...(rawCourse ? { courseOfStudy: rawCourse } : {}),
  };
}

export function isNewUser(profile: Profile | null, user: AuthUserLike | null): boolean {
  if (!user || !profile) return true;
  // Without a usable created_at we cannot claim this is an existing user, so
  // fail the same way as the guards around it. (Previously created_at was
  // typed `any`: a missing one produced NaN, and `NaN < 10000` is false, so
  // the user was silently reported as NOT new.)
  const userCreatedAt = user.created_at
    ? new Date(user.created_at).getTime()
    : Number.NaN;
  if (!Number.isFinite(userCreatedAt)) return true;
  const profileCreatedAt = profile.created_at
    ? new Date(profile.created_at).getTime()
    : null;
  if (!profileCreatedAt) return true;
  const timeDiff = Math.abs(userCreatedAt - profileCreatedAt);
  return timeDiff < 10000;
}
