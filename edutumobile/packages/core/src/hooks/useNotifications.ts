import { useState, useCallback, useEffect, useMemo, useRef, useLayoutEffect } from 'react';
import { AppState } from 'react-native';
import { SupabaseClient } from '@supabase/supabase-js';
import { AppNotification } from '../types/notification';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type * as ExpoNotifications from 'expo-notifications';
import { type GetAuthToken, requestProductApi } from '../services/productApi';
import { isMobileCommunityNotification, MOBILE_COMMUNITY_ENABLED } from '../utils/communityVisibility';

const NOTIFICATION_CACHE_PREFIX = '@edutu_notifications_cache:';
const NOTIFICATION_REFRESH_MS = 60_000;
const notificationMemory = new Map<string, AppNotification[]>();
const notificationFetchedAt = new Map<string, number>();
const notificationRequests = new Map<string, Promise<AppNotification[] | null>>();

function notificationCacheKey(userId: string): string {
  return `${NOTIFICATION_CACHE_PREFIX}${userId}`;
}

function persistNotificationCache(userId: string, rows: AppNotification[]): void {
  notificationMemory.set(userId, rows);
  void AsyncStorage.setItem(notificationCacheKey(userId), JSON.stringify(rows)).catch(() => undefined);
}

type NotificationRow = {
  id: string;
  kind?: AppNotification['kind'];
  category?: string;
  title: string;
  body: string;
  severity?: AppNotification['severity'];
  metadata?: Record<string, unknown> | null;
  data?: Record<string, unknown> | null;
  dedupe_key?: string | null;
  created_at?: string;
  read_at?: string | null;
  readAt?: string | null;
  createdAt?: string;
};

function mapNotification(row: NotificationRow): AppNotification {
  return {
    id: row.id,
    kind: row.kind || (row.category as AppNotification['kind']) || 'system',
    title: row.title,
    body: row.body,
    severity: row.severity || 'info',
    metadata: row.metadata || row.data || undefined,
    dedupeKey: row.dedupe_key || undefined,
    createdAt: row.created_at || row.createdAt || new Date().toISOString(),
    readAt: row.read_at || row.readAt || null,
  };
}

async function fetchBackendNotifications(
  userId: string,
  getAuthToken?: GetAuthToken,
  force = false,
): Promise<AppNotification[] | null> {
  const cached = notificationMemory.get(userId);
  if (!force && cached && Date.now() - (notificationFetchedAt.get(userId) ?? 0) < NOTIFICATION_REFRESH_MS) {
    return cached;
  }

  const existing = notificationRequests.get(userId);
  if (existing) return existing;

  const request = requestProductApi<NotificationRow[]>(
    '/notifications?limit=100',
    {},
    getAuthToken,
    7000,
  ).then((data) => {
    if (!Array.isArray(data)) return null;
    const rows = data.map(mapNotification);
    notificationFetchedAt.set(userId, Date.now());
    persistNotificationCache(userId, rows);
    return rows;
  }).finally(() => {
    if (notificationRequests.get(userId) === request) notificationRequests.delete(userId);
  });

  notificationRequests.set(userId, request);
  return request;
}

async function patchBackendNotification(id: string, read: boolean, getAuthToken?: GetAuthToken): Promise<boolean> {
  return (await requestProductApi(
    `/notifications/${encodeURIComponent(id)}/read`,
    {
      method: 'PATCH',
      body: JSON.stringify({ read }),
    },
    getAuthToken,
    7000,
  )) !== null;
}

async function deleteBackendNotification(id: string, getAuthToken?: GetAuthToken): Promise<boolean> {
  return (await requestProductApi(
    `/notifications/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
    },
    getAuthToken,
    7000,
  )) !== null;
}

export function useNotifications(
  supabase: SupabaseClient,
  userId: string | null,
  getAuthToken?: GetAuthToken,
  subscribeToPush?: (refresh: (notification?: ExpoNotifications.Notification) => void) => { remove(): void },
) {
  const activeUser = useRef(userId);
  useLayoutEffect(() => { activeUser.current = userId; }, [userId]);
  const [notifications, setNotifications] = useState<AppNotification[]>(
    () => (userId ? notificationMemory.get(userId) ?? [] : []),
  );
  // Starts true: the mount effect immediately fetches when a user is present,
  // so rendering "loading" from the first frame avoids a synchronous setState
  // in the effect. The returned value derives to false while signed out.
  const [isLoading, setIsLoading] = useState(() => Boolean(userId && !notificationMemory.has(userId)));
  const [error, setError] = useState<string | null>(null);

  // Clear the list the moment the user signs out — adjust-during-render
  // (React's documented alternative to a state-resetting effect).
  const [prevUserId, setPrevUserId] = useState(userId);
  if (prevUserId !== userId) {
    setPrevUserId(userId);
    const cached = userId ? notificationMemory.get(userId) ?? [] : [];
    setNotifications(cached);
    setIsLoading(Boolean(userId && !notificationMemory.has(userId)));
  }

  // Clerk's `getToken` is a fresh function reference on most renders. If the
  // callbacks below closed over it directly, `loadNotifications` would change
  // identity every render, re-firing the mount effect on a loop — which flips
  // `isLoading` on and off forever and makes the screen flicker without ever
  // settling on the list. Hold it in a ref so the callbacks stay stable.
  const getAuthTokenRef = useRef(getAuthToken);
  useEffect(() => {
    getAuthTokenRef.current = getAuthToken;
  }, [getAuthToken]);

  // Internal fetch with no synchronous setState so the mount effect can call
  // it directly; the public loadNotifications below keeps the loading flip for
  // manual refresh callers (event-handler context).
  const fetchNotifications = useCallback((force = false): Promise<void> => {
    if (!userId) return Promise.resolve();

    // Explicit promise chain (not async/await) so every state update visibly
    // happens in an async callback — safe to call from the mount effect.
    return fetchBackendNotifications(userId, getAuthTokenRef.current, force)
      .then((backendNotifications) => {
        if (activeUser.current !== userId) return;
        // Clear any stale error once the (async) fetch is underway.
        setError(null);
        if (backendNotifications) {
          setNotifications(backendNotifications);
          return;
        }

        throw new Error('Notifications temporarily unavailable');
      })
      .catch((err: unknown) => {
        if (activeUser.current !== userId) return;
        if (__DEV__) {
          console.warn('Notifications load failed:', err);
        }
        // Keep the last known inbox on screen. A temporary backend failure
        // should not replace useful cached content with an empty state.
        setError('Notifications temporarily unavailable');
      })
      .finally(() => {
        if (activeUser.current === userId) setIsLoading(false);
      });
  }, [userId]);

  const loadNotifications = useCallback(async () => {
    if (!userId) return;
    setIsLoading(true);
    setError(null);
    return fetchNotifications(true);
  }, [userId, fetchNotifications]);

  const refreshNotifications = useCallback(() => fetchNotifications(true), [fetchNotifications]);

  const markAsRead = useCallback(async (id: string) => {
    if (!userId) return;

    try {
      const backendUpdated = await patchBackendNotification(id, true, getAuthTokenRef.current);
      if (activeUser.current !== userId) return;
      if (backendUpdated) {
        const timestamp = new Date().toISOString();
        setNotifications(prev => {
          const next = prev.map(n => n.id === id ? { ...n, readAt: timestamp } : n);
          persistNotificationCache(userId, next);
          return next;
        });
        return;
      }

      throw new Error('Unable to mark notification as read');
    } catch (err: any) {
      console.error('Error marking notification as read:', err);
    }
  }, [userId]);

  const deleteNotification = useCallback(async (id: string) => {
    if (!userId) return;

    try {
      const backendDeleted = await deleteBackendNotification(id, getAuthTokenRef.current);
      if (activeUser.current !== userId) return;
      if (backendDeleted) {
        setNotifications(prev => {
          const next = prev.filter(n => n.id !== id);
          persistNotificationCache(userId, next);
          return next;
        });
        return;
      }

      throw new Error('Unable to delete notification');
    } catch (err: any) {
      console.error('Error deleting notification:', err);
    }
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    let live = false;
    let lastFetch = 0;
    let active = true;
    if (userId && !notificationMemory.has(userId)) {
      void AsyncStorage.getItem(notificationCacheKey(userId)).then((raw) => {
        if (!active || !raw || activeUser.current !== userId || notificationMemory.has(userId)) return;
        try {
          const cached = JSON.parse(raw) as AppNotification[];
          if (!Array.isArray(cached)) return;
          notificationMemory.set(userId, cached);
          setNotifications(cached);
          setIsLoading(false);
        } catch {
          // Ignore invalid cache; live fetch remains authoritative.
        }
      }).catch(() => undefined);
    }
    let running = false;
    let pending = false;
    const refresh = async () => {
      if (!active || (AppState.currentState && AppState.currentState !== 'active')) return;
      if (running) { pending = true; return; }
      running = true;
      try {
        do {
          pending = false;
          await fetchNotifications(true);
          lastFetch = Date.now();
        } while (active && pending && AppState.currentState === 'active');
      } finally { running = false; }
    };
    void refresh();
    const channel = supabase.channel?.(`notifications:${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications' }, () => { void refresh(); })
      .subscribe(status => {
        live = status === 'SUBSCRIBED';
        if (live) void refresh();
      });
    const stateListener = AppState.addEventListener('change', state => {
      if (state === 'active') void refresh();
    });
    const pushListener = subscribeToPush?.(notification => {
      if (notification && !MOBILE_COMMUNITY_ENABLED && isMobileCommunityNotification(notification.request.content.data)) return;
      void refresh();
    });
    // A connected socket may still have missed an event during reconnection.
    const recoveryTimer = setInterval(() => {
      if (!live || Date.now() - lastFetch >= 300_000) void refresh();
    }, 60_000);
    return () => {
      active = false;
      stateListener.remove();
      pushListener?.remove();
      clearInterval(recoveryTimer);
      if (channel && supabase.removeChannel) {
        void supabase.removeChannel(channel);
      }
    };
  }, [userId, fetchNotifications, supabase, subscribeToPush]);

  const visibleNotifications = useMemo(() => MOBILE_COMMUNITY_ENABLED ? notifications : notifications.filter(
    n => !isMobileCommunityNotification({ ...n.metadata, kind: n.kind }),
  ), [notifications]);
  const unreadCount = useMemo(() => visibleNotifications.filter(n => !n.readAt).length, [visibleNotifications]);

  return {
    notifications: visibleNotifications,
    unreadCount,
    // Never report "loading" while signed out — the mount effect only fetches
    // when a user is present.
    isLoading: userId ? isLoading : false,
    error,
    loadNotifications,
    refreshNotifications,
    markAsRead,
    deleteNotification
  };
}
