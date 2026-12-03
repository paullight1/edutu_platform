import { getApiBaseUrl } from '../packages/core/src/services/productApi';
import { readBoundedCache, writeBoundedCache } from '../packages/core/src/services/boundedCache';

export const EVENT_PAGE_SIZE = 12;
const EVENTS_CACHE_KEY = 'edutu:public-events:v1';

export interface EdutuEvent {
  id: string;
  slug: string;
  title: string;
  summary?: string | null;
  description?: string | null;
  startsAt: string;
  location?: string | null;
  isOnline?: boolean | null;
  ctaLabel?: string | null;
}

async function requestEvent<T>(path: string, signal?: AbortSignal, body?: object): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  else signal?.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(abort, 12_000);
  try {
    const response = await fetch(`${getApiBaseUrl()}/events${path}`, {
      signal: controller.signal,
      ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
    const result = await response.json();
    if (!response.ok) {
      throw new Error(typeof result?.message === 'string' ? result.message : 'Could not load this event.');
    }
    return result;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
}

export function readCachedEvents() {
  return readBoundedCache<EdutuEvent[]>(EVENTS_CACHE_KEY);
}

export async function fetchEventPage(search: string, offset: number, signal?: AbortSignal) {
  const term = search.trim();
  const params = new URLSearchParams({ limit: String(EVENT_PAGE_SIZE), offset: String(offset), status: 'published', view: 'summary' });
  if (term) params.set('search', term);
  const rows = await requestEvent<EdutuEvent[]>(`?${params}`, signal);
  if (!Array.isArray(rows)) throw new Error('Could not load events.');
  const items = rows.slice(0, EVENT_PAGE_SIZE).map(({ id, slug, title, summary, startsAt, location, isOnline }) => ({
    id, slug, title, summary: summary?.slice(0, 280), startsAt, location, isOnline,
  }));
  if (!term && !offset && !signal?.aborted) void writeBoundedCache(EVENTS_CACHE_KEY, items);
  return items;
}

export function fetchEvent(slug: string, signal?: AbortSignal) {
  return requestEvent<EdutuEvent>(`/${encodeURIComponent(slug)}`, signal);
}

export function joinEvent(slug: string, email: string, signal?: AbortSignal) {
  return requestEvent<{ success: boolean; ctaUrl?: string }>(`/${encodeURIComponent(slug)}/join`, signal, {
    email: email.trim().toLowerCase(), source: 'mobile',
  });
}
