import type {
  BachsCheckoutInput,
  BachsCheckoutSession,
  BillingPaymentMethod,
  BachsPortalSession,
  BachsProduct,
} from "../providers/bachs/bachs.types";

export type BillingEnvironment = "sandbox" | "live";
export type BillingRenewalMode = "recurring" | "one_time";
export type BillingFulfillmentKind = "pro" | "season_pass" | "credits";
export type BillingReturnSurface = "web" | "pwa";

export const API_CREDIT_PRODUCT_QUANTITIES = {
  api_credits_100: 100,
  api_credits_250: 250,
  api_credits_700: 700,
} as const;

export type ApiCreditProductKey = keyof typeof API_CREDIT_PRODUCT_QUANTITIES;

export interface BillingProductCatalogEntry {
  providerProductId: string;
  expectedAmountMinor: number;
  currency: string;
  environment: BillingEnvironment;
}

/** Stable Nest tokens used by the composition root when wiring the service. */
export const BACHS_CHECKOUT_REPOSITORY = Symbol("BACHS_CHECKOUT_REPOSITORY");
export const BACHS_CHECKOUT_PROVIDER = Symbol("BACHS_CHECKOUT_PROVIDER");
export const BACHS_PORTAL_REPOSITORY = Symbol("BACHS_PORTAL_REPOSITORY");
export const BACHS_PORTAL_PROVIDER = Symbol("BACHS_PORTAL_PROVIDER");
export const BILLING_CUSTOMER_IDENTITY_RESOLVER = Symbol(
  "BILLING_CUSTOMER_IDENTITY_RESOLVER",
);
export const BILLING_CLOCK = Symbol("BILLING_CLOCK");
export const BILLING_RATE_LIMITER = Symbol("BILLING_RATE_LIMITER");
export const BACHS_CHECKOUT_CONFIG = Symbol("BACHS_CHECKOUT_CONFIG");
export const BACHS_WEBHOOK_SERVICE = Symbol("BACHS_WEBHOOK_SERVICE");

/**
 * Bachs returns the browser to the app. The intent id is only a lookup hint;
 * the authenticated API remains the authority for payment state and fulfillment.
 */
export function bachsCheckoutReturnUrl(
  intentId: string,
  state: "success" | "cancelled",
): string {
  const configuredBase =
    process.env.EDUTU_PUBLIC_APP_URL ||
    process.env.PUBLIC_WEB_APP_URL ||
    process.env.WEB_APP_URL ||
    process.env.FRONTEND_URL ||
    "https://www.edutu.org";
  const base = new URL(configuredBase);
  const localDevelopment =
    process.env.NODE_ENV !== "production" &&
    (base.hostname === "localhost" || base.hostname === "127.0.0.1");
  if (
    base.username ||
    base.password ||
    !(
      localDevelopment ||
      (base.protocol === "https:" && /(^|\.)edutu\.org$/i.test(base.hostname))
    )
  ) {
    throw new Error(
      "The public Edutu app URL is not trusted for billing returns.",
    );
  }
  const url = new URL("/app/wallet", base.origin);
  url.searchParams.set("checkout", state);
  url.searchParams.set("intentId", intentId);
  return url.toString();
}

export const BACHS_CHECKOUT_ORIGIN = "https://checkout.bachs.io";
export const BACHS_PORTAL_ORIGIN = "https://portal.bachs.io";

export interface CheckoutServiceConfig {
  annualPassSaleEnabled?: boolean;
  expectedOrganizationId?: string;
  checkoutEnabled: boolean;
  /** Server-side gate requiring configured checkout and signed fulfillment webhooks. */
  hostedCompletionEnabled?: boolean;
  environment: BillingEnvironment;
  /** Maps Edutu catalog keys to the Bachs product in this environment. */
  productMappings: Readonly<Record<string, string>>;
  /** Server-owned price and environment contract for API credit products. */
  productCatalog?: Readonly<Record<string, BillingProductCatalogEntry>>;
}

export interface BillingCheckoutProduct {
  productKey: string;
  provider?: "bachs";
  environment?: BillingEnvironment;
  providerProductId: string | null;
  fulfillmentKind: BillingFulfillmentKind;
  renewalMode: BillingRenewalMode;
  expectedAmountMinor: number;
  currency: string;
  cadence: string | null;
  creditQuantity: number | null;
  validityDays: number | null;
  allowedPaymentMethods: BillingPaymentMethod[];
  catalogVersion: number;
  regularAmountMinor?: number;
  coverageEndsAt?: string | null;
  /** The only permitted zero-price catalog row. */
  isFree?: boolean;
}

export type BillingCreditProduct = BillingCheckoutProduct & {
  fulfillmentKind: "credits";
  renewalMode: "one_time";
  creditQuantity: number;
  validityDays: null;
};

/**
 * Catalog drift must never turn a credit top-up into a subscription or an
 * expiring grant. Repositories call this at the database boundary so malformed
 * enabled rows fail closed before checkout creation.
 */
export function assertBillingCheckoutProductContract(
  product: BillingCheckoutProduct,
): void {
  if (product.fulfillmentKind !== "credits") return;

  if (
    product.renewalMode !== "one_time" ||
    !Number.isSafeInteger(product.creditQuantity) ||
    (product.creditQuantity ?? 0) <= 0 ||
    product.validityDays !== null
  ) {
    throw new Error("Invalid credit product contract");
  }
}

export function isApiCreditProductKey(
  productKey: string,
): productKey is ApiCreditProductKey {
  return Object.prototype.hasOwnProperty.call(
    API_CREDIT_PRODUCT_QUANTITIES,
    productKey,
  );
}

export function assertApiCreditProductContract(
  product: BillingCheckoutProduct,
): void {
  if (!isApiCreditProductKey(product.productKey)) return;

  if (
    product.provider !== "bachs" ||
    !product.environment ||
    product.fulfillmentKind !== "credits" ||
    product.renewalMode !== "one_time" ||
    product.creditQuantity !==
      API_CREDIT_PRODUCT_QUANTITIES[product.productKey] ||
    !Number.isSafeInteger(product.creditQuantity) ||
    product.creditQuantity <= 0 ||
    product.validityDays !== null ||
    !product.providerProductId ||
    !Number.isSafeInteger(product.expectedAmountMinor) ||
    product.expectedAmountMinor <= 0 ||
    !/^[A-Z]{3}$/.test(product.currency) ||
    product.catalogVersion <= 0
  ) {
    throw new Error("Invalid API credit product contract");
  }
}

export interface BillingProductSnapshot {
  productKey: string;
  providerProductId: string;
  fulfillmentKind: BillingFulfillmentKind;
  renewalMode: BillingRenewalMode;
  expectedAmountMinor: number;
  currency: string;
  cadence: string | null;
  creditQuantity: number | null;
  validityDays: number | null;
  allowedPaymentMethods: BillingPaymentMethod[];
  catalogVersion: number;
}

/**
 * The repository may return a richer record as migrations roll out. These are
 * the fields the service needs and returns; provider URLs are persisted only
 * as an opaque server-side value and are never accepted from the client.
 */
export interface BillingCheckoutIntentRecord {
  id: string;
  userId: string;
  productKey: string;
  providerCheckoutId: string | null;
  providerReference: string | null;
  providerCheckoutUrl?: string | null;
  status: string;
  expiresAt: string | null;
  renewalMode: BillingRenewalMode;
  expectedAmountMinor: number;
  currency: string;
  environment?: BillingEnvironment;
  productSnapshot?: Partial<BillingProductSnapshot> | null;
  priceSource?: string;
  accessUntil?: string | null;
}

export interface CreateCheckoutRequest {
  productKey: string;
  returnSurface: BillingReturnSurface;
}

export interface BillingCheckoutResult {
  intentId: string;
  checkoutUrl: string;
  expiresAt: string;
  status: "open" | "creating";
  renewalMode: BillingRenewalMode;
  productSnapshot: BillingProductSnapshot;
}

export interface BillingCheckoutRepositoryPort {
  findEnabledProduct(
    productKey: string,
    environment: BillingEnvironment,
  ): Promise<BillingCheckoutProduct | null>;
  listEnabledUserProducts?(
    environment: BillingEnvironment,
    userId?: string,
  ): Promise<BillingCheckoutProduct[]>;
  findOpenCampaignIntent?(
    userId: string,
    environment: BillingEnvironment,
    productKey: string,
    idempotencyKey: string,
  ): Promise<BillingCheckoutIntentRecord | null>;
  getOwnedIntent?(
    userId: string,
    intentId: string,
  ): Promise<BillingCheckoutIntentRecord | null>;
  listEnabledApiCreditProducts?(
    environment: BillingEnvironment,
  ): Promise<BillingCheckoutProduct[]>;
  /** API credits are not consumer top-ups; only developer accounts may buy them. */
  hasActiveApiConsumer(userId: string): Promise<boolean>;
  createOrReuseIntent(input: {
    userId: string;
    environment: BillingEnvironment;
    product: BillingCheckoutProduct;
    promotion?: { code: string; regularAmountMinor: number };
    idempotencyKey: string;
    returnSurface: BillingReturnSurface;
  }): Promise<{ intent: BillingCheckoutIntentRecord; created: boolean }>;
  attachProviderCheckout(input: {
    intentId: string;
    checkoutId: string;
    checkoutUrl: string;
    expiresAt: string;
  }): Promise<void>;
  markIntentFailed(intentId: string, errorCode: string): Promise<void>;
}

export interface BillingPortalRepositoryPort {
  findProviderCustomerId(
    userId: string,
    environment: BillingEnvironment,
  ): Promise<string | null>;
}

export interface BillingCheckoutProviderPort {
  getProduct(productId: string): Promise<BachsProduct>;
  createCheckoutSession(
    input: BachsCheckoutInput,
  ): Promise<BachsCheckoutSession>;
  getCheckoutSession(checkoutId: string): Promise<BachsCheckoutSession>;
}

export interface BillingPortalProviderPort {
  createPortalSession(input: {
    customerId: string;
    idempotencyKey: string;
  }): Promise<BachsPortalSession>;
}

export type BillingCustomerIdentityResolution =
  | {
      status: "resolved";
      email: string;
      name?: string;
      phoneNumber?: string;
    }
  | { status: "missing" | "ambiguous" };

export interface BillingCustomerIdentityResolver {
  resolveCustomer(
    rawAuthSubject: string,
  ): Promise<BillingCustomerIdentityResolution>;
}

export interface ClockPort {
  now(): Date;
}

export interface CheckoutRateLimitDecision {
  allowed: boolean;
  retryAfterSeconds?: number;
}

export interface BillingRateLimiterPort {
  reserve(
    rawAuthSubject: string,
    input: { idempotencyKey: string; now: Date },
  ): Promise<CheckoutRateLimitDecision> | CheckoutRateLimitDecision;
}
