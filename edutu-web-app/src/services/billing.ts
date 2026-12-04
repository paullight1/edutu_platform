import { getApiBaseUrl } from "../lib/apiBaseUrl";
import { retry, retryPresets } from "../lib/retry";
import { addBreadcrumb } from "../lib/sentry";

export type BillingInterval = "weekly" | "monthly" | "yearly";
export type RenewalMode = "recurring" | "one_time";

export interface CheckoutAvailability {
  checkoutEnabled: boolean;
  checkoutUnavailableReason?: string | null;
}

export function checkoutUnavailableMessage(
  availability: CheckoutAvailability,
): string | null {
  if (!availability.checkoutEnabled) {
    if (availability.checkoutUnavailableReason?.toLowerCase().includes("confirmation")) {
      return "Bachs checkout and signed payment confirmation are not ready yet. You can still view plans, but purchases are unavailable.";
    }
    return "Online purchases are not ready yet. Please try again later.";
  }
  return null;
}

export interface BillingStatus {
  isPro: boolean;
  planTier: "none" | "lite" | "pro" | "scholar";
  proSince: string | null;
  proExpiresAt: string | null;
  credits: number;
  subscriptionStatus: string | null;
  entitlements: string[];
  featureAccess: Record<string, boolean>;
  transactions: BillingTransaction[];
}

/** Server-configured display metadata. None of these values are sent to checkout. */
export interface CreditProduct {
  productKey: string;
  creditQuantity: number;
  price: number;
  currency: string;
  label?: string;
  renewalMode: "one_time";
  validityDays: null;
}

export interface BillingTransaction {
  id: string;
  provider: string;
  providerReference: string | null;
  type: string;
  amount: number;
  currency: string;
  status: string;
  description: string;
  createdAt: string | null;
}

export interface CheckoutResponse {
  intentId: string;
  checkoutUrl: string;
  expiresAt: string;
  /** Optional for compatibility with older billing deployments. */
  renewalMode?: RenewalMode;
  accessUntil?: string | null;
}

export interface CheckoutIntentStatus {
  intentId: string;
  status: string;
  fulfilled: boolean;
  expiresAt: string | null;
}

export class BillingRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly requestId?: string,
  ) {
    super(message);
    this.name = "BillingRequestError";
  }
}

export interface CreateCheckoutInput {
  /** Server-owned catalogue key; price, provider product, and fulfilment stay server-side. */
  productKey: string;
  returnSurface: "web";
  /** One UUID generated for a user action and reused after a timeout retry. */
  idempotencyKey: string;
}

export type ManageDestination =
  | { kind: "portal-session" }
  | { kind: "external"; url: string }
  | { kind: "none" };

const APP_STORE_SUBSCRIPTIONS_URL =
  "https://apps.apple.com/account/subscriptions";
const PLAY_STORE_SUBSCRIPTIONS_URL =
  "https://play.google.com/store/account/subscriptions";
const BACHS_CHECKOUT_ORIGINS = new Set(["https://checkout.bachs.io"]);
const activeCheckoutRequests = new Map<string, Promise<CheckoutResponse>>();

async function requestBilling<T>(
  path: string,
  token: string,
  options: RequestInit = {},
): Promise<T> {
  const apiBaseUrl = getApiBaseUrl("Billing API");
  const response = await fetch(`${apiBaseUrl}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...(options.headers ?? {}),
    },
  });

  const data = await response.json().catch((error: unknown) => {
    if (options.signal && (options.signal.aborted || error instanceof TypeError)) throw error;
    return null;
  });
  if (!response.ok) {
    const body =
      data && typeof data === "object" ? (data as Record<string, unknown>) : {};
    const nestedError =
      body.error && typeof body.error === "object"
        ? (body.error as Record<string, unknown>)
        : {};
    const code =
      typeof body.code === "string"
        ? body.code
        : typeof nestedError.code === "string"
          ? nestedError.code
          : response.status === 402
            ? "credits_exhausted"
            : response.status === 503
              ? "billing_unavailable"
              : "billing_request_failed";
    const message =
      typeof body.message === "string"
        ? body.message
        : typeof nestedError.message === "string"
          ? nestedError.message
          : "Billing request failed";
    const reference = response.headers.get("X-Edutu-Request-Id");
    const requestId = reference && /^[a-f0-9-]{36}$/i.test(reference) ? reference : undefined;
    throw new BillingRequestError(response.status, code, message, requestId);
  }

  return data as T;
}

export async function getBillingStatus(token: string): Promise<BillingStatus> {
  return retry(async () => {
    const controller = new AbortController();
    const requestId = globalThis.crypto?.randomUUID?.();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const status = await requestBilling<BillingStatus>("/billing/status", token, {
        signal: controller.signal,
        headers: requestId ? { "X-Request-Id": requestId } : {},
      });
      if (!status || !["none", "lite", "pro", "scholar"].includes(status.planTier)
        || status.isPro !== (status.planTier !== "none")) {
        throw new BillingRequestError(200, "invalid_plan", "The plan could not be verified.");
      }
      return status;
    } catch (error) {
      if (controller.signal.aborted) {
        throw new BillingRequestError(0, "timeout", "The plan check timed out.", requestId);
      }
      if (error instanceof TypeError) {
        throw new BillingRequestError(0, "network", "The plan check could not connect.", requestId);
      }
      if (error instanceof BillingRequestError && !error.requestId) {
        throw new BillingRequestError(error.status, error.code, error.message, requestId);
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }, {
    ...retryPresets.quick,
    shouldRetry: error => error instanceof BillingRequestError &&
      (error.status === 0 || error.status === 408 || (error.status >= 500 && error.status < 600)),
    onRetry: error => {
      if (error instanceof BillingRequestError) {
        addBreadcrumb("Retrying plan check", "billing", "warning", {
          status: error.status || null, requestId: error.requestId,
        });
      }
    },
  });
}

/** Read an authenticated user's server-confirmed checkout result. */
export async function getCheckoutIntent(
  token: string,
  intentId: string,
): Promise<CheckoutIntentStatus> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(intentId)) {
    throw new Error("Checkout reference is invalid.");
  }
  return requestBilling<CheckoutIntentStatus>(`/billing/intents/${encodeURIComponent(intentId)}`, token);
}

function isBillingCreditProduct(value: unknown): value is CreditProduct {
  if (!value || typeof value !== "object") return false;
  const product = value as Record<string, unknown>;
  return (
    typeof product.productKey === "string" &&
    product.productKey.startsWith("api_credits_") &&
    Number.isSafeInteger(product.creditQuantity) &&
    Number(product.creditQuantity) > 0 &&
    typeof product.price === "number" &&
    Number.isFinite(product.price) &&
    product.price > 0 &&
    typeof product.currency === "string" &&
    /^[A-Z]{3}$/.test(product.currency) &&
    product.renewalMode === "one_time" &&
    product.validityDays === null
  );
}

interface ApiCreditCatalogRow {
  productKey: string;
  creditQuantity: number;
  amountMinor: number;
  currency: string;
}

function isApiCreditCatalogRow(value: unknown): value is ApiCreditCatalogRow {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.productKey === "string" &&
    row.productKey.startsWith("api_credits_") &&
    Number.isSafeInteger(row.creditQuantity) &&
    Number(row.creditQuantity) > 0 &&
    Number.isSafeInteger(row.amountMinor) &&
    Number(row.amountMinor) > 0 &&
    typeof row.currency === "string" &&
    /^[A-Z]{3}$/.test(row.currency)
  );
}

function currencyMinorDigits(currency: string): number {
  return new Intl.NumberFormat("en", {
    style: "currency",
    currency,
  }).resolvedOptions().maximumFractionDigits ?? 2;
}

/**
 * Reads display metadata from the billing catalog that also resolves checkout.
 * The canonical API returns an array of minor-unit catalog rows. Retain support
 * for the earlier { products } response during a rolling deployment.
 * Prices are for display only; checkout sends only the product key.
 */
export async function getCreditProducts(
  token: string,
): Promise<CreditProduct[]> {
  const data = await requestBilling<unknown>("/billing/catalog", token);
  const products =
    Array.isArray(data)
      ? data
      : data && typeof data === "object" && "products" in data
      ? (data as { products?: unknown }).products
      : null;

  return Array.isArray(products)
    ? products.flatMap((product): CreditProduct[] => {
        if (isApiCreditCatalogRow(product)) {
          return [{
            productKey: product.productKey,
            creditQuantity: product.creditQuantity,
            price: product.amountMinor / 10 ** currencyMinorDigits(product.currency),
            currency: product.currency,
            renewalMode: "one_time",
            validityDays: null,
          }];
        }
        if (!isBillingCreditProduct(product)) return [];
        return [{
          ...product,
          currency: product.currency.toUpperCase(),
          label:
            typeof product.label === "string" && product.label.trim()
              ? product.label.trim()
              : undefined,
        }];
      })
    : [];
}

export function validateBachsCheckoutUrl(value: unknown): string {
  if (typeof value !== "string") {
    throw new Error("Billing returned an invalid checkout URL.");
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Billing returned an invalid checkout URL.");
  }

  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    !BACHS_CHECKOUT_ORIGINS.has(url.origin)
  ) {
    throw new Error("Billing did not return a trusted Bachs checkout URL.");
  }

  return url.toString();
}

interface BachsCheckoutWindow {
  opener: Window | null;
  location: Pick<Location, "replace">;
}

/**
 * Open a trusted checkout in a user-initiated tab without the noopener return
 * value trap. Browsers return null from window.open when the `noopener`
 * feature is supplied, even when the new tab was opened successfully.
 */
export function handoffToBachsCheckout(
  value: unknown,
  options: {
    openWindow?: (url: string, target: string) => BachsCheckoutWindow | null;
    navigateCurrent?: (url: string) => void;
  } = {},
): "new-tab" | "same-tab" {
  const checkoutUrl = validateBachsCheckoutUrl(value);
  const openWindow = options.openWindow ?? ((url, target) => window.open(url, target));
  const navigateCurrent = options.navigateCurrent ?? ((url) => window.location.assign(url));
  const checkoutWindow = openWindow("about:blank", "_blank");

  if (!checkoutWindow) {
    navigateCurrent(checkoutUrl);
    return "same-tab";
  }

  checkoutWindow.opener = null;
  checkoutWindow.location.replace(checkoutUrl);
  return "new-tab";
}

/** Accept only Bachs' first-party portal origin for account management. */
export function validateBachsPortalUrl(value: unknown): string {
  if (typeof value !== "string") throw new Error("Billing returned an invalid portal URL.");
  let url: URL;
  try { url = new URL(value); } catch { throw new Error("Billing returned an invalid portal URL."); }
  if (url.protocol !== "https:" || url.origin !== "https://portal.bachs.io" || url.username || url.password) {
    throw new Error("Billing did not return a trusted Bachs portal URL.");
  }
  return url.toString();
}

function validateCheckoutResponse(value: unknown): CheckoutResponse {
  if (!value || typeof value !== "object") {
    throw new Error("Billing returned an invalid checkout response.");
  }

  const response = value as Record<string, unknown>;
  if (
    typeof response.intentId !== "string" ||
    typeof response.expiresAt !== "string" ||
    (response.renewalMode !== undefined &&
      response.renewalMode !== "recurring" &&
      response.renewalMode !== "one_time")
  ) {
    throw new Error("Billing returned an invalid checkout response.");
  }

  return {
    intentId: response.intentId,
    checkoutUrl: validateBachsCheckoutUrl(response.checkoutUrl),
    expiresAt: response.expiresAt,
    renewalMode: response.renewalMode,
    accessUntil:
      typeof response.accessUntil === "string" ? response.accessUntil : null,
  };
}

/**
 * Starts an authenticated, server-owned checkout. No identity, email, price,
 * currency, promo, or destination arrives from the client or enters a URL.
 */
export function createCheckout(
  token: string,
  input: CreateCheckoutInput,
  audience: "legacy" | "consumer" = "legacy",
): Promise<CheckoutResponse> {
  const activeRequest = activeCheckoutRequests.get(input.idempotencyKey);
  if (activeRequest) return activeRequest;

  const request = requestBilling<unknown>(
    audience === "consumer"
      ? "/billing/consumer-checkout"
      : "/billing/checkout",
    token,
    {
      method: "POST",
      headers: { "Idempotency-Key": input.idempotencyKey },
      body: JSON.stringify({
        productKey: input.productKey,
        returnSurface: input.returnSurface,
      }),
    },
  ).then(validateCheckoutResponse);

  activeCheckoutRequests.set(input.idempotencyKey, request);
  void request
    .finally(() => activeCheckoutRequests.delete(input.idempotencyKey))
    .catch(() => undefined);
  return request;
}

/** Management is chosen from the provider, never a remotely configured URL. */
export function getManageDestination(
  provider: string | null | undefined,
): ManageDestination {
  switch (provider) {
    case "bachs":
      return { kind: "portal-session" };
    case "revenuecat_app_store":
      return { kind: "external", url: APP_STORE_SUBSCRIPTIONS_URL };
    case "revenuecat_play_store":
      return { kind: "external", url: PLAY_STORE_SUBSCRIPTIONS_URL };
    default:
      return { kind: "none" };
  }
}
