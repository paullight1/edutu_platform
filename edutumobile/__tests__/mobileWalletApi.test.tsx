import { renderHook, waitFor, act } from '@testing-library/react-native';
import { clearCachedWallet, useCredits } from '../packages/core/src/hooks/useCredits';
import { requestProductApi } from '../packages/core/src/services/productApi';
import { claimDailyLoginCredit, awardCredits } from '../packages/core/src/services/credits';
jest.mock('../packages/core/src/services/productApi', () => ({ requestProductApi: jest.fn() }));
const api = jest.mocked(requestProductApi);
const getToken = jest.fn(async () => 'token');
const supabase = { from: jest.fn(), rpc: jest.fn(), channel: jest.fn() } as never;
beforeEach(async () => {
  jest.clearAllMocks();
  await clearCachedWallet('user-1');
  await clearCachedWallet('user-2');
  await clearCachedWallet('shared-user');
});
it('loads wallet data through the authenticated API without database calls', async () => {
  api.mockResolvedValue({ credits: 12, loginStreak: 2, transactions: [] });
  const { result } = renderHook(() => useCredits(supabase, 'user-1', getToken));
  await waitFor(() => expect(result.current.credits).toBe(12));
  expect(api).toHaveBeenCalledWith('/billing/wallet', {}, getToken);
  expect((supabase as any).from).not.toHaveBeenCalled();
  expect((supabase as any).rpc).not.toHaveBeenCalled();
});
it('never renders a previous account balance after switching accounts', async () => {
  api.mockResolvedValueOnce({ credits: 12, loginStreak: 2, transactions: [] });
  const { result, rerender } = renderHook(({ id }) => useCredits(supabase, id, getToken), { initialProps: { id: 'user-1' } });
  await waitFor(() => expect(result.current.credits).toBe(12));
  let finish!: (value: any) => void;
  api.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  rerender({ id: 'user-2' });
  expect(result.current.credits).toBe(0);
  await act(async () => { finish({ credits: 5, loginStreak: 0, transactions: [] }); });
  expect(result.current.credits).toBe(5);
});
it('posts reward claims without allowing the client to choose an amount or identity', async () => {
  api.mockResolvedValue({ earned: 1, streak: 1 });
  await expect(claimDailyLoginCredit(supabase, getToken)).resolves.toEqual({ earned: 1, streak: 1 });
  expect(api).toHaveBeenLastCalledWith('/billing/wallet/daily-claim', { method: 'POST' }, getToken);
  await awardCredits(supabase, 'PROFILE_COMPLETE', getToken);
  expect(api).toHaveBeenLastCalledWith('/billing/wallet/engagement-claim', { method: 'POST', body: JSON.stringify({ reason: 'PROFILE_COMPLETE' }) }, getToken);
});

it('reports an unavailable wallet instead of treating the initial zero as a fetched balance', async () => {
  api.mockResolvedValue(null);
  const { result } = renderHook(() => useCredits(supabase, 'user-1', getToken));
  await waitFor(() => expect(result.current.error).toBe('Wallet temporarily unavailable'));
  expect(result.current.isLoading).toBe(false);
});

it('normalizes PostgreSQL transaction timestamps for the iOS date parser', async () => {
  api.mockResolvedValue({ credits: 14, loginStreak: 1, transactions: [
    { id: 'tx-1', type: 'reward', amount: 1, description: 'Daily login', created_at: '2026-11-02 16:33:12.00838+00' },
  ] });
  const { result } = renderHook(() => useCredits(supabase, 'user-1', getToken));
  await waitFor(() => expect(result.current.transactions).toHaveLength(1));
  expect(result.current.transactions[0].created_at).toBe('2026-11-02T16:33:12.008Z');
});

it('shares one wallet request across concurrently mounted consumers', async () => {
  api.mockResolvedValue({ credits: 21, loginStreak: 4, transactions: [] });
  const { result } = renderHook(() => ({
    header: useCredits(supabase, 'shared-user', getToken),
    wallet: useCredits(supabase, 'shared-user', getToken),
  }));

  await waitFor(() => expect(result.current.wallet.credits).toBe(21));
  expect(result.current.header.credits).toBe(21);
  expect(api).toHaveBeenCalledTimes(1);
});
