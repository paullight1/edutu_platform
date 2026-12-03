import { api } from '../lib/api';
const mockWrite = jest.fn();
jest.mock('../packages/core/src/services/boundedCache', () => ({
  writeBoundedCache: (...args: unknown[]) => mockWrite(...args),
  readBoundedCache: jest.fn(async () => null),
}));
jest.mock('../lib/config', () => ({ getConfig: () => ({ apiBaseUrl: 'https://example.test' }) }));

it('returns a successful response even while disk persistence is stalled', async () => {
  let finishWrite!: (value: boolean) => void;
  mockWrite.mockReturnValue(new Promise<boolean>(resolve => { finishWrite = resolve; }));
  const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue({
    ok: true, json: async () => ({ items: ['ready'] }),
  } as Response);
  try {
    expect(await api.get('/public-feed')).toEqual({ ok: true, data: { items: ['ready'] } });
    expect(mockWrite).toHaveBeenCalled();
  } finally {
    finishWrite(true);
    fetchMock.mockRestore();
  }
});
