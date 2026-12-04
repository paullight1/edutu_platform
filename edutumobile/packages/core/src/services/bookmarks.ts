import { SupabaseClient } from '@supabase/supabase-js';
import { GetAuthToken, ProductApiRequestError, requestProductApi } from './productApi';
import AsyncStorage from '@react-native-async-storage/async-storage';

const SAVED_CACHE_PREFIX = '@edutu_saved_opportunities:';
const PENDING_BOOKMARK_PREFIX = '@edutu_pending_bookmark_mutations:v1:';
const savedMemory = new Map<string, SavedOpportunity[]>();
const pendingMemory = new Map<string, PendingBookmarkMutation[]>();
const bookmarkWrites = new Map<string, Promise<void>>();
const bookmarkListeners = new Set<(change: BookmarkChange) => void>();
let bookmarkStorageWork: Promise<unknown> = Promise.resolve();

export interface SavedOpportunity {
  id: string;
  opportunity_id: string;
  user_id: string;
  created_at: string;
  title?: string;
  organization?: string;
  deadline?: string;
  category?: string;
  location?: string;
  image?: string;
  match_score?: number;
}

export type BookmarkOperation = 'save' | 'remove';

export interface BookmarkMutationContext {
  platform: 'mobile';
  onboardingVariant?: 'control' | 'quick';
}

export interface PendingBookmarkMutation {
  id: string;
  userId: string;
  opportunityId: string;
  operation: BookmarkOperation;
  createdAt: string;
  attempts: number;
  lastError?: string;
  context?: BookmarkMutationContext;
}

export interface BookmarkMutationResult {
  saved: boolean;
  confirmed: boolean;
  pending: boolean;
  operation: BookmarkOperation;
  error: string | null;
}

export interface BookmarkChange {
  userId: string;
  opportunityId: string;
  operation: BookmarkOperation;
  confirmed: boolean;
  pending: boolean;
}

function savedCacheKey(userId: string): string {
  return `${SAVED_CACHE_PREFIX}${userId}`;
}

function pendingBookmarkKey(userId: string): string {
  return `${PENDING_BOOKMARK_PREFIX}${encodeURIComponent(userId)}`;
}

function serializeBookmarkStorage<T>(work: () => Promise<T>): Promise<T> {
  const next = bookmarkStorageWork.then(work);
  bookmarkStorageWork = next.catch(() => undefined);
  return next;
}

// A reconnect and a tap can target the same bookmark. Preserve the order
// of opposite actions while allowing other learners and items to sync.
async function serializeBookmarkWrite<T>(
  userId: string, opportunityId: string, work: () => Promise<T>,
): Promise<T> {
  const key = `${userId}:${opportunityId}`;
  const task = (bookmarkWrites.get(key) ?? Promise.resolve()).then(work);
  const tail = task.then(() => undefined, () => undefined);
  bookmarkWrites.set(key, tail);
  try {
    return await task;
  } finally {
    if (bookmarkWrites.get(key) === tail) bookmarkWrites.delete(key);
  }
}

function notifyBookmarkChange(change: BookmarkChange): void {
  bookmarkListeners.forEach((listener) => {
    try {
      listener(change);
    } catch {
      // A screen listener must never interrupt persistence or another listener.
    }
  });
}

function shouldQueueBookmarkMutation(error: unknown): boolean {
  if (!(error instanceof ProductApiRequestError)) return false;
  return error.kind === 'auth' || error.kind === 'network' || error.status === 401 ||
    [408, 429, 500, 502, 503, 504].includes(error.status);
}

export function subscribeBookmarkChanges(listener: (change: BookmarkChange) => void): () => void {
  bookmarkListeners.add(listener);
  return () => bookmarkListeners.delete(listener);
}

async function readPendingBookmarkQueue(userId: string): Promise<PendingBookmarkMutation[]> {
  const memory = pendingMemory.get(userId);
  if (memory) return memory;
  try {
    const raw = await AsyncStorage.getItem(pendingBookmarkKey(userId));
    const parsed = raw ? JSON.parse(raw) : [];
    const queue = Array.isArray(parsed)
      ? parsed.filter((entry): entry is PendingBookmarkMutation =>
        entry && typeof entry.id === 'string' && entry.userId === userId &&
        typeof entry.opportunityId === 'string' &&
        (entry.operation === 'save' || entry.operation === 'remove'),
      )
      : [];
    pendingMemory.set(userId, queue);
    return queue;
  } catch {
    return [];
  }
}

async function writePendingBookmarkQueue(userId: string, queue: PendingBookmarkMutation[]): Promise<void> {
  if (queue.length > 0) {
    await AsyncStorage.setItem(pendingBookmarkKey(userId), JSON.stringify(queue));
  } else {
    await AsyncStorage.removeItem(pendingBookmarkKey(userId));
  }
  pendingMemory.set(userId, queue);
}

export async function getPendingBookmarkMutations(userId: string): Promise<PendingBookmarkMutation[]> {
  if (!userId) return [];
  return (await readPendingBookmarkQueue(userId)).map((entry) => ({ ...entry }));
}

export async function getPendingBookmarkMutation(
  userId: string,
  opportunityId: string,
): Promise<PendingBookmarkMutation | null> {
  const queue = await getPendingBookmarkMutations(userId);
  return queue.find((entry) => entry.opportunityId === opportunityId) ?? null;
}

async function enqueuePendingBookmarkMutation(
  userId: string,
  opportunityId: string,
  operation: BookmarkOperation,
  context: BookmarkMutationContext,
  error?: unknown,
): Promise<PendingBookmarkMutation> {
  const mutation = await serializeBookmarkStorage(async () => {
    const queue = await readPendingBookmarkQueue(userId);
    const existing = queue.find((entry) => entry.opportunityId === opportunityId);
    const next: PendingBookmarkMutation = {
      id: existing?.id ?? `bookmark-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      userId,
      opportunityId,
      operation,
      createdAt: existing?.createdAt ?? new Date().toISOString(),
      attempts: existing?.attempts ?? 0,
      context,
      ...(error instanceof Error ? { lastError: error.message } : {}),
    };
    const withoutOpportunity = queue.filter((entry) => entry.opportunityId !== opportunityId);
    await writePendingBookmarkQueue(userId, [...withoutOpportunity, next]);
    return next;
  });
  notifyBookmarkChange({ userId, opportunityId, operation, confirmed: false, pending: true });
  return mutation;
}

async function removePendingBookmarkMutation(userId: string, opportunityId: string): Promise<void> {
  await serializeBookmarkStorage(async () => {
    const queue = await readPendingBookmarkQueue(userId);
    await writePendingBookmarkQueue(userId, queue.filter((entry) => entry.opportunityId !== opportunityId));
  });
}

async function recordPendingBookmarkFailure(
  mutation: PendingBookmarkMutation,
  error: unknown,
): Promise<void> {
  await serializeBookmarkStorage(async () => {
    const queue = await readPendingBookmarkQueue(mutation.userId);
    const current = queue.find((entry) => entry.id === mutation.id);
    if (!current) return;
    const next = queue.map((entry) => entry.id === mutation.id
      ? {
        ...entry,
        attempts: entry.attempts + 1,
        ...(error instanceof Error ? { lastError: error.message } : {}),
      }
      : entry);
    await writePendingBookmarkQueue(mutation.userId, next);
  });
}

async function persistSavedOpportunities(userId: string, rows: SavedOpportunity[]): Promise<void> {
  savedMemory.set(userId, rows);
  await AsyncStorage.setItem(savedCacheKey(userId), JSON.stringify(rows)).catch(() => undefined);
}

async function invalidateSavedOpportunities(userId: string): Promise<void> {
  savedMemory.delete(userId);
  await AsyncStorage.removeItem(savedCacheKey(userId)).catch(() => undefined);
}

export async function getCachedSavedOpportunities(userId: string): Promise<SavedOpportunity[]> {
  const memory = savedMemory.get(userId);
  if (memory) return memory;
  try {
    const raw = await AsyncStorage.getItem(savedCacheKey(userId));
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    savedMemory.set(userId, parsed);
    return parsed;
  } catch {
    return [];
  }
}

function getApiRows(payload: any): any[] | null {
  if (!payload) return null;
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload.bookmarks)) return payload.bookmarks;
  if (Array.isArray(payload.savedOpportunities)) return payload.savedOpportunities;
  if (Array.isArray(payload.items)) return payload.items;
  if (Array.isArray(payload.data)) return payload.data;
  return null;
}

function normaliseApiBookmark(row: any): SavedOpportunity {
  // Only the nested row is a real opportunity. Never fall back to `row` itself:
  // a bookmark row has no title/organization, so doing so yields silent
  // `undefined`s that render as "Opportunity"/"Unknown" placeholders instead of
  // signalling that hydration failed. Leaving these undefined lets
  // hydrateMissingDetails() below repair them from Supabase.
  const opportunity = row.opportunity || row.opportunities || null;
  const opportunityId =
    row.opportunityId || row.opportunity_id || opportunity?.id;

  return {
    id: row.bookmarkId || row.bookmark_id || row.id || opportunityId,
    opportunity_id: opportunityId,
    user_id: row.userId || row.user_id || '',
    created_at: row.createdAt || row.created_at || new Date().toISOString(),
    title: opportunity?.title,
    organization: opportunity?.organization,
    deadline: opportunity?.deadline || opportunity?.close_date,
    category: opportunity?.category,
    location: opportunity?.location,
    image:
      opportunity?.imageUrl || opportunity?.image_url || opportunity?.image,
    match_score:
      opportunity?.matchScore ??
      opportunity?.match_score ??
      opportunity?.quality_score,
  };
}

/**
 * Fill in details for bookmarks the API returned without a hydrated
 * opportunity. The API stays the source of truth for *which* opportunities are
 * saved; this only repairs missing display fields. Uses select('*') so a
 * missing/renamed column can never error the whole query.
 */
async function hydrateMissingDetails(
  supabase: SupabaseClient,
  bookmarks: SavedOpportunity[],
): Promise<SavedOpportunity[]> {
  const missingIds = bookmarks
    .filter((bookmark) => !bookmark.title)
    .map((bookmark) => bookmark.opportunity_id)
    .filter(Boolean);

  if (missingIds.length === 0) return bookmarks;

  const { data } = await supabase
    .from('opportunities')
    .select('*')
    .in('id', missingIds);

  if (!data?.length) return bookmarks;

  const byId = new Map(data.map((opp: any) => [opp.id, opp]));

  return bookmarks.map((bookmark) => {
    if (bookmark.title) return bookmark;
    const opp = byId.get(bookmark.opportunity_id);
    if (!opp) return bookmark;

    return {
      ...bookmark,
      title: opp.title,
      organization: opp.organization,
      deadline: opp.deadline || opp.close_date,
      category: opp.category,
      location: opp.location,
      image: opp.image_url || opp.image,
      match_score: opp.match_score ?? opp.quality_score,
    };
  });
}

async function fetchSavedOpportunitiesFromApi(
  getAuthToken?: GetAuthToken,
): Promise<SavedOpportunity[] | null> {
  const payload = await requestProductApi<any>('/me/opportunities/bookmarks', undefined, getAuthToken);
  const rows = getApiRows(payload);
  if (!rows) return payload ? [] : null;

  return rows.map(normaliseApiBookmark).filter((bookmark) => bookmark.opportunity_id);
}

export async function fetchSavedOpportunities(
  supabase: SupabaseClient,
  userId: string,
  getAuthToken?: GetAuthToken,
): Promise<SavedOpportunity[]> {
  const apiBookmarks = await fetchSavedOpportunitiesFromApi(getAuthToken);
  if (apiBookmarks) {
    // Don't blindly trust the API's hydration — if it returned bookmarks with
    // no opportunity details, repair them locally rather than rendering a
    // screen full of "Opportunity"/"Unknown" placeholders.
    const hydrated = await hydrateMissingDetails(supabase, apiBookmarks);
    void persistSavedOpportunities(userId, hydrated);
    return hydrated;
  }

  // The backend is the source of truth for bookmark membership. Do not query
  // the legacy `bookmarks` table here: it can disagree with the canonical
  // `opportunity_bookmarks` rows consumed by the web app. A per-account cache
  // keeps the last confirmed list available while the API is unavailable.
  return getCachedSavedOpportunities(userId);
}

async function requestCanonicalBookmarkMutation(
  userId: string,
  opportunityId: string,
  operation: BookmarkOperation,
  getAuthToken?: GetAuthToken,
  context: BookmarkMutationContext = { platform: 'mobile' },
): Promise<void> {
  const options: RequestInit = { method: operation === 'save' ? 'POST' : 'DELETE' };
  // The backend accepts these optional measurement fields without carrying
  // profile answers. Keep them on the queued mutation so a replay preserves
  // the original cohort and native surface.
  if (operation === 'save') {
    options.body = JSON.stringify(context);
  }
  const response = await requestProductApi(
    `/me/opportunities/${encodeURIComponent(opportunityId)}/bookmark`,
    options,
    getAuthToken,
    12000,
    { throwOnError: true, forceRefreshToken: false },
  );
  // requestProductApi returns `{}` for a 204. Treat null/undefined as an
  // unconfirmed response so a test double or malformed transport cannot make
  // the UI claim success without a server acknowledgement.
  if (response === null || response === undefined) {
    throw new ProductApiRequestError('network');
  }
  await invalidateSavedOpportunities(userId);
}

/**
 * Apply a bookmark mutation through the canonical API. Failed mutations are
 * durable and account-scoped; callers can show a pending state and the app
 * shell retries them on launch and when connectivity returns.
 */
export async function requestBookmarkMutation(
  supabase: SupabaseClient | null | undefined,
  userId: string,
  opportunityId: string,
  operation: BookmarkOperation,
  getAuthToken?: GetAuthToken,
  context: BookmarkMutationContext = { platform: 'mobile' },
): Promise<BookmarkMutationResult> {
  if (!userId || !opportunityId) {
    return {
      saved: operation === 'remove',
      confirmed: false,
      pending: false,
      operation,
      error: 'Sign in and select a valid opportunity.',
    };
  }

  return serializeBookmarkWrite(userId, opportunityId, async () => {
    try {
      await requestCanonicalBookmarkMutation(userId, opportunityId, operation, getAuthToken, context);
      await removePendingBookmarkMutation(userId, opportunityId);
      notifyBookmarkChange({ userId, opportunityId, operation, confirmed: true, pending: false });
      return { saved: operation === 'save', confirmed: true, pending: false, operation, error: null };
    } catch (error) {
      if (!shouldQueueBookmarkMutation(error)) {
        return {
          saved: operation === 'remove',
          confirmed: false,
          pending: false,
          operation,
          error: error instanceof Error ? error.message : 'This change could not be completed.',
        };
      }
      await enqueuePendingBookmarkMutation(userId, opportunityId, operation, context, error);
      return {
        saved: operation === 'save',
        confirmed: false,
        pending: true,
        operation,
        error: error instanceof Error ? error.message : 'Unable to confirm this change.',
      };
    }
  });
}

export async function getBookmarkState(
  supabase: SupabaseClient | null | undefined,
  userId: string,
  opportunityId: string,
  getAuthToken?: GetAuthToken,
): Promise<{ saved: boolean; pending: BookmarkOperation | null }> {
  const pending = await getPendingBookmarkMutation(userId, opportunityId);
  if (pending) return { saved: pending.operation === 'save', pending: pending.operation };

  const apiBookmarks = await fetchSavedOpportunitiesFromApi(getAuthToken);
  if (apiBookmarks) {
    return {
      saved: apiBookmarks.some((bookmark) => bookmark.opportunity_id === opportunityId),
      pending: null,
    };
  }

  const cached = await getCachedSavedOpportunities(userId);
  return {
    saved: cached.some((bookmark) => bookmark.opportunity_id === opportunityId),
    pending: null,
  };
}

export interface BookmarkFlushResult {
  synced: number;
  failed: number;
  remaining: number;
}

/** Replay only the currently signed-in learner's pending canonical writes. */
export async function flushPendingBookmarkMutations(
  userId: string,
  getAuthToken: GetAuthToken,
): Promise<BookmarkFlushResult> {
  if (!userId) return { synced: 0, failed: 0, remaining: 0 };
  let synced = 0;
  let failed = 0;
  const queue = await getPendingBookmarkMutations(userId);

  for (const mutation of queue) {
    await serializeBookmarkWrite(userId, mutation.opportunityId, async () => {
      const latest = await getPendingBookmarkMutation(userId, mutation.opportunityId);
      if (latest?.id !== mutation.id || latest.operation !== mutation.operation) return;
      try {
        await requestCanonicalBookmarkMutation(
          userId,
          mutation.opportunityId,
          mutation.operation,
          getAuthToken,
          mutation.context ?? { platform: 'mobile' },
        );
        await removePendingBookmarkMutation(userId, mutation.opportunityId);
        notifyBookmarkChange({
          userId,
          opportunityId: mutation.opportunityId,
          operation: mutation.operation,
          confirmed: true,
          pending: false,
        });
        synced += 1;
      } catch (error) {
        if (shouldQueueBookmarkMutation(error)) {
          await recordPendingBookmarkFailure(mutation, error);
        } else {
          // Invalid/deleted opportunities and other permanent API refusals must
          // not remain in the retry queue forever. The server did not accept the
          // write, so clear the stale intent and let the screen show failure.
          await removePendingBookmarkMutation(userId, mutation.opportunityId);
          notifyBookmarkChange({
            userId,
            opportunityId: mutation.opportunityId,
            operation: mutation.operation,
            confirmed: false,
            pending: false,
          });
        }
        failed += 1;
      }
    });
  }

  return {
    synced,
    failed,
    remaining: (await getPendingBookmarkMutations(userId)).length,
  };
}

export async function isOpportunitySaved(
  supabase: SupabaseClient,
  userId: string,
  opportunityId: string,
  getAuthToken?: GetAuthToken,
): Promise<boolean> {
  return (await getBookmarkState(supabase, userId, opportunityId, getAuthToken)).saved;
}

export async function saveOpportunity(
  supabase: SupabaseClient,
  userId: string,
  opportunityId: string,
  getAuthToken?: GetAuthToken,
): Promise<boolean> {
  return (await requestBookmarkMutation(supabase, userId, opportunityId, 'save', getAuthToken)).confirmed;
}

export async function unsaveOpportunity(
  supabase: SupabaseClient,
  userId: string,
  opportunityId: string,
  getAuthToken?: GetAuthToken,
): Promise<boolean> {
  return (await requestBookmarkMutation(supabase, userId, opportunityId, 'remove', getAuthToken)).confirmed;
}

export async function toggleSavedOpportunity(
  supabase: SupabaseClient,
  userId: string,
  opportunityId: string,
  getAuthToken?: GetAuthToken,
): Promise<{ saved: boolean; error: string | null }> {
  const isSaved = await isOpportunitySaved(supabase, userId, opportunityId, getAuthToken);

  if (isSaved) {
    const success = await unsaveOpportunity(supabase, userId, opportunityId, getAuthToken);
    return { saved: false, error: success ? null : 'Failed to unsave' };
  } else {
    const success = await saveOpportunity(supabase, userId, opportunityId, getAuthToken);
    return { saved: true, error: success ? null : 'Failed to save' };
  }
}

export async function getSavedCount(
  supabase: SupabaseClient,
  userId: string,
  getAuthToken?: GetAuthToken,
): Promise<number> {
  const apiBookmarks = await fetchSavedOpportunitiesFromApi(getAuthToken);
  if (apiBookmarks) {
    return new Set(apiBookmarks.map(row => row.opportunity_id)).size;
  }
  const cached = await getCachedSavedOpportunities(userId);
  return new Set(cached.map((row) => row.opportunity_id)).size;
}

/** Widget actions require a server acknowledgement; never fall back to a direct DB write. */
export async function saveOpportunityFromWidget(
  userId: string, opportunityId: string, getAuthToken: GetAuthToken, signal?: AbortSignal,
): Promise<void> {
  if (!userId || !opportunityId.trim() || opportunityId.length > 200) {
    throw new Error('Sign in and select a valid opportunity to save.');
  }
  return serializeBookmarkWrite(userId, opportunityId, async () => {
    // The API upserts (user, opportunity), so a lost response can be retried
    // without toggling the bookmark off or creating a second saved item.
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const result = await requestProductApi(
          `/me/opportunities/${encodeURIComponent(opportunityId)}/bookmark`,
          signal
            ? { method: 'POST', body: JSON.stringify({ platform: 'mobile' }), signal }
            : { method: 'POST', body: JSON.stringify({ platform: 'mobile' }) }, getAuthToken, 12000,
          { throwOnError: true, forceRefreshToken: attempt > 0 },
        );
        if (result === null) throw new Error('Unable to confirm your save. Check your connection and try again.');
        await removePendingBookmarkMutation(userId, opportunityId);
        await invalidateSavedOpportunities(userId);
        notifyBookmarkChange({ userId, opportunityId, operation: 'save', confirmed: true, pending: false });
        return;
      } catch (error) {
        const retryable = error instanceof ProductApiRequestError && (
          error.kind === 'auth' || error.kind === 'network' || error.status === 401 ||
          [408, 500, 502, 503, 504].includes(error.status)
        );
        if (error instanceof ProductApiRequestError && error.kind !== 'cancelled') {
          // No tokens, account IDs or opportunity IDs in transport diagnostics.
          console.warn('[widget-save] confirmation failed', error.kind, error.status, 'attempt', attempt + 1);
        }
        if (attempt > 0 || signal?.aborted || !retryable) {
          if (!signal?.aborted && shouldQueueBookmarkMutation(error)) {
            await enqueuePendingBookmarkMutation(
              userId,
              opportunityId,
              'save',
              { platform: 'mobile' },
              error,
            );
          }
          throw error;
        }
        await new Promise(resolve => setTimeout(resolve, 350));
      }
    }
  });
}
