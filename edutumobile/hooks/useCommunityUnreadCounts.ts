import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import {
  fetchGroups,
  fetchGroupUnreadCount,
  type GroupWithMembership,
} from '@edutu/core/src/services/communities';
import { fetchDmConversations } from '@edutu/core/src/services/communityDms';
import type { GetAuthToken } from '@edutu/core/src/services/productApi';
import { subscribeToCommunityGroupInbox } from '@edutu/core/src/services/communityRealtime';
import { isAfterCursor, readGroupReadMap } from '../lib/communityReadState';

export type CommunityUnreadCounts = {
  groupsUnreadCount: number;
  chatsUnreadCount: number;
  groupUnreadCounts: Record<string, number>;
};

const EMPTY_COUNTS: CommunityUnreadCounts = {
  groupsUnreadCount: 0,
  chatsUnreadCount: 0,
  groupUnreadCounts: {},
};

type Settled<T> =
  | { status: 'fulfilled'; value: T }
  | { status: 'rejected'; reason: unknown };

function settle<T>(promise: Promise<T>): Promise<Settled<T>> {
  return promise.then(
    (value) => ({ status: 'fulfilled', value }),
    (reason: unknown) => ({ status: 'rejected', reason }),
  );
}

function activeGroups(rows: GroupWithMembership[]): GroupWithMembership[] {
  return rows.filter((row) => row.membership?.status === 'active');
}

/**
 * Counts are based on the same backend data rendered by Groups and Chats.
 * Group messages are refreshed from the one Supabase realtime inbox channel;
 * the short API refresh is only a recovery path for DM delivery or a dropped
 * socket, not the primary update mechanism.
 */
export function useCommunityUnreadCounts(
  userId: string | null | undefined,
  getAuthToken: GetAuthToken,
): CommunityUnreadCounts {
  const [counts, setCounts] = useState<CommunityUnreadCounts>(EMPTY_COUNTS);
  const getAuthTokenRef = useRef(getAuthToken);
  const countsRef = useRef(counts);

  // Clear a previous account's badges as soon as the identity changes, before
  // the new account's async reconciliation starts. Keep the reset in an effect
  // so concurrent rendering never mutates state during render.
  const previousUserIdRef = useRef(userId);
  useEffect(() => {
    if (previousUserIdRef.current === userId) return;
    previousUserIdRef.current = userId;
    countsRef.current = EMPTY_COUNTS;
    setCounts(EMPTY_COUNTS);
  }, [userId]);

  useEffect(() => {
    getAuthTokenRef.current = getAuthToken;
  }, [getAuthToken]);

  useEffect(() => {
    countsRef.current = counts;
  }, [counts]);

  const refresh = useCallback(
    async (isCurrent: () => boolean) => {
      if (!userId) {
        setCounts(EMPTY_COUNTS);
        return;
      }

      // These are independent sources. A temporary DM outage must not erase
      // accurate group counts (or vice versa), so reconcile them separately and
      // keep the last-known value for the failed branch.
      const [groupsSettled, dmsSettled, readMapSettled] = await Promise.all([
        settle(fetchGroups({ mine: true, limit: 50 }, getAuthTokenRef.current)),
        settle(fetchDmConversations({ limit: 50 }, getAuthTokenRef.current)),
        settle(readGroupReadMap()),
      ]);

      const groups =
        groupsSettled.status === 'fulfilled'
          ? activeGroups(groupsSettled.value)
          : [];
      const readMap =
        readMapSettled.status === 'fulfilled' ? readMapSettled.value : {};
      const nextGroupCounts: Record<string, number> = {};

      // There are currently at most two active groups per member. Reading the
      // newest page gives a real message count instead of turning every room
      // into a made-up boolean dot. If that page cannot be loaded, preserve a
      // truthful one-or-zero fallback from the group's live last-message time.
      await Promise.all(
        groups.map(async ({ group }) => {
          const cursor = readMap[group.id];
          if (!isAfterCursor(group.lastMessageAt, cursor)) return;
          try {
            if (!isCurrent()) return;
            const unread = await fetchGroupUnreadCount(
              group.id,
              cursor,
              getAuthTokenRef.current,
            );
            if (unread > 0) nextGroupCounts[group.id] = unread;
          } catch {
            nextGroupCounts[group.id] = 1;
          }
        }),
      );

      if (!isCurrent()) return;
      const chatsUnreadCount =
        dmsSettled.status === 'fulfilled'
          ? dmsSettled.value.reduce(
              (total, conversation) =>
                total + Math.max(0, conversation.unreadCount || 0),
              0,
            )
          : countsRef.current.chatsUnreadCount;
      setCounts({
        groupsUnreadCount:
          groupsSettled.status === 'fulfilled'
            ? Object.values(nextGroupCounts).reduce((a, b) => a + b, 0)
            : countsRef.current.groupsUnreadCount,
        chatsUnreadCount,
        groupUnreadCounts:
          groupsSettled.status === 'fulfilled'
            ? nextGroupCounts
            : countsRef.current.groupUnreadCounts,
      });
    },
    [userId],
  );

  useFocusEffect(
    useCallback(() => {
      if (!userId) return;
      let active = true;
      let running = false;
      let pending = false;
      const visible = () =>
        active &&
        (!AppState.currentState || AppState.currentState === 'active');
      const reconcile = async () => {
        if (!visible()) return;
        if (running) {
          pending = true;
          return;
        }
        running = true;
        try {
          do {
            pending = false;
            await refresh(visible);
          } while (pending && visible());
        } finally {
          running = false;
        }
      };
      const update = () => {
        void reconcile().catch(() => undefined);
      };
      update();
      const unsubscribe = subscribeToCommunityGroupInbox(update);
      const listener = AppState.addEventListener('change', (state) => {
        if (state === 'active') update();
      });
      const fallback = setInterval(update, 60_000);
      return () => {
        active = false;
        listener.remove();
        clearInterval(fallback);
        unsubscribe();
      };
    }, [refresh, userId]),
  );

  return previousUserIdRef.current === userId ? counts : EMPTY_COUNTS;
}
