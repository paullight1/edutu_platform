import { withProductSession } from '../lib/clerkToken';
import { captureMessage } from '../lib/sentry';
import { useAuth } from '@clerk/clerk-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BillingRequestError,
  getBillingStatus,
  getCreditProducts,
  type BillingStatus,
  type CreditProduct,
} from '../services/billing';

export function useBillingStatus() {
  const { isLoaded, isSignedIn, getToken, userId } = useAuth();
  const [statusOwner, setStatusOwner] = useState<string | null>(null);
  const [status, setStatus] = useState<BillingStatus | null>(null);
  const [products, setProducts] = useState<CreditProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [productsLoading, setProductsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [productsError, setProductsError] = useState<string | null>(null);
  const requestVersion = useRef(0);

  const refresh = useCallback(async () => {
    if (!isLoaded) return;
    if (!isSignedIn) {
      setStatusOwner(null);
      setStatus(null);
      setProducts([]);
      setLoading(false);
      setProductsLoading(false);
      setError(null);
      setErrorCode(null);
      setProductsError(null);
      return;
    }

    const version = ++requestVersion.current;
    setLoading(true);
    setProductsLoading(true);
    setError(null);
    setErrorCode(null);
    setProductsError(null);
    // A slow credit-pack catalogue must not keep Coach waiting for an
    // entitlement that the status endpoint has already confirmed.
    const current = () => version === requestVersion.current;
    await Promise.all([
      withProductSession(getToken, getBillingStatus)
        .then(value => {
          if (current()) setStatus(value);
        })
        .catch((err: unknown) => {
          if (!current()) return;
          const failure = err instanceof BillingRequestError ? err : null;
          captureMessage('Plan verification failed', 'warning', {
            status: failure?.status || null,
            requestId: failure?.requestId,
            reason: failure?.status === 0 ? failure.code : failure ? 'response' : 'session_or_client',
          });
          setStatus(null);
          setError(err instanceof Error ? err.message : 'Unable to load billing status');
          setErrorCode(err && typeof err === 'object' && 'code' in err ? String(err.code) : null);
        })
        .finally(() => {
          if (!current()) return;
          setStatusOwner(userId ?? null);
          setLoading(false);
        }),
      withProductSession(getToken, getCreditProducts)
        .then(value => { if (current()) setProducts(value); })
        .catch((err: unknown) => {
          if (!current()) return;
          setProducts([]);
          setProductsError(err instanceof Error ? err.message : 'Unable to load credit packs');
        })
        .finally(() => { if (current()) setProductsLoading(false); }),
    ]);
  }, [getToken, isLoaded, isSignedIn, userId]);

  useEffect(() => {
    const versionRef = requestVersion;
    requestVersion.current++;
    setStatus(null);
    setProducts([]);
    void refresh();
    return () => { versionRef.current++; };
  }, [refresh]);

  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [refresh]);

  return {
    status: isSignedIn && statusOwner === userId ? status : null,
    products: isSignedIn && statusOwner === userId ? products : [],
    loading: loading || (!!isSignedIn && statusOwner !== userId),
    productsLoading,
    error,
    errorCode,
    productsError,
    refresh,
  };
}
