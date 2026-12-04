import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import MyPlanDetailPage from "./MyPlanDetailPage";
import type { OpportunityJourneyView } from "../services/opportunityJourneys";

const mocks = vi.hoisted(() => ({
  getToken: vi.fn().mockResolvedValue("session-token"),
  getJourney: vi.fn(),
  updateTask: vi.fn(),
  markOpened: vi.fn(),
  confirm: vi.fn(),
  outcome: vi.fn(),
  trackEvent: vi.fn(),
}));

vi.mock("@clerk/clerk-react", () => ({
  useAuth: () => ({ getToken: mocks.getToken }),
}));

vi.mock("../hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "learner-1" } }),
}));

vi.mock("../hooks/useAnalytics", () => ({
  useAnalytics: () => ({ trackEvent: mocks.trackEvent }),
}));

vi.mock("react-i18next", () => {
  const t = (key: string, options?: { defaultValue?: string; [key: string]: unknown }) =>
    options?.defaultValue ?? key;
  return { useTranslation: () => ({ t }) };
});

vi.mock("../services/opportunityJourneys", async importOriginal => ({
  ...await importOriginal<typeof import("../services/opportunityJourneys")>(),
  getOpportunityJourney: mocks.getJourney,
  updateJourneyTask: mocks.updateTask,
  markApplicationOpened: mocks.markOpened,
  confirmApplication: mocks.confirm,
  recordJourneyOutcome: mocks.outcome,
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function journey(id: string, title: string, version = 1): OpportunityJourneyView {
  return {
    journey: {
      id,
      opportunityId: `opportunity-${id}`,
      state: "preparing",
      priority: "primary",
      version,
      eligibilityStatus: "eligible",
    },
    opportunity: {
      title,
      organization: "Edutu partner",
      deadline: "2099-12-31T00:00:00.000Z",
      image: "",
      category: "Scholarship",
    },
    tasks: [{ id: `task-${id}`, title: `Prepare ${title}`, status: "pending", required: true }],
    nextAction: { key: "continue_task", label: "Continue preparation", taskId: `task-${id}`, dueAt: null },
    progress: { completedRequired: 0, totalRequired: 1, percent: 0 },
  };
}

function RouteHarness() {
  const navigate = useNavigate();
  return (
    <>
      <button type="button" onClick={() => navigate("/app/my-plan/plan-b")}>Switch to plan B</button>
      <Routes>
        <Route path="/app/my-plan/:id" element={<MyPlanDetailPage />} />
      </Routes>
    </>
  );
}

function renderRoute() {
  return render(
    <MemoryRouter initialEntries={["/app/my-plan/plan-a"]}>
      <RouteHarness />
    </MemoryRouter>,
  );
}

describe("MyPlanDetailPage route and account isolation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getToken.mockResolvedValue("session-token");
  });

  it("ignores a late plan read after navigation", async () => {
    const first = deferred<OpportunityJourneyView>();
    const second = deferred<OpportunityJourneyView>();
    mocks.getJourney.mockImplementation((id: string) => id === "plan-a" ? first.promise : second.promise);

    renderRoute();
    await waitFor(() => expect(mocks.getJourney).toHaveBeenCalledWith("plan-a", "session-token", expect.any(Object)));
    fireEvent.click(screen.getByRole("button", { name: "Switch to plan B" }));
    await waitFor(() => expect(mocks.getJourney).toHaveBeenCalledWith("plan-b", "session-token", expect.any(Object)));

    second.resolve(journey("plan-b", "Plan B"));
    expect(await screen.findByRole("heading", { level: 1, name: "Plan B" })).toBeVisible();
    first.resolve(journey("plan-a", "Plan A"));

    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Plan B"));
    expect(screen.queryByRole("heading", { level: 1, name: "Plan A" })).not.toBeInTheDocument();
  });

  it("does not apply a task mutation that finishes after navigation", async () => {
    const taskUpdate = deferred<OpportunityJourneyView>();
    mocks.getJourney.mockImplementation((id: string) => Promise.resolve(journey(id, id === "plan-a" ? "Plan A" : "Plan B")));
    mocks.updateTask.mockReturnValue(taskUpdate.promise);

    renderRoute();
    expect(await screen.findByRole("heading", { level: 1, name: "Plan A" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /Prepare Plan A/ }));
    await waitFor(() => expect(mocks.updateTask).toHaveBeenCalledWith(
      "plan-a",
      "task-plan-a",
      expect.objectContaining({ expectedVersion: 1 }),
      "session-token",
      expect.any(Object),
    ));

    fireEvent.click(screen.getByRole("button", { name: "Switch to plan B" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Plan B" })).toBeVisible();
    taskUpdate.resolve(journey("plan-a", "Mutated Plan A", 2));

    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Plan B"));
    expect(screen.queryByRole("heading", { level: 1, name: "Mutated Plan A" })).not.toBeInTheDocument();
    expect(mocks.trackEvent).not.toHaveBeenCalled();
  });
});
