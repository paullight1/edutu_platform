/**
 * Credit Earn System
 *
 * Users earn free credits through platform engagement:
 * - Complete profile: +5 credits (once)
 * - Daily login: +1 credit (once per 24h)
 * - Refer a friend: +10 credits (once)
 * - Apply to opportunity: +3 credits (once per day)
 * - Complete goal: +5 credits (once per day)
 * - Write a review: +2 credits (once per day)
 * - Streak bonus: +2 credits for every 7-day login streak
 *
 * All amounts, claim gates, and streak state are enforced by the authenticated
 * backend wallet endpoints. The
 * client only requests a claim — it can never assert an amount.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { requestProductApi } from './productApi';
type TokenGetter = () => Promise<string | null>;

export const CREDIT_REWARDS = {
  PROFILE_COMPLETE: 5,
  DAILY_LOGIN: 1,
  REFER_FRIEND: 10,
  APPLY_OPPORTUNITY: 3,
  COMPLETE_GOAL: 5,
  WRITE_REVIEW: 2,
  STREAK_BONUS: 2,
} as const;

export type EngagementReason = Exclude<keyof typeof CREDIT_REWARDS, 'DAILY_LOGIN' | 'STREAK_BONUS'>;

export async function claimDailyLoginCredit(
  _supabase: SupabaseClient,
  getAuthToken?: TokenGetter,
): Promise<{ earned: number; streak: number }> {
  return await requestProductApi<{ earned: number; streak: number }>(
    '/billing/wallet/daily-claim', { method: 'POST' }, getAuthToken,
  ) ?? { earned: 0, streak: 0 };
}

export async function awardCredits(
  _supabase: SupabaseClient,
  reason: EngagementReason,
  getAuthToken?: TokenGetter,
): Promise<number> {
  const result = await requestProductApi<{ earned: number }>(
    '/billing/wallet/engagement-claim', { method: 'POST', body: JSON.stringify({ reason }) }, getAuthToken,
  );
  return result?.earned ?? 0;
}
