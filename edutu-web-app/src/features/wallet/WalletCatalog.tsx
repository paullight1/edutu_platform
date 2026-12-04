import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { Product } from "./WalletPage";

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
function groupOf(product: Product) {
  if (product.renewalMode === "recurring") return `recurring:${product.cadence || ""}`;
  return product.fulfillmentKind === "credits" ? "credits" : "passes";
}

function isAnnualPass(product: Product) {
  return product.renewalMode === "one_time" && product.validityDays === 365;
}

function projectedCoverageEnd(product: Product) {
  if (!isAnnualPass(product) || !product.coverageEndsAt) return null;
  const current = Date.parse(product.coverageEndsAt);
  if (!Number.isFinite(current)) return null;
  const projected = new Date(current);
  projected.setUTCDate(projected.getUTCDate() + 365);
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" }).format(projected);
}

interface Props {
  products: Product[];
  enabled: boolean;
  busy: boolean;
  pendingKey?: string;
  buy: (product: Product) => void;
}

export default function WalletCatalog({ products, enabled, busy, pendingKey, buy }: Props) {
  const { t } = useTranslation();
  const [choice, setChoice] = useState<string>();
  const selected = products.find(product => product.productKey === choice)
    ?? products.find(product => product.productKey === pendingKey)
    ?? products[0];
  if (!selected) return null;
  const group = groupOf(selected);
  const groups = [...new Set(products.map(groupOf))];
  const recurring = selected.renewalMode === "recurring";
  const cadenceName = (value: string) => t(`walletCatalog.${value}`, { defaultValue: value });
  const groupLabel = (key: string) => key.startsWith("recurring:")
    ? cadenceName(key.slice(10) || "subscriptions")
    : cadenceName(key);
  const otherPending = Boolean(pendingKey && selected.productKey !== pendingKey);
  const title = (product: Product) => (product.promotion ? product.productKey.replace(/_2026$/, "") : product.productKey.replace(/_pass$/, "")).replace(/_/g, " ").replace(/\b\w/g, c => c.toUpperCase());
  const projected = projectedCoverageEnd(selected);
  return (
    <div className="wallet-catalog">
      {groups.length > 1 && (
        <label className="wallet-catalog-filter">
          {t("walletCatalog.options")}
          <select value={group} onChange={event => {
            const first = products.find(product => groupOf(product) === event.target.value);
            if (first) setChoice(first.productKey);
          }}>
            {groups.map(key => <option key={key} value={key}>{groupLabel(key)}</option>)}
          </select>
        </label>
      )}
      <fieldset className="wallet-options">
        <legend className="sr-only">{t("walletCatalog.choose")}</legend>
        {products.filter(product => groupOf(product) === group).map(product => (
          <label key={product.productKey} className="wallet-option">
            <input type="radio" name="wallet-product" checked={selected.productKey === product.productKey}
              onChange={() => setChoice(product.productKey)} />
            <span className="min-w-0">
              <span className="block font-medium">{title(product)}</span>
              {product.creditQuantity ? <small>{t("walletCatalog.creditsAmount", { count: product.creditQuantity })}</small>
                : product.validityDays ? <small>{t("walletCatalog.duration", { count: product.validityDays })}</small> : null}
            </span>
            <span className="wallet-price">
              {product.promotion && <small className="block text-text-secondary"><s aria-label={`Regular price ${displayPrice(product.promotion.regularAmountMinor, product.currency)}`}>{displayPrice(product.promotion.regularAmountMinor, product.currency)}</s> regular price</small>}
              {displayPrice(product.amountMinor, product.currency)}
            </span>
          </label>
        ))}
      </fieldset>
      <p className="wallet-terms" id="wallet-purchase-terms">
        {isAnnualPass(selected)
          ? projected
            ? `One payment · 365 days. Early renewal adds 365 days to your access, through ${projected}.`
            : "One payment · 365 days. Early renewal adds 365 days to your current access."
          : recurring && selected.cadence
          ? t("walletCatalog.recurs", { cadence: groupLabel(group).toLocaleLowerCase() })
          : t(recurring ? "walletCatalog.automatic" : "walletCatalog.once")}
      </p>
      <button className="wallet-purchase" type="button" disabled={busy || !enabled || otherPending}
        aria-describedby="wallet-purchase-terms"
        onClick={() => buy(selected)}>
        {t(selected.productKey === pendingKey ? "walletCatalog.resume" : "walletCatalog.checkout")}
      </button>
      {otherPending && <button className="wallet-link ms-3" type="button" onClick={() => setChoice(pendingKey)} disabled={!products.some(product => product.productKey === pendingKey)}>
        {t("walletCatalog.pending")}
      </button>}
    </div>
  );
}
