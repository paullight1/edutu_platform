import { act, renderHook, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { useProStatus } from '../packages/core/src/hooks/useProStatus';
import { requestProductApi } from '../packages/core/src/services/productApi';
jest.mock('../packages/core/src/services/productApi', () => ({ requestProductApi: jest.fn() }));
jest.mock('@edutu/core/src/services/payments', () => ({
  initRevenueCat: jest.fn(async () => false),
  isProSubscriber: jest.fn(async () => false),
  getActiveEntitlements: jest.fn(async () => []),
}));
const api = jest.mocked(requestProductApi);
it('confirms fulfillment only from paid API entitlements, never a profile mirror', async () => {
  api.mockResolvedValue({ isPro: true, planTier: 'pro', proSince: null, entitlements: [] });
  const supabase = { from: jest.fn(), rpc: jest.fn() } as never;
  const { result } = renderHook(() => useProStatus(supabase, 'user_1'));
  await waitFor(() => expect(result.current.isLoading).toBe(false));
  expect(result.current.isPro).toBe(false);
  expect(result.current.planTier).toBe('none');
  await act(async () => { expect(await result.current.refreshServerStatus()).toBe(false); });
  api.mockResolvedValue({ isPro: true, planTier: 'pro', proSince: null, entitlements: ['pro'] });
  await act(async () => { expect(await result.current.refreshServerStatus()).toBe(true); });
  expect((supabase as any).from).not.toHaveBeenCalled();
  expect(api).toHaveBeenCalledWith('/billing/status');
});

it('preserves the loaded Pro state while a background entitlement refresh is pending', async () => {
  jest.useFakeTimers();
  const currentState = Object.getOwnPropertyDescriptor(AppState, 'currentState');
  Object.defineProperty(AppState, 'currentState', { configurable: true, value: 'active' });
  try {
    api.mockClear();
    api.mockResolvedValueOnce({ isPro: true, planTier: 'pro', proSince: null, entitlements: ['pro'] });
    let finishPoll!: (value: unknown) => void;
    api.mockImplementationOnce(() => new Promise(resolve => { finishPoll = resolve; }));
    const supabase = {} as never;
    const { result, unmount } = renderHook(() => useProStatus(supabase, 'user_1'));
    await act(async () => {});
    expect(result.current).toMatchObject({ isPro: true, isLoading: false });

    act(() => { jest.advanceTimersByTime(30_000); });
    expect(api).toHaveBeenCalledTimes(2);
    expect(result.current).toMatchObject({ isPro: true, isLoading: false });

    await act(async () => {
      finishPoll({ isPro: false, planTier: 'none', proSince: null, entitlements: [] });
    });
    expect(result.current).toMatchObject({ isPro: false, isLoading: false });
    unmount();
  } finally {
    if (currentState) Object.defineProperty(AppState, 'currentState', currentState);
    else Reflect.deleteProperty(AppState, 'currentState');
    jest.useRealTimers();
  }
});
