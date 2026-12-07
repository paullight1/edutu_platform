import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { sql } from "drizzle-orm";
import { createClient, SupabaseClient } from "@supabase/supabase-js";
import { createHmac, timingSafeEqual } from "crypto";
import { db } from "../db";
import { toDatabaseUserId } from "../common/user-id";
import type {
  BillingInterval,
  BillingTransactionSummary,
  BillingStatus,
  CreateCheckoutDto,
  NativeSubscriptionState,
  NativeSubscriptionStatus,
  SubscriptionTier,
} from "./dto/billing.dto";
import { SettingsService } from "../settings/settings.service";
import {
  DEFAULT_ADMIN_SETTINGS,
  type PricingSettings,
} from "../settings/settings.dto";
import { Optional } from "@nestjs/common";
import {
  CreditPurchaseService,
  LEGACY_PAYSTACK_PRODUCT,
} from "./credit-purchase.service";
import {
  redactProviderPayload,
  safeProviderError,
} from "./provider-payload-redaction";

const PRO_FEATURES = [
  "ai_roadmap",
  "ai_chat",
  "cv_builder",
  "premium_templates",
  "marketplace_premium",
  "creator_tools",
] as const;

// Fallback USD→NGN display rate if admin settings can't be read. The live value
// comes from admin_settings.pricing.usdToNgnRate (editable in the admin
// dashboard) — a reporting constant for folding USD mobile-store revenue into
// the NGN figures, NOT a live FX quote. $1 → ₦1000 (so $6.99 ≈ ₦6,990).
const DEFAULT_USD_TO_NGN = 1000;

// Revenue lives in two tables with DIFFERENT unit conventions:
//   • billing_transactions.amount  → MAJOR units (₦6,500 stored as 6500)
//   • payment_transactions.amount  → MINOR units ($6.99 stored as 699 cents)
// Both CTEs below emit NGN MAJOR units so sums and formatMoney line up, and both
// drop test money: Paystack test-mode rows (metadata.domain = 'test') and
// RevenueCat sandbox rows (metadata.environment = 'SANDBOX'). A normalised
// `env` column is exposed so callers can filter or label without re-deriving it.
// `rate` is the admin-configured USD→NGN factor, passed in per call.
const normalisedRevenueCte = (rate: number) => sql`
  normalised_tx as (
    -- Web / Paystack — amount already in major NGN units.
    select
      id, user_id, provider, provider_reference, type,
      round(
        amount * (case when upper(coalesce(currency, 'NGN')) = 'USD' then ${rate} else 1 end)
      )::bigint as amount,
      'NGN' as currency, status, metadata, created_at,
      lower(coalesce(metadata->>'domain', 'live')) as env
    from billing_transactions
    where lower(coalesce(metadata->>'domain', 'live')) <> 'test'
    union all
    -- Mobile / RevenueCat — amount in minor units (cents); /100 to major, then FX.
    select
      id, user_id, store as provider, transaction_id as provider_reference, type,
      round(
        amount / 100.0 * (case when upper(coalesce(currency, 'USD')) = 'USD' then ${rate} else 1 end)
      )::bigint as amount,
      'NGN' as currency, status, metadata, created_at,
      lower(coalesce(metadata->>'environment', 'production')) as env
    from payment_transactions
    where upper(coalesce(metadata->>'environment', 'PRODUCTION')) <> 'SANDBOX'
  )
`;

// Static per-plan metadata only. AMOUNTS come from admin_settings.pricing
// (single source of truth, editable in the admin monetization screen) so
// what the paywall shows is exactly what Paystack charges.
//
// periodDays MUST stay in lockstep with pay-edutu-org/src/lib/money.ts
// planDurationDays() — that service is the canonical entitlement writer, and a
// user can be granted Pro by either path. The grants are deliberately generous
// (31 / 366, not 30 / 365) so a renewal that lands a few hours late never
// leaves a paying user briefly locked out.
const PLAN_META: Record<
  BillingInterval,
  { label: string; envPlanCode: string; periodDays: number }
> = {
  weekly: {
    label: "Edutu Pro Weekly",
    envPlanCode: "PAYSTACK_PLAN_WEEKLY",
    periodDays: 7,
  },
  monthly: {
    label: "Edutu Pro Monthly",
    envPlanCode: "PAYSTACK_PLAN_MONTHLY",
    periodDays: 31,
  },
  yearly: {
    label: "Edutu Pro Yearly",
    envPlanCode: "PAYSTACK_PLAN_YEARLY",
    periodDays: 366,
  },
};

type BillingTransactionRow = {
  id: string;
  provider: string | null;
  provider_reference: string | null;
  type: string | null;
  amount: number | string | null;
  currency: string | null;
  status: string | null;
  metadata: Record<string, unknown> | null;
  created_at: Date | string | null;
};

type CanonicalNativeSubscriptionRow = {
  status?: unknown;
  entitlementKey?: unknown;
  cadence?: unknown;
  providerStore?: unknown;
  currentPeriodStart?: unknown;
  currentPeriodEnd?: unknown;
  cancelAtPeriodEnd?: unknown;
  gracePeriodExpiresAt?: unknown;
  scheduledProductKey?: unknown;
  scheduledCadence?: unknown;
  scheduledChangeAt?: unknown;
  lastEventId?: unknown;
};

const NATIVE_SUBSCRIPTION_STATES = new Set<NativeSubscriptionState>([
  "active",
  "canceled",
  "grace_period",
  "account_hold",
  "paused",
  "expired",
  "refunded",
  "price_consent_required",
]);

function jsonArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (typeof value !== "string") return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function isoDate(value: unknown): string | null {
  if (value == null) return null;
  const parsed = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function tier(value: unknown): SubscriptionTier {
  return value === "lite" || value === "pro" || value === "scholar"
    ? value
    : "none";
}

function tierFromProductKey(value: unknown): SubscriptionTier {
  return typeof value === "string" ? tier(value.split("_")[0]) : "none";
}

@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);
  private supabase: SupabaseClient | null = null;

  constructor(
    private readonly settingsService: SettingsService,
    @Optional() private readonly creditPurchaseService?: CreditPurchaseService,
  ) {}

  // Admin-controlled pricing (currency, plan amounts, credit packs, promo).
  private async getPricing(): Promise<PricingSettings> {
    const { settings } = await this.settingsService.getSettings();
    return settings.pricing ?? DEFAULT_ADMIN_SETTINGS.pricing;
  }

  // Admin-configured USD→NGN display rate, guarded to a sane positive number so
  // a bad stored value can never blow up (or zero out) the revenue conversion.
  private usdToNgnRate(pricing: PricingSettings): number {
    const rate = Number((pricing as { usdToNgnRate?: number }).usdToNgnRate);
    return Number.isFinite(rate) && rate > 0 ? rate : DEFAULT_USD_TO_NGN;
  }

  private planAmount(pricing: PricingSettings, plan: BillingInterval): number {
    const proPricing = pricing.pro;
    const base =
      plan === "weekly"
        ? proPricing.weeklyPrice
        : plan === "yearly"
          ? proPricing.yearlyPrice
          : proPricing.monthlyPrice;
    if (!pricing.promo?.active) return base;
    const promo =
      plan === "weekly"
        ? pricing.promo.weeklyPrice
        : plan === "yearly"
          ? pricing.promo.yearlyPrice
          : pricing.promo.monthlyPrice;
    return promo != null && promo > 0 ? promo : base;
  }

  async getSandboxPlaySubscriptions(userId: string) {
    const testers = (process.env.BILLING_PLAY_SANDBOX_TESTER_SUBJECTS ?? "")
      .split(",")
      .map((subject) => subject.trim());
    if (!userId || !testers.includes(userId)) {
      throw new NotFoundException();
    }

    const result = await db.execute<{
      productId: string;
      expiresAt: string;
    }>(sql`
      select product.provider_product_id as "productId",
             subscription.current_period_end as "expiresAt"
      from public.billing_provider_subscriptions subscription
      join public.billing_revenuecat_store_products product
        on product.environment = subscription.environment
        and product.store = subscription.provider_store
        and product.product_key = subscription.product_key
      where subscription.user_id = ${userId}
        and subscription.provider = 'revenuecat'
        and subscription.environment = 'sandbox'
        and subscription.provider_store = 'PLAY_STORE'
        and subscription.status in ('active', 'canceled')
        and subscription.current_period_start <= now()
        and subscription.current_period_end > now()
    `);
    const subscriptions = result.rows.flatMap(({ productId, expiresAt }) => {
      const expiry = isoDate(expiresAt);
      return expiry ? [{ productId, expiresAt: expiry }] : [];
    });
    return { subscriptions };
  }

  async getStatus(userId: string): Promise<BillingStatus> {
    if (!userId) {
      throw new BadRequestException("Missing user id");
    }

    const supabase = this.getSupabase();
    const lookupUserIds = Array.from(
      new Set([userId, toDatabaseUserId(userId)].filter(Boolean)),
    );
    let profile: any = null;
    let recentTransactions: BillingTransactionSummary[] = [];

    if (supabase) {
      const [profileResult, transactionResult] = await Promise.all([
        supabase
          .from("profiles")
          .select("user_id, is_pro, pro_since, pro_expires_at, credits")
          .in("user_id", lookupUserIds),
        supabase
          .from("billing_transactions")
          .select(
            "id, provider, provider_reference, type, amount, currency, status, metadata, created_at",
          )
          .in("user_id", lookupUserIds)
          .order("created_at", { ascending: false })
          .limit(5),
      ]);

      if (profileResult.error) {
        this.logger.warn(
          `Unable to load billing profile for ${userId}: ${profileResult.error.message}`,
        );
      } else {
        const profiles = Array.isArray(profileResult.data)
          ? profileResult.data
          : profileResult.data
            ? [profileResult.data]
            : [];
        profile =
          profiles.find((item) => item.user_id === userId) ??
          profiles[0] ??
          null;
      }

      if (!transactionResult.error) {
        recentTransactions = this.mapBillingTransactionRows(
          (transactionResult.data ?? []) as BillingTransactionRow[],
        );
      }
    }

    let canonicalRow: Record<string, unknown> | null = null;
    try {
      const derivedUserId = toDatabaseUserId(userId);
      const result = await db.execute(sql`
        select
          (
            select profile.credits
            from public.profiles profile
            where profile.user_id::text in (${userId}, ${derivedUserId})
            order by case when profile.user_id::text = ${userId} then 0 else 1 end
            limit 1
          ) as credits,
          (
            exists (
              select 1
              from public.billing_provider_subscriptions subscription
              where subscription.user_id = ${userId}
                and subscription.environment = 'live'
            ) or exists (
              select 1
              from public.billing_entitlement_grants grant_row
              where grant_row.user_id = ${userId}
                and grant_row.environment = 'live'
            )
          ) as has_canonical_data,
          coalesce((
            select jsonb_agg(
              jsonb_build_object(
                'status', subscription.status,
                'entitlementKey', subscription.entitlement_key,
                'cadence', subscription.cadence,
                'providerStore', subscription.provider_store,
                'currentPeriodStart', subscription.current_period_start,
                'currentPeriodEnd', subscription.current_period_end,
                'cancelAtPeriodEnd', subscription.cancel_at_period_end,
                'gracePeriodExpiresAt', subscription.grace_period_expires_at,
                'scheduledProductKey', subscription.scheduled_product_key,
                'scheduledCadence', subscription.scheduled_cadence,
                'scheduledChangeAt', subscription.scheduled_change_at,
                'lastEventId', subscription.last_event_id
              ) order by
                case subscription.status
                  when 'active' then 0
                  when 'grace_period' then 1
                  when 'price_consent_required' then 2
                  when 'canceled' then 3
                  else 4
                end,
                subscription.provider_updated_at desc nulls last,
                subscription.updated_at desc
            )
            from public.billing_provider_subscriptions subscription
            where subscription.provider = 'revenuecat'
              and subscription.environment = 'live'
              and subscription.user_id = ${userId}
          ), '[]'::jsonb) as native_subscriptions,
          coalesce((
            select jsonb_agg(distinct grant_row.feature_key)
            from public.billing_entitlement_grants grant_row
            where grant_row.user_id = ${userId}
              and grant_row.environment = 'live'
              and grant_row.status = 'active'
              and grant_row.revoked_at is null
              and grant_row.valid_from <= now()
              and (grant_row.valid_until is null or grant_row.valid_until > now())
          ), '[]'::jsonb) as active_grants,
          coalesce((
            select jsonb_agg(jsonb_build_object('tier', paid.feature_key, 'expiresAt', paid.expires_at))
            from (
              select feature_key,
                case when bool_or(valid_until is null) then null else
                  public.billing_pass_coverage_end(${userId}, 'live', feature_key, now()) end as expires_at
              from public.billing_entitlement_grants
              where user_id = ${userId} and environment = 'live'
                and feature_key in ('lite', 'pro', 'scholar')
                and status = 'active' and revoked_at is null
                and valid_from <= now() and (valid_until is null or valid_until > now())
              group by feature_key
            ) paid
          ), '[]'::jsonb) as paid_entitlements
      `);
      canonicalRow =
        ((result as { rows?: Array<Record<string, unknown>> }).rows ?? [])[0] ??
        null;
    } catch {
      this.logger.warn(`Unable to load canonical billing status for ${userId}`);
      throw new ServiceUnavailableException(
        "Plan details are temporarily unavailable. Please try again.",
      );
    }

    const hasCanonicalData =
      canonicalRow?.has_canonical_data === true ||
      canonicalRow?.has_canonical_data === "true";
    const canonicalGrants = new Set(
      jsonArray(canonicalRow?.active_grants).filter(
        (value): value is string => typeof value === "string",
      ),
    );
    const nativeRow = (jsonArray(canonicalRow?.native_subscriptions)[0] ??
      null) as CanonicalNativeSubscriptionRow | null;
    const nativeSubscription = this.mapNativeSubscription(nativeRow);

    let planTier: SubscriptionTier = "none";
    // `profiles.is_pro` is a compatibility projection, not proof of a paid
    // entitlement. Monetization guards require canonical grants, so the
    // learner wallet must use the same authority or it can advertise access
    // that paid tools will reject.
    if (hasCanonicalData) {
      planTier = canonicalGrants.has("scholar")
        ? "scholar"
        : canonicalGrants.has("pro")
          ? "pro"
          : canonicalGrants.has("lite")
            ? "lite"
            : "none";
    }

    const isPro = planTier !== "none";
    const paidEntitlements = jsonArray(
      canonicalRow?.paid_entitlements,
    ) as Array<{
      tier: "lite" | "pro" | "scholar";
      expiresAt: string | null;
    }>;
    const planEntitlement = paidEntitlements.find(
      (grant) => grant.tier === planTier,
    );

    const entitlements = new Set(canonicalGrants);
    if (planTier === "scholar") {
      entitlements.add("scholar");
      entitlements.add("pro");
      entitlements.add("lite");
    } else if (planTier === "pro") {
      entitlements.add("pro");
      entitlements.add("lite");
    } else if (planTier === "lite") {
      entitlements.add("lite");
    }

    const featureAccess: Record<string, boolean> = {};
    for (const feature of PRO_FEATURES) {
      featureAccess[feature] = isPro || entitlements.has(feature);
    }

    return {
      isPro,
      planTier,
      proSince: profile?.pro_since ?? null,
      proExpiresAt: planEntitlement
        ? planEntitlement.expiresAt
        : hasCanonicalData
          ? nativeSubscription.accessUntil
          : null,
      paidEntitlements,
      credits: Number(canonicalRow?.credits ?? profile?.credits ?? 0),
      subscriptionStatus:
        nativeSubscription.state !== "none"
          ? nativeSubscription.state
          : isPro
            ? "active"
            : null,
      entitlements: Array.from(entitlements),
      featureAccess,
      nativeSubscription,
      transactions: recentTransactions,
    };
  }

  private mapNativeSubscription(
    row: CanonicalNativeSubscriptionRow | null,
  ): NativeSubscriptionStatus {
    if (!row) {
      return {
        state: "none",
        tier: "none",
        cadence: null,
        store: null,
        renewsAt: null,
        accessUntil: null,
        cancelAtPeriodEnd: false,
        scheduledChange: null,
        supportReference: null,
      };
    }
    const state = NATIVE_SUBSCRIPTION_STATES.has(
      row.status as NativeSubscriptionState,
    )
      ? (row.status as NativeSubscriptionState)
      : "none";
    const currentTier = tier(row.entitlementKey);
    const cadence =
      row.cadence === "weekly" ||
      row.cadence === "monthly" ||
      row.cadence === "yearly"
        ? row.cadence
        : null;
    const store =
      row.providerStore === "APP_STORE" || row.providerStore === "PLAY_STORE"
        ? row.providerStore
        : null;
    const currentPeriodEnd = isoDate(row.currentPeriodEnd);
    const gracePeriodEnd = isoDate(row.gracePeriodExpiresAt);
    const cancelAtPeriodEnd = row.cancelAtPeriodEnd === true;
    const scheduledTier = tierFromProductKey(row.scheduledProductKey);
    const scheduledCadence =
      row.scheduledCadence === "weekly" ||
      row.scheduledCadence === "monthly" ||
      row.scheduledCadence === "yearly"
        ? row.scheduledCadence
        : null;
    const scheduledEffectiveAt = isoDate(row.scheduledChangeAt);
    return {
      state,
      tier: currentTier,
      cadence,
      store,
      renewsAt:
        state === "active" && !cancelAtPeriodEnd ? currentPeriodEnd : null,
      accessUntil:
        state === "grace_period"
          ? (gracePeriodEnd ?? currentPeriodEnd)
          : currentPeriodEnd,
      cancelAtPeriodEnd,
      scheduledChange:
        scheduledTier !== "none" &&
        scheduledCadence !== null &&
        scheduledEffectiveAt !== null
          ? {
              tier: scheduledTier,
              cadence: scheduledCadence,
              effectiveAt: scheduledEffectiveAt,
            }
          : null,
      supportReference:
        typeof row.lastEventId === "string" ? row.lastEventId : null,
    };
  }

  /**
   * @deprecated SUPERSEDED BY pay.edutu.org.
   *
   * pay.edutu.org (the `pay-edutu-org` app) is now the canonical web checkout
   * and the reference implementation for every Paystack + entitlement write.
   * New paywall surfaces MUST link there — do not add callers to this method.
   *
   * It is kept alive (not deleted, route unchanged) only because live Paystack
   * transactions initialized through this endpoint may still be in flight, and
   * their `charge.success` webhooks land on handlePaystackWebhook below. Once
   * no legacy references remain outstanding this can be retired.
   */
  async createCheckout(
    userId: string,
    email: string | undefined,
    dto: CreateCheckoutDto,
  ) {
    if (!userId) throw new BadRequestException("Missing user id");
    if (!email) throw new BadRequestException("A billing email is required");

    const isApiCredits = dto.feature === "api_credits";
    const isCreditPack = dto.feature === "credits";
    const plan: BillingInterval =
      dto.plan === "yearly" || dto.plan === "weekly" ? dto.plan : "monthly";
    const meta = PLAN_META[plan];
    const pricing = await this.getPricing();
    const secretKey = process.env.PAYSTACK_SECRET_KEY;
    const publicUrl =
      process.env.BILLING_PUBLIC_URL ||
      process.env.FRONTEND_URL ||
      process.env.ADMIN_URL ||
      "http://localhost:5173";

    if (!secretKey) {
      return {
        provider: "paystack",
        configured: false,
        message: "PAYSTACK_SECRET_KEY is not configured on the API server.",
      };
    }

    const reference = `edutu_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    const callbackUrl = new URL("/billing/success", publicUrl);
    callbackUrl.searchParams.set("reference", reference);
    if (dto.returnTo) callbackUrl.searchParams.set("returnTo", dto.returnTo);

    // Amounts are resolved SERVER-SIDE from admin pricing — clients only name
    // a plan or a pack; they can never set the price they pay.
    let creditCount: number | null = null;
    let chargeAmount: number;
    if (isCreditPack) {
      const requested = Number(dto.credits ?? 0);
      const pack = (pricing.creditPacks ?? []).find(
        (p) => p.credits === requested,
      );
      if (!pack) {
        throw new BadRequestException(
          "Unknown credit pack. Pick one of the packs on the pricing page.",
        );
      }
      creditCount = pack.credits;
      chargeAmount = pack.price;
    } else if (isApiCredits) {
      // Legacy developer API top-up: ₦1 per credit.
      throw new BadRequestException(
        "New Paystack API-credit checkout is disabled; use Bachs products.",
      );
    } else {
      chargeAmount = this.planAmount(pricing, plan);
    }
    const amount = Math.round(chargeAmount * 100);

    const body: Record<string, unknown> = {
      email,
      amount,
      currency: pricing.currency || "NGN",
      reference,
      callback_url: callbackUrl.toString(),
      metadata: {
        user_id: userId,
        plan,
        feature: dto.feature ?? "pro",
        credits: creditCount,
        domain: secretKey.startsWith("sk_test") ? "test" : "live",
        ...(isApiCredits &&
        (creditCount === 100 || creditCount === 250 || creditCount === 700)
          ? { product_key: `api_credits_${creditCount}` }
          : {}),
        return_to: dto.returnTo ?? null,
      },
    };

    if (!isApiCredits && !isCreditPack) {
      const planCode = process.env[meta.envPlanCode];
      if (planCode) {
        body.plan = planCode;
      }
    }

    const response = await fetch(
      "https://api.paystack.co/transaction/initialize",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${secretKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      },
    );

    const result: any = await response.json().catch(() => null);
    if (!response.ok || !result?.status || !result?.data?.authorization_url) {
      this.logger.error(
        `Paystack checkout failed: ${safeProviderError(result)}`,
      );
      throw new InternalServerErrorException(
        "Unable to initialize payment checkout",
      );
    }

    await this.insertTransaction({
      user_id: userId,
      provider: "paystack",
      provider_reference: reference,
      type: isApiCredits || isCreditPack ? "credit_topup" : "subscription",
      amount: chargeAmount,
      currency: pricing.currency || "NGN",
      status: "pending",
      metadata: body.metadata,
    });

    return {
      provider: "paystack",
      configured: true,
      reference,
      authorizationUrl: result.data.authorization_url,
      accessCode: result.data.access_code,
    };
  }

  /**
   * @deprecated SUPERSEDED BY pay.edutu.org.
   *
   * The canonical Paystack webhook handler now lives in `pay-edutu-org`
   * (src/lib/entitlements.ts grantPro/recordPayment). This duplicate is kept —
   * endpoint and route intentionally unchanged — because a live Paystack
   * webhook may still be pointed at POST /billing/webhooks/paystack, and any
   * charge initialized by the deprecated createCheckout above will report here.
   * It therefore has to stay correct, not just present.
   *
   * Any change to entitlement maths here must be mirrored from grantPro() in
   * pay-edutu-org — that file is the source of truth, this is the follower.
   */
  async handlePaystackWebhook(
    rawBody: Buffer,
    payload: any,
    signature?: string,
  ) {
    const secretKey = process.env.PAYSTACK_SECRET_KEY;
    if (!secretKey) {
      throw new BadRequestException("Paystack is not configured");
    }

    if (
      !signature ||
      !this.verifyPaystackSignature(rawBody, signature, secretKey)
    ) {
      throw new BadRequestException("Invalid Paystack signature");
    }

    if (payload?.event !== "charge.success") {
      return { received: true, ignored: true };
    }

    const data = payload.data ?? {};
    const userId = data.metadata?.user_id;
    const plan: BillingInterval =
      data.metadata?.plan === "yearly" || data.metadata?.plan === "weekly"
        ? data.metadata.plan
        : "monthly";
    const reference = data.reference;
    const feature = data.metadata?.feature ?? "pro";

    if (!userId || !reference) {
      throw new BadRequestException("Webhook missing metadata");
    }

    if (feature === "api_credits" || feature === "credits") {
      if (
        data.status !== undefined &&
        String(data.status).toLowerCase() !== "success"
      ) {
        throw new BadRequestException("Paystack payment is not successful");
      }
      const credits = Number(data.metadata?.credits);
      if (!Number.isSafeInteger(credits) || credits <= 0) {
        throw new BadRequestException(
          "Webhook missing server-owned credit quantity",
        );
      }
      await this.recordCreditsPurchase({
        userId,
        credits,
        reference,
        payload: data,
      });
      return { received: true };
    }

    const supabase = this.getSupabase();
    if (!supabase) {
      throw new InternalServerErrorException("Supabase is not configured");
    }

    // MONEY-CRITICAL: extend from whatever paid time is still left, never from
    // "now". This used to be `new Date()` + periodDays, which silently BURNED
    // paid time — a user with 300 days remaining who renewed (or re-bought)
    // was reset to 31. Mirrors grantPro() in pay-edutu-org/src/lib/entitlements.
    const periodStart = new Date();
    const periodEnd = this.addDays(
      await this.currentEntitlementFloor(supabase, userId, periodStart),
      PLAN_META[plan].periodDays,
    );

    await supabase.from("billing_transactions").upsert(
      {
        user_id: userId,
        provider: "paystack",
        provider_reference: reference,
        type: "subscription",
        amount: Math.round(Number(data.amount ?? 0) / 100),
        currency: data.currency ?? "NGN",
        status: "completed",
        metadata: redactProviderPayload(data),
      },
      { onConflict: "provider,provider_reference" },
    );

    await supabase.from("billing_subscriptions").upsert(
      {
        user_id: userId,
        provider: "paystack",
        provider_customer_id: data.customer?.customer_code ?? null,
        provider_subscription_id:
          data.subscription?.subscription_code ?? reference,
        plan,
        status: "active",
        current_period_start: periodStart.toISOString(),
        // Same extended expiry as the entitlement below — all three writes
        // (subscription, entitlement, profile mirror) must agree or the status
        // endpoint's `pro_expires_at ?? current_period_end` fallback disagrees
        // with the row the mobile app actually reads.
        current_period_end: periodEnd.toISOString(),
        metadata: redactProviderPayload(data),
      },
      { onConflict: "provider,provider_subscription_id" },
    );

    await supabase.from("billing_entitlements").upsert(
      {
        user_id: userId,
        feature_key: "pro",
        status: "active",
        source: "paystack",
        expires_at: periodEnd.toISOString(),
      },
      { onConflict: "user_id,feature_key" },
    );

    await supabase
      .from("profiles")
      .update({
        is_pro: true,
        pro_since: periodStart.toISOString(),
        pro_expires_at: periodEnd.toISOString(),
      })
      .eq("user_id", userId);

    return { received: true };
  }

  // ─── Admin oversight: revenue, subscribers, credit flow, AI cost ────────
  async getAdminOverview() {
    // Fetch pricing up front — the USD→NGN rate it carries feeds the revenue
    // CTE, and it's returned to the client too (so only one settings read).
    const pricing = await this.getPricing();
    const revenueCte = normalisedRevenueCte(this.usdToNgnRate(pricing));

    const [revenue, subs, credits, topSpenders, aiUsage, recent] =
      await Promise.all([
        db.execute(sql`
          with ${revenueCte}
          select
            coalesce(sum(amount) filter (where created_at >= date_trunc('month', now())), 0) as month_revenue,
            coalesce(sum(amount) filter (where created_at >= now() - interval '30 days'), 0) as last_30d_revenue,
            coalesce(sum(amount), 0) as total_revenue,
            count(*) filter (where created_at >= now() - interval '30 days') as last_30d_count
          from normalised_tx
          where status = 'completed'
        `),
        db.execute(sql`
          select plan, count(*)::int as count
          from billing_subscriptions
          where status = 'active'
            and (current_period_end is null or current_period_end > now())
          group by plan
        `),
        db.execute(sql`
          select
            coalesce(sum(amount) filter (where type = 'purchase'), 0) as purchased,
            coalesce(sum(-amount) filter (where type = 'spend'), 0) as spent,
            coalesce(sum(amount) filter (where type in ('reward', 'admin_grant')), 0) as granted
          from credit_transactions
          where created_at >= now() - interval '30 days'
        `),
        db.execute(sql`
          select user_id, coalesce(sum(-amount), 0)::int as credits_spent
          from credit_transactions
          where type = 'spend' and created_at >= now() - interval '30 days'
          group by user_id
          order by credits_spent desc
          limit 10
        `),
        db.execute(sql`
          select
            coalesce(sum(chat_messages), 0)::int as chat_messages_today,
            coalesce(sum(action_credits), 0)::int as action_credits_today,
            count(distinct user_id)::int as active_ai_users_today
          from user_ai_usage_daily
          where day = current_date
        `),
        db.execute(sql`
          with ${revenueCte}
          select id, user_id, provider, provider_reference, type, amount,
                 currency, status, metadata, created_at
          from normalised_tx
          order by created_at desc
          limit 20
        `),
      ]);

    const rows = (r: unknown) => (r as { rows?: any[] }).rows ?? [];
    return {
      pricing,
      revenue: rows(revenue)[0] ?? {},
      activeSubscriptions: rows(subs),
      credits30d: rows(credits)[0] ?? {},
      topCreditSpenders30d: rows(topSpenders),
      aiUsageToday: rows(aiUsage)[0] ?? {},
      recentTransactions: rows(recent),
    };
  }

  async listAdminTransactions(limit = 50, offset = 0) {
    const capped = Math.min(Math.max(Number(limit) || 50, 1), 200);
    const skip = Math.max(Number(offset) || 0, 0);
    const revenueCte = normalisedRevenueCte(
      this.usdToNgnRate(await this.getPricing()),
    );
    const result = await db.execute(sql`
      with ${revenueCte}
      select id, user_id, provider, provider_reference, type, amount,
             currency, status, metadata, created_at
      from normalised_tx
      order by created_at desc
      limit ${capped} offset ${skip}
    `);
    return { transactions: (result as { rows?: any[] }).rows ?? [] };
  }

  // UTC-safe day arithmetic. setUTCDate (not setDate) so a renewal processed
  // either side of a DST boundary still grants exactly N days — matches
  // addDays() in pay-edutu-org/src/lib/money.ts.
  private addDays(from: Date, days: number): Date {
    const next = new Date(from);
    next.setUTCDate(next.getUTCDate() + days);
    return next;
  }

  /**
   * The date a new billing period should be measured FROM: the user's existing
   * unexpired Pro expiry when they still have paid time left, otherwise `now`.
   *
   * Only an `active` entitlement whose expires_at is in the future counts —
   * a revoked/expired row must not resurrect dead time. A failed read falls
   * back to `now`: granting from today is the safe direction (worst case the
   * user is short-changed and support can top up) versus inventing time.
   */
  private async currentEntitlementFloor(
    supabase: SupabaseClient,
    userId: string,
    now: Date,
  ): Promise<Date> {
    try {
      const { data, error } = await supabase
        .from("billing_entitlements")
        .select("status, expires_at")
        .eq("user_id", userId)
        .eq("feature_key", "pro")
        .maybeSingle();

      if (error) {
        this.logger.warn(
          `Unable to read existing entitlement for ${userId}; extending from now: ${error.message}`,
        );
        return now;
      }

      if (data?.status !== "active" || !data?.expires_at) return now;
      const currentExpiry = new Date(data.expires_at);
      if (Number.isNaN(currentExpiry.getTime())) return now;
      return currentExpiry.getTime() > now.getTime() ? currentExpiry : now;
    } catch (err) {
      this.logger.warn(
        `Entitlement lookup failed for ${userId}; extending from now: ${
          err instanceof Error ? err.message : "unknown error"
        }`,
      );
      return now;
    }
  }

  private getSupabase(): SupabaseClient | null {
    if (this.supabase) return this.supabase;

    const url = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) return null;

    this.supabase = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    return this.supabase;
  }

  private async insertTransaction(record: Record<string, unknown>) {
    const supabase = this.getSupabase();
    if (!supabase) return;

    const { error } = await supabase
      .from("billing_transactions")
      .upsert(record, {
        onConflict: "provider,provider_reference",
      });
    if (error) {
      this.logger.warn(
        `Unable to record billing transaction: ${error.message}`,
      );
    }
  }

  private async recordCreditsPurchase(input: {
    // CREDIT_PACK_LEDGER_RELATED_TYPE and recordCreditPurchaseInTransaction
    // remain in billing-credit-ledger.sql for legacy credit-pack rows. New
    // verified API purchases use CreditPurchaseService and api_credit_purchase.
    userId: string;
    credits: number;
    reference: string;
    payload: any;
  }) {
    const supabase = this.getSupabase();
    if (!supabase || !this.creditPurchaseService) {
      throw new InternalServerErrorException(
        "Verified credit fulfillment is unavailable",
      );
    }

    const local = await this.findLegacyPaystackCreditIntent(
      supabase,
      input.reference,
    );
    const payloadCurrency = String(input.payload.currency ?? "").toUpperCase();
    const localCurrency = String(local.currency ?? "").toUpperCase();
    const localMetadata = this.recordMetadata(local.metadata);
    const localUserId = String(local.user_id ?? "");
    const expectedAmountMinor = Math.round(Number(local.amount ?? 0) * 100);
    const actualAmountMinor = Number(input.payload.amount ?? 0);
    const localCredits = Number(localMetadata.credits);
    const localProductKey = String(localMetadata.product_key ?? "");
    const isLegacyCreditPack =
      localProductKey === LEGACY_PAYSTACK_PRODUCT ||
      (localMetadata.feature === "credits" &&
        /^credits_[1-9]\d*$/.test(localProductKey));
    const payloadUserId = String(input.payload.metadata?.user_id ?? "");
    const payloadCredits = Number(input.payload.metadata?.credits);
    const localDomain = String(localMetadata.domain ?? "").toLowerCase();
    const payloadDomain = String(
      input.payload.metadata?.domain ?? "",
    ).toLowerCase();
    const configuredEnvironment = String(
      process.env.PAYSTACK_SECRET_KEY,
    ).startsWith("sk_test")
      ? "test"
      : "live";

    if (
      localUserId !== input.userId ||
      !payloadUserId ||
      payloadUserId !== localUserId ||
      !Number.isSafeInteger(localCredits) ||
      localCredits <= 0 ||
      !localProductKey ||
      (!isLegacyCreditPack &&
        !/^api_credits_(100|250|700)$/.test(localProductKey)) ||
      payloadCredits !== localCredits ||
      (payloadDomain !== "test" && payloadDomain !== "live") ||
      localDomain !== payloadDomain ||
      localDomain !== configuredEnvironment ||
      expectedAmountMinor !== actualAmountMinor ||
      !payloadCurrency ||
      payloadCurrency !== localCurrency ||
      !["pending", "processing", "completed"].includes(
        String(local.status).toLowerCase(),
      )
    ) {
      throw new BadRequestException("Paystack credit purchase requires review");
    }

    const environment = payloadDomain === "test" ? "sandbox" : "live";
    const result = await this.creditPurchaseService.fulfill(
      {
        provider: "paystack",
        environment,
        eventId: String(input.payload.id ?? `paystack:${input.reference}`),
        providerReference: input.reference,
        userId: localUserId,
        productKey: isLegacyCreditPack
          ? LEGACY_PAYSTACK_PRODUCT
          : localProductKey,
        creditQuantity: localCredits,
        amountMinor: actualAmountMinor,
        currency: payloadCurrency,
      },
      {
        eventType: "charge.success",
        payload: redactProviderPayload(input.payload),
        allowLegacyPaystackProduct: isLegacyCreditPack,
        legacyAudit: {
          providerReference: input.reference,
          userId: localUserId,
          amountMajor: Number(local.amount),
          currency: localCurrency,
          payload: input.payload,
        },
      },
    );
    if (result.status === "review") {
      throw new BadRequestException("Paystack credit purchase requires review");
    }
  }

  private async findLegacyPaystackCreditIntent(
    supabase: SupabaseClient,
    reference: string,
  ): Promise<Record<string, unknown>> {
    const result = await supabase
      .from("billing_transactions")
      .select("user_id, amount, currency, status, type, metadata")
      .eq("provider", "paystack")
      .eq("provider_reference", reference)
      .maybeSingle();
    if (result.error || !result.data) {
      throw new BadRequestException("Paystack credit purchase requires review");
    }
    const row = result.data as Record<string, unknown>;
    const metadata = this.recordMetadata(row.metadata);
    if (row.type && row.type !== "credit_topup") {
      throw new BadRequestException("Paystack credit purchase requires review");
    }
    if (
      metadata.feature &&
      !["api_credits", "credits"].includes(String(metadata.feature))
    ) {
      throw new BadRequestException("Paystack credit purchase requires review");
    }
    return row;
  }

  private recordMetadata(value: unknown): Record<string, unknown> {
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }

  private mapBillingTransactionRows(
    rows: BillingTransactionRow[],
  ): BillingTransactionSummary[] {
    return rows.map((row) => {
      const amount = Number(row.amount ?? 0);
      return {
        id: row.id,
        provider: row.provider ?? "paystack",
        providerReference: row.provider_reference ?? null,
        type: row.type ?? "subscription",
        amount: Number.isFinite(amount) ? amount : 0,
        currency: row.currency ?? "NGN",
        status: row.status ?? "pending",
        description: this.describeBillingTransaction(row),
        createdAt: this.toIso(row.created_at),
      };
    });
  }

  private describeBillingTransaction(row: BillingTransactionRow) {
    const type = row.type ?? "subscription";
    if (type === "credit_topup") {
      const credits = Number(row.metadata?.credits ?? row.amount ?? 0);
      return Number.isFinite(credits) && credits > 0
        ? `Credit top-up for ${credits.toLocaleString()} credits`
        : "Credit top-up";
    }

    const metadataFeature = row.metadata?.feature;
    if (metadataFeature === "api_credits") {
      return "API credit checkout";
    }

    return "Subscription payment";
  }

  private toIso(value: Date | string | null | undefined) {
    if (!value) return null;
    if (value instanceof Date) return value.toISOString();
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }

  private verifyPaystackSignature(
    rawBody: Buffer,
    signature: string,
    secretKey: string,
  ): boolean {
    const digest = createHmac("sha512", secretKey)
      .update(rawBody)
      .digest("hex");
    const received = Buffer.from(signature, "hex");
    const expected = Buffer.from(digest, "hex");
    if (received.length !== expected.length) return false;
    return timingSafeEqual(received, expected);
  }
}
