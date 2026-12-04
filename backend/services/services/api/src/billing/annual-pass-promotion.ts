import type { BillingCheckoutProduct } from "./types/billing-checkout.types";

const annualPassKeys = new Set([
  "lite_annual_pass_2026",
  "pro_annual_pass_2026",
  "scholar_annual_pass_2026",
]);
export const isCampaignPass = (key: string) => annualPassKeys.has(key);
const expiresAt = "2026-12-28T23:00:00.000Z"; // Midnight December 29 in Lagos.

export function annualPassPromotion(
  product: BillingCheckoutProduct,
  enabled: boolean | undefined,
  now: Date,
) {
  const regular = product.regularAmountMinor;
  if (
    !enabled ||
    !isCampaignPass(product.productKey) ||
    now.getTime() >= Date.parse(expiresAt) ||
    product.fulfillmentKind !== "pro" ||
    product.renewalMode !== "one_time" ||
    product.cadence !== "yearly" ||
    product.validityDays !== 365 ||
    regular == null ||
    !Number.isSafeInteger(regular) ||
    regular < 2 ||
    product.expectedAmountMinor !== Math.round(regular / 2)
  )
    return null;
  return {
    code: "YEAR50",
    percentOff: 50,
    expiresAt,
    regularAmountMinor: regular,
    amountMinor: product.expectedAmountMinor,
  };
}
