const mockRows = new Map<string, string>();
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async (key: string) => mockRows.get(key) ?? null),
    setItem: jest.fn(async (key: string, value: string) => { mockRows.set(key, value); }),
    removeItem: jest.fn(async (key: string) => { mockRows.delete(key); }),
  },
}));
let cache: typeof import('../packages/core/src/services/boundedCache');

beforeEach(() => {
  jest.resetModules();
  mockRows.clear();
  cache = require('../packages/core/src/services/boundedCache');
});
it('serializes concurrent writes and evicts without touching drafts', async () => {
  const { writeBoundedCache, readBoundedCache, CACHE_BUDGET_BYTES } = cache;
  mockRows.set('draft', 'keep');
  await Promise.all(Array.from({ length: 180 }, (_, i) =>
    writeBoundedCache(`entry:${i}`, 'x'.repeat(30000))));
  const index = JSON.parse(mockRows.get('@edutu_cache_index:v1')!);
  expect(index.length).toBeLessThanOrEqual(160);
  expect(index.reduce((n: number, row: { bytes: number }) => n + row.bytes, 0)).toBeLessThanOrEqual(CACHE_BUDGET_BYTES);
  expect(mockRows.get('draft')).toBe('keep');
  expect(await readBoundedCache('entry:0')).toBeNull();
  expect(await readBoundedCache('entry:179')).toHaveLength(30000);
});
it('rejects oversized entries and expires cached data', async () => {
  const { writeBoundedCache, readBoundedCache, CACHE_ENTRY_BYTES } = cache;
  await writeBoundedCache('big', 'x'.repeat(CACHE_ENTRY_BYTES));
  expect(mockRows.has('big')).toBe(false);
  await writeBoundedCache('expired', { title: 'old' }, -1);
  expect(await readBoundedCache('expired')).toBeNull();
});
