import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import * as Network from 'expo-network';

interface OfflineContextValue {
  isOffline: boolean;
  showIndicator: boolean;
  lastCheckedAt: number | null;
  refresh: () => Promise<void>;
}

const OfflineContext = createContext<OfflineContextValue | undefined>(undefined);

export function isDefinitelyOffline(state: Network.NetworkState): boolean {
  // Several Android builds report `isInternetReachable=false` when their own
  // captive-portal probe is blocked even though normal app traffic works. The
  // physical connection signal is the only safe reason to label the user
  // offline; API failures remain feature-level errors, not global connectivity.
  return state.isConnected === false;
}

export function OfflineProvider({ children }: { children: React.ReactNode }) {
  const [isOffline, setIsOffline] = useState(false);
  const [showIndicator, setShowIndicator] = useState(false);
  const [lastCheckedAt, setLastCheckedAt] = useState<number | null>(null);
  const initializedRef = useRef(false);
  const offlineDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const commitOfflineState = useCallback((nextOffline: boolean) => {
    setIsOffline((previous) => {
      if (nextOffline && (!initializedRef.current || !previous)) {
        setShowIndicator(true);
      }
      if (previous && !nextOffline) {
        setShowIndicator(false);
      }
      return nextOffline;
    });
    initializedRef.current = true;
  }, []);

  const applyNetworkState = useCallback((state: Network.NetworkState) => {
    setLastCheckedAt(Date.now());
    const nextOffline = isDefinitelyOffline(state);

    // Switching between Wi-Fi and mobile data commonly emits a short false
    // connection frame. Online transitions are immediate; offline transitions
    // must remain stable briefly before the global banner is shown.
    if (!nextOffline) {
      if (offlineDebounceRef.current) clearTimeout(offlineDebounceRef.current);
      offlineDebounceRef.current = null;
      commitOfflineState(false);
      return;
    }
    if (offlineDebounceRef.current) return;
    offlineDebounceRef.current = setTimeout(() => {
      offlineDebounceRef.current = null;
      commitOfflineState(true);
    }, 1200);
  }, [commitOfflineState]);

  const refresh = useCallback(async () => {
    try {
      applyNetworkState(await Network.getNetworkStateAsync());
    } catch {
      // Native reachability being temporarily unavailable is not evidence that
      // the user is offline. Preserve the last known state instead.
      setLastCheckedAt(Date.now());
    }
  }, [applyNetworkState]);

  useEffect(() => {
    void Network.getNetworkStateAsync()
      .then(applyNetworkState)
      .catch(() => setLastCheckedAt(Date.now()));

    const networkSubscription = Network.addNetworkStateListener(applyNetworkState);

    const appStateSubscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void refresh();
      }
    });

    return () => {
      if (offlineDebounceRef.current) clearTimeout(offlineDebounceRef.current);
      networkSubscription.remove();
      appStateSubscription.remove();
    };
  }, [applyNetworkState, refresh]);

  useEffect(() => {
    if (!showIndicator) {
      return;
    }

    const indicatorTimeout = setTimeout(() => {
      setShowIndicator(false);
    }, 4000);

    return () => clearTimeout(indicatorTimeout);
  }, [showIndicator]);

  const value = useMemo(
    () => ({ isOffline, showIndicator, lastCheckedAt, refresh }),
    [isOffline, showIndicator, lastCheckedAt, refresh],
  );

  return <OfflineContext.Provider value={value}>{children}</OfflineContext.Provider>;
}

export function useOffline() {
  const context = useContext(OfflineContext);

  if (!context) {
    throw new Error('useOffline must be used within OfflineProvider');
  }

  return context;
}
