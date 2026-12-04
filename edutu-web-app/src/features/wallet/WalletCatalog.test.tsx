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
