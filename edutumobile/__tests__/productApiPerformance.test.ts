import { requestProductApi } from '../packages/core/src/services/productApi';
import { fetchTrackedApplications } from '../packages/core/src/services/applications';

describe('product API request coordination', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('coalesces concurrent plain GET requests for the same authenticated user', async () => {
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ value: 42 }),
    } as Response);
    const getToken = jest.fn(async () => 'same-user-token');

    const [first, second] = await Promise.all([
      requestProductApi<{ value: number }>('/profile', {}, getToken),
      requestProductApi<{ value: number }>('/profile', {}, getToken),
    ]);

    expect(first).toEqual({ value: 42 });
    expect(second).toEqual({ value: 42 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('never coalesces mutations', async () => {
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 204,
      json: async () => ({}),
    } as Response);
    const getToken = jest.fn(async () => 'same-user-token');

    await Promise.all([
      requestProductApi('/profile', { method: 'PATCH', body: '{}' }, getToken),
      requestProductApi('/profile', { method: 'PATCH', body: '{}' }, getToken),
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('accepts an Auto Apply tracker link alongside legacy tracker rows', async () => {
    const id = '33333333-3333-4333-8333-333333333333';
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => [
        { id: 'first', opportunity_id: 'one', status: 'draft', auto_apply: { id, state: 'needs_input', internal: true } },
        { id: 'second', opportunity_id: 'two', status: 'submitted' },
        { id: 'third', opportunity_id: 'three', status: 'draft', auto_apply: { id: '../invalid', state: 'needs_input' } },
      ],
    } as Response);
    const [first, second, third] = await fetchTrackedApplications(async () => 'user-token');
    expect(first.autoApply).toEqual({ id, state: 'needs_input', receiptStatus: null, receipt: null });
    expect(second.autoApply).toBeUndefined();
    expect(third.autoApply).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
