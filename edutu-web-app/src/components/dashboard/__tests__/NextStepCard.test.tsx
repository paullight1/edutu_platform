import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { I18nextProvider } from "react-i18next";
import i18n from "../../../i18n";
import { MemoryRouter } from "react-router-dom";
import NextStepCard from "../NextStepCard";
import type { OpportunityHomeView } from "../../../services/opportunityHome";

const renderCard = (ui: React.ReactElement) =>
  render(<I18nextProvider i18n={i18n}><MemoryRouter>{ui}</MemoryRouter></I18nextProvider>);

const home = {
  intent: { source: "explicit", goalKey: "study_funding" },
  featuredPursuitId: "journey-primary",
  nextAction: { key: "continue_task", label: "Request your transcript" },
  activePursuits: [
    {
      journey: {
        id: "journey-primary",
        opportunityId: "opportunity-primary",
        state: "preparing",
        priority: "primary",
        version: 1,
        eligibilityStatus: "likely",
      },
      opportunity: {
        id: "opportunity-primary",
        title: "North Star Scholarship",
      },
      nextAction: {
        key: "continue_task",
        label: "Request your transcript",
        taskId: "task-1",
        dueAt: null,
      },
      tasks: [],
    },
  ],
  recommendations: [
    {
      id: "opportunity-valid",
      title: "Future Leaders Award",
      imageUrl: "https://cdn.example.test/future-leaders.jpg",
      matchReasons: ["Fits your study goal"],
      matchRisks: [],
      eligibilityStatus: "unclear",
      eligibilityReasons: ["Confirm your graduation year"],
      eligibilityBlockers: [],
      deadline: "2027-01-15",
      daysUntilDeadline: 100,
    },
    {
      id: "opportunity-expired",
      title: "Expired Award",
      matchReasons: ["Looks like a fit"],
      matchRisks: [],
      eligibilityStatus: "eligible",
      eligibilityReasons: [],
      eligibilityBlockers: [],
      deadline: "2020-01-01",
      daysUntilDeadline: -1000,
    },
  ],
  degraded: false,
  degradedReasons: [],
} satisfies OpportunityHomeView;

describe("NextStepCard", () => {
  it("hides the section while the next step is loading", () => {
    const { container } = renderCard(
      <NextStepCard
        applications={[]} today={new Date("2026-12-04T12:00:00")}
        home={null}
        state="loading"
        onContinuePlan={vi.fn()}
        onViewOpportunity={vi.fn()}
        onEditPreferences={vi.fn()}
      />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("keeps the applications link available and prevents a second retry while refreshing", () => {
    const onRetry = vi.fn();
    const props = {
      applications: [], today: new Date(), home: null, state: "error" as const,
      applicationsFailed: true, onRetry, onContinuePlan: vi.fn(),
      onViewOpportunity: vi.fn(), onEditPreferences: vi.fn(),
    };
    const card = (loading: boolean) => <I18nextProvider i18n={i18n}><MemoryRouter>
      <NextStepCard {...props} applicationsLoading={loading} />
    </MemoryRouter></I18nextProvider>;
    const view = render(card(false));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    view.rerender(card(true));
    expect(screen.getByRole("status")).toHaveTextContent("Checking for updates");
    const retry = screen.getByRole("button", { name: "Try again" });
    expect(retry).toBeDisabled();
    fireEvent.click(retry);
    expect(onRetry).toHaveBeenCalledOnce();
    expect(screen.getByRole("link", { name: "All applications" })).toHaveAttribute("href", "/app/applications");
  });

  it("sends an active user to the plan for the featured primary pursuit", () => {
    const onContinuePlan = vi.fn();
    renderCard(
      <NextStepCard
        applications={[]} today={new Date("2026-12-04T12:00:00")}
        home={home}
        state="ready"
        onContinuePlan={onContinuePlan}
        onViewOpportunity={vi.fn()}
        onEditPreferences={vi.fn()}
      />,
    );

    expect(screen.getByText("Request your transcript")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /North Star Scholarship.*Request your transcript/ }));
    expect(onContinuePlan).toHaveBeenCalledWith("journey-primary");
  });

  it("keeps tracking available during a guidance outage and expands every active record", () => {
    const applications = ["a", "b", "c", "d"].map(id => ({
      id, opportunity_id: id, user_id: "learner", opportunity_title: `Fellowship ${id}`,
      opportunity_category: "", notes: null, status: "submitted" as const, applied_at: null,
    }));
    renderCard(<NextStepCard applications={applications} today={new Date()} home={null} state="error"
      onContinuePlan={vi.fn()} onViewOpportunity={vi.fn()} onEditPreferences={vi.fn()} />);
    expect(screen.queryByText("Fellowship d")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show 1 more" }));
    expect(screen.getByRole("link", { name: /Fellowship d/ })).toHaveAttribute("href", "/app/applications?id=d");
    fireEvent.click(screen.getByRole("button", { name: "Show fewer" }));
    expect(screen.queryByText("Fellowship d")).toBeNull();
  });

  it("promotes a live recommendation and opens its existing opportunity detail", () => {
    const onViewOpportunity = vi.fn();
    renderCard(
      <NextStepCard
        applications={[]} today={new Date("2026-12-04T12:00:00")}
        home={{
          ...home,
          featuredPursuitId: null,
          nextAction: null,
          activePursuits: [],
        }}
        state="ready"
        onContinuePlan={vi.fn()}
        onViewOpportunity={onViewOpportunity}
        onEditPreferences={vi.fn()}
      />,
    );

    expect(screen.getByText("Future Leaders Award")).toBeInTheDocument();
    expect(screen.queryByText("Expired Award")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Future Leaders Award.*View opportunity/ }));
    expect(onViewOpportunity).toHaveBeenCalledWith("opportunity-valid");
  });

  it("keeps an opportunity with a same-day deadline available", () => {
    const today = new Date().toISOString().slice(0, 10);
    const todayOpportunity = {
      ...home.recommendations[0],
      id: "opportunity-due-today",
      title: "Closes today",
      deadline: today,
      daysUntilDeadline: 0,
    };
    renderCard(
      <NextStepCard
        applications={[]} today={new Date("2026-12-04T12:00:00")}
        home={{
          ...home,
          featuredPursuitId: null,
          nextAction: null,
          activePursuits: [],
          recommendations: [todayOpportunity],
        }}
        state="ready"
        onContinuePlan={vi.fn()}
        onViewOpportunity={vi.fn()}
        onEditPreferences={vi.fn()}
      />,
    );

    expect(screen.getByText("Closes today")).toBeInTheDocument();
  });

  it("hides the section when there is no active pursuit or safe recommendation", () => {
    const { container } = renderCard(
      <NextStepCard
        applications={[]} today={new Date("2026-12-04T12:00:00")}
        home={{
          ...home,
          featuredPursuitId: null,
          nextAction: null,
          activePursuits: [],
          recommendations: [],
        }}
        state="ready"
        onContinuePlan={vi.fn()}
        onViewOpportunity={vi.fn()}
        onEditPreferences={vi.fn()}
      />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("hides the section when guidance is unavailable", () => {
    const { container } = renderCard(
      <NextStepCard
        applications={[]} today={new Date("2026-12-04T12:00:00")}
        home={null}
        state="error"
        onContinuePlan={vi.fn()}
        onViewOpportunity={vi.fn()}
        onEditPreferences={vi.fn()}
      />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("offers a preference correction for inferred recommendations", () => {
    const onEditPreferences = vi.fn();
    const { container } = renderCard(
      <NextStepCard
        applications={[]} today={new Date("2026-12-04T12:00:00")}
        home={{
          ...home,
          intent: { source: "inferred" },
          featuredPursuitId: null,
          nextAction: null,
          activePursuits: [],
        }}
        state="ready"
        onContinuePlan={vi.fn()}
        onViewOpportunity={vi.fn()}
        onEditPreferences={onEditPreferences}
      />,
    );

    expect(container.querySelector("img")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Edit preferences" }));
    expect(onEditPreferences).toHaveBeenCalledOnce();
  });
});
