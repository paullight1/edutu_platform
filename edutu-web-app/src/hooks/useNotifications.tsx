import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useAuth } from "@clerk/clerk-react";
import {
  deleteNotification as removeNotification,
  fetchInboxPage,
  getNotificationPreferences,
  markAllNotificationsRead,
  markNotificationRead,
  saveNotificationPreferences,
  type InboxFilter,
  type InboxPage,
  type NotificationPreferences,
} from "../services/notifications";

const emptyPage: InboxPage = { items: [], unreadCount: 0, nextCursor: null };

function useAccountInbox(userId: string | null | undefined) {
  const { getToken } = useAuth();
  const [page, setPage] = useState(emptyPage);
  const [filter, setFilter] = useState<InboxFilter>("all");
  const [loading, setLoading] = useState(Boolean(userId));
  const [error, setError] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const [preferences, setPreferences] =
    useState<NotificationPreferences | null>(null);
  const [preferenceError, setPreferenceError] = useState<string | null>(null);
  const preferenceVersion = useRef(0);

  const load = useCallback(
    async (cursor: string | null = null) => {
      if (!userId) return;
      request.current?.abort();
      const controller = new AbortController();
      request.current = controller;
      setLoading(true);
      setError(null);
      try {
        const token = await getToken();
        controller.signal.throwIfAborted();
        const result = await fetchInboxPage(
          filter,
          cursor,
          token,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setPage((previous) => {
          if (!cursor) return result;
          const known = new Set(previous.items.map((item) => item.id));
          return {
            ...result,
            items: [
              ...previous.items,
              ...result.items.filter((item) => !known.has(item.id)),
            ],
          };
        });
      } catch (failure) {
        if (!controller.signal.aborted) {
          setError(
            failure instanceof Error
              ? failure.message
              : "Could not load notifications.",
          );
        }
      } finally {
        if (request.current === controller) {
          request.current = null;
          setLoading(false);
        }
      }
    },
    [filter, getToken, userId],
  );

  useEffect(() => {
    void load();
    const onFocus = () => {
      if (document.visibilityState === "visible" && !request.current)
        void load();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      request.current?.abort();
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [load]);

  function changeFilter(next: InboxFilter) {
    if (filter === next) return;
    request.current?.abort();
    setPage((previous) => ({ ...previous, items: [], nextCursor: null }));
    setLoading(true);
    setError(null);
    setFilter(next);
  }

  // A background read started before a successful write can contain stale rows.
  function cancelStaleRead() {
    request.current?.abort();
    request.current = null;
    setLoading(false);
  }

  async function markAsRead(id: string) {
    await markNotificationRead(id, true, await getToken());
    cancelStaleRead();
    setPage((previous) => {
      if (!previous.items.some((item) => item.id === id && !item.readAt))
        return previous;
      const readAt = new Date().toISOString();
      return {
        ...previous,
        unreadCount: Math.max(0, previous.unreadCount - 1),
        items:
          filter === "unread"
            ? previous.items.filter((item) => item.id !== id)
            : previous.items.map((item) =>
                item.id === id ? { ...item, readAt } : item,
              ),
      };
    });
  }

  async function markAllAsRead() {
    if (!userId) return;
    await markAllNotificationsRead(userId, await getToken());
    cancelStaleRead();
    const readAt = new Date().toISOString();
    setPage((previous) =>
      filter === "unread"
        ? emptyPage
        : {
            ...previous,
            unreadCount: 0,
            items: previous.items.map((item) => ({
              ...item,
              readAt: item.readAt ?? readAt,
            })),
          },
    );
  }

  async function deleteNotification(id: string) {
    await removeNotification(id, await getToken());
    cancelStaleRead();
    setPage((previous) => ({
      ...previous,
      unreadCount: Math.max(
        0,
        previous.unreadCount -
          Number(previous.items.some((item) => item.id === id && !item.readAt)),
      ),
      items: previous.items.filter((item) => item.id !== id),
    }));
  }

  const refreshPreferences = useCallback(async () => {
    if (!userId) return;
    const version = ++preferenceVersion.current;
    setPreferenceError(null);
    try {
      const prefs = await getNotificationPreferences(userId, await getToken());
      if (version === preferenceVersion.current) setPreferences(prefs);
    } catch {
      if (version === preferenceVersion.current)
        setPreferenceError("Could not load reminder settings.");
    }
  }, [userId, getToken]);

  async function savePreferences(updates: Partial<NotificationPreferences>) {
    if (!userId || !preferences)
      throw new Error("Load your settings before making changes.");
    const next = {
      ...preferences,
      ...updates,
      updatedAt: new Date().toISOString(),
    };
    await saveNotificationPreferences(userId, updates, await getToken());
    ++preferenceVersion.current;
    setPreferences(next);
    setPreferenceError(null);
  }

  return {
    notifications: page.items,
    unreadCount: page.unreadCount,
    filter,
    changeFilter,
    loading,
    error,
    hasMore: Boolean(page.nextCursor),
    refresh: () => load(),
    fetchMore: async () => {
      if (page.nextCursor) await load(page.nextCursor);
    },
    markAsRead,
    markAllAsRead,
    deleteNotification,
    preferences,
    preferenceError,
    refreshPreferences,
    savePreferences,
  };
}

const NotificationsContext = createContext<
  ReturnType<typeof useAccountInbox> | undefined
>(undefined);

function AccountNotifications({
  userId,
  children,
}: {
  userId?: string | null;
  children: ReactNode;
}) {
  const value = useAccountInbox(userId);
  return (
    <NotificationsContext.Provider value={value}>
      {children}
    </NotificationsContext.Provider>
  );
}

export function NotificationsProvider({ children }: { children: ReactNode }) {
  const { userId } = useAuth();
  return (
    <AccountNotifications key={userId ?? "signed-out"} userId={userId}>
      {children}
    </AccountNotifications>
  );
}

export function useNotifications() {
  const context = useContext(NotificationsContext);
  if (!context)
    throw new Error(
      "useNotifications must be used within a NotificationsProvider",
    );
  return context;
}
