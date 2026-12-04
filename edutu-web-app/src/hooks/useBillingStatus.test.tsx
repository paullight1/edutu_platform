import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { useBillingStatus } from './useBillingStatus';
import { BillingRequestError } from '../services/billing';
import { captureMessage } from '../lib/sentry';

const api = vi.hoisted(() => ({
  getToken: vi.fn(),
  getBillingStatus: vi.fn(),
  getCreditProducts: vi.fn(),
}));
vi.mock('@clerk/clerk-react', () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true, userId: 'member', getToken: api.getToken }),
}));
vi.mock('../lib/sentry', () => ({ captureMessage: vi.fn(), addBreadcrumb: vi.fn() }));
vi.mock('../services/billing', async (importOriginal) => ({
  ...await importOriginal<typeof import('../services/billing')>(),
  getBillingStatus: api.getBillingStatus,
  getCreditProducts: api.getCreditProducts,
}));

beforeEach(() => {
  vi.resetAllMocks();
  api.getToken.mockImplementation(async (options) => options?.skipCache ? 'fresh' : 'cached');
});

it('renews a rejected session and shows the verified plan while credit packs are loading', async () => {
  api.getBillingStatus
    .mockRejectedValueOnce(Object.assign(new Error('Session rejected'), { status: 401 }))
    .mockResolvedValueOnce({ planTier: 'pro', isPro: true });
  let finish!: () => void;
  api.getCreditProducts.mockImplementation(() => new Promise(resolve => { finish = () => resolve([]); }));
  const { result } = renderHook(() => useBillingStatus());
  await waitFor(() => expect(result.current.status?.planTier).toBe('pro'));
  expect(result.current.loading).toBe(false);
  expect(result.current.productsLoading).toBe(true);
  expect(api.getBillingStatus.mock.calls).toEqual([['cached'], ['fresh']]);
  expect(captureMessage).not.toHaveBeenCalled();
  await act(async () => finish());
  expect(result.current.productsLoading).toBe(false);
});

it('keeps a failed plan check unknown and only retries authentication errors', async () => {
  api.getBillingStatus.mockRejectedValue(new BillingRequestError(503, 'billing_unavailable', 'Temporarily unavailable', 'request-reference'));
  api.getCreditProducts.mockResolvedValue([]);
  const { result } = renderHook(() => useBillingStatus());
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.status).toBeNull();
  expect(result.current.error).toBe('Temporarily unavailable');
  expect(api.getBillingStatus).toHaveBeenCalledTimes(1);
  expect(captureMessage).toHaveBeenCalledExactlyOnceWith('Plan verification failed', 'warning', {
    status: 503, requestId: 'request-reference', reason: 'response',
  });
});
