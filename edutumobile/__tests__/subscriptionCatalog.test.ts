import { bachsFulfillmentCheck, catalogProduct, productAmount, storeMatchesCatalog, fetchSubscriptionCatalog } from '../lib/subscriptionCatalog';
import { requestProductApi } from '../packages/core/src/services/productApi';
jest.mock('../packages/core/src/services/productApi', () => ({ requestProductApi: jest.fn() }));
const product = { productKey: 'lite_monthly_pass', amountMinor: 1000, currency: 'USD', renewalMode: 'one_time' as const, validityDays: 31 };
it('resolves each tier independently from the same catalogue as web', () => {
  const products = ['lite', 'pro', 'scholar'].map((tier,i) => ({ ...product, productKey: `${tier}_monthly_pass`, amountMinor: (i+1)*1000 }));
  const catalog = { checkoutEnabled: true, products };
  expect(['lite','pro','scholar'].map(tier => productAmount(catalogProduct(catalog, tier as any, 'monthly')!))).toEqual([10,20,30]);
  expect(catalogProduct(catalog, 'scholar', 'weekly')).toBeUndefined();
});
it('uses currency minor units and refuses a wrong store price or currency', () => {
  expect(productAmount({ ...product, currency: 'JPY', amountMinor: 1000 })).toBe(1000);
  expect(storeMatchesCatalog(product, { price: 10, currencyCode: 'USD' })).toBe(true);
  expect(storeMatchesCatalog(product, { price: 15, currencyCode: 'USD' })).toBe(false);
  expect(storeMatchesCatalog(product, { price: 10, currencyCode: 'NGN' })).toBe(false);
  expect(storeMatchesCatalog(undefined, { price: 10, currencyCode: 'USD' })).toBe(false);
});
it('accepts a visible Google Play naira price for a known USD plan', () => {
  expect(storeMatchesCatalog(product, { price: 15000, currencyCode: 'NGN', priceString: '₦15,000.00' }, 'android')).toBe(true);
  expect(storeMatchesCatalog(product, { price: 15000, currencyCode: 'NGN' }, 'android')).toBe(false);
  expect(storeMatchesCatalog(product, { price: 0, currencyCode: 'NGN', priceString: '₦0' }, 'android')).toBe(false);
  expect(storeMatchesCatalog(product, { price: 15000, currencyCode: 'NGN', priceString: '₦15,000.00' }, 'ios')).toBe(false);
  expect(storeMatchesCatalog(undefined, { price: 15000, currencyCode: 'NGN', priceString: '₦15,000.00' }, 'android')).toBe(false);
});
it('fetches the authenticated web catalogue without guessing prices when unavailable', async () => {
  const token = async () => 'token';
  jest.mocked(requestProductApi).mockResolvedValue(null);
  await expect(fetchSubscriptionCatalog(token)).rejects.toThrow('Plans temporarily unavailable');
  expect(requestProductApi).toHaveBeenCalledWith('/billing/user-catalog', {}, token);
});

it('confirms Bachs only from the matching server-owned fulfilled intent', async () => {
  const id = 'd6ef9070-9172-4c4c-9c8b-1a0aef78c214';
  const check = bachsFulfillmentCheck(id);
  jest.mocked(requestProductApi).mockResolvedValue({ intentId: id, fulfilled: false, status: 'paid' });
  await expect(check()).resolves.toBe(false);
  jest.mocked(requestProductApi).mockResolvedValue({ intentId: 'another-account', fulfilled: true });
  await expect(check()).resolves.toBe(false);
  jest.mocked(requestProductApi).mockResolvedValue({ intentId: id, fulfilled: true });
  await expect(check()).resolves.toBe(true);
});
