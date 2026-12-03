import { fetchEventPage, joinEvent } from '../lib/events';
import { writeBoundedCache } from '../packages/core/src/services/boundedCache';

jest.mock('../packages/core/src/services/boundedCache', () => ({
  readBoundedCache: jest.fn(),
  writeBoundedCache: jest.fn(),
}));

const originalFetch = global.fetch;
const fetchMock = jest.fn();
beforeEach(() => {
  jest.clearAllMocks();
  global.fetch = fetchMock;
});
afterEach(() => { global.fetch = originalFetch; });

it('limits the directory payload kept in the bounded cache to the first public page', async () => {
  fetchMock.mockResolvedValue({
    ok: true, json: async () => Array.from({ length: 30 }, (_, index) => ({
      id: String(index), slug: `event-${index}`, title: 'Event', summary: 'a'.repeat(500),
      description: 'full description', startsAt: '2026-12-01',
    })),
  });
  const page = await fetchEventPage('', 0);
  expect(fetchMock.mock.calls[0][0]).toContain('/events?limit=12&offset=0&status=published');
  expect(page).toHaveLength(12);
  expect(page[0].summary).toHaveLength(280);
  expect(page[0]).not.toHaveProperty('description');
  expect(writeBoundedCache).toHaveBeenCalledWith('edutu:public-events:v1', page);
  await fetchEventPage('career advice', 12);
  expect(fetchMock.mock.calls[1][0]).toContain('offset=12&status=published&view=summary&search=career+advice');
  expect(writeBoundedCache).toHaveBeenCalledTimes(1);
});

it('sends one registration and surfaces a rejected join without retrying', async () => {
  fetchMock.mockResolvedValue({ ok: false, json: async () => ({ message: 'Event is full.' }) });
  await expect(joinEvent('career-day', ' TEST@example.com ')).rejects.toThrow('Event is full.');
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock.mock.calls[0][0]).toContain('/events/career-day/join');
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ email: 'test@example.com', source: 'mobile' });
});

it('aborts a stalled event request at its deadline without retrying', async () => {
  jest.useFakeTimers();
  try {
    fetchMock.mockImplementationOnce((_url, { signal }: RequestInit) => new Promise((_resolve, reject) => {
      signal?.addEventListener('abort', () => reject(new Error('Connection timed out')), { once: true });
    }));
    const result = expect(fetchEventPage('', 0)).rejects.toThrow('Connection timed out');
    jest.advanceTimersByTime(12_000);
    await result;
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(writeBoundedCache).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});
