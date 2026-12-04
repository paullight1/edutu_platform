import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { NotificationsProvider, useNotifications } from "../../hooks/useNotifications";
import { fetchInboxPage, type InboxPage } from "../../services/notifications";

const auth = vi.hoisted(() => ({ userId: "first-account", getToken: vi.fn(async () => "token") }));
vi.mock("@clerk/clerk-react", () => ({ useAuth: () => auth }));
vi.mock("../../services/notifications", async importOriginal => ({
  ...await importOriginal<typeof import("../../services/notifications")>(),
  fetchInboxPage: vi.fn(),
}));

function Probe() {
  const { notifications, unreadCount, changeFilter } = useNotifications();
  return <><button onClick={() => changeFilter("unread")}>Show unread</button>
    <output>{unreadCount}</output>{notifications.map(item => <p key={item.id}>{item.title}</p>)}</>;
}
function App() { return <NotificationsProvider><Probe /></NotificationsProvider>; }
function page(title: string): InboxPage {
  return { nextCursor: null, unreadCount: 24, items: [{
    id: title, title, body: "", kind: "system", severity: "info", createdAt: "2026-01-01", readAt: null,
  }] };
}

it("ignores stale filter and account responses and uses the server unread count", async () => {
  const pending: ((page: InboxPage) => void)[] = [];
  const fetchPage = vi.mocked(fetchInboxPage);
  fetchPage.mockImplementation(() => new Promise(resolve => pending.push(resolve)));
  const view = render(<App />);
  await waitFor(() => expect(pending).toHaveLength(1));
  fireEvent.click(screen.getByText("Show unread"));
  await waitFor(() => expect(pending).toHaveLength(2));
  expect(fetchPage.mock.calls[1][0]).toBe("unread");
  await act(async () => pending[0](page("Stale all items")));
  expect(screen.queryByText("Stale all items")).toBeNull();
  auth.userId = "second-account";
  view.rerender(<App />);
  await waitFor(() => expect(pending).toHaveLength(3));
  await act(async () => pending[2](page("Current account")));
  await act(async () => pending[1](page("Previous account")));
  expect(screen.getByText("Current account")).toBeVisible();
  expect(screen.getByText("24")).toBeVisible();
  expect(screen.queryByText("Previous account")).toBeNull();
});
