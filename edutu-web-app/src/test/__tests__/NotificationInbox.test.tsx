import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import "../../i18n";
import NotificationInbox from "../../components/NotificationInbox";

const notificationContext = vi.hoisted(() => ({
  value: {
    filter: "all",
    changeFilter: vi.fn(),
    notifications: [
      {
        id: "notice-1",
        kind: "opportunity-highlight" as const,
        title: "New scholarship match",
        body: "A saved search has a fresh opportunity.",
        severity: "info" as const,
        createdAt: "2026-06-18T10:00:00.000Z",
        readAt: null,
      },
    ],
    unreadCount: 1,
    loading: false,
    error: null as string | null,
    hasMore: false,
    refresh: vi.fn().mockResolvedValue(undefined),
    fetchMore: vi.fn().mockResolvedValue(undefined),
    markAsRead: vi.fn().mockResolvedValue(undefined),
    markAllAsRead: vi.fn().mockResolvedValue(undefined),
    deleteNotification: vi.fn().mockResolvedValue(undefined),
    preferences: {
      pushNotifications: true,
      emailNotifications: false,
      opportunityAlerts: true,
      deadlineReminders: true,
      goalReminders: false,
      achievementCelebrations: true,
      weeklyDigest: false,
      marketingEmails: false,
      quietHours: { start: "22:00", end: "08:00" },
      updatedAt: "2026-06-18T10:00:00.000Z",
    },
    savePreferences: vi.fn().mockResolvedValue(undefined),
    refreshPreferences: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock("../../hooks/useNotifications", () => ({
  useNotifications: () => notificationContext.value,
}));

describe("NotificationInbox", () => {
  beforeEach(() => {
    notificationContext.value.refresh.mockClear();
    notificationContext.value.markAsRead.mockClear();
    notificationContext.value.markAllAsRead.mockClear();
    notificationContext.value.deleteNotification.mockClear();
    notificationContext.value.savePreferences.mockClear();
  });

  it("renders real notification data and supports read actions", async () => {
    render(
      <MemoryRouter>
        <NotificationInbox isOpen onClose={vi.fn()} />
      </MemoryRouter>,
    );

    expect(screen.getByText("New scholarship match")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /unread.*1/i })).toBeInTheDocument();

    // Opening a notification is what marks it read in the redesigned inbox.
    fireEvent.click(
      screen.getByRole("button", { name: "New scholarship match" }),
    );

    await waitFor(() => {
      expect(notificationContext.value.markAsRead).toHaveBeenCalledWith(
        "notice-1",
      );
    });
  });

  it("asks for the unread feed and keeps loaded items usable after refresh fails", () => {
    notificationContext.value.error = "offline";
    try {
      render(<MemoryRouter><NotificationInbox variant="page" /></MemoryRouter>);
      expect(screen.getByRole("alert")).toBeVisible();
      expect(screen.getByText("New scholarship match")).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: /unread.*1/i }));
      expect(notificationContext.value.changeFilter).toHaveBeenCalledWith("unread");
      fireEvent.click(screen.getByRole("button", { name: /try again/i }));
      expect(notificationContext.value.refresh).toHaveBeenCalledOnce();
    } finally {
      notificationContext.value.error = null;
    }
  });

  it("loads reminder settings on demand and saves just the changed setting", async () => {
    render(<MemoryRouter><NotificationInbox variant="page" /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: /reminder settings/i }));
    expect(notificationContext.value.refreshPreferences).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("checkbox", { name: /goal reminders/i }));
    await waitFor(() => expect(notificationContext.value.savePreferences).toHaveBeenCalledWith({ goalReminders: true }));
  });

  it("does not render when closed", () => {
    render(
      <MemoryRouter>
        <NotificationInbox isOpen={false} onClose={vi.fn()} />
      </MemoryRouter>,
    );

    expect(screen.queryByText("Notifications")).not.toBeInTheDocument();
  });
});
