import "./wallet.css";
import { useSearchParams, Link } from "react-router-dom";
import AccessSummary from "../feature-access/AccessSummary";
import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { errorMessage, useProductSession } from "../workspace/shared";
import {
  createCheckout,
  validateBachsPortalUrl,
  type BillingStatus,
} from "../../services/billing";
import { usePaywall } from "../../hooks/usePaywall";
interface Product {
  productKey: string;
  amountMinor: number;
  currency: string;
  creditQuantity: number | null;
  renewalMode: string;
  cadence: string | null;
  validityDays: number | null;
  fulfillmentKind: string;
}
interface Pending {
  productKey: string;
  idempotencyKey: string;
  intentId?: string;
  checkoutUrl?: string;
  expiresAt?: string;
}
interface Intent {
  intentId: string;
  productKey: string;
  status: string;
  fulfilled: boolean;
  expiresAt: string | null;
}
const INTENT_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const label = (key: string) =>
  key.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
const planLabel = (key: string) => label(key).replace(/ Pass$/, "");
const cadenceLabel = (cadence: string | null) =>
  cadence === "weekly"
    ? "week"
    : cadence === "monthly"
      ? "month"
      : cadence === "yearly"
        ? "year"
        : null;
const friendlyStatus = (value: string) =>
  value.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
export function displayPrice(amountMinor: number, currency: string) {
  const digits =
    new Intl.NumberFormat("en", {
      style: "currency",
      currency,
    }).resolvedOptions().maximumFractionDigits ?? 2;
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency,
  }).format(amountMinor / 10 ** digits);
}
export default function WalletPage() {
  const { request, token, userId } = useProductSession();
  const [searchParams, setSearchParams] = useSearchParams();
  const { refreshBilling } = usePaywall();
  const [status, setStatus] = useState<BillingStatus | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [enabled, setEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [catalogFailed, setCatalogFailed] = useState(false);
  const refreshVersion = useRef(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [intent, setIntent] = useState<Intent | null>(null);
  const [returnedIntentId, setReturnedIntentId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const storageKey = `edutu.checkout.${userId}`;
  const persist = useCallback(
    (next: Pending | null) => {
      setPending(next);
      try {
        if (next)
          localStorage.setItem(
            storageKey,
            JSON.stringify({
              productKey: next.productKey,
              idempotencyKey: next.idempotencyKey,
              intentId: next.intentId,
              expiresAt: next.expiresAt,
            }),
          );
        else localStorage.removeItem(storageKey);
      } catch {
        /* storage can be disabled */
      }
    },
    [storageKey],
  );
  const refresh = useCallback(async () => {
    const version = ++refreshVersion.current;
    setRefreshing(true);
    setError(null);
    try {
      const [statusResult, catalogResult] = await Promise.allSettled([
        request<BillingStatus>("/billing/status"),
        request<{
          products: Product[];
          checkoutEnabled: boolean;
        }>("/billing/user-catalog"),
      ]);
      if (version !== refreshVersion.current) return;
      setCatalogFailed(catalogResult.status === "rejected");
      if (statusResult.status === "fulfilled") {
        setStatus(statusResult.value);
      } else {
        setStatus(null);
      }
      if (catalogResult.status === "fulfilled") {
        setProducts(catalogResult.value.products);
        setEnabled(catalogResult.value.checkoutEnabled);
      } else {
        setProducts([]);
        setEnabled(false);
      }
      window.dispatchEvent(new Event("edutu:ai-complete"));
      void refreshBilling();
    } catch (e) {
      if (version === refreshVersion.current) setError(errorMessage(e));
    } finally {
      if (version === refreshVersion.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [request, refreshBilling]);
  const verify = useCallback(
    async (intentId: string) => {
      if (!INTENT_ID.test(intentId)) return;
      try {
        const value = await request<Intent>(`/billing/intents/${intentId}`);
        if (value.intentId !== intentId) return;
        setIntent(value);
        setPending(
          (current) =>
            current ?? {
              productKey: value.productKey,
              idempotencyKey: "",
              intentId: value.intentId,
              expiresAt: value.expiresAt ?? undefined,
            },
        );
        if (value.fulfilled) {
          setReturnedIntentId(null);
          persist(null);
          setNotice("Payment confirmed and access applied.");
          await refresh();
        } else if (
          ["failed", "cancelled", "canceled", "expired"].includes(value.status)
        ) {
          setReturnedIntentId(null);
          // A terminal provider result can no longer be resumed. Keeping it in
          // local storage makes PlanPicker reject every later checkout, so
          // clear only this local recovery reminder after server verification.
          persist(null);
          setNotice(
            `Bachs reports this checkout as ${friendlyStatus(value.status)}. No access or credits were applied.`,
          );
        } else {
          setNotice(
            "Payment is still processing. Don’t pay again; Edutu will apply access after Bachs confirms it.",
          );
        }
      } catch (e) {
        setError(errorMessage(e));
      }
    },
    [request, persist, refresh],
  );
  useEffect(() => {
    setStatus(null);
    setProducts([]);
    setPending(null);
    setIntent(null);
    setLoading(true);
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const p = JSON.parse(raw) as Pending;
        if (
          typeof p.productKey === "string" &&
          typeof p.idempotencyKey === "string"
        ) {
          setPending(p);
          if (typeof p.intentId === "string") void verify(p.intentId);
        }
      }
    } catch {
      /* Ignore malformed client recovery metadata */
    }
    void refresh();
    return () => {
      ++refreshVersion.current;
    };
  }, [userId, storageKey, verify, refresh]);
  useEffect(() => {
    if (!pending?.intentId) return;
    let checks = 0;
    const timer = setInterval(() => {
      if (++checks > 12) {
        clearInterval(timer);
        return;
      }
      if (document.visibilityState === "visible")
        void verify(pending.intentId!);
    }, 5000);
    const focus = () => {
      void verify(pending.intentId!);
    };
    window.addEventListener("focus", focus);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", focus);
    };
  }, [pending, verify]);
  useEffect(() => {
    const intentId = searchParams.get("intentId");
    const returnState = searchParams.get("checkout");
    if (loading) return;
    if (!intentId && !returnState) return;
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete("checkout");
    nextParams.delete("intentId");
    setSearchParams(nextParams, { replace: true });
    if (!intentId || !INTENT_ID.test(intentId)) {
      setNotice(
        "We could not verify that checkout reference. Refresh your wallet to check your purchases.",
      );
      return;
    }
    setNotice(
      returnState === "cancelled"
        ? "Checkout was closed. No access or credits are applied until Bachs confirms payment."
        : "Checking your payment with Edutu. Access is applied only after Bachs confirms it.",
    );
    setReturnedIntentId(intentId);
    void verify(intentId);
  }, [loading, searchParams, setSearchParams, verify]);
  const returnIntentId = pending?.intentId ? null : returnedIntentId;
  useEffect(() => {
    if (!returnIntentId) return;
    let checks = 0;
    const timer = window.setInterval(() => {
      if (++checks > 12) {
        window.clearInterval(timer);
        return;
      }
      if (document.visibilityState === "visible") void verify(returnIntentId);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [returnIntentId, verify]);
  const manage = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await request<{ url: string }>("/billing/portal-session", {
        method: "POST",
      });
      window.location.assign(validateBachsPortalUrl(result.url));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const buy = async (product: Product) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    let action = pending;
    if (action && action.productKey !== product.productKey) {
      setError(
        "Resolve or clear your pending checkout before starting another.",
      );
      setBusy(false);
      return;
    }
    if (!action) {
      action = {
        productKey: product.productKey,
        idempotencyKey: crypto.randomUUID(),
      };
      persist(action);
    }
    try {
      const result = await createCheckout(
        await token(),
        {
          productKey: action.productKey,
          idempotencyKey: action.idempotencyKey,
          returnSurface: "web",
        },
        "consumer",
      );
      const next = {
        ...action,
        intentId: result.intentId,
        expiresAt: result.expiresAt,
      };
      persist(next);
      window.location.assign(result.checkoutUrl);
    } catch (e) {
      setError(
        `${errorMessage(e)} Retry this purchase to reuse the same checkout request.`,
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="wallet-page mx-auto w-full max-w-3xl px-4 pb-8 pt-5 text-text-primary sm:px-6 lg:px-8">
      <h1 className="mb-6 hidden text-2xl font-medium lg:block">
        Wallet &amp; payments
      </h1>
      <section aria-labelledby="wallet-overview">
        <header className="wallet-heading">
          <h2 id="wallet-overview">Balance and plan</h2>
          <button
            className="wallet-link"
            type="button"
            disabled={busy || refreshing}
            onClick={() => void refresh()}
          >
            <RefreshCw size={15} aria-hidden="true" />{" "}
            {refreshing ? "Refreshing…" : "Refresh"}
          </button>
        </header>
        {error && (
          <p className="wallet-message text-danger" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="wallet-message" role="status">
            {notice}
          </p>
        )}
        {loading ? (
          <p role="status">Loading wallet…</p>
        ) : status ? (
          <>
            <dl className="wallet-balances">
              <div>
                <dt>Available credits</dt>
                <dd>{status.credits.toLocaleString()}</dd>
              </div>
              <div>
                <dt>Current plan</dt>
                <dd>
                  {label(status.planTier === "none" ? "free" : status.planTier)}{" "}
                  plan
                </dd>
              </div>
            </dl>
            <div className="wallet-links">
              <Link className="wallet-link" to="/app/coach">
                Open AI Coach
              </Link>
              <Link className="wallet-link" to="/upgrade">
                {status.planTier === "none" ? "Explore plans" : "Compare plans"}
              </Link>
              {status.planTier !== "none" && (
                <button
                  className="wallet-link"
                  type="button"
                  disabled={busy || !enabled}
                  onClick={() => void manage()}
                >
                  Manage web billing
                </button>
              )}
            </div>
            {status.planTier !== "none" && (
              <p className="wallet-meta">
                {status.subscriptionStatus && (
                  <span>{friendlyStatus(status.subscriptionStatus)}</span>
                )}
                {status.proExpiresAt &&
                  Number.isFinite(Date.parse(status.proExpiresAt)) && (
                    <span>
                      Access through{" "}
                      {new Date(status.proExpiresAt).toLocaleDateString(
                        undefined,
                        { dateStyle: "medium" },
                      )}
                      .
                    </span>
                  )}
              </p>
            )}
            <details className="wallet-details">
              <summary>Plan details and allowances</summary>
              {status.entitlements.length > 0 && (
                <p>Includes {status.entitlements.map(label).join(", ")}.</p>
              )}
              <p>Daily allowances are separate from purchased credits.</p>
              <AccessSummary action="cvAi" showWalletLink={false} />
              <p>
                Manage app store renewals in{" "}
                <a
                  href="https://apps.apple.com/account/subscriptions"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Apple Subscriptions
                </a>{" "}
                or{" "}
                <a
                  href="https://play.google.com/store/account/subscriptions"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Google Play
                </a>
                .
              </p>
            </details>
          </>
        ) : (
          <p className="wallet-message" role="status">
            Your balance and plan couldn’t load. Refresh to try again.
          </p>
        )}
      </section>
      {pending && (
        <section aria-labelledby="wallet-pending">
          <h2 id="wallet-pending">
            {pending.intentId ? "Payment status" : "Saved checkout"}
          </h2>
          <p>{planLabel(pending.productKey)}</p>
          <p className="wallet-muted" role="status">
            {intent
              ? `Provider status: ${friendlyStatus(intent.status)}`
              : pending.intentId
                ? "Waiting for payment confirmation."
                : "Resume this checkout below to finish your purchase."}
          </p>
          <div className="wallet-links">
            {pending.intentId && (
              <button
                className="wallet-link"
                type="button"
                disabled={busy}
                onClick={() => void verify(pending.intentId!)}
              >
                Check payment status
              </button>
            )}
            <button
              className="wallet-link"
              type="button"
              disabled={busy}
              onClick={() => {
                if (
                  window.confirm(
                    "Clear the local checkout reminder? This does not cancel a payment or provider checkout.",
                  )
                ) {
                  persist(null);
                  setIntent(null);
                }
              }}
            >
              Clear reminder
            </button>
          </div>
        </section>
      )}
      {!loading && (
        <>
          <section aria-labelledby="wallet-history">
            <h2 id="wallet-history">Recent payments</h2>
            {!status ? (
              <p className="wallet-muted">Payment history is unavailable.</p>
            ) : !status.transactions.length ? (
              <p className="wallet-muted">No payments yet.</p>
            ) : (
              <ul className="wallet-list">
                {status.transactions.map((tx) => (
                  <li key={tx.id}>
                    <div className="wallet-line">
                      <span>{tx.description || label(tx.type)}</span>
                      <span className="tabular-nums">
                        {new Intl.NumberFormat(undefined, {
                          style: "currency",
                          currency: tx.currency,
                        }).format(tx.amount)}
                      </span>
                    </div>
                    <p className="wallet-muted">
                      {[
                        friendlyStatus(tx.provider),
                        friendlyStatus(tx.status),
                        tx.createdAt &&
                          new Date(tx.createdAt).toLocaleDateString(),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section aria-labelledby="wallet-plans">
            <h2 id="wallet-plans">Plans and passes</h2>
            {catalogFailed ? (
              <p className="wallet-muted" role="status">
                Purchase options couldn’t load. Refresh to try again.
              </p>
            ) : (
              <>
                {!enabled && (
                  <p className="wallet-message" role="status">
                    Online purchases are currently unavailable.
                  </p>
                )}
                {enabled && !products.length && <p className="wallet-muted">No purchase options available.</p>}
                {products.length > 0 && (
                  <ul className="wallet-list">
                    {products.map((product) => (
                      <li key={product.productKey}>
                        <div className="wallet-line">
                          <h3>{planLabel(product.productKey)}</h3>
                          <span className="tabular-nums">
                            {displayPrice(
                              product.amountMinor,
                              product.currency,
                            )}
                            {product.renewalMode === "recurring" &&
                              cadenceLabel(product.cadence) &&
                              ` / ${cadenceLabel(product.cadence)}`}
                          </span>
                        </div>
                        <p className="wallet-muted">
                          {product.creditQuantity
                            ? `${product.creditQuantity.toLocaleString()} credits after payment confirmation`
                            : product.validityDays
                              ? `${product.validityDays} days of access`
                              : product.cadence
                                ? `${friendlyStatus(product.cadence)} access`
                                : "See checkout for access details."}
                        </p>
                        <p className="wallet-muted">
                          {product.renewalMode === "recurring"
                            ? `Renews ${product.cadence || "automatically"}. Manage or cancel through the billing provider.`
                            : "One-time payment. No automatic renewal."}
                        </p>
                        <button
                          className="wallet-purchase"
                          type="button"
                          disabled={busy || !enabled}
                          onClick={() => void buy(product)}
                        >
                          {pending?.productKey === product.productKey
                            ? "Resume checkout"
                            : product.fulfillmentKind === "credits"
                              ? "Buy credits"
                              : "Choose plan"}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </section>
        </>
      )}
    </main>
  );
}
