import { visualTokens } from '../../lib/visualTokens';
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  ActivityIndicator,
  Alert,
  AppState,
  Image,
  Linking,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Check, Settings2, X } from 'lucide-react-native';
import type { PurchasesPackage } from 'react-native-purchases';
import { useUser, useAuth } from '@clerk/clerk-expo';
import { ScreenHeader } from '../../components/ui/ScreenHeader';
import { BrandedLoader } from '../../components/ui/BrandedLoader';
import { PremiumCelebration } from '../../components/ui/PremiumCelebration';
import {
  capturePurchaseFulfillmentBaseline,
  createPurchaseFulfillmentCheck,
  hasFulfilledPurchase,
  hasProcessedPlaySandboxSubscriptions,
  hasRestoredServerEntitlement,
  isPlaySandboxEntitlement,
  type PurchaseFulfillmentBaseline,
} from '@edutu/core/src/services/billingFulfillment';
import { useProStatus } from '@edutu/core/src/hooks/useProStatus';
import { supabase } from '../../lib/supabase';
import { fetchMobileControlConfig } from '../../lib/mobileControl';
import { getCachedOpportunitiesSnapshot } from '@edutu/core/src/services/opportunities';
import {
  getPlanPackages,
  initRevenueCat,
  isRevenueCatAvailableForBuild,
  manageSubscriptions,
  purchasePackage,
  restorePurchases,
  waitForServerFulfillment,
} from '@edutu/core/src/services/payments';
import {
  DEFAULT_PRICING,
  DEFAULT_PAYWALL_CONTENT,
  type PricingConfig,
  type PaywallContent,
  type BillingPlan,
  type SubscriptionTier,
  formatMoney,
} from '../../lib/pricing';
import {
  createBachsCheckoutStarter,
  getPaymentRail,
  nativePackageForPlan,
  openBachsCheckout,
  requestBachsPortalSession,
} from '../../lib/billingRouting';
import { useTranslation } from 'react-i18next';
import { getApiBaseUrl, requestProductApi } from '@edutu/core/src/services/productApi';
import { autoApplyUpgradeOptions, type AutoApplyAllowance } from '../../lib/autoApplyAllowance';
import { catalogProduct, catalogPriceText, fetchSubscriptionCatalog, productAmount,
  storeMatchesCatalog, SUBSCRIPTION_PERIODS, SUBSCRIPTION_TIERS, type SubscriptionCatalog } from '../../lib/subscriptionCatalog';

// Both stores REQUIRE their own billing for in-app digital goods (Apple 3.1.1,
// Google Play Payments). So every on-device purchase goes through RevenueCat
// (StoreKit on iOS, Play Billing on Android). Only the web build (Platform.OS
// === 'web', which the stores don't police) uses the authenticated Bachs API.
// The app NEVER routes an iOS/Android user to external payment for Pro.
const EMPTY_IAP_PACKAGES: PurchasesPackage[] = [];
const USE_NATIVE_IAP = getPaymentRail(Platform.OS) === 'revenuecat';
const SANDBOX_FULFILLMENT_POLL = { attempts: 14, intervalMs: 5_000 };


// The paywall is intentionally ALWAYS dark (reference design): the collage of
// opportunity posters + near-black canvas reads premium in both app themes.
const { canvas: CANVAS, card: CARD_BG, border: CARD_BORDER, secondary: TEXT_DIM, accent: ACCENT } =
  visualTokens.commerce;
const pendingAutoApplyKey = (owner: string) => 'edutu:pending-auto-apply-purchase:' + owner;

function readPendingAutoApplyPurchase(raw: string | null): PurchaseFulfillmentBaseline | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    if (!SUBSCRIPTION_TIERS.includes(value?.tier) || (value.expiresAt !== undefined &&
      value.expiresAt !== null && (typeof value.expiresAt !== 'string' || !Number.isFinite(Date.parse(value.expiresAt))))) return null;
    return { tier: value.tier, expiresAt: value.expiresAt };
  } catch {
    return null;
  }
}

export default function PaywallScreen() {
  const { t } = useTranslation('home');
  const { user } = useUser();
  const { getToken } = useAuth();
  const router = useRouter();
  const { source } = useLocalSearchParams<{ source?: string }>();
  const autoApplyUpgrade = source === 'auto-apply';
  const insets = useSafeAreaInsets();
  const {
    isPro,
    planTier,
    isLoading: proLoading,
    refreshStatus,
  } = useProStatus(supabase, user?.id || null);
  // Narrowed locals so memoized callbacks depend on exactly these values —
  // reading `user.id` inside a callback makes the compiler infer a dependency
  // on the whole `user` object, which breaks manual memoization.
  const userId = user?.id;
  const tokenRef = useRef(getToken);
  const activeUserRef = useRef(userId);
  useLayoutEffect(() => { tokenRef.current = getToken; activeUserRef.current = userId; }, [getToken, userId]);
  const getPaymentToken = useCallback(async () => {
    if (!userId || activeUserRef.current !== userId) return null;
    const token = await tokenRef.current();
    return activeUserRef.current === userId ? token : null;
  }, [userId]);
  const [allowanceState, setAllowanceState] = useState<{ owner: string; value: AutoApplyAllowance | null } | null>(null);
  const [autoApplyPayment, setAutoApplyPayment] = useState<{ owner: string; status: 'pending' | 'confirmed' }>();
  const [purchaseRecoveryOwner, setPurchaseRecoveryOwner] = useState<string>();
  const paymentStatus = autoApplyPayment?.owner === userId ? autoApplyPayment?.status : undefined;
  const allowanceRequest = useRef(0);
  const allowance = allowanceState?.owner === userId ? allowanceState?.value : undefined;
  const refreshAllowance = useCallback(async (signal?: AbortSignal) => {
    if (!userId) return null;
    const requestId = ++allowanceRequest.current;
    const result = await requestProductApi<AutoApplyAllowance>(
      '/me/auto-apply/allowance', { signal }, getPaymentToken,
    ).catch(() => null);
    if (signal?.aborted || activeUserRef.current !== userId || requestId !== allowanceRequest.current) return null;
    const value = result && Array.isArray(result.upgradeOptions) ? result : null;
    setAllowanceState({ owner: userId, value });
    return value;
  }, [getPaymentToken, userId]);
  const finishAutoApplyPayment = useCallback(() => {
    if (!userId || activeUserRef.current !== userId) return;
    setAutoApplyPayment({ owner: userId, status: 'confirmed' });
    void AsyncStorage.removeItem(pendingAutoApplyKey(userId)).catch(() => undefined);
    setAllowanceState(null);
    void refreshAllowance();
  }, [refreshAllowance, userId]);
  useEffect(() => {
    if (!autoApplyUpgrade || !userId) return;
    const abort = new AbortController();
    void refreshAllowance(abort.signal);
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') void refreshAllowance(abort.signal);
    });
    return () => {
      abort.abort();
      subscription.remove();
    };
  }, [autoApplyUpgrade, refreshAllowance, userId]);
  const [catalogState, setCatalogState] = useState<{ owner?: string; catalog: SubscriptionCatalog | null; error: boolean }>({ catalog: null, error: false });
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  const catalog = catalogState.owner === userId ? catalogState.catalog : null;
  const catalogError = catalogState.owner === userId && catalogState.error;
  const catalogLoading = Boolean(userId) && !catalogError && !catalog;
  const retryCatalog = useCallback(() => {
    setCatalogState({ owner: userId, catalog: null, error: false });
    setCatalogAttempt(attempt => attempt + 1);
  }, [userId]);
  useEffect(() => {
    let cancelled = false;
    if (!userId) return;
    void fetchSubscriptionCatalog(getPaymentToken).then(value => {
      if (!cancelled) {
        setCatalogState({ owner: userId, catalog: value, error: false });
      }
    }).catch(() => { if (!cancelled) setCatalogState({ owner: userId, catalog: null, error: true }); });
    return () => { cancelled = true; };
  }, [userId, getPaymentToken, catalogAttempt]);

  const [planChoice, setSelectedPlan] = useState<BillingPlan>(USE_NATIVE_IAP ? 'monthly' : 'weekly');
  const [tierChoice, setSelectedTier] = useState<SubscriptionTier>('pro');
  const upgradeOptions = autoApplyUpgradeOptions(allowance);
  const displayedTiers = autoApplyUpgrade
    ? SUBSCRIPTION_TIERS.filter(tier => upgradeOptions.some(option => option.tier === tier))
    : SUBSCRIPTION_TIERS;
  const selectedTier = displayedTiers.includes(tierChoice) ? tierChoice : displayedTiers[0] ?? tierChoice;
  const autoApplyLimit = upgradeOptions.find(option => option.tier === selectedTier)?.monthlyLimit;
  const [checkingAllowance, setCheckingAllowance] = useState(false);
  const [allowanceChanged, setAllowanceChanged] = useState(false);
  const allowanceCheck = useRef<AbortController | null>(null);
  useEffect(() => () => allowanceCheck.current?.abort(), [autoApplyUpgrade, userId]);
  const [pricing, setPricing] = useState<PricingConfig>(DEFAULT_PRICING);
  // Admin-controlled design + copy overrides (mobile-control config). Empty
  // fields fall back to the built-in translated copy below.
  const [paywall, setPaywall] = useState<PaywallContent>(DEFAULT_PAYWALL_CONTENT);
  // Once the user taps a plan, the admin's default plan must not override it.
  const userPickedPlanRef = useRef(false);
  // Real opportunity posters (Mastercard Foundation, scholarships, country
  // programs…) from the offline snapshot — the collage sells what Pro unlocks.
  const [heroImages, setHeroImages] = useState<string[]>([]);
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  // Short devices (SE, small Androids) get a tighter type scale so the plans +
  // CTA never get pushed off the bottom — the page never scrolls.
  const compact = screenHeight < 780;
  const [redirecting, setRedirecting] = useState(false);
  // Native in-app purchase state (iOS StoreKit / Android Play Billing).
  const [offerings, setOfferings] = useState<{ owner: string; packages: PurchasesPackage[] } | null>(null);
  const iapPackages = offerings && offerings.owner === userId ? offerings.packages : EMPTY_IAP_PACKAGES;
  const [purchasing, setPurchasing] = useState(false);
  const storePurchaseInFlight = useRef(false);
  const [restoring, setRestoring] = useState(false);
  const [showCelebration, setShowCelebration] = useState(false);
  // On device we only ever sell via IAP. Track whether offerings are still
  // loading vs unavailable so the CTA can show a spinner while loading, and an
  // explanation + retry when they never arrived — never a redirect to a
  // (store-forbidden) external checkout, and never a dead greyed-out button.
  // Raw state is only meaningful on the native+signed-in path; the two bail
  // cases (web build, guest) are derived below instead of synchronously
  // setState-ing them in the offerings effect.
  const [iapLoadingRaw, setIapLoading] = useState(USE_NATIVE_IAP);
  const [iapUnavailableRaw, setIapUnavailable] = useState(false);
  const iapBuildConfigured = isRevenueCatAvailableForBuild();
  const iapLoading = USE_NATIVE_IAP && Boolean(userId) && (offerings?.owner !== userId || iapLoadingRaw);
  // Purchases need an identity, so IAP is unavailable for guests on device.
  const iapUnavailable = userId ? iapUnavailableRaw : USE_NATIVE_IAP;
  const purchaseConfirmationRef = useRef<{ check: () => Promise<boolean>; sandbox?: boolean } | null>(null);

  useEffect(() => {
    purchaseConfirmationRef.current = null;
  }, [userId]);
  useEffect(() => {
    if (!autoApplyUpgrade || !USE_NATIVE_IAP || !userId) return;
    let cancelled = false;
    void AsyncStorage.getItem(pendingAutoApplyKey(userId)).catch(() => null).then(raw => {
      if (cancelled || activeUserRef.current !== userId) return;
      const baseline = readPendingAutoApplyPurchase(raw);
      if (baseline) {
        const confirmation = { check: () => hasFulfilledPurchase(baseline, getPaymentToken) };
        purchaseConfirmationRef.current = confirmation;
        setAutoApplyPayment({ owner: userId, status: 'pending' });
        void confirmation.check().then(fulfilled => {
          if (fulfilled && !cancelled && purchaseConfirmationRef.current === confirmation) finishAutoApplyPayment();
        }).catch(() => undefined);
      }
      setPurchaseRecoveryOwner(userId);
    });
    return () => { cancelled = true; };
  }, [autoApplyUpgrade, finishAutoApplyPayment, getPaymentToken, userId]);
  const [startCheckout] = useState(createBachsCheckoutStarter);
  const retryProFulfillmentRef = useRef<(onFulfilled: () => void) => void>(() => {});

  // Device: load StoreKit (iOS) / Play Billing (Android) offerings via
  // RevenueCat. If they can't load we mark IAP unavailable — we must NOT fall
  // back to an external checkout on device (store policy), so the recovery is a
  // retry, never a redirect. Extracted from the effect so the CTA's "Try again"
  // re-runs exactly this load without remounting the screen.
  const loadIapOfferings = useCallback(async () => {
    // Web build and guest cases are derived at render (see the iapLoading /
    // iapUnavailable locals above) — nothing to load on those paths.
    if (!USE_NATIVE_IAP || !userId) return;
    // Deliberately no synchronous setState before the first await: this runs
    // straight from an effect, and a sync setState there cascades a render
    // (react-hooks/set-state-in-effect). The initial loading state is seeded by
    // useState; the retry path flips it itself (see retryIapOfferings).
    try {
      const configured = await initRevenueCat(userId);
      if (activeUserRef.current !== userId) return;
      if (!configured) {
        setOfferings({ owner: userId, packages: EMPTY_IAP_PACKAGES });
        setIapUnavailable(true);
        setIapLoading(false);
        return;
      }
      const packages = await getPlanPackages();
      if (activeUserRef.current !== userId) return;
      setOfferings({ owner: userId, packages });
      setIapUnavailable(packages.length === 0);
      setIapLoading(false);
    } catch {
      if (activeUserRef.current !== userId) return;
      setOfferings({ owner: userId, packages: EMPTY_IAP_PACKAGES });
      setIapUnavailable(true);
      setIapLoading(false);
    }
  }, [userId]);

  // User-initiated reload (CTA dialog / the note under the CTA): unlike the
  // mount path this one shows the spinner again, so the tap visibly does
  // something even when the retry ends up failing the same way.
  const retryIapOfferings = useCallback(() => {
    retryCatalog();
    setIapLoading(true);
    setIapUnavailable(false);
    void loadIapOfferings();
  }, [loadIapOfferings, retryCatalog]);

  // A userId change refetches without flipping the loader first (accepted
  // SWR-style). Settling after unmount is a no-op in React 18, so this drops
  // the old cancellation flag rather than duplicating it on the retry path.
  useEffect(() => {
    // Wrapped in an async IIFE so nothing this effect calls can settle state
    // synchronously in the effect body (react-hooks/set-state-in-effect).
    void (async () => {
      await loadIapOfferings();
    })();
  }, [loadIapOfferings]);

  const iapPackageForPlan = (plan: BillingPlan) => nativePackageForPlan(plan, iapPackages, selectedTier);
  const displayedPlans = autoApplyUpgrade
    ? SUBSCRIPTION_PERIODS.filter(plan => catalogProduct(catalog, selectedTier, plan))
    : SUBSCRIPTION_PERIODS;
  const selectedPlan = displayedPlans.includes(planChoice) ? planChoice : displayedPlans[0] ?? planChoice;
  const selectedCatalogProduct = catalogProduct(catalog, selectedTier, selectedPlan);
  const selectedPackage = iapPackageForPlan(selectedPlan);
  const nativePriceAligned = storeMatchesCatalog(selectedCatalogProduct, selectedPackage?.product, Platform.OS);
  // True when this purchase will actually be charged by the store — i.e. we're
  // on device AND a matching StoreKit/Play product loaded. It gates the Apple
  // auto-renew disclosure ONLY; it is not a checkout switch. There is no
  // web-checkout fallback on device (see handleCheckout below): when no product
  // loaded the CTA explains itself and offers a retry instead.
  const iapActive = USE_NATIVE_IAP && Boolean(selectedPackage);
  // Two different failures deserve two different sentences: the store never
  // came up at all, vs it came up without a product for THIS plan — in which
  // case the other plan cards may well still be buyable.
  const iapBlockedMessage = !iapBuildConfigured
    ? t('paywall.iapNotConfigured', {
        defaultValue: 'In-app purchases are not set up for this app version yet. Please check back after an update.',
      })
    : iapUnavailable
    ? t('paywall.iapUnavailable', {
        defaultValue: 'Subscriptions are temporarily unavailable. Please try again in a moment.',
      })
    : t('paywall.planUnavailable', {
        defaultValue: 'This plan is not available on your device right now. Try another plan, or try again.',
      });

  // One-off Season Pass. Native: only surfaced when a `season_pass` RC product
  // actually exists in the fetched offerings (guard on the lookup) — if the
  // dashboard product hasn't been created it stays hidden. Web build: gated on
  // the admin config flag, and only when signed in (an empty uid must never
  // reach the hosted checkout).
  const seasonPackage = iapPackages.find(
    (pkg) => pkg.product?.identifier === 'season_pass' || pkg.identifier.toLowerCase().includes('season'),
  );
  const seasonCatalogProduct = catalog?.products.find(product => product.productKey === 'season_pass');
  const seasonForSale = !autoApplyUpgrade && (USE_NATIVE_IAP
    ? Boolean(seasonPackage)
    : Boolean(seasonCatalogProduct && catalog?.checkoutEnabled && userId));
  const seasonPriceText = USE_NATIVE_IAP
    ? seasonPackage?.product?.priceString ?? formatMoney(pricing.seasonPass.price, pricing.currency)
    : catalogPriceText(seasonCatalogProduct);

  // Admin-controlled prices/currency/promo + paywall design/copy (mobile-
  // control config). Falls back to defaults if the feed is unreachable, so the
  // paywall always works.
  useEffect(() => {
    let cancelled = false;
    fetchMobileControlConfig()
      .then((config) => {
        if (cancelled) return;
        setPricing(config.pricing);
        setPaywall(config.paywall);
        if (!userPickedPlanRef.current) {
          setSelectedPlan(
            USE_NATIVE_IAP && config.paywall.defaultPlan === 'weekly' && !nativePackageForPlan('weekly', iapPackages)
              ? 'monthly'
              : config.paywall.defaultPlan,
          );
        }
      })
      .catch(() => { /* keep defaults */ });
    return () => { cancelled = true; };
  }, [iapPackages]);

  useEffect(() => {
    let cancelled = false;
    getCachedOpportunitiesSnapshot()
      .then((opportunities) => {
        if (cancelled) return;
        const urls = Array.from(
          new Set(
            (opportunities || [])
              .map((opportunity: any) => opportunity?.image)
              .filter((url: unknown): url is string => typeof url === 'string' && /^https?:\/\//.test(url)),
          ),
        ).slice(0, 9);
        setHeroImages(urls);
      })
      .catch(() => { /* gradient-only hero */ });
    return () => { cancelled = true; };
  }, []);

  const waitForProFulfillment = useCallback(async (onFulfilled: () => void): Promise<boolean> => {
    const confirmation = purchaseConfirmationRef.current;
    const fulfilled = confirmation
      ? await waitForServerFulfillment(confirmation.check, confirmation.sandbox ? SANDBOX_FULFILLMENT_POLL : undefined)
      : false;
    if (purchaseConfirmationRef.current !== confirmation) return false;
    if (fulfilled) {
      if (confirmation?.sandbox) {
        Alert.alert(t('paywall.sandboxPurchaseVerified', { defaultValue: 'Sandbox purchase verified' }));
      } else {
        onFulfilled();
      }
      return true;
    }
    if (autoApplyUpgrade && !confirmation?.sandbox) return false;

    Alert.alert(
      t('paywall.paymentProcessingTitle', { defaultValue: 'Payment is still processing' }),
      t('paywall.paymentProcessingMessage', {
        defaultValue: 'Your purchase was received. Access will unlock after the payment provider confirms it.',
      }),
      [
        { text: t('common:actions.notNow', { defaultValue: 'Not now' }), style: 'cancel' },
        {
          text: t('paywall.checkAgain', { defaultValue: 'Check again' }),
          onPress: () => {
            retryProFulfillmentRef.current(onFulfilled);
          },
        },
      ],
    );
    return false;
  }, [autoApplyUpgrade, t]);

  useEffect(() => {
    retryProFulfillmentRef.current = (onFulfilled) => {
      if (storePurchaseInFlight.current) return;
      storePurchaseInFlight.current = true;
      setPurchasing(true);
      void waitForProFulfillment(onFulfilled).finally(() => {
        storePurchaseInFlight.current = false;
        setPurchasing(false);
      });
    };
  }, [waitForProFulfillment]);

  const openExternal = useCallback(async (url: string) => {
    try {
      if (!await Linking.canOpenURL(url)) throw new Error('cannot open url');
      await Linking.openURL(url);
    } catch {
      Alert.alert(t('common:states.error'), t('paywall.checkoutFailed'));
    }
  }, [t]);

  const redirectToWebCheckout = useCallback(async (productKey?: string) => {
    if (storePurchaseInFlight.current) return;
    if (!userId || !catalog?.checkoutEnabled || !productKey) {
      Alert.alert(t('common:states.error'), 'Checkout is temporarily unavailable. Please reopen plans and try again.');
      return;
    }
    storePurchaseInFlight.current = true;
    setRedirecting(true);
    try {
      const token = await getPaymentToken();
      if (!token) throw new Error('missing session');
      const checkout = await startCheckout(userId, {
        accessToken: token,
        productKey,
        config: { enabled: catalog.checkoutEnabled, apiBaseUrl: getApiBaseUrl() },
      });
      if (activeUserRef.current === userId) openBachsCheckout(checkout.checkoutUrl);
    } catch {
      if (activeUserRef.current === userId) Alert.alert(t('common:states.error'), t('paywall.checkoutFailed'));
    } finally {
      storePurchaseInFlight.current = false;
      setRedirecting(false);
    }
  }, [userId, getPaymentToken, t, catalog, startCheckout]);

  const handleRestore = useCallback(async () => {
    if (!userId || storePurchaseInFlight.current) return;
    storePurchaseInFlight.current = true;
    setRestoring(true);
    try {
      if (!await initRevenueCat(userId)) throw new Error(t('paywall.restoreFailed'));
      if (activeUserRef.current !== userId) return;
      const result = await restorePurchases();
      if (activeUserRef.current !== userId) return;
      if (result.success) {
        const restored = Object.entries(result.customerInfo?.entitlements.active ?? {})
          .filter(([key]) => ['lite', 'pro', 'scholar'].includes(key));
        const sandbox = restored.map(([, entitlement]) => entitlement).filter(isPlaySandboxEntitlement);
        const live = restored.filter(([, entitlement]) => !isPlaySandboxEntitlement(entitlement)).map(([key]) => key);
        if (!restored.length) {
          Alert.alert(
            t('paywall.restoreNoneTitle', { defaultValue: 'No active subscription found' }),
            t('paywall.restoreNoneMessage', { defaultValue: 'No active subscription was found for this store account.' }),
          );
        } else {
          const confirmed = await waitForServerFulfillment(
            async () =>
              (!live.length || await hasRestoredServerEntitlement(supabase, userId, live, getPaymentToken))
              && (!sandbox.length || await hasProcessedPlaySandboxSubscriptions(sandbox, getPaymentToken)),
            sandbox.length ? SANDBOX_FULFILLMENT_POLL : undefined,
          );
          if (activeUserRef.current !== userId) return;
          if (!confirmed) {
            Alert.alert(
              t('paywall.restoreProcessingTitle', { defaultValue: 'Restore is still processing' }),
              t('paywall.restoreProcessingMessage', { defaultValue: 'Your store subscription was found. Access will be available after the server confirms it. Please try again later.' }),
            );
          } else if (live.length) {
            await refreshStatus();
            if (autoApplyUpgrade) await refreshAllowance();
            Alert.alert(t('paywall.restoredTitle'), t('paywall.restoredMessage'));
          } else {
            Alert.alert(t('paywall.sandboxRestoreVerified', { defaultValue: 'Sandbox restore verified' }));
          }
        }
      } else {
        Alert.alert(t('common:states.error'), result.error || t('paywall.restoreFailed'));
      }
    } catch (error: any) {
      Alert.alert(t('common:states.error'), error?.message || t('paywall.restoreFailed'));
    } finally {
      storePurchaseInFlight.current = false;
      setRestoring(false);
    }
  }, [refreshStatus, t, userId, getPaymentToken, autoApplyUpgrade, refreshAllowance]);

  const purchaseWithIap = useCallback(async () => {
    if (storePurchaseInFlight.current) return;
    if (!selectedPackage || !nativePriceAligned) {
      // Store policy forbids an external checkout here, so this branch can't
      // route anywhere — but it must not be a dead end either. The CTA stays
      // tappable (see the disabled prop below) so the user gets a useful
      // explanation. When this build has a store key, offer retry and restore;
      // when it does not, don't imply either action can fix the build.
      Alert.alert(
        t('paywall.iapUnavailableTitle', { defaultValue: 'Subscriptions unavailable right now' }),
        !catalog
          ? t('paywall.catalogUnavailable', { defaultValue: 'Edutu could not verify the current plan price. Please try again.' })
          : selectedPackage && !nativePriceAligned
            ? 'This store plan is not yet aligned with Edutu web pricing. Please try again after the store catalogue is updated.'
            : iapBlockedMessage,
        iapBuildConfigured
          ? [
              { text: t('common:actions.cancel'), style: 'cancel' },
              { text: t('paywall.restore'), onPress: () => { void handleRestore(); } },
              { text: t('common:actions.tryAgain'), onPress: retryIapOfferings },
            ]
          : [{ text: t('common:actions.gotIt', { defaultValue: 'Got it' }), style: 'cancel' }],
      );
      return;
    }
    if (!userId) return;
    storePurchaseInFlight.current = true;
    setPurchasing(true);
    try {
      const baseline = autoApplyUpgrade ? await capturePurchaseFulfillmentBaseline(selectedTier, getPaymentToken) : null;
      const check = baseline ? () => hasFulfilledPurchase(baseline, getPaymentToken)
        : await createPurchaseFulfillmentCheck(supabase, userId, selectedTier, getPaymentToken);
      if (activeUserRef.current !== userId || !await initRevenueCat(userId)) return;
      if (activeUserRef.current !== userId) return;
      purchaseConfirmationRef.current = { check };
      const result = await purchasePackage(selectedPackage);
      if (activeUserRef.current !== userId) return;
      if (result.success) {
        const entitlement = result.customerInfo?.entitlements.active[selectedTier];
        if (entitlement && isPlaySandboxEntitlement(entitlement)) {
          purchaseConfirmationRef.current = {
            sandbox: true,
            check: () => hasProcessedPlaySandboxSubscriptions([entitlement], getPaymentToken, selectedPackage.product.identifier),
          };
        } else if (autoApplyUpgrade && entitlement?.isSandbox) {
          purchaseConfirmationRef.current = null;
          Alert.alert('Store test purchase received', 'Live Auto Apply attempts require a confirmed live plan.');
          return;
        } else if (baseline) {
          setAutoApplyPayment({ owner: userId, status: 'pending' });
          await AsyncStorage.setItem(pendingAutoApplyKey(userId), JSON.stringify(baseline)).catch(() => undefined);
        }
        // RevenueCat returning success only means StoreKit/Play accepted the
        // transaction. The webhook's entitlement is the completion signal.
        await waitForProFulfillment(() => {
          if (activeUserRef.current !== userId) return;
          if (autoApplyUpgrade) finishAutoApplyPayment();
          else setShowCelebration(true);
        });
      } else if (result.error && result.error !== 'User cancelled') {
        Alert.alert(t('common:states.error'), result.error);
      }
    } catch (error: any) {
      Alert.alert(t('common:states.error'), error?.message || t('paywall.purchaseFailed'));
    } finally {
      storePurchaseInFlight.current = false;
      setPurchasing(false);
    }
  }, [selectedPackage, userId, selectedTier, getPaymentToken, waitForProFulfillment, handleRestore, retryIapOfferings, iapBlockedMessage, iapBuildConfigured, nativePriceAligned, catalog, t, autoApplyUpgrade, finishAutoApplyPayment]);

  // Season Pass purchase — native buys the RC product; web asks the authenticated
  // backend to create the Bachs checkout for its server-owned product key.
  const purchaseSeasonIap = useCallback(async () => {
    if (!seasonPackage || !userId || storePurchaseInFlight.current) return;
    storePurchaseInFlight.current = true;
    setPurchasing(true);
    try {
      const check = await createPurchaseFulfillmentCheck(supabase, userId, 'pro', getPaymentToken);
      if (activeUserRef.current !== userId || !await initRevenueCat(userId)) return;
      if (activeUserRef.current !== userId) return;
      purchaseConfirmationRef.current = { check };
      const result = await purchasePackage(seasonPackage);
      if (activeUserRef.current !== userId) return;
      if (result.success) {
        await waitForProFulfillment(() => {
          Alert.alert(t('paywall.premiumActiveTitle'), t('paywall.premiumActiveMessage'));
          router.back();
        });
      } else if (result.error && result.error !== 'User cancelled') {
        Alert.alert(t('common:states.error'), result.error);
      }
    } catch (error: any) {
      Alert.alert(t('common:states.error'), error?.message || t('paywall.purchaseFailed'));
    } finally {
      storePurchaseInFlight.current = false;
      setPurchasing(false);
    }
  }, [seasonPackage, userId, waitForProFulfillment, router, t, getPaymentToken]);

  const handleSeason = USE_NATIVE_IAP ? purchaseSeasonIap : () => redirectToWebCheckout(seasonCatalogProduct?.productKey);
  const checkout = USE_NATIVE_IAP ? purchaseWithIap : () => redirectToWebCheckout(selectedCatalogProduct?.productKey);
  const handleCheckout = async () => {
    if (!autoApplyUpgrade) return checkout();
    if (paymentStatus || allowanceCheck.current || storePurchaseInFlight.current || autoApplyLimit === undefined) return;
    const controller = new AbortController();
    allowanceCheck.current = controller;
    setCheckingAllowance(true);
    setAllowanceChanged(false);
    try {
      const latest = await refreshAllowance(controller.signal);
      if (controller.signal.aborted) return;
      if (autoApplyUpgradeOptions(latest).some(
        option => option.tier === selectedTier && option.monthlyLimit === autoApplyLimit,
      )) await checkout();
      else if (latest) setAllowanceChanged(true);
    } finally {
      allowanceCheck.current = null;
      setCheckingAllowance(false);
    }
  };
  // Whether a purchase can complete right now. Used to DIM the CTA and to show
  // the explanatory line — not to disable it: a greyed-out button with no way
  // forward is the dead end we're avoiding (purchaseWithIap handles the tap).
  const canPurchase = USE_NATIVE_IAP ? nativePriceAligned : Boolean(selectedCatalogProduct && catalog?.checkoutEnabled);

  const handleManage = useCallback(async () => {
    if (!userId) return;
    // A store-billed subscription must be managed/cancelled through the store's
    // own UI (Apple/Google) — steering IAP subscribers to an external page is a
    // 3.1.1 violation. The web build asks the backend for a fresh Bachs portal session.
    if (USE_NATIVE_IAP) {
      await manageSubscriptions();
      return;
    }
    try {
      const token = await getPaymentToken();
      if (!token) throw new Error('missing session');
      await openExternal(await requestBachsPortalSession({ accessToken: token, config: { enabled: Boolean(catalog?.checkoutEnabled), apiBaseUrl: getApiBaseUrl() } }));
    } catch {
      Alert.alert(t('common:states.error'), t('paywall.checkoutFailed'));
    }
  }, [userId, getPaymentToken, openExternal, t, catalog]);

  // Native displays the store price, including Google Play's local NGN price.
  const storeProductForPlan = (plan: BillingPlan) => iapPackageForPlan(plan)?.product;
  const displayPrice = (plan: BillingPlan) => {
    const product = USE_NATIVE_IAP ? storeProductForPlan(plan) : catalogProduct(catalog, selectedTier, plan);
    return product ? ('amountMinor' in product ? productAmount(product) : product.price) : 0;
  };
  const displayCurrency = (plan: BillingPlan) =>
    (USE_NATIVE_IAP ? storeProductForPlan(plan)?.currencyCode : catalogProduct(catalog, selectedTier, plan)?.currency) || 'USD';
  const displayPriceText = (plan: BillingPlan) => USE_NATIVE_IAP
    ? storeProductForPlan(plan)?.priceString || '—'
    : catalogPriceText(catalogProduct(catalog, selectedTier, plan));

  const planLabel = (plan: BillingPlan) =>
    plan === 'weekly' ? t('paywall.weekly') : plan === 'monthly' ? t('paywall.monthly') : t('paywall.yearly');

  const cadenceLabel = (plan: BillingPlan) =>
    plan === 'weekly'
      ? t('paywall.billedWeekly')
      : plan === 'monthly'
        ? t('paywall.billedMonthly')
        : t('paywall.billedYearly', { defaultValue: 'Billed yearly' });

  // Admin override wins when set; otherwise the built-in translated copy.
  const copy = (override: string, fallback: string) => override || fallback;
  const accent = paywall.accentColor || ACCENT;

  // Common paid tools, without the legacy single-tier promise of unlimited use.
  const benefits = autoApplyUpgrade && autoApplyLimit !== undefined ? [
    `${autoApplyLimit} Auto Apply attempts per month`,
  ] : [
    t('paywall.features.premiumTemplates'),
    t('paywall.features.aiTailoring'),
    t('paywall.features.pdfExport'),
  ];

  // Everything compared on one axis: what the plan costs per week.
  const perWeekOf = (plan: BillingPlan) => {
    const price = displayPrice(plan);
    return plan === 'weekly' ? price : plan === 'monthly' ? price / 4.33 : price / 52;
  };

  // Real savings against the weekly rate — the honest baseline, since weekly is
  // the most expensive way to buy the same thing.
  const savingsPct = (plan: BillingPlan) => {
    const baseline = perWeekOf('weekly');
    const rate = perWeekOf(plan);
    if (baseline <= 0 || rate >= baseline) return 0;
    return Math.round((1 - rate / baseline) * 100);
  };

  // A chip on every card means a chip on none of them. Admin copy still wins,
  // but the built-in badge now only appears where there's a fact to state.
  const planBadge = (plan: BillingPlan) => {
    const override =
      plan === 'weekly' ? paywall.badgeWeekly : plan === 'monthly' ? paywall.badgeMonthly : paywall.badgeYearly;
    if (override) return override;
    const pct = savingsPct(plan);
    return pct >= 5 ? t('paywall.savePct', { pct }) : '';
  };

  const bestValuePlan = displayedPlans.filter(plan => displayPrice(plan) > 0).reduce<BillingPlan | null>((best, plan) =>
    !best || perWeekOf(plan) < perWeekOf(best) ? plan : best, null,
  );


  // Lite and Pro members can still compare and upgrade to higher tiers.
  // Scholar users should see their active state instead of another plan
  // purchase surface.
  // planTier is canonical. isPro is a backwards-compatible fallback for
  // older/mocked status providers that have not supplied planTier yet.
  const canUpgrade = autoApplyUpgrade ? displayedTiers.length > 0 : planTier == null
    ? !isPro
    : planTier === 'none' || planTier === 'lite' || planTier === 'pro';

  if (proLoading || (autoApplyUpgrade && !!userId &&
      (allowance === undefined || (USE_NATIVE_IAP && purchaseRecoveryOwner !== userId)))) {
    return (
      <View style={[styles.container, { backgroundColor: CANVAS }]}>
        <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
          <ScreenHeader flat title={t('paywall.title')} showBack />
          <View style={styles.centered}>
            <BrandedLoader label={t('paywall.loading')} />
          </View>
        </SafeAreaView>
      </View>
    );
  }
  if (autoApplyUpgrade && (paymentStatus || !canUpgrade)) {
    const remaining = allowance ? Math.max(0, allowance.monthlyLimit - allowance.used) : 0;
    return <View style={[styles.container, { backgroundColor: CANVAS }]}>
      <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
        <ScreenHeader flat title="Auto Apply plans" showBack />
        <View style={[styles.centered, { paddingHorizontal: 20, gap: 16 }]}>
          <Text accessibilityLiveRegion="polite" style={{ color: visualTokens.commerce.text, textAlign: 'center' }}>
            {paymentStatus === 'pending' ? 'The store accepted your purchase. Edutu is waiting for payment confirmation.'
              : !allowance ? 'Could not load your Auto Apply allowance.'
              : remaining > 0 ? `You have ${remaining} Auto Apply ${remaining === 1 ? 'attempt' : 'attempts'} available this month.`
                : paymentStatus === 'confirmed' ? 'Your plan is active. Your current Auto Apply allowance has no attempts available.'
                  : 'There are no plans that add Auto Apply attempts for your account right now.'}
          </Text>
          {paymentStatus === 'pending' && <TouchableOpacity accessibilityRole="button" disabled={purchasing}
            style={{ minHeight: 44, justifyContent: 'center' }}
            onPress={() => retryProFulfillmentRef.current(finishAutoApplyPayment)}>
            <Text style={{ color: ACCENT }}>{purchasing ? 'Checking payment…' : 'Check payment'}</Text>
          </TouchableOpacity>}
          {paymentStatus !== 'pending' && (!allowance || (paymentStatus === 'confirmed' && !remaining)) && Boolean(userId) &&
            <TouchableOpacity accessibilityRole="button" style={{ minHeight: 44, justifyContent: 'center' }} onPress={() => {
              setAllowanceState(null);
              void refreshAllowance();
            }}>
              <Text style={{ color: ACCENT }}>{allowance ? 'Refresh allowance' : 'Try again'}</Text>
            </TouchableOpacity>}
          <TouchableOpacity accessibilityRole="button" onPress={() => {
            if (router.canGoBack()) router.back();
            else router.replace('/my-plan');
          }}>
            <Text style={{ color: ACCENT }}>Back to Auto Apply</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    </View>;
  }

  // Full-screen tilted mosaic of real opportunity posters behind everything
  // (reference style): imagery owns the top ~60%, then a scrim melts it into
  // the near-black canvas where the copy, plan cards, and CTA live.
  const tileWidth = screenWidth * 0.44;
  // Tie the tile to viewport height so three rows always reach the scrim.
  const tileHeight = Math.max(screenWidth * 0.34, screenHeight * 0.16);
  // Cycle whatever posters we have into a full 3×3. With only 4–5 cached
  // images the columns came out ragged and the mosaic stopped a third of the
  // way down, leaving the bald slab of canvas under the hero.
  const tiles = heroImages.length
    ? Array.from({ length: 9 }, (_, index) => heroImages[index % heroImages.length])
    : [];
  // Headline tracks the viewport (clamped) instead of a fixed 30pt: big on
  // large phones, small enough on short ones that nothing gets clipped.
  const headlineSize = Math.round(Math.min(compact ? 24 : 28, screenWidth * 0.071));
  const headlineType = { fontSize: headlineSize, lineHeight: Math.round(headlineSize * 1.2) };
  const collage = paywall.heroStyle !== 'gradient' && heroImages.length >= 3 && (
    <View style={styles.collageWrap} pointerEvents="none">
      <View
        style={[
          styles.collageGrid,
          { width: screenWidth * 1.45, marginLeft: -screenWidth * 0.22, marginTop: -tileHeight * 0.35 },
        ]}
      >
        {[0, 1, 2].map((column) => (
          <View key={column} style={[styles.collageColumn, column === 1 && { marginTop: -tileHeight * 0.45 }]}>
            {tiles
              .filter((_, index) => index % 3 === column)
              .map((url, row) => (
                <Image
                  key={`${column}-${row}`}
                  source={{ uri: url }}
                  style={[styles.collageImage, { width: tileWidth, height: tileHeight }]}
                  resizeMode="cover"
                />
              ))}
          </View>
        ))}
      </View>
      {/* Scrim: darker band up top so the headline stays legible over the
          posters, clearer in the middle so the imagery shows, solid canvas by
          ~60% down where the copy, plans and CTA now live. */}
      <View style={[StyleSheet.absoluteFill, { backgroundColor: CANVAS, opacity: 0.86 }]} />
    </View>
  );

  return (
    <View style={[styles.container, { backgroundColor: CANVAS }]}>
      {collage}

      {/* Fixed one-screen layout — no scrolling. The stack is bottom-anchored:
          leftover space can only ever land ABOVE the copy (where the collage
          wants it), never as a slab in the middle, and an oversized stack
          slides up under the hero instead of pushing the CTA off-screen. */}
      <View
        style={[
          styles.pageContent,
          {
            paddingTop: insets.top + 52,
            paddingBottom: Math.max(insets.bottom, 12),
            paddingHorizontal: 18,
          },
        ]}
      >
        {/* TOP: brand + headline live up in the gradient / collage area */}
        <View style={styles.topGroup}>
          <View style={styles.brandRow}>
            <Text style={styles.brandText}>edutu</Text>
          </View>

          {/* Two-tone headline over the collage. Sized off the viewport so long
              admin copy stays on two lines instead of stealing vertical space. */}
          <View style={styles.headline}>
            <Text style={[styles.headlineLine, headlineType, { color: accent }]} numberOfLines={2}>
              {autoApplyUpgrade ? 'Get more Auto Apply attempts' : planTier === 'pro' || planTier === 'scholar'
                ? t('paywall.premiumIsActive')
                : planTier === 'lite'
                  ? 'You are on Lite — upgrade to Pro for 10× more daily usage.'
                  : copy(paywall.heroLine1, t('paywall.heroLine1'))}
            </Text>
            {canUpgrade && !autoApplyUpgrade && (
              <Text style={[styles.headlineLine, headlineType, { color: visualTokens.commerce.text }]} numberOfLines={2}>
                {selectedTier === 'pro' ? copy(paywall.heroLine2, t('paywall.heroLine2')) : t('paywall.tierHeadline', { defaultValue: 'Go {{tier}} with Edutu', tier: selectedTier === 'lite' ? 'Lite' : 'Scholar' })}
              </Text>
            )}
          </View>
          {!canUpgrade ? (
            <Text style={styles.subtitle} numberOfLines={2}>
              {t('paywall.heroActive')}
            </Text>
          ) : (
            <>
              {/* The subtitle paragraph is deliberately NOT rendered here: it
                  restates the bullets below almost word for word. The unlock
                  list is the value block — one voice, not two. */}
              <View style={styles.benefits}>
                {benefits.map((benefit) => (
                  <View key={benefit} style={styles.benefitRow}>
                    <Check size={11} color={accent} strokeWidth={3.2} />
                    {/* Two lines: the translated feature strings run long in
                        several locales and truncation reads as a bug. */}
                    <Text style={styles.benefitText} numberOfLines={2}>
                      {benefit}
                    </Text>
                  </View>
                ))}
              </View>
            </>
          )}
        </View>

        {/* BOTTOM: plans, CTA, legal */}
        <View style={styles.bottomGroup}>
        {canUpgrade ? (
          <>
            {autoApplyUpgrade && allowanceChanged && <Text accessibilityRole="alert" style={{ color: TEXT_DIM }}>
              Your Auto Apply options changed. Review the updated plans before continuing.
            </Text>}
            {!canPurchase && !catalogLoading && !iapLoading && (
              <Text accessibilityRole="alert" style={{ color: TEXT_DIM, textAlign: 'center', marginBottom: 10 }}>
                {!catalog ? 'Plans are temporarily unavailable.'
                  : USE_NATIVE_IAP ? 'This store plan is not available at the web price yet.' : 'Checkout is temporarily unavailable.'}
              </Text>
            )}
            {catalogError && (
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel={t('paywall.retryPlans', { defaultValue: 'Retry loading plans' })}
                onPress={USE_NATIVE_IAP ? retryIapOfferings : retryCatalog}
              >
                <Text style={{ color: TEXT_DIM, textAlign: 'center', marginBottom: 10 }}>
                  {t('common:actions.tryAgain')}
                </Text>
              </TouchableOpacity>
            )}
            <View style={styles.tierToggle}>
              {displayedTiers.map((tier) => (
                <TouchableOpacity
                  key={tier}
                  disabled={checkingAllowance}
                  onPress={() => setSelectedTier(tier)}
                  style={[styles.tierOption, selectedTier === tier && { backgroundColor: accent }]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: selectedTier === tier }}
                >
                  <Text style={[styles.tierOptionText, selectedTier === tier && { color: CANVAS }]}>
                    {tier === 'lite' ? 'Lite' : tier === 'pro' ? 'Pro' : 'Scholar'}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            {/* Plan name, rate, total and billing cadence */}
            <View style={styles.planRow}>
              {displayedPlans.map((plan) => {
                const active = selectedPlan === plan;
                const badge = planBadge(plan);
                return (
                  <TouchableOpacity
                    key={plan}
                    disabled={checkingAllowance}
                    onPress={() => {
                      userPickedPlanRef.current = true;
                      setSelectedPlan(plan);
                    }}
                    activeOpacity={0.85}
                    style={[
                      styles.planCard,
                      active && styles.planCardActive,

                      // The cheapest-per-week card keeps a faint accent edge
                      // even unselected, so the recommendation survives the
                      // user tapping something else.
                      { borderColor: active ? accent : plan === bestValuePlan ? `${accent}55` : CARD_BORDER },
                    ]}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    accessibilityLabel={planLabel(plan)}
                  >
                    {/* Reserve space for factual savings so prices stay aligned. */}
                    <View style={styles.planBadgeSlot}>
                      {Boolean(badge) && (
                        <Text
                            style={[styles.planBadgeText, { color: active ? accent : TEXT_DIM }]}
                            numberOfLines={1}
                          >
                            {badge}
                          </Text>
                      )}
                    </View>
                    <Text style={styles.planName} numberOfLines={1} adjustsFontSizeToFit>
                      {planLabel(plan)}
                    </Text>
                    {/* Per-week is the comparison axis, so it's the big number;
                        the amount actually charged sits right under it. Both are
                        legible — the total is no longer the loudest thing here. */}
                    <Text style={[styles.planRate, active && { color: accent }]} numberOfLines={1} adjustsFontSizeToFit>
                      {displayPriceText(plan) === '—' ? '—' : t('paywall.perWeek', { price: formatMoney(Math.round(perWeekOf(plan) * 100) / 100, displayCurrency(plan)) })}
                    </Text>
                    <View style={styles.planDivider} />
                    <Text style={styles.planTotal} numberOfLines={1} adjustsFontSizeToFit>
                      {displayPriceText(plan)}
                    </Text>
                    <Text style={styles.planCadence} numberOfLines={1}>
                      {cadenceLabel(plan)}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* Big white CTA (reference style) */}
            <TouchableOpacity
              activeOpacity={0.9}
              // Only ever disabled while something is genuinely in flight. When
              // store products are missing the button stays live and its tap
              // opens the retry/restore dialog.
              disabled={checkingAllowance || redirecting || purchasing || catalogLoading || (!USE_NATIVE_IAP && !canPurchase) || (USE_NATIVE_IAP && iapLoading)}
              onPress={handleCheckout}
              style={[
                styles.ctaButton,
                USE_NATIVE_IAP && !iapLoading && !canPurchase && styles.ctaButtonDisabled,
              ]}
            >
              {(checkingAllowance || redirecting || purchasing || catalogLoading || (USE_NATIVE_IAP && iapLoading)) ? (
                <ActivityIndicator color={CANVAS} />
              ) : (
                <Text style={styles.ctaText} numberOfLines={1} adjustsFontSizeToFit>
                  {autoApplyUpgrade && !canPurchase
                    ? USE_NATIVE_IAP ? 'Check store availability' : 'Checkout unavailable'
                    : t('paywall.startPlan', {
                      defaultValue: 'Start {{plan}} — {{price}}',
                      plan: `${selectedTier[0].toUpperCase()}${selectedTier.slice(1)} ${planLabel(selectedPlan)}`,
                      price: displayPriceText(selectedPlan),
                    })}
                </Text>
              )}
            </TouchableOpacity>

            {/* One-off Season Pass — a single charge that grants Pro for a
                fixed run of days. Hidden unless it's actually for sale on this
                platform (admin flag on web; a real RC product on device). */}
            {seasonForSale && (
              <TouchableOpacity
                activeOpacity={0.9}
                disabled={redirecting || purchasing}
                onPress={handleSeason}
                style={[styles.seasonButton, { borderColor: accent }]}
                accessibilityRole="button"
                accessibilityLabel={pricing.seasonPass.label}
              >
                <View style={styles.seasonTextWrap}>
                  <Text style={styles.seasonTitle} numberOfLines={1}>
                    {pricing.seasonPass.label}
                  </Text>
                  <Text style={styles.seasonSub} numberOfLines={1}>
                    {t('paywall.seasonDuration', {
                      count: pricing.seasonPass.durationDays,
                      defaultValue: '{{count}}-day Pro access',
                    })}
                  </Text>
                </View>
                <Text style={[styles.seasonPrice, { color: accent }]} numberOfLines={1}>
                  {seasonPriceText}
                </Text>
              </TouchableOpacity>
            )}

            {/* The three questions every paywall gets asked, answered in one
                row instead of nowhere. */}
            <View style={styles.trustRow}>
              {[
                t('paywall.trustCancel', { defaultValue: 'Cancel anytime' }),
                t('paywall.trustSecure', { defaultValue: 'Secure payment' }),
                ...(!autoApplyUpgrade ? [t('paywall.trustInstant', { defaultValue: 'Instant access' })] : []),
              ].map((item, index) => (
                <React.Fragment key={item}>
                  {index > 0 && <View style={styles.trustDot} />}
                  <Text style={styles.trustText} numberOfLines={1}>
                    {item}
                  </Text>
                </React.Fragment>
              ))}
            </View>

            {/* Distinguish a permanent build configuration gap from a
                transient store/network failure. Only the latter can recover
                through retry and restore actions. */}
            {USE_NATIVE_IAP && !iapLoading && !canPurchase && (
              iapBuildConfigured ? (
                <TouchableOpacity
                  activeOpacity={0.7}
                  onPress={retryIapOfferings}
                  accessibilityRole="button"
                  hitSlop={{ top: 6, bottom: 6 }}
                >
                  <Text style={styles.secureNote} numberOfLines={2}>
                    {iapBlockedMessage}
                  </Text>
                  <Text style={styles.retryLink} numberOfLines={1}>
                    {t('common:actions.tryAgain')}
                  </Text>
                </TouchableOpacity>
              ) : (
                <Text style={styles.secureNote} numberOfLines={2}>
                  {iapBlockedMessage}
                </Text>
              )
            )}

            {/* Apple REQUIRES the auto-renew disclosure when charging via
                StoreKit — kept only on that path; the web/Paystack note is gone. */}
            {iapActive && (
              <Text style={styles.secureNote} numberOfLines={2}>
                {t('paywall.renewalNote')}
              </Text>
            )}

            {/* Both links are required alongside an auto-renewing subscription
                (App Store review guideline 3.1.2) — "T&Cs apply" isn't enough. */}
            <View style={styles.legalRow}>
              <TouchableOpacity
                activeOpacity={0.7}
                onPress={() => void Linking.openURL('https://edutu.org/terms')}
                hitSlop={{ top: 8, bottom: 8 }}
                accessibilityRole="link"
              >
                <Text style={styles.legalText}>{t('paywall.terms')}</Text>
              </TouchableOpacity>
              <View style={styles.trustDot} />
              <TouchableOpacity
                activeOpacity={0.7}
                onPress={() => void Linking.openURL('https://edutu.org/privacy')}
                hitSlop={{ top: 8, bottom: 8 }}
                accessibilityRole="link"
              >
                <Text style={styles.legalText}>{t('paywall.privacy')}</Text>
              </TouchableOpacity>
            </View>
          </>
        ) : (
          <>
            <TouchableOpacity activeOpacity={0.9} onPress={handleManage} style={styles.manageButton}>
              <Settings2 size={18} color={visualTokens.commerce.text} />
              <Text style={styles.manageText}>{t('paywall.manageSubscription')}</Text>
            </TouchableOpacity>
            <TouchableOpacity activeOpacity={0.85} onPress={() => router.back()} style={styles.textButton}>
              <Text style={styles.textButtonLabel}>{t('paywall.backToApp')}</Text>
            </TouchableOpacity>
          </>
        )}
        </View>
      </View>


      {/* Overlay controls pinned to the very top of the page. Rendered as a
          sibling of pageContent (not a child): RN offsets absolutely-positioned
          children by the parent's padding, which was pushing this row down by
          an extra safe-area + 56. */}
      <View style={[styles.topRow, { top: insets.top + 10 }]}>
        <TouchableOpacity
          onPress={() => router.back()}
          activeOpacity={0.7}
          style={styles.closeButton}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityRole="button"
          accessibilityLabel={t('paywall.notNow')}
        >
          <X size={19} color="rgba(255,255,255,0.85)" />
        </TouchableOpacity>
        {USE_NATIVE_IAP && userId && canUpgrade && iapBuildConfigured ? (
          <TouchableOpacity
            onPress={handleRestore}
            disabled={restoring}
            activeOpacity={0.7}
            style={styles.restoreButton}
            hitSlop={{ top: 8, bottom: 8 }}
            accessibilityRole="button"
            accessibilityLabel={t('paywall.restore')}
          >
            {/* A spinner, not a label swap — "Loading premium…" was the wrong
                sentence for a restore, and the pill jumped width mid-tap. */}
            {restoring ? (
              <ActivityIndicator size="small" color="rgba(255,255,255,0.75)" />
            ) : (
              <Text style={styles.restoreText} numberOfLines={1}>
                {t('paywall.restore')}
              </Text>
            )}
          </TouchableOpacity>
        ) : null}
      </View>

      {/* Dev-only visual preview; it does not create a payment or entitlement. */}
      {__DEV__ ? (
        <View style={[styles.devTools, { top: insets.top + 8 }]}>
          <TouchableOpacity
            onPress={() => setShowCelebration(true)}
            style={styles.devPreviewBtn}
            accessibilityLabel="Preview premium celebration"
          >
            <Text style={styles.devPreviewLabel}>🎉 Preview</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      <PremiumCelebration
        visible={showCelebration}
        accent={accent}
        onClose={() => {
          setShowCelebration(false);
          // A real purchase pushes this screen, so popping returns the user to
          // where they upgraded from. Dev preview just pops the paywall (fine).
          if (router.canGoBack()) router.back();
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  safeArea: { flex: 1 },
  devTools: {
    position: 'absolute',
    right: 12,
    zIndex: 50,
    flexDirection: 'row',
    gap: 8,
  },
  devPreviewBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: 'rgba(139,157,255,0.9)',
  },
  devPreviewLabel: { color: visualTokens.commerce.text, fontSize: 12, fontWeight: '500' },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  pageContent: { flex: 1, justifyContent: 'flex-end' },

  // ── Background collage ──
  collageWrap: { ...StyleSheet.absoluteFillObject, overflow: 'hidden' },
  collageGrid: {
    flexDirection: 'row',
    gap: 10,
    transform: [{ rotate: '-8deg' }],
  },
  collageColumn: { gap: 10 },
  collageImage: {
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.06)',
  },

  // ── Top controls ──
  topRow: {
    position: 'absolute',
    left: 18,
    right: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    zIndex: 5,
  },
  // Both controls share one glass treatment so the row reads as a pair of
  // chrome affordances rather than a button and some loose white text.
  closeButton: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.38)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.16)',
  },
  // Relevant to a small minority of visitors — present, reachable, but no
  // longer competing with the CTA for attention.
  restoreButton: {
    minHeight: 34,
    minWidth: 96,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 13,
    borderRadius: 17,
    backgroundColor: 'rgba(0,0,0,0.38)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.16)',
  },
  restoreText: { color: 'rgba(255,255,255,0.72)', fontSize: 12.5, fontWeight: '500' },

  // ── Layout groups ──
  // Nothing here flexes: the stack is bottom-anchored (pageContent uses
  // justifyContent: 'flex-end'), so slack collects above the copy in the
  // collage — never as a void between the two groups.
  topGroup: { marginBottom: 18 },
  bottomGroup: {},

  // ── Copy ──
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginBottom: 8,
  },
  brandText: { color: visualTokens.commerce.text, fontSize: 20, fontWeight: '500', letterSpacing: -0.5 },
  headline: { alignItems: 'center', marginBottom: 8 },
  headlineLine: {
    fontWeight: '500',
    letterSpacing: -0.6,
    textAlign: 'center',
    // Sits directly over the poster collage — keep it legible on busy tiles.
    textShadowColor: 'rgba(0,0,0,0.55)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 10,
  },
  subtitle: {
    color: 'rgba(255,255,255,0.72)',
    fontSize: 13.5,
    lineHeight: 19,
    textAlign: 'center',
    paddingHorizontal: 18,
    marginBottom: 16,
    textShadowColor: 'rgba(0,0,0,0.45)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 8,
  },

  // ── Benefits ──
  // Left-aligned rows inside a centred block: a centred checklist has no
  // common edge for the eye to run down.
  benefits: { alignSelf: 'center', gap: 8, paddingHorizontal: 4 },
  benefitRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  benefitText: {
    color: 'rgba(255,255,255,0.90)',
    fontSize: 13.5,
    fontWeight: '500',
    flexShrink: 1,
  },

  // ── Plan cards ──
  tierToggle: {
    flexDirection: 'row',
    alignSelf: 'center',
    width: '100%',
    maxWidth: 342,
    borderRadius: 12,
    padding: 3,
    marginBottom: 12,
    backgroundColor: 'rgba(255,255,255,0.10)',
  },
  tierOption: {
    flex: 1,
    minWidth: 0,
    paddingHorizontal: 4,
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: 'center',
  },
  tierOptionText: { color: 'rgba(255,255,255,0.78)', fontSize: 12, fontWeight: '500' },
  planRow: { flexDirection: 'row', gap: 9, marginBottom: 14, alignItems: 'flex-end' },
  planCard: {
    flex: 1,
    borderRadius: 20,
    borderWidth: 1.5,
    backgroundColor: CARD_BG,
    paddingHorizontal: 6,
    paddingTop: 10,
    paddingBottom: 10,
    alignItems: 'center',
  },
  planCardActive: {
    borderWidth: 2.5,
    paddingTop: 14,
    paddingBottom: 14,
  },
  planBadgeSlot: { height: 21, justifyContent: 'center', marginBottom: 6, maxWidth: '100%' },
  // Tight tracking so "SAVE 42%" fits a third of the row without the ellipsis
  // the previous scale forced.
  planBadgeText: { fontSize: 9, fontWeight: '500', letterSpacing: 0.3, },
  planName: { color: 'rgba(255,255,255,0.72)', fontSize: 13, fontWeight: '500', marginBottom: 5 },
  planRate: { color: visualTokens.commerce.text, fontSize: 17, fontWeight: '500', letterSpacing: -0.3 },
  planDivider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255,255,255,0.14)',
    alignSelf: 'stretch',
    marginTop: 8,
    marginBottom: 7,
  },
  planTotal: { color: 'rgba(255,255,255,0.94)', fontSize: 13.5, fontWeight: '500' },
  planCadence: { color: TEXT_DIM, fontSize: 10.5, fontWeight: '500', marginTop: 2 },
  // ── CTA + legal ──
  ctaButton: {
    minHeight: 54,
    borderRadius: 16,
    backgroundColor: visualTokens.commerce.text,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
  },
  ctaButtonDisabled: { opacity: 0.5 },
  ctaText: { color: CANVAS, fontSize: 16, fontWeight: '500', letterSpacing: 0.3 },
  seasonButton: {
    marginTop: 10,
    minHeight: 54,
    borderRadius: 16,
    borderWidth: 1.5,
    backgroundColor: CARD_BG,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  seasonTextWrap: { flex: 1, paddingRight: 12 },
  seasonTitle: { color: visualTokens.commerce.text, fontSize: 15, fontWeight: '500' },
  seasonSub: { color: TEXT_DIM, fontSize: 12, fontWeight: '500', marginTop: 2 },
  seasonPrice: { fontSize: 15, fontWeight: '500' },
  secureNote: {
    color: TEXT_DIM,
    fontSize: 11,
    lineHeight: 15,
    textAlign: 'center',
    marginTop: 8,
    paddingHorizontal: 10,
  },
  // Reads as a link (brighter, underlined) so the recovery from an unbuyable
  // CTA looks pressable instead of like more fine print.
  retryLink: {
    color: 'rgba(255,255,255,0.86)',
    fontSize: 12,
    fontWeight: '500',
    textAlign: 'center',
    textDecorationLine: 'underline',
    marginTop: 3,
  },
  trustRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 10,
  },
  trustText: { color: 'rgba(255,255,255,0.62)', fontSize: 11.5, fontWeight: '500' },
  trustDot: {
    width: 3,
    height: 3,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.32)',
  },
  legalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    minHeight: 26,
    marginTop: 4,
  },
  legalText: {
    color: 'rgba(255,255,255,0.42)',
    fontSize: 11.5,
    fontWeight: '500',
  },

  // ── Pro-active state ──
  manageButton: {
    minHeight: 54,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: CARD_BORDER,
    backgroundColor: CARD_BG,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  manageText: { color: visualTokens.commerce.text, fontSize: 15, fontWeight: '500' },
  textButton: { minHeight: 44, alignItems: 'center', justifyContent: 'center', marginTop: 4 },
  textButtonLabel: { color: TEXT_DIM, fontSize: 15, fontWeight: '500' },
});
