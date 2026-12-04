import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PlanPicker from "../../features/feature-access/PlanPicker";
import { BillingRequestError } from "../../services/billing";
import { ProductApiError, ProductApiUnavailableError } from "../../services/productApi";

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  checkout: vi.fn(),
  getToken: vi.fn().mockResolvedValue("session-token"),
  pricing: null as null | {
    currency: string;
    weeklyPrice: number;
    monthlyPrice: number;
    yearlyPrice: number;
    pro: { weeklyPrice: number; monthlyPrice: number; yearlyPrice: number };
  },
}));

vi.mock("@clerk/clerk-react", () => ({
  useAuth: () => ({
    isLoaded: true,
    isSignedIn: true,
    userId: "user-1",
    getToken: mocks.getToken,
  }),
}));

vi.mock("../../services/productApi", async () => {
  const actual = await vi.importActual<
    typeof import("../../services/productApi")
  >("../../services/productApi");
  return { ...actual, productApiRequest: mocks.request };
});

vi.mock("../../services/billing", async importOriginal => ({
  ...await importOriginal<typeof import("../../services/billing")>(),
  createCheckout: mocks.checkout,
}));

vi.mock("../../lib/proPricing", () => ({
  effectivePrice: vi.fn((pricing, period, tier) => pricing[tier][`${period}Price`]),
  formatMoney: vi.fn((amount, currency) => `${currency} ${amount}`),
  useProPricing: () => ({ pricing: mocks.pricing, loading: false }),
}));

describe("PlanPicker unavailable catalog recovery", () => {
  beforeEach(() => {
    mocks.getToken = vi.fn().mockResolvedValue("session-token");
    mocks.request.mockReset();
    mocks.checkout.mockReset();
    localStorage.clear();
    mocks.pricing = null;
  });

  afterEach(() => vi.unstubAllEnvs());

  it("does not reload the catalogue when only Clerk's token getter changes", async () => {
    mocks.request.mockResolvedValue({ products: [], checkoutEnabled: true });
    const { rerender } = render(<MemoryRouter><PlanPicker /></MemoryRouter>);
    await screen.findByText("No prices available for this plan yet");
    const count = mocks.request.mock.calls.length;
    mocks.getToken = vi.fn().mockResolvedValue("fresh-token");
    rerender(<MemoryRouter><PlanPicker /></MemoryRouter>);
    await screen.findByText("No prices available for this plan yet");
    expect(mocks.request).toHaveBeenCalledTimes(count);
  });

  it("never relabels legacy admin pricing as a checkout offer when the catalog is empty", async () => {
    mocks.pricing = {
      currency: "NGN",
      weeklyPrice: 2000,
      monthlyPrice: 6500,
      yearlyPrice: 60000,
      pro: { weeklyPrice: 5, monthlyPrice: 15, yearlyPrice: 150 },
    };
    mocks.request.mockResolvedValueOnce({ products: [], checkoutEnabled: false });

    render(
      <MemoryRouter>
        <PlanPicker />
      </MemoryRouter>,
    );

    expect(await screen.findByText("No prices available for this plan yet")).toBeInTheDocument();
    expect(screen.queryByText("USD 15")).not.toBeInTheDocument();
    expect(screen.queryByText("NGN 15")).not.toBeInTheDocument();
  });

  it("explains an unreachable API and offers retry without suggesting a pending payment", async () => {
    mocks.request.mockRejectedValueOnce(
      new ProductApiUnavailableError("Failed to fetch"),
    );

    render(
      <MemoryRouter>
        <PlanPicker />
      </MemoryRouter>,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "We couldn’t reach Edutu just now. Check your connection and try again.",
    );
    expect(
      screen.queryByText("Open wallet and check pending payments"),
    ).not.toBeInTheDocument();

    mocks.request.mockResolvedValueOnce({ products: [], checkoutEnabled: false });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() =>
      expect(screen.queryByRole("alert")).not.toBeInTheDocument(),
    );
    expect(mocks.request).toHaveBeenCalledTimes(2);
  });

  it("normalizes the browser-native failed-fetch error", async () => {
    mocks.request.mockRejectedValueOnce(new TypeError("Failed to fetch"));

    render(
      <MemoryRouter>
        <PlanPicker />
      </MemoryRouter>,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "We couldn’t reach Edutu just now. Check your connection and try again.",
    );
    expect(
      screen.queryByText("Open wallet and check pending payments"),
    ).not.toBeInTheDocument();
  });
  it("refreshes a rejected catalog token once without replaying checkout", async () => {
    mocks.request
      .mockRejectedValueOnce(new ProductApiError("Invalid or expired token", 401))
      .mockResolvedValueOnce({ checkoutEnabled: true, products: [] });
    mocks.getToken
      .mockResolvedValueOnce("rejected-token")
      .mockResolvedValueOnce("fresh-token");

    render(<MemoryRouter><PlanPicker /></MemoryRouter>);

    expect(await screen.findByText("No prices available for this plan yet")).toBeVisible();
    expect(mocks.getToken).toHaveBeenNthCalledWith(1);
    expect(mocks.getToken).toHaveBeenNthCalledWith(2, { skipCache: true });
    expect(mocks.request.mock.calls.map(([, token]) => token)).toEqual([
      "rejected-token",
      "fresh-token",
    ]);
    expect(mocks.checkout).not.toHaveBeenCalled();
  });

  it("explains the fixed annual-pass price and projected early-renewal date", async () => {
    mocks.request.mockResolvedValue({ checkoutEnabled: true, products: [
      { productKey: "pro_yearly_pass", amountMinor: 15000, currency: "USD", cadence: "yearly", renewalMode: "recurring" },
      { productKey: "pro_annual_pass_2026", amountMinor: 7500, currency: "USD", cadence: "yearly", renewalMode: "one_time", validityDays: 365,
        coverageEndsAt: "2027-12-04T00:00:00.000Z",
        promotion: { regularAmountMinor: 15000, expiresAt: new Date(Date.now() + 86400000).toISOString() } },
    ] });
    render(<MemoryRouter><PlanPicker compact docked /></MemoryRouter>);
    expect(await screen.findByText(/fixed one-time provider price; no code is required/)).toBeVisible();
    expect(screen.queryByText(/coupon/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Early renewal adds 365 days to your access/)).toBeVisible();
    const pass = screen.getByRole("radio", { name: /One-time annual pass.*75/ });
    fireEvent.click(pass);
    fireEvent.click(screen.getByRole("button", { name: /Continue to checkout/ }));
    await waitFor(() => expect(mocks.checkout).toHaveBeenCalledWith("session-token", expect.objectContaining({ productKey: "pro_annual_pass_2026" }), "consumer"));
  });

  it("starts the selected product from the docked checkout action", async () => {
    vi.stubEnv("VITE_BACHS_CHECKOUT_ENABLED", "false");
    mocks.request.mockResolvedValueOnce({ checkoutEnabled: true, products: [
      { productKey: "pro_monthly_pass", amountMinor: 1500, currency: "USD", cadence: "monthly", renewalMode: "one_time", validityDays: 30 },
      { productKey: "pro_yearly_pass", amountMinor: 15000, currency: "USD", cadence: "yearly", renewalMode: "one_time", validityDays: 365 },
    ] });
    mocks.checkout.mockResolvedValueOnce({ intentId: "intent-1", checkoutUrl: "https://checkout.bachs.io/s/session-1", expiresAt: "2026-12-01T00:00:00.000Z", renewalMode: "one_time" });
    render(<MemoryRouter><PlanPicker compact docked /></MemoryRouter>);
    const yearly = await screen.findByRole("radio", { name: /yearly.*150/i });
    fireEvent.click(yearly);
    expect(yearly).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: /Continue to checkout/i }));
    await waitFor(() => expect(mocks.checkout).toHaveBeenCalledWith("session-token", expect.objectContaining({ productKey: "pro_yearly_pass" }), "consumer"));
    expect(await screen.findByRole("button", { name: /Continue to secure checkout/i })).toBeInTheDocument();
  });

  it("does not offer a repeated availability action when the server disables checkout", async () => {
    mocks.request.mockResolvedValueOnce({ checkoutEnabled: false, products: [] });
    render(<MemoryRouter><PlanPicker compact docked /></MemoryRouter>);
    const action = await screen.findByRole("button", { name: "Checkout unavailable" });
    expect(action).toBeDisabled();
    fireEvent.click(action);
    expect(mocks.request).toHaveBeenCalledTimes(1);
    expect(mocks.checkout).not.toHaveBeenCalled();
  });

  it("shows the server's payment-confirmation blocker beside available plans", async () => {
    mocks.request.mockResolvedValueOnce({
      checkoutEnabled: false,
      checkoutUnavailableReason: "Bachs checkout and signed payment confirmation are not ready yet",
      products: [
        { productKey: "pro_monthly_pass", amountMinor: 1500, currency: "USD", cadence: "monthly", renewalMode: "one_time", validityDays: 30 },
      ],
    });
    render(<MemoryRouter><PlanPicker /></MemoryRouter>);
    expect(await screen.findByText(
      "Bachs checkout and signed payment confirmation are not ready yet. You can still view plans, but purchases are unavailable.",
    )).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Choose plan" })).toBeDisabled();
    expect(mocks.checkout).not.toHaveBeenCalled();
  });

  it("links to the wallet when a secure checkout link expires", async () => {
    mocks.request.mockResolvedValueOnce({
      checkoutEnabled: true,
      products: [
        { productKey: "pro_monthly_pass", amountMinor: 1500, currency: "USD", cadence: "monthly", renewalMode: "one_time", validityDays: 30 },
      ],
    });
    mocks.checkout.mockResolvedValueOnce({
      intentId: "11111111-1111-4111-8111-111111111111",
      checkoutUrl: "https://checkout.bachs.io/s/session-1",
      expiresAt: new Date(Date.now() - 60_000).toISOString(),
      renewalMode: "one_time",
    });
    render(<MemoryRouter><PlanPicker compact docked /></MemoryRouter>);

    fireEvent.click(await screen.findByRole("button", { name: /continue to checkout/i }));
    fireEvent.click(await screen.findByRole("button", { name: /continue to secure checkout/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The secure link expired. Open your wallet to check this pending payment and resume checkout.",
    );
    expect(screen.getByRole("link", { name: "Open wallet and check pending payments" }))
      .toHaveAttribute("href", "/app/wallet");
  });

  it("reuses the same idempotency key after a checkout network failure", async () => {
    mocks.request.mockResolvedValueOnce({
      checkoutEnabled: true,
      products: [
        { productKey: "pro_monthly_pass", amountMinor: 1500, currency: "USD", cadence: "monthly", renewalMode: "one_time", validityDays: 30 },
      ],
    });
    mocks.checkout
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce({
        intentId: "11111111-1111-4111-8111-111111111111",
        checkoutUrl: "https://checkout.bachs.io/s/session-1",
        expiresAt: "2026-12-01T00:00:00.000Z",
        renewalMode: "one_time",
      });
    render(<MemoryRouter><PlanPicker compact docked /></MemoryRouter>);

    fireEvent.click(await screen.findByRole("button", { name: /continue to checkout/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "We couldn’t reach Edutu just now. Check your connection and try again.",
    );
    expect(screen.getByRole("link", { name: "Open wallet and check pending payments" }))
      .toHaveAttribute("href", "/app/wallet");
    const firstKey = mocks.checkout.mock.calls[0][1].idempotencyKey;

    fireEvent.click(screen.getByRole("button", { name: /continue to checkout/i }));
    await screen.findByRole("button", { name: /continue to secure checkout/i });

    expect(mocks.checkout).toHaveBeenCalledTimes(2);
    expect(mocks.checkout.mock.calls[1][1].idempotencyKey).toBe(firstKey);
  });

  it("retries once with a fresh key when the saved checkout intent is terminal", async () => {
    mocks.request.mockResolvedValueOnce({
      checkoutEnabled: true,
      products: [
        { productKey: "pro_monthly_pass", amountMinor: 1500, currency: "USD", cadence: "monthly", renewalMode: "one_time", validityDays: 30 },
      ],
    });
    localStorage.setItem(
      "edutu.checkout.user-1",
      JSON.stringify({
        productKey: "pro_monthly_pass",
        idempotencyKey: "11111111-1111-4111-8111-111111111111",
      }),
    );
    mocks.checkout
      .mockRejectedValueOnce(new Error("The existing checkout intent cannot be resumed."))
      .mockResolvedValueOnce({
        intentId: "22222222-2222-4222-8222-222222222222",
        checkoutUrl: "https://checkout.bachs.io/s/session-2",
        expiresAt: "2026-12-01T00:00:00.000Z",
        renewalMode: "one_time",
      });

    render(<MemoryRouter><PlanPicker compact docked /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: /continue to checkout/i }));

    expect(await screen.findByRole("button", { name: /continue to secure checkout/i }))
      .toBeInTheDocument();
    expect(mocks.checkout).toHaveBeenCalledTimes(2);
    expect(mocks.checkout.mock.calls[0][1].idempotencyKey)
      .toBe("11111111-1111-4111-8111-111111111111");
    expect(mocks.checkout.mock.calls[1][1].idempotencyKey)
      .not.toBe(mocks.checkout.mock.calls[0][1].idempotencyKey);
  });

  it("shows Bachs setup failures and clears only the terminal checkout attempt", async () => {
    mocks.request.mockResolvedValueOnce({
      checkoutEnabled: true,
      products: [
        { productKey: "pro_monthly_pass", amountMinor: 1500, currency: "USD", cadence: "monthly", renewalMode: "one_time", validityDays: 30 },
      ],
    });
    mocks.checkout.mockRejectedValue(
      new BillingRequestError(
        409,
        "billing_request_failed",
        "No payment method is enabled for this plan yet. Please contact support.",
      ),
    );
    render(<MemoryRouter><PlanPicker compact docked /></MemoryRouter>);

    fireEvent.click(await screen.findByRole("button", { name: /continue to checkout/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "No payment method is enabled for this plan yet. Please contact support.",
    );
    expect(localStorage.getItem("edutu.checkout.user-1")).toBeNull();
    const failedAttemptKey = mocks.checkout.mock.calls[0][1].idempotencyKey;

    fireEvent.click(screen.getByRole("button", { name: /continue to checkout/i }));
    await waitFor(() => expect(mocks.checkout).toHaveBeenCalledTimes(2));
    expect(mocks.checkout.mock.calls[1][1].idempotencyKey).not.toBe(failedAttemptKey);
  });

});
