import { GetAuthToken, requestProductApi } from './productApi';
import type { SupabaseClient } from '@supabase/supabase-js';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { invalidateProfileRecommendations } from './opportunities';

/**
 * Shape returned by the backend `GET /profile` endpoint. It is the profile row
 * (camelCased drizzle columns) plus a `completeness` summary. Only the fields
 * the edit screen consumes are typed explicitly; the rest are passed through.
 */
export interface BackendProfile {
  userId?: string;
  role?: string | null;
  creatorStatus?: string | null;
  mentorStatus?: string | null;
  fullName?: string | null;
  email?: string | null;
  country?: string | null;
  citizenship?: string | null;
  ambitions?: string[];
  school?: string | null;
  major?: string | null;
  degree?: string | null;
  cgpa?: number | string | null;
  gradYear?: number | null;
  dateOfBirth?: string | null;
  interests?: string[] | null;
  skills?: string[] | null;
  [key: string]: unknown;
}

const profileNameCache = new Map<string, string>();
const PENDING_PROFILE_PREFIX = '@edutu_pending_profile_update:v1:';
const pendingProfileMemory = new Map<string, PendingProfileUpdate | null>();
const profileFlushes = new Map<string, Promise<ProfileSyncResult>>();
let profileStorageWork: Promise<unknown> = Promise.resolve();

export interface PendingProfileUpdate {
  userId: string;
  patch: ProfileUpdateInput;
  createdAt: string;
  attempts: number;
  lastError?: string;
}

export interface ProfileSyncResult {
  confirmed: boolean;
  pending: boolean;
  error: string | null;
}

function pendingProfileKey(userId: string): string {
  return `${PENDING_PROFILE_PREFIX}${encodeURIComponent(userId)}`;
}

function serializeProfileStorage<T>(work: () => Promise<T>): Promise<T> {
  const next = profileStorageWork.then(work);
  profileStorageWork = next.catch(() => undefined);
  return next;
}

async function readPendingProfileUpdate(userId: string): Promise<PendingProfileUpdate | null> {
  if (pendingProfileMemory.has(userId)) return pendingProfileMemory.get(userId) ?? null;
  try {
    const raw = await AsyncStorage.getItem(pendingProfileKey(userId));
    const parsed = raw ? JSON.parse(raw) : null;
    if (!parsed || parsed.userId !== userId || !parsed.patch || typeof parsed.patch !== 'object') {
      pendingProfileMemory.set(userId, null);
      return null;
    }
    const pending = parsed as PendingProfileUpdate;
    pendingProfileMemory.set(userId, pending);
    return pending;
  } catch {
    return null;
  }
}

async function writePendingProfileUpdate(
  userId: string,
  pending: PendingProfileUpdate | null,
): Promise<void> {
  pendingProfileMemory.set(userId, pending);
  if (pending) {
    await AsyncStorage.setItem(pendingProfileKey(userId), JSON.stringify(pending));
  } else {
    await AsyncStorage.removeItem(pendingProfileKey(userId));
  }
}

export async function getPendingProfileUpdate(userId: string): Promise<PendingProfileUpdate | null> {
  if (!userId) return null;
  const pending = await readPendingProfileUpdate(userId);
  return pending ? { ...pending, patch: { ...pending.patch } } : null;
}

/** Queue the latest profile answers without allowing one account to overwrite another. */
export async function enqueuePendingProfileUpdate(
  userId: string,
  patch: ProfileUpdateInput,
): Promise<PendingProfileUpdate> {
  return serializeProfileStorage(async () => {
    const existing = await readPendingProfileUpdate(userId);
    const pending: PendingProfileUpdate = {
      userId,
      patch: { ...(existing?.patch ?? {}), ...patch },
      createdAt: existing?.createdAt ?? new Date().toISOString(),
      attempts: existing?.attempts ?? 0,
    };
    await writePendingProfileUpdate(userId, pending);
    return { ...pending, patch: { ...pending.patch } };
  });
}

/**
 * Try one durable profile write. A failed request stays queued for launch and
 * reconnect retries; recommendation caches are invalidated only after the API
 * confirms the patch.
 */
async function flushPendingProfileUpdateInternal(
  userId: string,
  getAuthToken: GetAuthToken,
): Promise<ProfileSyncResult> {
  const pending = await getPendingProfileUpdate(userId);
  if (!pending || Object.keys(pending.patch).length === 0) {
    return { confirmed: false, pending: false, error: null };
  }

  try {
    const saved = await updateProfile(getAuthToken, pending.patch);
    if (!saved) throw new Error('Profile update was not confirmed.');
    // A newer patch may have been queued while this request was in flight.
    // Clear only the exact snapshot that the API confirmed; leave the newer
    // patch durable for its own replay.
    await serializeProfileStorage(async () => {
      const current = await readPendingProfileUpdate(userId);
      const unchanged = current && current.createdAt === pending.createdAt &&
        JSON.stringify(current.patch) === JSON.stringify(pending.patch);
      if (unchanged) await writePendingProfileUpdate(userId, null);
    });
    const newerPatch = await getPendingProfileUpdate(userId);
    invalidateProfileRecommendations(userId);
    return { confirmed: true, pending: Boolean(newerPatch), error: null };
  } catch (error) {
    await serializeProfileStorage(async () => {
      const current = await readPendingProfileUpdate(userId);
      if (!current) return;
      await writePendingProfileUpdate(userId, {
        ...current,
        attempts: current.attempts + 1,
        lastError: error instanceof Error ? error.message : 'Profile update failed.',
      });
    });
    return {
      confirmed: false,
      pending: true,
      error: error instanceof Error ? error.message : 'Profile update failed.',
    };
  }
}

export function flushPendingProfileUpdate(
  userId: string,
  getAuthToken: GetAuthToken,
): Promise<ProfileSyncResult> {
  const current = profileFlushes.get(userId);
  if (current) return current;
  const promise = flushPendingProfileUpdateInternal(userId, getAuthToken);
  profileFlushes.set(userId, promise);
  // Attach cleanup to both fulfillment and rejection without creating an
  // unobserved promise from `finally`. The internal worker normally resolves
  // failures into `{ pending: true }`, but storage adapters can still reject.
  void promise.then(() => {
    if (profileFlushes.get(userId) === promise) profileFlushes.delete(userId);
  }, () => {
    if (profileFlushes.get(userId) === promise) profileFlushes.delete(userId);
  });
  return promise;
}

/** Return the profile name saved during this app session, if available. */
export function getCachedProfileName(userId: string): string | null {
  return profileNameCache.get(userId) ?? null;
}

/** Keep profile-dependent headers in sync immediately after an edit. */
export function cacheProfileName(
  userId: string,
  fullName: string | null | undefined,
): void {
  const normalized = fullName?.trim();
  if (normalized) profileNameCache.set(userId, normalized);
  else profileNameCache.delete(userId);
}

export function isPlaceholderProfileName(value: string | null | undefined): boolean {
  const normalized = value?.trim().toLowerCase();
  return !normalized || normalized === 'edutu' || normalized === 'edutu user' || normalized === 'edutu test';
}

/**
 * Accepted by the backend `PATCH /profile` endpoint (UpdateProfileSchema).
 * Empty strings are rejected server-side (fields are `min(1).nullable()`), so
 * callers must send `null` for cleared values — see `toNullable` in edit.tsx.
 * NOTE: `bio` is intentionally absent — the backend profile contract does not
 * support it.
 */
export interface ProfileUpdateInput {
  fullName?: string | null;
  email?: string | null;
  country?: string | null;
  citizenship?: string | null;
  ambitions?: string[];
  school?: string | null;
  courseOfStudy?: string | null;
  major?: string | null;
  degree?: string | null;
  cgpa?: number | null;
  gradYear?: number | null;
  dateOfBirth?: string | null;
  interests?: string[] | null;
  skills?: string[] | null;
  age?: number | null;
  interestedCountries?: string[] | null;
  /** IANA name like 'Africa/Lagos' — drives local-time quiet hours for alerts. */
  timezone?: string | null;
}

export interface HomeCategoryLayoutSnapshot {
  tiles: Array<{ id: string; size: 'icon' | 'card' | 'long' }>;
  updatedAt: string | null;
}

/**
 * Load the signed-in user's profile via the backend product API. The backend
 * keys profiles by `toDatabaseUserId(clerkId)` under service_role, so this is
 * the only path that returns the canonical row (a direct Supabase read is
 * blocked by RLS unless the Clerk token is accepted as a third-party JWT).
 * Returns null when unauthenticated or the request fails.
 */
export async function fetchProfile(
  getAuthToken: GetAuthToken,
): Promise<BackendProfile | null> {
  return requestProductApi<BackendProfile>('/profile', { method: 'GET' }, getAuthToken);
}

/**
 * Persist profile edits via the backend product API. Returns the updated
 * profile on success, or null on failure (network error, 4xx/5xx, or missing
 * auth) — callers should treat null as a failed save.
 */
export async function updateProfile(
  getAuthToken: GetAuthToken,
  updates: ProfileUpdateInput,
): Promise<BackendProfile | null> {
  return requestProductApi<BackendProfile>(
    '/profile',
    { method: 'PATCH', body: JSON.stringify(updates) },
    getAuthToken,
  );
}

/**
 * Read the profile row used by the mobile edit flow. The mobile client writes
 * profiles under the raw Clerk subject, while older rows may still use the
 * deterministic UUID representation, so prefer the raw row when both exist.
 */
export async function fetchSupabaseProfile(
  client: SupabaseClient,
  userIds: string[],
): Promise<BackendProfile | null> {
  const lookupIds = Array.from(new Set(userIds.filter(Boolean)));
  if (lookupIds.length === 0) return null;

  const { data, error } = await client
    .from('profiles')
    .select('user_id, full_name, email, country, school, major, degree, cgpa, grad_year, date_of_birth, interests, skills')
    .in('user_id', lookupIds);

  if (error || !data?.length) return null;

  const row = (data as Array<Record<string, unknown>>).find(
    (candidate) => candidate.user_id === lookupIds[0],
  ) ?? (data as Array<Record<string, unknown>>)[0];
  const fullName = typeof row.full_name === 'string' ? row.full_name : null;
  cacheProfileName(lookupIds[0], fullName);

  return {
    userId: typeof row.user_id === 'string' ? row.user_id : undefined,
    fullName,
    email: typeof row.email === 'string' ? row.email : null,
    country: typeof row.country === 'string' ? row.country : null,
    school: typeof row.school === 'string' ? row.school : null,
    major: typeof row.major === 'string' ? row.major : null,
    degree: typeof row.degree === 'string' ? row.degree : null,
    cgpa: typeof row.cgpa === 'number' || typeof row.cgpa === 'string' ? row.cgpa : null,
    gradYear: typeof row.grad_year === 'number' ? row.grad_year : null,
    dateOfBirth: typeof row.date_of_birth === 'string' ? row.date_of_birth : null,
    interests: Array.isArray(row.interests) ? row.interests.filter((value): value is string => typeof value === 'string') : null,
    skills: Array.isArray(row.skills) ? row.skills.filter((value): value is string => typeof value === 'string') : null,
  };
}

export async function fetchHomeCategoryLayout(
  getAuthToken: GetAuthToken,
): Promise<HomeCategoryLayoutSnapshot | null> {
  return requestProductApi<HomeCategoryLayoutSnapshot>(
    '/profile/preferences/home-categories',
    { method: 'GET' },
    getAuthToken,
  );
}

export async function updateHomeCategoryLayout(
  getAuthToken: GetAuthToken,
  snapshot: { tiles: HomeCategoryLayoutSnapshot['tiles']; updatedAt: string },
): Promise<HomeCategoryLayoutSnapshot | null> {
  return requestProductApi<HomeCategoryLayoutSnapshot>(
    '/profile/preferences/home-categories',
    { method: 'PATCH', body: JSON.stringify(snapshot) },
    getAuthToken,
  );
}
