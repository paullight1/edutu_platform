import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { PaidToolGate } from "./PaidToolGate";

const state = vi.hoisted(() => ({
  billing: null as null | { isPro: boolean; planTier: string },
  refreshBilling: vi.fn(),
  openPaywall: vi.fn(),
}));
vi.mock("@clerk/clerk-react", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true }),
}));
vi.mock("../../hooks/usePaywall", () => ({ usePaywall: () => state }));
vi.mock("./useModuleAccess", () => ({
  useModuleAccess: () => ({ loading: false, access: "pro" }),
}));

function renderGate(close = vi.fn()) {
  render(
    <MemoryRouter>
      <PaidToolGate feature="AI Coach" moduleKey="chat" onClose={close}>
        <textarea aria-label="Message" />
      </PaidToolGate>
    </MemoryRouter>,
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  state.billing = null;
});
it("focuses Explore and offers plans to verified free members", () => {
  state.billing = { isPro: false, planTier: "none" };
  renderGate();
  const explore = screen.getByRole("link", { name: "Explore opportunities" });
  expect(explore).toHaveFocus();
  expect(explore).toHaveAttribute("href", "/app/opportunities");
  expect(screen.getByRole("link", { name: "View plans" })).toHaveAttribute(
    "href",
    "/upgrade",
  );
  expect(screen.queryByRole("textbox")).toBeNull();
});
it("focuses Retry and lets a member close the failed access check", () => {
  const close = vi.fn();
  renderGate(close);
  expect(screen.getByRole("heading", { name: "We couldn’t verify your plan" })).toBeVisible();
  const retry = screen.getByRole("button", { name: "Retry access" });
  expect(retry).toHaveFocus();
  fireEvent.click(retry);
  expect(state.refreshBilling).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(close).toHaveBeenCalledOnce();
  expect(screen.queryByRole("link", { name: "View plans" })).toBeNull();
});
it("mounts the composer for a paid member", () => {
  state.billing = { isPro: true, planTier: "pro" };
  renderGate();
  const message = screen.getByRole("textbox", { name: "Message" });
  message.focus();
  expect(message).toHaveFocus();
});
