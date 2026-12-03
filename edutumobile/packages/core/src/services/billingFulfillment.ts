import type { SupabaseClient } from '@supabase/supabase-js';
import type { PurchasesEntitlementInfo } from 'react-native-purchases';
import { requestProductApi, type GetAuthToken } from './productApi';

export type PaidTier = 'lite' | 'pro' | 'scholar';
type Entitlement = { tier: PaidTier; expiresAt: string | null };

export function isPlaySandboxEntitlement(entitlement?: PurchasesEntitlementInfo): boolean {
  return entitlement?.store === 'PLAY_STORE' && entitlement.isSandbox === true;
}

/** Confirms that Edutu processed the store's test period without reading live grants. */
export async function hasProcessedPlaySandboxSubscriptions(
  entitlements: PurchasesEntitlementInfo[],
  getToken: GetAuthToken,
  expectedProductId?: string,
): Promise<boolean> {
  const expected = entitlements.map(entitlement => ({
    productId: entitlement.productPlanIdentifier
      ? `${entitlement.productIdentifier.split(':')[0]}:${entitlement.productPlanIdentifier}`
      : entitlement.productIdentifier,
    expiresAt: entitlement.expirationDateMillis ?? 0,
  }));
  const now = Date.now();
  if (!expected.length || entitlements.some(entitlement => !isPlaySandboxEntitlement(entitlement))
    || expected.some(period => !Number.isFinite(period.expiresAt) || period.expiresAt <= now
      || (expectedProductId && period.productId !== expectedProductId))) {
    return false;
  }

  const status = await requestProductApi<{ subscriptions: { productId: string; expiresAt: string }[] }>(
    '/billing/sandbox/play-subscriptions', {}, getToken,
  );
  if (!Array.isArray(status?.subscriptions)) return false;
  return expected.every(period => status.subscriptions.some(subscription => {
    const expiresAt = Date.parse(subscription.expiresAt);
    return subscription.productId === period.productId && expiresAt >= period.expiresAt;
  }));
}

async function read(getToken?: GetAuthToken): Promise<Entitlement[]> {
  const status = await requestProductApi<{ paidEntitlements: Entitlement[] }>('/billing/status', {}, getToken);
  if (!status || !Array.isArray(status.paidEntitlements)) throw new Error('Subscription confirmation is temporarily unavailable');
  return status.paidEntitlements;
}
function active(row?: Entitlement): boolean {
  return Boolean(row && (row.expiresAt === null || Date.parse(row.expiresAt) > Date.now()));
}
/** Only canonical server grants can confirm store restoration. */
export async function hasRestoredServerEntitlement(
  _supabase: SupabaseClient, _userId: string, restoredEntitlements: string[], getToken?: GetAuthToken,
): Promise<boolean> {
  const tiers = restoredEntitlements.filter(tier => ['lite', 'pro', 'scholar'].includes(tier));
  if (!tiers.length) return false;
  const grants = await read(getToken);
  const rank: Record<string, number> = { lite: 1, pro: 2, scholar: 3 };
  return tiers.every(tier => grants.some(grant => active(grant) && rank[grant.tier] >= rank[tier]));
}
export type PurchaseFulfillmentBaseline = { tier: PaidTier; expiresAt?: string | null };

export async function capturePurchaseFulfillmentBaseline(
  tier: PaidTier, getToken?: GetAuthToken,
): Promise<PurchaseFulfillmentBaseline> {
  const before = (await read(getToken)).find(grant => grant.tier === tier);
  return { tier, expiresAt: before?.expiresAt };
}

export async function hasFulfilledPurchase(
  baseline: PurchaseFulfillmentBaseline, getToken?: GetAuthToken,
): Promise<boolean> {
  const after = (await read(getToken)).find(grant => grant.tier === baseline.tier);
  if (!after || !active(after)) return false;
  if (baseline.expiresAt === null) return false;
  if (baseline.expiresAt === undefined || !(Date.parse(baseline.expiresAt) > Date.now())) return true;
  return after.expiresAt === null || Date.parse(after.expiresAt) > Date.parse(baseline.expiresAt);
}

/** A pre-existing grant cannot acknowledge a new payment without an extension. */
export async function createPurchaseFulfillmentCheck(
  _supabase: SupabaseClient, _userId: string, tier: PaidTier, getToken?: GetAuthToken,
): Promise<() => Promise<boolean>> {
  const baseline = await capturePurchaseFulfillmentBaseline(tier, getToken);
  return () => hasFulfilledPurchase(baseline, getToken);
}
