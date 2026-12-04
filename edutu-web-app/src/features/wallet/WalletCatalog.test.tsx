import "../../i18n";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import WalletCatalog from "./WalletCatalog";
import type { Product } from "./WalletPage";

const weekly = { productKey: "lite_weekly", currency: "USD", amountMinor: 399, renewalMode: "recurring", cadence: "weekly", fulfillmentKind: "subscription", validityDays: null, creditQuantity: null };
const credits = { ...weekly, productKey: "credits_50", amountMinor: 800, renewalMode: "one_time", fulfillmentKind: "credits", creditQuantity: 50 };
const products: Product[] = [weekly, { ...weekly, productKey: "pro_weekly", amountMinor: 500 }, credits];

it("compares prices within a billing period and sends only the selected product to checkout", () => {
  const buy = vi.fn();
  render(<WalletCatalog products={products} enabled busy={false} buy={buy} />);
  expect(screen.getAllByRole("radio")).toHaveLength(2);
  fireEvent.click(screen.getByRole("radio", { name: /Pro Weekly/ }));
  expect(screen.getByText(/Renews weekly/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Continue to checkout" }));
  expect(buy).toHaveBeenCalledWith(products[1]);
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "credits" } });
  expect(screen.getByRole("radio", { name: /50 credits/ })).toBeChecked();
  expect(screen.getByText("One-time payment. No automatic renewal.")).toBeVisible();
  expect(buy).toHaveBeenCalledTimes(1);
});

it("restores a pending product and blocks a different purchase until it is resolved", () => {
  render(<WalletCatalog products={products} enabled pendingKey="credits_50" busy={false} buy={vi.fn()} />);
  expect(screen.getByRole("button", { name: "Resume checkout" })).toBeEnabled();
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "recurring:weekly" } });
  expect(screen.getByRole("button", { name: "Continue to checkout" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Return to pending checkout" }));
  expect(screen.getByRole("radio", { name: /50 credits/ })).toBeChecked();
});

it("shows an annual pass as a fixed one-time price with contiguous renewal terms", () => {
  const annualPass: Product = {
    productKey: "pro_annual_pass_2026",
    amountMinor: 7500,
    currency: "USD",
    renewalMode: "one_time",
    cadence: "yearly",
    fulfillmentKind: "subscription",
    validityDays: 365,
    creditQuantity: null,
    coverageEndsAt: "2027-12-04T00:00:00.000Z",
    promotion: { regularAmountMinor: 15000 },
  };
  render(<WalletCatalog products={[annualPass]} enabled busy={false} buy={vi.fn()} />);

  expect(screen.getByLabelText(/Regular price/)).toBeVisible();
  expect(screen.getByText(/One payment · 365 days\. Early renewal adds 365 days/)).toBeVisible();
  expect(screen.queryByText(/coupon/i)).not.toBeInTheDocument();
});
