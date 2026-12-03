import type { PurchasesEntitlementInfo } from 'react-native-purchases';
import { capturePurchaseFulfillmentBaseline, createPurchaseFulfillmentCheck, hasFulfilledPurchase,
  hasProcessedPlaySandboxSubscriptions, hasRestoredServerEntitlement } from '../packages/core/src/services/billingFulfillment';
import { requestProductApi } from '../packages/core/src/services/productApi';
jest.mock('../packages/core/src/services/productApi', () => ({ requestProductApi: jest.fn() }));
const api = jest.mocked(requestProductApi);
const future = (days: number) => new Date(Date.now()+days*86400000).toISOString();
const token = async () => 'token';
const supabase = { from: jest.fn() } as any;
beforeEach(() => jest.clearAllMocks());
function grants(...tiers: string[]) { return { paidEntitlements: tiers.map(tier => ({ tier, expiresAt: future(7) })) }; }
it('waits for the purchased tier and never queries Supabase', async () => {
  api.mockResolvedValue(grants('lite'));
  const check = await createPurchaseFulfillmentCheck(supabase, 'u', 'pro', token);
  await expect(check()).resolves.toBe(false);
  api.mockResolvedValue(grants('pro'));
  await expect(check()).resolves.toBe(true);
  expect(supabase.from).not.toHaveBeenCalled();
  expect(api).toHaveBeenCalledWith('/billing/status', {}, token);
});
it('requires an expiry extension when renewing an active plan', async () => {
  api.mockResolvedValue(grants('pro'));
  const check = await createPurchaseFulfillmentCheck(supabase, 'u', 'pro', token);
  await expect(check()).resolves.toBe(false);
  api.mockResolvedValue({ paidEntitlements: [{ tier: 'pro', expiresAt: future(37) }] });
  await expect(check()).resolves.toBe(true);
});
it('can resume a saved confirmation check and still requires a new grant period', async () => {
  const expiresAt = future(7);
  api.mockResolvedValue({ paidEntitlements: [{ tier: 'pro', expiresAt }] });
  const baseline = JSON.parse(JSON.stringify(await capturePurchaseFulfillmentBaseline('pro', token)));
  await expect(hasFulfilledPurchase(baseline, token)).resolves.toBe(false);
  api.mockResolvedValue({ paidEntitlements: [{ tier: 'pro', expiresAt: future(30) }] });
  await expect(hasFulfilledPurchase(baseline, token)).resolves.toBe(true);
});
it.each([new Date(0).toISOString(), 'invalid'])('rejects expired or invalid grants %s', async expiresAt => {
  api.mockResolvedValue(grants());
  const check = await createPurchaseFulfillmentCheck(supabase, 'u', 'pro', token);
  api.mockResolvedValue({ paidEntitlements: [{ tier: 'pro', expiresAt }] });
  await expect(check()).resolves.toBe(false);
});
it('fails closed if the canonical API is unavailable or its contract is missing', async () => {
  api.mockResolvedValue(null);
  await expect(createPurchaseFulfillmentCheck(supabase, 'u', 'pro', token)).rejects.toThrow('temporarily unavailable');
  api.mockResolvedValue({ isPro: true });
  await expect(hasRestoredServerEntitlement(supabase, 'u', ['pro'], token)).rejects.toThrow('temporarily unavailable');
});
it('waits for every restored tier and ignores unrelated entitlements', async () => {
  api.mockResolvedValue(grants('lite'));
  await expect(hasRestoredServerEntitlement(supabase, 'u', ['lite','pro'], token)).resolves.toBe(false);
  api.mockResolvedValue(grants('lite','pro'));
  await expect(hasRestoredServerEntitlement(supabase, 'u', ['lite','pro','unknown'], token)).resolves.toBe(true);
});
it('does not acknowledge another payment from an existing perpetual grant', async () => {
  api.mockResolvedValue({ paidEntitlements: [{ tier: 'pro', expiresAt: null }] });
  const check = await createPurchaseFulfillmentCheck(supabase, 'u', 'pro', token);
  await expect(check()).resolves.toBe(false);
  await expect(hasRestoredServerEntitlement(supabase, 'u', ['pro'], token)).resolves.toBe(true);
});

it('restores lower-tier access covered by a higher canonical plan', async () => {
  api.mockResolvedValue(grants('pro'));
  await expect(hasRestoredServerEntitlement(supabase, 'u', ['lite','pro'], token)).resolves.toBe(true);
});

it('confirms only a matching, current Play sandbox period', async () => {
  const expiresAt = future(1);
  const receipt = {
    store: 'PLAY_STORE',
    isSandbox: true,
    productIdentifier: 'edutu_pro_v1',
    productPlanIdentifier: 'monthly-auto',
    expirationDateMillis: Date.parse(expiresAt),
  } as PurchasesEntitlementInfo;
  const productId = 'edutu_pro_v1:monthly-auto';
  api.mockResolvedValue({ subscriptions: [{ productId, expiresAt: future(0.5) }] });
  await expect(hasProcessedPlaySandboxSubscriptions([receipt], token, productId)).resolves.toBe(false);
  api.mockResolvedValue({ subscriptions: [{ productId, expiresAt }] });
  await expect(hasProcessedPlaySandboxSubscriptions([receipt], token, productId)).resolves.toBe(true);
  await expect(hasProcessedPlaySandboxSubscriptions([receipt], token)).resolves.toBe(true);
  await expect(hasProcessedPlaySandboxSubscriptions([receipt], token, 'edutu_pro_v1:weekly-auto')).resolves.toBe(false);
  await expect(hasProcessedPlaySandboxSubscriptions([{ ...receipt, isSandbox: false }], token)).resolves.toBe(false);
  expect(api).toHaveBeenCalledTimes(3);
  expect(api).toHaveBeenCalledWith('/billing/sandbox/play-subscriptions', {}, token);
});
