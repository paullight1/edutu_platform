import { requestProductApi, type GetAuthToken } from '../packages/core/src/services/productApi';
import { type BillingPlan, type SubscriptionTier, formatMoney } from './pricing';

export interface SubscriptionProduct {
  productKey: string;
  amountMinor: number;
  currency: string;
  renewalMode: 'recurring' | 'one_time';
  validityDays: number | null;
}
export interface SubscriptionCatalog {
  checkoutEnabled: boolean;
  products: SubscriptionProduct[];
}
export const SUBSCRIPTION_TIERS = ['lite', 'pro', 'scholar'] as const;
export const SUBSCRIPTION_PERIODS: BillingPlan[] = ['monthly', 'weekly', 'yearly'];

export async function fetchSubscriptionCatalog(getToken?: GetAuthToken): Promise<SubscriptionCatalog> {
  const result = await requestProductApi<SubscriptionCatalog>('/billing/user-catalog', {}, getToken);
  if (!result || !Array.isArray(result.products)) throw new Error('Plans temporarily unavailable');
  return result;
}
export function catalogProduct(catalog: SubscriptionCatalog | null, tier: SubscriptionTier, period: BillingPlan) {
  const product = catalog?.products.find(p => p.productKey === `${tier}_${period}_pass`);
  return product && Number.isSafeInteger(product.amountMinor) && product.amountMinor > 0 && /^[A-Z]{3}$/.test(product.currency)
    ? product : undefined;
}
export function productAmount(product: SubscriptionProduct): number {
  const digits = new Intl.NumberFormat('en', { style: 'currency', currency: product.currency }).resolvedOptions().maximumFractionDigits ?? 2;
  return product.amountMinor / 10 ** digits;
}
export function catalogPriceText(product?: SubscriptionProduct): string {
  return product ? formatMoney(productAmount(product), product.currency) : '—';
}
/** Accept the displayed Play price in naira; compare other prices to the catalogue. */
export function storeMatchesCatalog(product: SubscriptionProduct | undefined, store?: { price: number; currencyCode: string; priceString?: string }, platform?: string): boolean {
  if (!product || !store || !Number.isFinite(store.price) || store.price <= 0) return false;
  if (platform === 'android' && product.currency === 'USD' && store.currencyCode === 'NGN') {
    return Boolean(store.priceString?.trim());
  }
  return store.currencyCode === product.currency && Math.abs(store.price - productAmount(product)) < 0.000001;
}

/** A browser redirect cannot mark a payment paid; only its owned intent can. */
export function bachsFulfillmentCheck(intentId: string, getToken?: GetAuthToken): () => Promise<boolean> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(intentId)) throw new Error('Invalid checkout reference');
  return async () => {
    const result = await requestProductApi<{ fulfilled: boolean; intentId: string }>(`/billing/intents/${intentId}`, {}, getToken);
    return result?.intentId === intentId && result.fulfilled === true;
  };
}
