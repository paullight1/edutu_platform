import AsyncStorage from '@react-native-async-storage/async-storage';

// One serialized index owns eviction. Never enumerate/delete unrelated drafts,
// auth storage or pending mutations. Sizes are conservative UTF-16 estimates.
const INDEX = '@edutu_cache_index:v1';
export const CACHE_BUDGET_BYTES = 8 * 1024 * 1024;
export const CACHE_ENTRY_BYTES = 512 * 1024;
const MAX_ENTRIES = 160;
type Entry = { key: string; bytes: number; expires: number; at: number };
let work: Promise<unknown> = Promise.resolve();
function serialize<T>(run: () => Promise<T>): Promise<T> {
  const next = work.then(run);
  work = next.catch(() => undefined);
  return next;
}
async function index(): Promise<Entry[]> {
  const raw = await AsyncStorage.getItem(INDEX);
  try {
    const rows = raw ? JSON.parse(raw) : [];
    return Array.isArray(rows) ? rows.filter((row: Entry) =>
      typeof row.key === 'string' && Number.isFinite(row.bytes) && row.bytes > 0 &&
      Number.isFinite(row.expires) && Number.isFinite(row.at)) : [];
  } catch { return []; }
}
export async function writeBoundedCache(key: string, value: unknown, ttlMs = 86400000): Promise<boolean> {
  try {
    const raw = JSON.stringify(value);
    if (!raw || raw.length * 2 > CACHE_ENTRY_BYTES) return false;
    await serialize(async () => {
      const now = Date.now();
      const rows = await index();
      const kept = rows.filter(row => row.key !== key && row.expires > now);
      const expired = rows.filter(row => row.key !== key && row.expires <= now);
      kept.sort((a, b) => a.at - b.at);
      let bytes = kept.reduce((sum, row) => sum + row.bytes, 0) + raw.length * 2;
      while (kept.length >= MAX_ENTRIES || bytes > CACHE_BUDGET_BYTES) {
        const oldest = kept.shift();
        if (!oldest) break;
        bytes -= oldest.bytes;
        expired.push(oldest);
      }
      for (const row of expired) await AsyncStorage.removeItem(row.key);
      // Record ownership before writing, so interruption cannot orphan a blob.
      kept.push({ key, bytes: raw.length * 2, at: now, expires: now + ttlMs });
      await AsyncStorage.setItem(INDEX, JSON.stringify(kept));
      await AsyncStorage.setItem(key, raw);
    });
    return true;
  } catch {
    // Cache pressure must never fail a successful request.
    return false;
  }
}
export async function readBoundedCache<T>(key: string): Promise<T | null> {
  try {
    return await serialize(async () => {
      const rows = await index();
      const entry = rows.find(row => row.key === key);
      if (!entry) return null; // Legacy unowned blobs are never trusted.
      if (entry.expires <= Date.now()) {
        await AsyncStorage.removeItem(key);
        await AsyncStorage.setItem(INDEX, JSON.stringify(rows.filter(row => row.key !== key)));
        return null;
      }
      const raw = await AsyncStorage.getItem(key);
      return raw ? JSON.parse(raw) as T : null;
    });
  } catch { return null; }
}
