import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@clerk/clerk-react";
import { Link } from "react-router-dom";
import { ArrowRight, Check, FileText, Loader2, MessageCircle, Mic, RefreshCw, Sparkles } from "lucide-react";
import {
  BillingRequestError,
  checkoutUnavailableMessage,
  createCheckout,
  type CheckoutResponse,
} from "../../services/billing";
import { productApiRequest } from "../../services/productApi";
import { SubscriptionOptions } from "../../components/ui/subscription-screen";
import { useProPricing } from "../../lib/proPricing";
import { withProductSession } from "../../lib/clerkToken";
interface Product {
  productKey: string;
  promotion?: {
    code?: string;
    percentOff?: number;
    regularAmountMinor: number;
    expiresAt?: string | null;
  };
  coverageEndsAt?: string | null;
  amountMinor: number;
  currency: string;
  renewalMode: string;
  validityDays: number | null;
  cadence: string | null;
  fulfillmentKind: string;
  creditQuantity: number | null;
}
interface Catalog {
  products: Product[];
  checkoutEnabled: boolean;
  checkoutUnavailableReason?: string | null;
}
type PlanTier = "lite" | "pro" | "scholar";
const PLAN_TIERS = ["lite", "pro", "scholar"] as const;
const title = (key: string) =>
  key.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
function price(product: Product) {
  const format = new Intl.NumberFormat(undefined, {
    style: "currency",
    currency: product.currency,
  });
  return format.format(
    product.amountMinor /
      10 ** (format.resolvedOptions().maximumFractionDigits ?? 2),
  );
}

function isAnnualPass(product: Product) {
  return product.renewalMode === "one_time" && product.validityDays === 365;
}

function formatDate(value: string | null | undefined) {
  if (!value || !Number.isFinite(Date.parse(value))) return null;
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(Date.parse(value));
}

function projectedCoverageEnd(product: Product) {
  if (!isAnnualPass(product) || !product.coverageEndsAt) return null;
  const current = Date.parse(product.coverageEndsAt);
  if (!Number.isFinite(current)) return null;
  const projected = new Date(current);
  projected.setUTCDate(projected.getUTCDate() + 365);
  return formatDate(projected.toISOString());
}

function annualPassTerms(product: Product) {
  if (!isAnnualPass(product)) {
    return product.renewalMode === "recurring"
      ? "Auto-renews"
      : product.validityDays
        ? `One payment · ${product.validityDays} days`
        : "One-time payment";
  }
  const projected = projectedCoverageEnd(product);
  return projected
    ? `One payment · 365 days. Early renewal adds 365 days to your access, through ${projected}.`
    : "One payment · 365 days. Early renewal adds 365 days to your current access.";
}

function promotionPercent(product: Product) {
  if (!product.promotion || product.promotion.regularAmountMinor <= 0) return null;
  if (typeof product.promotion.percentOff === "number") return product.promotion.percentOff;
  return Math.round((1 - product.amountMinor / product.promotion.regularAmountMinor) * 100);
}

function isNetworkFailure(error: unknown): boolean {
  return (
    error instanceof Error &&
    /failed to fetch|networkerror|load failed|network.*unavailable|unreachable/i.test(
      error.message,
    )
  );
}

function readableBillingError(error: unknown, fallback: string): string {
  if (isNetworkFailure(error)) {
    return "We couldn’t reach Edutu just now. Check your connection and try again.";
  }

  if (error instanceof Error && /internal server error|invalid or expired token|jwt/i.test(error.message)) {
    return "We couldn’t load this information right now. Please try again.";
  }
  if (error instanceof Error && error.message.trim()) return error.message;
  return fallback;
}

function isTerminalProviderRejection(error: unknown): error is BillingRequestError {
  return (
    error instanceof BillingRequestError &&
    error.status === 409 &&
    /Bachs could not create this checkout session|No payment method is enabled for this plan/i.test(
      error.message,
    )
  );
}

function PlanAvailabilityIllustration() {
  return (
    <svg aria-hidden="true" viewBox="0 0 88 72" className="mb-3 h-16 w-20 text-brand" fill="none">
      <path d="M8 57.5 22 43l10 8 17-21 10 9 19-24" stroke="currentColor" strokeOpacity=".18" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="12" y="10" width="64" height="48" rx="12" fill="currentColor" fillOpacity=".08" stroke="currentColor" strokeOpacity=".28" />
      <path d="M31 37v-4a7 7 0 0 1 14 0v4m-17 0h20v13H28V37Z" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="38" cy="43" r="1.5" fill="currentColor" />
    </svg>
  );
}

export default function PlanPicker({
  active = true,
  compact = false,
  docked = false,
}: {
  active?: boolean;
  compact?: boolean;
  docked?: boolean;
}) {
  const { isLoaded, isSignedIn, userId, getToken } = useAuth();
  const tokenGetter = useRef(getToken);
  useEffect(() => { tokenGetter.current = getToken; }, [getToken]);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showWalletLink, setShowWalletLink] = useState(false);
  const [tier, setTier] = useState<PlanTier>("pro");
  const tierButtons = useRef<Record<PlanTier, HTMLButtonElement | null>>({
    lite: null,
    pro: null,
    scholar: null,
  });
  const [selectedProductKey, setSelectedProductKey] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [checkout, setCheckout] = useState<
    (CheckoutResponse & { productKey: string }) | null
  >(null);
  const keys = useRef<Record<string, string>>({});
  const priceState = useProPricing(active);
  const owner = useRef(userId);
  owner.current = userId;
  const [offerTime, setOfferTime] = useState(Date.now);
  useEffect(() => {
    const expiry = Math.min(...(catalog?.products ?? []).flatMap(p => p.promotion?.expiresAt ? [Date.parse(p.promotion.expiresAt)] : [])
      .filter(time => Number.isFinite(time) && time > offerTime));
    if (!Number.isFinite(expiry)) return;
    const timer = window.setTimeout(() => setOfferTime(Date.now()), Math.min(2_147_000_000, Math.max(1, expiry - Date.now())));
    return () => window.clearTimeout(timer);
  }, [catalog, offerTime]);
  const load = useCallback(
    async (signal: AbortSignal) => {
      setLoading(true);
      setError(null);
      setShowWalletLink(false);
      try {
        const result = await withProductSession(
          tokenGetter.current,
          (token) => productApiRequest<Catalog>(
            "/billing/user-catalog",
            token,
            { signal },
          ),
        );
        if (!signal.aborted) setCatalog(result);
      } catch (e) {
        if (!signal.aborted) {
          setError(readableBillingError(e, "Plans are unavailable right now."));
        }
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    },
    [],
  );
  useEffect(() => {
    setCatalog(null);
    setCheckout(null);
    setBusy(null);
    keys.current = {};
    const c = new AbortController();
    if (active && isLoaded && isSignedIn) void load(c.signal);
    else setLoading(false);
    return () => c.abort();
  }, [active, isLoaded, isSignedIn, userId, load]);
  async function begin(product: Product) {
    if (
      busy ||
      checkout ||
      !catalog?.checkoutEnabled
    )
      return;
    const account = userId;
    setBusy(product.productKey);
    setError(null);
    setShowWalletLink(false);
    try {
      const token = await getToken();
      if (!token) throw new Error("Sign in to continue.");
      if (owner.current !== account) return;
      let recovered: {
        productKey?: string;
        idempotencyKey?: string;
        intentId?: string;
      } | null = null;
      try {
        const raw = localStorage.getItem(`edutu.checkout.${account}`);
        recovered = raw ? JSON.parse(raw) : null;
      } catch {
        /* storage may be unavailable */
      }
      if (
        recovered?.intentId ||
        (recovered?.productKey && recovered.productKey !== product.productKey)
      )
        throw new Error(
          "You have a pending checkout. Open your wallet to confirm or clear it before starting another.",
        );
      const recoveredKey =
        recovered?.idempotencyKey &&
        /^[a-f0-9-]{36}$/i.test(recovered.idempotencyKey)
          ? recovered.idempotencyKey
          : undefined;
      let key = (keys.current[product.productKey] ||=
        recoveredKey || crypto.randomUUID());
      try {
        localStorage.setItem(
          `edutu.checkout.${account}`,
          JSON.stringify({
            productKey: product.productKey,
            idempotencyKey: key,
          }),
        );
      } catch {
        /* keep the action key in memory */
      }
      let result: CheckoutResponse;
      try {
        result = await createCheckout(
          token,
          {
            productKey: product.productKey,
            returnSurface: "web",
            idempotencyKey: key,
          },
          "consumer",
        );
      } catch (error) {
        // A saved idempotency key can outlive its provider session (for
        // example, after a user cancels checkout and returns later). The API
        // rejects terminal intents; retry once with a fresh key so the user
        // can resume purchasing without clearing browser storage manually.
        if (
          !(error instanceof Error) ||
          !/existing checkout intent cannot be resumed/i.test(error.message)
        ) {
          throw error;
        }
        key = crypto.randomUUID();
        keys.current[product.productKey] = key;
        try {
          localStorage.setItem(
            `edutu.checkout.${account}`,
            JSON.stringify({ productKey: product.productKey, idempotencyKey: key }),
          );
        } catch {
          /* retain the fresh key in memory */
        }
        result = await createCheckout(
          token,
          {
            productKey: product.productKey,
            returnSurface: "web",
            idempotencyKey: key,
          },
          "consumer",
        );
      }
      if (owner.current !== account) return;
      // Only reconciliation metadata is retained. The single-use code stays in memory.
      try {
        localStorage.setItem(
          `edutu.checkout.${account}`,
          JSON.stringify({
            productKey: product.productKey,
            idempotencyKey: key,
            intentId: result.intentId,
            expiresAt: result.expiresAt,
          }),
        );
      } catch {
        /* reconciliation also lives in the payment shell */
      }
      setCheckout({ ...result, productKey: product.productKey });
      delete keys.current[product.productKey];
    } catch (e) {
      if (owner.current === account) {
        if (isTerminalProviderRejection(e)) {
          delete keys.current[product.productKey];
          try {
            const raw = localStorage.getItem(`edutu.checkout.${account}`);
            const stored = raw ? JSON.parse(raw) : null;
            if (
              stored?.productKey === product.productKey &&
              !stored?.intentId
            ) {
              localStorage.removeItem(`edutu.checkout.${account}`);
            }
          } catch {
            /* Leave any unreadable recovery state untouched. */
          }
        }
        setError(readableBillingError(e, "Checkout could not start."));
        setShowWalletLink(
          e instanceof Error &&
            (/pending checkout|payment and resume checkout/i.test(e.message) ||
              isNetworkFailure(e)),
        );
      }
    } finally {
      if (owner.current === account) setBusy(null);
    }
  }
  if (docked && (!isLoaded || loading)) return (
    <div role="status" className="subscription-loading">
      <Loader2 size={18} className="motion-safe:animate-spin" aria-hidden="true" />Loading plan prices…
    </div>
  );
  if (!isLoaded || loading)
    return (
      <div role="status" aria-live="polite" className="plan-picker-loading">
        <div className="plan-picker-loading-tabs" aria-hidden="true"><span /><span /><span /></div>
        <div className="plan-picker-loading-periods" aria-hidden="true">
          {[0, 1, 2].map((item) => <div key={item}><span /><span /><span /></div>)}
        </div>
        <p className="flex items-center justify-center gap-2 text-sm text-text-secondary">
          <Loader2 className="animate-spin" size={16} aria-hidden="true" /> Loading available plans…
        </p>
      </div>
    );
  const products =
    catalog?.products.filter(
      (p) =>
        p.productKey.startsWith(`${tier}_`) ||
        (tier === "pro" && p.productKey === "season_pass"),
    ) || [];
  const availableProducts = products.filter(p => {
    if (!p.promotion?.expiresAt) return true;
    const expiry = Date.parse(p.promotion.expiresAt);
    return !Number.isFinite(expiry) || expiry > offerTime;
  });
  const selectedProduct = selectedProductKey ? availableProducts.find(p => p.productKey === selectedProductKey)
    : availableProducts.find(p => p.cadence === "monthly") || availableProducts[0];
  const offerProduct = availableProducts.find(p => p.promotion);
  const offer = offerProduct?.promotion;
  const offerPercent = offerProduct ? promotionPercent(offerProduct) : null;
  const offerEnds = offer?.expiresAt ? formatDate(offer.expiresAt) : null;
  const enabled = !!catalog?.checkoutEnabled;
  // Prices and renewal terms must come only from /billing/user-catalog.
  // The general admin pricing feed may reflect different providers/currencies.
  const allowance = priceState.pricing?.[tier === "lite" ? "liteFairUse" : tier === "pro" ? "proFairUse" : "scholarFairUse"];
  const tierSummary = {
    lite: "A focused starting point for occasional applications.",
    pro: "More room for regular coaching and application preparation.",
    scholar: "Our highest allowance for intensive scholarship and career work.",
  }[tier];
  return (
    <div className="plan-picker space-y-5">
      {docked ? <div className="subscription-heading">
        <h1 className="subscription-title">Edutu {title(tier)}</h1>
        <p>{tierSummary}</p>
      </div> : <p className="plan-picker-step">Plan</p>}
      <div
        className={docked ? "subscription-tiers" : "flex gap-1 rounded-xl border border-subtle bg-surface-layer p-1"}
        role="group"
        aria-label="Choose a plan tier"
      >
        {PLAN_TIERS.map((value) => (
          <button
            key={value}
            ref={(element) => { tierButtons.current[value] = element; }}
            aria-pressed={tier === value}
            disabled={!!busy || !!checkout}
            onClick={() => { setTier(value); setSelectedProductKey(null); }}
            onKeyDown={(event) => {
              if (!(["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"] as string[]).includes(event.key)) return;
              event.preventDefault();
              const current = PLAN_TIERS.indexOf(value);
              const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : -1;
              const next = PLAN_TIERS[(current + step + PLAN_TIERS.length) % PLAN_TIERS.length];
              setTier(next);
              setSelectedProductKey(null);
              tierButtons.current[next]?.focus();
            }}
            className={docked ? "capitalize" : `min-h-11 flex-1 rounded-lg px-3 text-sm font-semibold capitalize ${tier === value ? "bg-brand text-white" : "text-text-secondary"}`}
          >
            {value}
          </button>
        ))}
      </div>
      {docked ? (
        <ul className="subscription-benefits" aria-label={`${tier} plan benefits`}>
          <li><MessageCircle />{allowance ? `${allowance.dailyChatMessages.toLocaleString()} AI Coach messages per day` : "Personal guidance from AI Coach"}</li>
          <li><Mic />{allowance ? `${allowance.dailyVoiceMinutes.toLocaleString()} voice minutes per day` : "Voice coaching"}</li>
          <li><Sparkles />{allowance ? `${allowance.dailyActionCredits.toLocaleString()} preparation credits per day` : "Opportunity fit insights"}</li>
          <li><FileText />CV and application preparation tools</li>
        </ul>
      ) : <p className="text-sm text-text-secondary">{tierSummary}</p>}
      {error && (
        <div
          role="alert"
          className={docked ? "subscription-notice" : "rounded-xl border border-red-500/20 bg-red-500/5 p-4 text-sm"}
        >
          {docked && !catalog && <h2>Plan prices couldn’t load</h2>}
          <p>{error}</p>
          {showWalletLink && (
            <Link
              to="/app/wallet"
              className="mt-3 inline-block font-semibold text-brand"
            >
              Open wallet and check pending payments
            </Link>
          )}
          {!catalog && (
            <button
              className={docked ? "subscription-retry" : "mt-3 underline"}
              onClick={() => void load(new AbortController().signal)}
            >
              {docked ? <><RefreshCw size={15} aria-hidden="true" />Reload prices</> : "Try again"}
            </button>
          )}
        </div>
      )}
      {!enabled && catalog && products.length > 0 && (
        <p role="status" className="rounded-xl border border-amber-400/20 bg-amber-400/5 p-3 text-sm text-text-secondary">
          {checkoutUnavailableMessage(catalog) || "Online purchases are not ready yet."}
        </p>
      )}
      {docked && availableProducts.length > 0 ? (
        <>
        {offer && <p className="subscription-offer">
          <strong>{offerPercent ? `${offerPercent}% off the regular annual-pass price.` : "Year-end annual-pass price."}</strong>
          This is the fixed one-time provider price; no code is required{offerEnds ? `, available through ${offerEnds}` : ""}.
        </p>}
        <SubscriptionOptions value={selectedProduct?.productKey} onChange={setSelectedProductKey}
          disabled={!!busy || !!checkout}
          options={availableProducts.map(product => {
            const monthly = products.find(p => p.cadence === "monthly" && p.currency === product.currency && p.renewalMode === product.renewalMode);
            const savings = product.cadence === "yearly" && monthly && monthly.amountMinor > 0
              ? Math.floor(100 * (1 - product.amountMinor / (12 * monthly.amountMinor))) : 0;
            return {
              id: product.productKey,
              period: product.promotion ? "One-time annual pass" : title(product.cadence || product.productKey),
              regularPrice: product.promotion ? price({ ...product, amountMinor: product.promotion.regularAmountMinor }) : undefined,
              price: price(product),
              terms: annualPassTerms(product),
              savings: !product.promotion && savings > 0 ? savings : undefined,
            };
          })}
        />
        </>
      ) : <div
        className={`plan-picker-products grid gap-3 ${compact ? "sm:grid-cols-3" : "md:grid-cols-3"}`}
      >
        {availableProducts.map((product) => (
          <article
            key={product.productKey}
            className={`flex flex-col rounded-2xl border bg-surface-layer ${compact ? "p-4" : "p-6"} ${product.cadence === "monthly" ? "border-brand shadow-soft" : "border-subtle"}`}
          >
            <h3 className="text-sm font-semibold">
              {title(product.productKey).replace(/ Pass$/, " ")}
            </h3>
            <p
              className={`my-4 font-display font-semibold tracking-tight ${compact ? "text-xl" : "text-3xl"}`}
            >
              {price(product)}
            </p>
            <p className="mb-5 text-xs leading-relaxed text-text-muted">
              {annualPassTerms(product)}
            </p>
            <ul className="mb-6 space-y-2 text-xs text-text-secondary">
              {[
                "Opportunity fit checks and next steps",
                "AI Coach and voice",
                "Copilot, plans and document tools",
              ].map((v) => (
                <li key={v} className="flex gap-2">
                  <Check size={14} className="shrink-0 text-brand" />
                  {v}
                </li>
              ))}
            </ul>
            <button
              className="mt-auto inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-brand px-3 py-3 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
              disabled={!enabled || !!busy || !!checkout}
              onClick={() => void begin(product)}
            >
              {busy === product.productKey ? (
                <>
                  <Loader2 size={16} className="animate-spin" /> Starting…
                </>
              ) : (
                "Choose plan"
              )}
            </button>
          </article>
        ))}
      </div>}
      {!availableProducts.length && (catalog || !isSignedIn) && (
        <>
          <div role="status" className={docked ? "subscription-empty" : "flex flex-col items-center rounded-2xl border border-subtle bg-surface-layer px-5 py-6 text-center"}>
            {!docked && <PlanAvailabilityIllustration />}
            <h3 className="text-sm font-semibold text-text-primary">{!isSignedIn ? "Sign in to view current plan prices" : "No prices available for this plan yet"}</h3>
            <p className="mt-1.5 max-w-sm text-xs leading-5 text-text-muted">
              {!isSignedIn ? "We'll show you the live price and renewal terms before you pay." : "We couldn't find a purchasable option for this tier. Try another plan or check again later."}
            </p>
          </div>
          {!docked && <div role="status" className="plan-picker-availability flex flex-col items-center rounded-2xl border border-white/10 bg-white/[0.035] px-5 py-4 text-center sm:flex-row sm:justify-between sm:text-left">
            <p className="text-xs leading-5 text-text-muted">
              {!isSignedIn
                ? "Sign in to check checkout availability and continue securely."
                : catalog?.checkoutEnabled
                  ? "There are no active products for this tier yet."
                  : "Checkout is not available yet."}
            </p>
            {!isSignedIn ? (
              <Link
                className="mt-3 inline-flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-xl bg-brand px-4 text-sm font-semibold text-white sm:mt-0"
                to="/auth?mode=sign-in&screen=full&redirect=%2Fupgrade"
              >
                Sign in <ArrowRight size={16} />
              </Link>
            ) : (
              <button
                className="mt-3 inline-flex min-h-10 shrink-0 items-center justify-center rounded-xl border border-subtle px-4 text-sm font-semibold text-text-secondary transition hover:bg-surface-elevated sm:mt-0"
                onClick={() => void load(new AbortController().signal)}
              >
                Check again
              </button>
            )}
          </div>}
        </>
      )}
      {!docked && <section className="plan-benefits" aria-label={`${tier} plan benefits`}>
        <div className="plan-benefits-heading">
          <h3 className="capitalize">{tier} daily allowance</h3>
          <span className="plan-benefits-tag">{tier === "lite" ? "Essential" : tier === "pro" ? "Expanded" : "Highest limits"}</span>
        </div>
        <ul>
          {(allowance ? [
            `${allowance.dailyChatMessages.toLocaleString()} AI Coach messages per day`,
            `${allowance.dailyVoiceMinutes.toLocaleString()} voice minutes per day`,
            `${allowance.dailyActionCredits.toLocaleString()} AI preparation credits per day`,
          ] : [tierSummary]).map((benefit) => <li key={benefit}><Check size={15} aria-hidden="true" /><span>{benefit}</span></li>)}
        </ul>
        <p className="plan-benefits-shared">All paid tiers include fit insights, AI Coach, Copilot, preparation plans and document tools. AI action credits are daily allowances; tools may use different amounts.</p>
      </section>}
      {checkout && (
        <div
          className="rounded-2xl border border-brand bg-brand/5 p-5"
          role="status"
        >
          <h3 className="font-semibold">Secure checkout is ready</h3>
          <p className="mt-2 text-sm text-text-secondary">
            {checkout.renewalMode === "recurring"
              ? "This plan renews automatically. Review the renewal terms before paying."
              : "This is a one-time purchase. It will not renew automatically."}{" "}
            Access is added after payment is confirmed by the server.
          </p>
          <button
            className={docked ? "upgrade-docked-button" : "mt-4 rounded-xl bg-brand px-5 py-3 text-sm font-semibold text-white"}
            onClick={() => {
              if (
                Date.parse(checkout.expiresAt) <= Date.now()
              ) {
                setCheckout(null);
                setShowWalletLink(true);
                setError(
                  "The secure link expired. Open your wallet to check this pending payment and resume checkout.",
                );
                return;
              }
              window.location.assign(checkout.checkoutUrl);
            }}
          >
            Continue to secure checkout{" "}
            <ArrowRight size={16} className="ml-2 inline" />
          </button>
          <Link to="/app/wallet" className="ml-4 text-sm text-brand">
            Check payment status
          </Link>
        </div>
      )}
      {docked && !checkout && (!error || catalog) && (
        <div className="upgrade-docked-action">
          {enabled && selectedProduct && <p>{title(tier)} · {price(selectedProduct)} · {annualPassTerms(selectedProduct)}</p>}
          {!isSignedIn ? <Link className="upgrade-docked-button" to="/auth?mode=sign-in&screen=full&redirect=%2Fupgrade">Sign in to continue <ArrowRight size={17} /></Link> : (
            <button className="upgrade-docked-button" disabled={!!busy || loading || (!!catalog && (!enabled || !selectedProduct))} onClick={() => {
              const selected = selectedProduct;
              if (enabled && selected) void begin(selected);
              else void load(new AbortController().signal);
            }}>{busy ? "Starting…" : loading ? "Loading checkout…" : enabled && selectedProduct ? "Continue to checkout" : catalog ? "Checkout unavailable" : "Try again"}<ArrowRight size={17} /></button>
          )}
        </div>
      )}
      {!docked && <p className="text-xs leading-relaxed text-text-muted">
        Browsing and searching opportunities, including archived listings, stays
        free. Paid AI usage has plan limits.
      </p>}
    </div>
  );
}
