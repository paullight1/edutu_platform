import { AppState } from 'react-native';
import { useState, useEffect, useCallback, useRef, useLayoutEffect } from 'react';
import { SupabaseClient } from '@supabase/supabase-js';
import { requestProductApi } from '../services/productApi';

export type SubscriptionTier = 'none' | 'lite' | 'pro' | 'scholar';

interface UseProStatusReturn {
  isPro: boolean;
  planTier: SubscriptionTier;
  isLoading: boolean;
  proSince: string | null;
  subscriptionId: string | null;
  refreshStatus: () => Promise<void>;
  /** Checks only server-written billing projections; used after a purchase. */
  refreshServerStatus: () => Promise<boolean>;
}

let reportedBillingContract = false;

type ServerProStatus = {
  displayPro: boolean;
  displayTier: SubscriptionTier;
  confirmedPro: boolean;
  proSince: string | null;
  subscriptionId: string | null;
};

async function readServerProStatus(_supabase: SupabaseClient, _userId: string): Promise<ServerProStatus> {
  const status = await requestProductApi<{
    isPro: boolean; planTier: SubscriptionTier; proSince: string | null;
    entitlements: string[]; paidEntitlements?: unknown[];
  }>('/billing/status');
  if (!status) throw new Error('Subscription status temporarily unavailable');
  if (__DEV__ && !reportedBillingContract && Array.isArray(status.paidEntitlements)) {
    reportedBillingContract = true;
    console.log('[billing] Canonical subscription confirmation API available');
  }
  return {
    displayPro: status.isPro,
    displayTier: status.planTier,
    confirmedPro: status.isPro && status.entitlements.some(key => ['lite', 'pro', 'scholar'].includes(key)),
    proSince: status.proSince,
    subscriptionId: null,
  };
}

export function useProStatus(supabase: SupabaseClient, userId: string | null): UseProStatusReturn {
  const activeUser = useRef(userId);
  useLayoutEffect(() => { activeUser.current = userId; }, [userId]);
  const [isPro, setIsPro] = useState(false);
  const [planTier, setPlanTier] = useState<SubscriptionTier>('none');
  const [isLoading, setIsLoading] = useState(true);
  const [proSince, setProSince] = useState<string | null>(null);
  const [subscriptionId, setSubscriptionId] = useState<string | null>(null);

  // Clear Pro state the moment the user signs out — adjust-during-render
  // (React's documented alternative to a state-resetting effect).
  const [prevUserId, setPrevUserId] = useState(userId);
  if (prevUserId !== userId) {
    setPrevUserId(userId);
    setIsPro(false);
    setPlanTier('none');
    setProSince(null);
    setSubscriptionId(null);
  }

  // Internal fetch as an explicit promise chain: all state updates happen in
  // async callbacks, so the mount effect can call this without a synchronous
  // setState. The public checkStatus below keeps the loading flip for
  // manual/realtime refresh callers.
  const fetchStatus = useCallback((): Promise<void> => {
    if (!userId) return Promise.resolve();

    // Both web and native display the same server-confirmed plan. Store SDK
    // state is only an input to checkout/restore, never authority for access.
    return readServerProStatus(supabase, userId)
      .then((serverStatus) => {
        if (activeUser.current !== userId) return;
        setIsPro(serverStatus.confirmedPro);
        setPlanTier(serverStatus.confirmedPro ? serverStatus.displayTier : 'none');
        setProSince(serverStatus.proSince);
        setSubscriptionId(serverStatus.subscriptionId);
      })
      .catch((error: unknown) => {
        console.error('Error checking pro status:', error);
      })
      .finally(() => {
        if (activeUser.current === userId) setIsLoading(false);
      });
  }, [supabase, userId]);

  const checkStatus = useCallback(async () => {
    if (!userId) {
      setIsPro(false);
      setPlanTier('none');
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    return fetchStatus();
  }, [userId, fetchStatus]);

  const refreshServerStatus = useCallback(async (): Promise<boolean> => {
    if (!userId) return false;

    setIsLoading(true);
    try {
      const serverStatus = await readServerProStatus(supabase, userId);
      if (activeUser.current !== userId) return false;
      if (serverStatus.confirmedPro) {
        setIsPro(true);
        setPlanTier(serverStatus.displayTier);
        setProSince(serverStatus.proSince);
        setSubscriptionId(serverStatus.subscriptionId);
      }
      return serverStatus.confirmedPro;
    } catch (error) {
      console.error('Error checking server pro status:', error);
      return false;
    } finally {
      if (activeUser.current === userId) setIsLoading(false);
    }
  }, [supabase, userId]);

  // Passive refreshes keep the last confirmed entitlement available. In
  // particular, a poll must not tear down an in-progress Live Voice session.
  const fetchStatusRef = useRef(fetchStatus);
  useEffect(() => {
    fetchStatusRef.current = fetchStatus;
  }, [fetchStatus]);

  useEffect(() => {
    fetchStatus();
  }, [fetchStatus]);

  useEffect(() => {
    if (!userId) return;

    const subscription = AppState.addEventListener('change', next => {
      if (next === 'active') void fetchStatusRef.current();
    });
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void fetchStatusRef.current();
    }, 30000);
    return () => { subscription.remove(); clearInterval(timer); };
  }, [supabase, userId]);

  return {
    isPro,
    planTier,
    // Never report "loading" while signed out — the mount effect only fetches
    // when a user is present.
    isLoading: userId ? isLoading : false,
    proSince,
    subscriptionId,
    refreshStatus: checkStatus,
    refreshServerStatus,
  };
}
