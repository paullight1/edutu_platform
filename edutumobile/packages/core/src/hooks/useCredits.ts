import { useState, useEffect, useCallback, useRef } from 'react';
import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { SupabaseClient } from '@supabase/supabase-js';
import { requestProductApi } from '../services/productApi';

type TokenGetter = () => Promise<string | null>;
interface Wallet {
  credits: number;
  loginStreak: number;
  transactions: Array<{ id: string; type: string; amount: number; description: string; status?: string; created_at: string }>;
}
const EMPTY: Wallet = { credits: 0, loginStreak: 0, transactions: [] };
const WALLET_CACHE_PREFIX = '@edutu_wallet_cache:';
const WALLET_REFRESH_MS = 60_000;
const walletMemory = new Map<string, Wallet>();
const walletFetchedAt = new Map<string, number>();
const walletRequests = new Map<string, Promise<Wallet | null>>();

function walletCacheKey(userId: string): string {
  return `${WALLET_CACHE_PREFIX}${userId}`;
}

function transactionDate(value: string): string {
  // Raw SQL timestamps use a space, microseconds and a short UTC offset.
  // Hermes requires an ISO timestamp for consistent parsing on iOS.
  const iso = value.replace(' ', 'T')
    .replace(/(\.\d{3})\d+/, '$1')
    .replace(/([+-]\d{2})$/, '$1:00');
  const parsed = new Date(iso);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : value;
}

async function fetchWallet(
  userId: string,
  getAuthToken?: TokenGetter,
  force = false,
): Promise<Wallet | null> {
  const cached = walletMemory.get(userId);
  const lastFetchedAt = walletFetchedAt.get(userId) ?? 0;
  if (!force && cached && Date.now() - lastFetchedAt < WALLET_REFRESH_MS) {
    return cached;
  }

  const existing = walletRequests.get(userId);
  if (existing) return existing;

  const request = requestProductApi<Wallet>('/billing/wallet', {}, getAuthToken)
    .then((wallet) => {
      if (!wallet || typeof wallet.credits !== 'number' || !Array.isArray(wallet.transactions)) {
        return null;
      }
      const normalized: Wallet = {
        ...wallet,
        transactions: wallet.transactions.map((tx) => ({
          ...tx,
          created_at: transactionDate(tx.created_at),
        })),
      };
      walletMemory.set(userId, normalized);
      walletFetchedAt.set(userId, Date.now());
      void AsyncStorage.setItem(walletCacheKey(userId), JSON.stringify(normalized)).catch(() => undefined);
      return normalized;
    })
    .finally(() => {
      if (walletRequests.get(userId) === request) walletRequests.delete(userId);
    });

  walletRequests.set(userId, request);
  return request;
}

export async function clearCachedWallet(userId?: string): Promise<void> {
  if (userId) {
    walletMemory.delete(userId);
    walletFetchedAt.delete(userId);
    walletRequests.delete(userId);
    await AsyncStorage.removeItem(walletCacheKey(userId)).catch(() => undefined);
    return;
  }
  walletMemory.clear();
  walletFetchedAt.clear();
  walletRequests.clear();
}

export function useCredits(_supabase: SupabaseClient, userId: string | null, getAuthToken?: TokenGetter) {
  const token = useRef(getAuthToken);
  useEffect(() => { token.current = getAuthToken; }, [getAuthToken]);
  const [state, setState] = useState<{ owner: string | null; wallet: Wallet; loading: boolean; error: string | null }>(
    {
      owner: userId,
      wallet: userId ? walletMemory.get(userId) ?? EMPTY : EMPTY,
      loading: Boolean(userId && !walletMemory.has(userId)),
      error: null,
    },
  );
  const generation = useRef(0);
  const loadWallet = useCallback(async (force = false) => {
    const request = ++generation.current;
    if (!userId) return;
    try {
      const wallet = await fetchWallet(userId, token.current, force);
      if (!wallet) throw new Error('Wallet temporarily unavailable');
      if (request === generation.current) setState({ owner: userId, wallet, loading: false, error: null });
    } catch {
      if (request === generation.current) setState(prev => ({ ...prev, loading: false, error: 'Wallet temporarily unavailable' }));
    }
  }, [userId]);
  const refreshCredits = useCallback(async () => {
    if (!userId) return;
    setState(prev => ({ owner: userId, wallet: prev.owner === userId ? prev.wallet : EMPTY, loading: true, error: null }));
    await loadWallet(true);
  }, [userId, loadWallet]);
  const cancelPending = useCallback(() => { generation.current++; }, []);
  useEffect(() => {
    let active = true;
    if (userId && !walletMemory.has(userId)) {
      void AsyncStorage.getItem(walletCacheKey(userId)).then((raw) => {
        if (!active || !raw) return;
        try {
          const cached = JSON.parse(raw) as Wallet;
          if (!cached || typeof cached.credits !== 'number') return;
          walletMemory.set(userId, cached);
          setState((current) => current.owner === userId
            ? { ...current, wallet: cached, loading: false }
            : current);
        } catch {
          // Ignore an invalid old cache; the live request below will replace it.
        }
      });
    }
    void loadWallet(false);
    const subscription = AppState.addEventListener('change', next => {
      if (next === 'active') void loadWallet(false);
    });
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void loadWallet(false);
    }, WALLET_REFRESH_MS);
    return () => { active = false; cancelPending(); subscription.remove(); clearInterval(timer); };
  }, [loadWallet, cancelPending, userId]);
  // AI/product actions are priced and charged by their own API operations.
  // No arbitrary amount supplied by a mobile client can authorize a debit.
  const spendCredits = useCallback(async (_amount: number, _reason: string) => false, []);
  const wallet = state.owner === userId && userId ? state.wallet : EMPTY;
  return { ...wallet, isLoading: Boolean(userId) && (state.owner !== userId || state.loading),
    error: state.owner === userId ? state.error : null, spendCredits, refreshCredits };
}
