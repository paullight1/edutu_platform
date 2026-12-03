import React from 'react';
import { InboxProvider } from '../components/context/InboxContext';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { Alert, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { fetchSubscriptionCatalog } from '../lib/subscriptionCatalog';

const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockGetToken = jest.fn().mockResolvedValue('token');
const mockFetchSavedOpportunities = jest.fn();
const mockUnsaveOpportunity = jest.fn().mockResolvedValue(true);
const mockMarkAsRead = jest.fn().mockResolvedValue(undefined);
const mockRefreshNotifications = jest.fn().mockResolvedValue(undefined);
const mockDeleteNotification = jest.fn().mockResolvedValue(undefined);
const mockAutoApplyAllowance = jest.fn();
let mockPaywallSource: string | undefined;
const mockRefreshCredits = jest.fn().mockResolvedValue(undefined);
const mockUpdateGoal = jest.fn().mockResolvedValue(undefined);
const mockDeleteGoal = jest.fn().mockResolvedValue(undefined);
const mockInitRevenueCat = jest.fn().mockResolvedValue(false);
let mockRevenueCatBuildConfigured = true;
const mockGetOfferings = jest.fn();
const mockPurchasePackage = jest.fn();
const mockCreatePurchaseFulfillmentCheck = jest.fn();
const mockHasProcessedPlaySandboxSubscriptions = jest.fn();
const mockHasRestoredServerEntitlement = jest.fn();
const mockConfirmPurchase = jest.fn();
const mockRestorePurchases = jest.fn();
const mockFetchMarketplaceEntitlements = jest.fn().mockResolvedValue([]);

let mockUserState: {
  user: {
    id: string;
    passwordEnabled?: boolean;
    externalAccounts?: Array<{ provider: string }>;
    unsafeMetadata?: { onboardingComplete?: boolean };
  } | null;
};
let mockSavedBookmarks: Array<{
  id: string;
  opportunity_id: string;
  title: string;
  organization: string;
  deadline: string | null;
  category?: string | null;
  location?: string | null;
  image?: string | null;
  match_score?: number | null;
  created_at?: string | null;
}>;
let mockNotifications: Array<{
  id: string;
  kind: string;
  title: string;
  body: string;
  severity?: string;
  metadata?: Record<string, unknown>;
  createdAt: string;
  readAt: string | null;
}>;
let mockUnreadCount = 0;
let mockCredits = 0;
let mockCreditsLoading = false;
let mockTransactions: Array<{
  id: string;
  amount: number;
  description?: string;
  type?: string;
  created_at: string;
}> = [];
let mockIsPro = false;
let mockProLoading = false;
let mockGoals: Array<{
  id: string;
  title: string;
  status: string;
  source: string;
  deadline?: string | null;
  notification_id?: string | null;
  progress?: number;
  opportunity_title?: string | null;
}> = [];
let mockGoalsLoading = false;
let mockGoalBookmarkRows: Array<{ id: string; opportunity_id: string }> = [];

jest.mock('expo-router', () => {
  const React = require('react');
  return {
    useRouter: () => ({ push: mockPush, replace: mockReplace }),
    useLocalSearchParams: () => ({ source: mockPaywallSource }),
    useFocusEffect: (callback: () => void) => React.useEffect(callback, [callback]),
    Link: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  };
});

jest.mock('@clerk/clerk-expo', () => ({
  useAuth: () => ({ getToken: mockGetToken }),
  useUser: () => mockUserState,
}));

jest.mock('../components/context/ThemeContext', () => ({
  useTheme: () => ({
    colors: {
      ...require('../test-utils/themeColors').TEST_THEME_COLORS,
      background: '#FFFFFF',
      foreground: '#111827',
      textSecondary: '#64748B',
      card: '#FFFFFF',
      border: '#E5E7EB',
      accent: '#2563EB',
    },
    isDark: false,
  }),
}));

jest.mock('lucide-react-native', () => {
  const React = require('react');
  const { Text } = require('react-native');
  const icon = (name: string) => () => <Text>{name}</Text>;
  return new Proxy(
    { __esModule: true },
    {
      get: (_target, prop) => {
        if (prop === '__esModule') return true;
        if (typeof prop === 'string') return icon(prop);
        return undefined;
      },
    },
  );
});

jest.mock('expo-linear-gradient', () => ({
  LinearGradient: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

jest.mock('../components/ui/ScreenHeader', () => ({
  ScreenHeader: ({ title, subtitle, right, showBack }: { title: string; subtitle?: string; right?: React.ReactNode; showBack?: boolean }) => {
    const React = require('react');
    const { Text, View } = require('react-native');
    return (
      <View>
        {showBack ? <Text>Back</Text> : null}
        <Text>{title}</Text>
        {subtitle ? <Text>{subtitle}</Text> : null}
        {right}
      </View>
    );
  },
}));

jest.mock('../components/ui/ErrorBoundary', () => ({
  ErrorBoundary: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

jest.mock('../components/ui/EmptyState', () => ({
  EmptyState: ({ variant, title, description, actionLabel, onAction }: {
    variant?: string;
    title?: string;
    description?: string;
    actionLabel?: string;
    onAction?: () => void;
  }) => {
    const React = require('react');
    const { Text, View, TouchableOpacity } = require('react-native');
    return (
      <View>
        <Text>{title || (variant === 'saved' ? 'No saved opportunities' : 'Empty state')}</Text>
        {description ? <Text>{description}</Text> : null}
        {actionLabel ? (
          <TouchableOpacity onPress={onAction}>
            <Text>{actionLabel}</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    );
  },
}));

jest.mock('../components/ui/Skeleton', () => ({
  OpportunityCardSkeleton: () => {
    const React = require('react');
    const { Text } = require('react-native');
    return <Text>Opportunity skeleton</Text>;
  },
}));

jest.mock('../components/ui/BrandedLoader', () => ({
  BrandedLoader: ({ label }: { label?: string }) => {
    const React = require('react');
    const { Text } = require('react-native');
    return <Text>{label || 'Loading'}</Text>;
  },
}));

jest.mock('../components/ui/AdBanner', () => ({
  AdBanner: ({
    config,
    onPress,
    onClose,
    showClose,
  }: {
    config: { title: string; subtitle: string; actionLabel: string };
    onPress?: () => void;
    onClose?: () => void;
    showClose?: boolean;
  }) => {
    const React = require('react');
    const { Text, View, TouchableOpacity } = require('react-native');
    return (
      <View>
        <Text>{config.title}</Text>
        <Text>{config.subtitle}</Text>
        <TouchableOpacity onPress={onPress}>
          <Text>{config.actionLabel}</Text>
        </TouchableOpacity>
        {showClose ? (
          <TouchableOpacity onPress={onClose}>
            <Text>Close</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    );
  },
}));

jest.mock('../components/goals', () => ({
  GoalCard: ({ goal }: { goal: { title: string } }) => {
    const React = require('react');
    const { Text } = require('react-native');
    return <Text>{goal.title}</Text>;
  },
  GoalCalendar: ({ goals, opportunities }: { goals: Array<unknown>; opportunities: Array<unknown> }) => {
    const React = require('react');
    const { Text } = require('react-native');
    return <Text>{`GoalCalendar:${goals.length}:${opportunities.length}`}</Text>;
  },
  UpcomingGoalCard: ({ goal }: { goal: { title: string } }) => {
    const React = require('react');
    const { Text } = require('react-native');
    return <Text>{goal.title}</Text>;
  },
  useFilteredGoals: ({ goals }: { goals: Array<unknown> }) => ({ filteredGoals: goals }),
}));

jest.mock('../packages/core/src/services/bookmarks', () => ({
  fetchSavedOpportunities: (...args: unknown[]) => mockFetchSavedOpportunities(...args),
  getCachedSavedOpportunities: jest.fn(async () => []),
  unsaveOpportunity: (...args: unknown[]) => mockUnsaveOpportunity(...args),
}));

jest.mock('../lib/supabase', () => ({
  supabase: {
    ...require('../test-utils/supabaseMock').createSupabaseMock(),
    from: jest.fn((table: string) => {
      if (table === 'bookmarks') {
        return {
          select: jest.fn(() => ({
            eq: jest.fn(async () => ({ data: mockGoalBookmarkRows, error: null })),
          })),
        };
      }

      return {
        select: jest.fn(() => ({
          eq: jest.fn(async () => ({ data: [], error: null })),
          in: jest.fn(async () => ({ data: [], error: null })),
        })),
      };
    }),
  },
}));

jest.mock('../lib/notifications', () => ({
  notificationService: {
    notify: jest.fn(),
    triggerHaptic: jest.fn().mockResolvedValue(undefined),
    scheduleGoalReminder: jest.fn().mockResolvedValue(undefined),
    cancelNotification: jest.fn().mockResolvedValue(undefined),
  },
}));

jest.mock('../lib/marketplaceEntitlements', () => ({
  fetchMarketplaceEntitlements: (...args: unknown[]) => mockFetchMarketplaceEntitlements(...args),
}));

jest.mock('@edutu/core/src/hooks/useNotifications', () => ({
  useNotifications: () => ({
    notifications: mockNotifications,
    unreadCount: mockUnreadCount,
    isLoading: false,
    refreshNotifications: mockRefreshNotifications,
    markAsRead: (...args: unknown[]) => mockMarkAsRead(...args),
    deleteNotification: (...args: unknown[]) => mockDeleteNotification(...args),
  }),
}), { virtual: true });

jest.mock('@edutu/core/src/hooks/useCredits', () => ({
  useCredits: () => ({
    credits: mockCredits,
    isLoading: mockCreditsLoading,
    transactions: mockTransactions,
    refreshCredits: (...args: unknown[]) => mockRefreshCredits(...args),
  }),
}), { virtual: true });

jest.mock('@edutu/core/src/hooks/useProStatus', () => ({
  useProStatus: () => ({
    isPro: mockIsPro,
    isLoading: mockProLoading,
    refreshStatus: jest.fn().mockResolvedValue(undefined),
  }),
}), { virtual: true });

jest.mock('@edutu/core/src/hooks/useGoals', () => ({
  useGoals: () => ({
    goals: mockGoals,
    isLoading: mockGoalsLoading,
    updateGoal: (...args: unknown[]) => mockUpdateGoal(...args),
    deleteGoal: (...args: unknown[]) => mockDeleteGoal(...args),
  }),
}), { virtual: true });

jest.mock('@edutu/core/src/services/opportunities', () => ({
  fetchOpportunities: jest.fn(),
  getCachedOpportunitiesSnapshot: jest.fn(async () => []),
}), { virtual: true });

jest.mock('../lib/subscriptionCatalog', () => ({
  ...jest.requireActual('../lib/subscriptionCatalog'),
  fetchSubscriptionCatalog: jest.fn(async () => ({ checkoutEnabled: true, products: [
    { productKey: 'pro_monthly_pass', amountMinor: 1500, currency: 'USD', renewalMode: 'recurring', validityDays: null },
  ] })),
}));

jest.mock('@edutu/core/src/services/productApi', () => {
  const actual = jest.requireActual('@edutu/core/src/services/productApi');
  return { ...actual, requestProductApi: (path: string, ...args: unknown[]) =>
    path === '/me/auto-apply/allowance' ? mockAutoApplyAllowance(...args) : actual.requestProductApi(path, ...args) };
});

jest.mock('@edutu/core/src/services/billingFulfillment', () => ({
  ...jest.requireActual('@edutu/core/src/services/billingFulfillment'),
  createPurchaseFulfillmentCheck: (...args: unknown[]) => mockCreatePurchaseFulfillmentCheck(...args),
  capturePurchaseFulfillmentBaseline: async (tier: string) => ({ tier }),
  hasFulfilledPurchase: (...args: unknown[]) => mockConfirmPurchase(...args),
  hasProcessedPlaySandboxSubscriptions: (...args: unknown[]) => mockHasProcessedPlaySandboxSubscriptions(...args),
  hasRestoredServerEntitlement: (...args: unknown[]) => mockHasRestoredServerEntitlement(...args),
}));

jest.mock('@edutu/core/src/services/payments', () => ({
  waitForServerFulfillment: (check: () => Promise<boolean>) => check(),
  isRevenueCatAvailableForBuild: () => mockRevenueCatBuildConfigured,
  initRevenueCat: (...args: unknown[]) => mockInitRevenueCat(...args),
  getOfferings: (...args: unknown[]) => mockGetOfferings(...args),
  getPlanPackages: async () => (await mockGetOfferings())?.availablePackages || [],
  purchasePackage: (...args: unknown[]) => mockPurchasePackage(...args),
  restorePurchases: (...args: unknown[]) => mockRestorePurchases(...args),
  purchaseCredits: jest.fn(async () => ({ success: true })),
  PRODUCTS: {
    PRO_MONTHLY: 'pro_monthly',
    PRO_YEARLY: 'pro_yearly',
    CREDITS_SMALL: 'credits_small',
    CREDITS_MEDIUM: 'credits_medium',
    CREDITS_LARGE: 'credits_large',
    CREDITS_XLARGE: 'credits_xlarge',
  },
  CREDIT_AMOUNTS: {
    credits_small: 50,
    credits_medium: 200,
    credits_large: 500,
    credits_xlarge: 1000,
  },
}), { virtual: true });

jest.mock('@edutu/core/src/utils/auth', () => ({
  toSafeUUID: (value: string) => `safe-${value}`,
}), { virtual: true });

jest.mock('@edutu/core/src/types/notification', () => ({}), { virtual: true });
jest.mock('@edutu/core/src/types/opportunity', () => ({}), { virtual: true });

const SavedScreen = require('../app/(app)/saved/index').default;
const NotificationsScreen = require('../app/(app)/notifications').default;
const WalletScreen = require('../app/(app)/wallet').default;
const GoalsDashboard = require('../app/(app)/goals/index').default;
const MyOpportunitiesScreen = require('../app/(app)/my-opportunities').default;
const PaywallScreen = require('../app/(app)/paywall').default;

function daysFromNow(days: number): string {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
}

describe('mobile engagement routes', () => {
  beforeEach(async () => {
    await AsyncStorage.removeItem('edutu:pending-auto-apply-purchase:user-1');
    mockPush.mockClear();
    mockReplace.mockClear();
    mockGetToken.mockClear();
    mockFetchSavedOpportunities.mockReset();
    mockUnsaveOpportunity.mockClear();
    mockMarkAsRead.mockClear();
    mockDeleteNotification.mockClear();
    mockRefreshCredits.mockClear();
    mockUpdateGoal.mockClear();
    mockDeleteGoal.mockClear();
    mockInitRevenueCat.mockClear();
    mockRevenueCatBuildConfigured = true;
    mockGetOfferings.mockClear();
    mockPurchasePackage.mockClear();
    mockCreatePurchaseFulfillmentCheck.mockReset().mockResolvedValue(mockConfirmPurchase);
    mockHasProcessedPlaySandboxSubscriptions.mockReset().mockResolvedValue(false);
    mockHasRestoredServerEntitlement.mockReset().mockResolvedValue(false);
    mockConfirmPurchase.mockReset().mockResolvedValue(false);
    mockAutoApplyAllowance.mockReset();
    mockPaywallSource = undefined;
    mockRestorePurchases.mockClear();
    mockFetchMarketplaceEntitlements.mockReset();
    mockFetchMarketplaceEntitlements.mockResolvedValue([]);
    mockSavedBookmarks = [];
    mockNotifications = [];
    mockUnreadCount = 0;
    mockCredits = 0;
    mockCreditsLoading = false;
    mockTransactions = [];
    mockIsPro = false;
    mockProLoading = false;
    mockGoals = [];
    mockGoalsLoading = false;
    mockGoalBookmarkRows = [];
    mockUserState = {
      user: {
        id: 'user-1',
        passwordEnabled: true,
        externalAccounts: [],
        unsafeMetadata: { onboardingComplete: true },
      },
    };
  });

  it('renders saved opportunities, filters them, and opens opportunity details', async () => {
    mockSavedBookmarks = [
      {
        id: 'bm-urgent',
        opportunity_id: 'opp-urgent',
        title: 'Global Fellowship',
        organization: 'Edutu',
        deadline: daysFromNow(3),
        category: 'Fellowship',
        location: 'Remote',
        image: '',
        match_score: 91,
        created_at: '2026-06-22T00:00:00.000Z',
      },
      {
        id: 'bm-upcoming',
        opportunity_id: 'opp-upcoming',
        title: 'Campus Internship',
        organization: 'Edutu',
        deadline: daysFromNow(14),
        category: 'Internship',
        location: 'Lagos',
        image: '',
        match_score: 78,
        created_at: '2026-06-22T00:00:00.000Z',
      },
    ];
    mockFetchSavedOpportunities.mockResolvedValue(mockSavedBookmarks);

    const { getAllByText, getByText, queryByText } = render(<SavedScreen />);

    await waitFor(() => expect(getByText('All (2)')).toBeTruthy(), { timeout: 10000 });
    expect(getByText('All (2)')).toBeTruthy();
    expect(getByText('Urgent (1)')).toBeTruthy();
    expect(getByText('Upcoming (1)')).toBeTruthy();
    expect(getByText('Global Fellowship')).toBeTruthy();
    expect(getByText('Campus Internship')).toBeTruthy();

    fireEvent.press(getByText('Urgent (1)'));
    await waitFor(() => expect(getByText('Global Fellowship')).toBeTruthy());
    expect(queryByText('Campus Internship')).toBeNull();

    fireEvent.press(getAllByText('View Details')[0]);
    expect(mockPush).toHaveBeenCalledWith('/opportunities/opp-urgent');

    fireEvent.press(getByText('Upcoming (1)'));
    await waitFor(() => expect(getByText('Campus Internship')).toBeTruthy());
    expect(queryByText('Global Fellowship')).toBeNull();
  });

  it('shows notification actions, password prompts, and read handling', async () => {
    mockUserState = {
      user: {
        id: 'user-1',
        passwordEnabled: false,
        externalAccounts: [{ provider: 'google' }],
        unsafeMetadata: { onboardingComplete: true },
      },
    };
    mockNotifications = [
      {
        id: 'notif-1',
        kind: 'goal-reminder',
        title: 'Finish your goal',
        body: 'Update your progress today',
        severity: 'info',
        metadata: {},
        createdAt: '2026-06-22T00:00:00.000Z',
        readAt: null,
      },
    ];
    mockUnreadCount = 1;

    const { getByText, getByRole, queryByText } = render(<InboxProvider><NotificationsScreen /></InboxProvider>);

    await waitFor(() => expect(getByText('Notifications')).toBeTruthy());
    expect(getByText('Add a password to your account')).toBeTruthy();
    expect(getByText('Set password')).toBeTruthy();
    expect(getByText('All')).toBeTruthy();
    expect(getByText('Unread (1)')).toBeTruthy();
    expect(getByText('Finish your goal')).toBeTruthy();

    fireEvent.press(getByText('Set password'));
    expect(mockPush).toHaveBeenCalledWith('/profile/settings');

    fireEvent.press(getByRole('button', { name: 'Unread (1)' }));
    expect(getByRole('button', { name: 'Unread (1)' }).props.accessibilityState.selected).toBe(true);
    expect(queryByText('Add a password to your account')).toBeNull();
    expect(queryByText('Edutu news and guides')).toBeNull();

    fireEvent.press(getByText('Finish your goal'));
    expect(mockMarkAsRead).toHaveBeenCalledWith('notif-1');
  });

  it.each([
    ['Auto Apply needs a PDF', 'The internship application needs a PDF to continue.'],
    ['Statement of purpose needed', 'The internship application needs your statement of purpose to continue.'],
  ])('opens the current Auto Apply attempt and marks the alert read for %s', (title, body) => {
    const id = 'a0000000-0000-4000-8000-000000000009';
    mockNotifications = [{
      id: 'auto-apply-1', kind: 'application-status', title,
      body, severity: 'info', readAt: null,
      createdAt: '2026-06-22T00:00:00.000Z',
      metadata: { source: 'auto-apply-action', attemptId: id, attemptVersion: 6, url: '/opportunities/wrong' },
    }];
    const { getByText } = render(<InboxProvider><NotificationsScreen /></InboxProvider>);
    expect(mockRefreshNotifications).toHaveBeenCalled();
    fireEvent.press(getByText(title));
    expect(mockMarkAsRead).toHaveBeenCalledWith('auto-apply-1');
    expect(mockPush).toHaveBeenCalledWith('/auto-apply/' + id + '?notice=6');
  });

  it('shows wallet balances, transactions, and paywall routes', async () => {
    mockCredits = 123;
    mockTransactions = [
      {
        id: 'tx-1',
        amount: 50,
        description: 'Referral bonus',
        type: 'credit',
        created_at: '2026-06-22T00:00:00.000Z',
      },
    ];
    mockIsPro = false;

    const { getAllByText, getByText } = render(<WalletScreen />);

    expect(getByText('Credits Balance')).toBeTruthy();
    expect(getByText('123')).toBeTruthy();
    expect(getByText('Recent Transactions')).toBeTruthy();
    expect(getByText('Referral bonus')).toBeTruthy();
    expect(getAllByText('Upgrade to Pro').length).toBeGreaterThan(0);
    expect(getAllByText('Buy Credits').length).toBeGreaterThan(0);
    await waitFor(() => expect(getByText('No marketplace access yet')).toBeTruthy());

    fireEvent.press(getAllByText('Upgrade to Pro')[0]);
    expect(mockPush).toHaveBeenCalledWith('/paywall');
  });

  it('renders goal dashboard empty states and routes to the key flows', async () => {
    mockGoals = [];
    mockGoalBookmarkRows = [];

    const { getByText } = render(<GoalsDashboard />);

    await waitFor(() => expect(getByText('Goals')).toBeTruthy());
    // Copy is outcome-shaped now, and the empty states name what is missing
    // rather than instructing the user to tap a plus icon this screen lacks.
    expect(getByText('Nothing tracked yet')).toBeTruthy();
    expect(getByText('My Opportunities')).toBeTruthy();
    expect(getByText('Have Opportunities to Share?')).toBeTruthy();
    expect(getByText('No plan steps yet')).toBeTruthy();
    expect(getByText("Nothing you've set yourself")).toBeTruthy();
    expect(getByText('Browse roadmaps')).toBeTruthy();
    expect(getByText('Set your first goal')).toBeTruthy();
    expect(getByText('Contact Us')).toBeTruthy();

    fireEvent.press(getByText('My Opportunities'));
    expect(mockPush).toHaveBeenCalledWith('/my-opportunities');

    // Was '/goals/all-roadmaps' — the same empty list this empty state sits on.
    fireEvent.press(getByText('Browse roadmaps'));
    expect(mockPush).toHaveBeenCalledWith('/roadmaps');

    fireEvent.press(getByText('Set your first goal'));
    expect(mockPush).toHaveBeenCalledWith('/goals/add');

    fireEvent.press(getByText('Contact Us'));
    expect(mockPush).toHaveBeenCalledWith('/help');
  });

  it('renders my opportunities summary and filters the saved list', async () => {
    mockSavedBookmarks = [
      {
        id: 'bm-urgent',
        opportunity_id: 'opp-urgent',
        title: 'Global Fellowship',
        organization: 'Edutu',
        deadline: daysFromNow(3),
        category: 'Fellowship',
        location: 'Remote',
        image: '',
        match_score: 91,
        created_at: '2026-06-22T00:00:00.000Z',
      },
      {
        id: 'bm-upcoming',
        opportunity_id: 'opp-upcoming',
        title: 'Campus Internship',
        organization: 'Edutu',
        deadline: daysFromNow(14),
        category: 'Internship',
        location: 'Lagos',
        image: '',
        match_score: 78,
        created_at: '2026-06-22T00:00:00.000Z',
      },
    ];
    mockFetchSavedOpportunities.mockResolvedValue(mockSavedBookmarks);

    const { getAllByText, getByText, queryByText } = render(<MyOpportunitiesScreen />);

    await waitFor(() => expect(getByText('My Opportunities')).toBeTruthy());
    expect(getByText('2 saved')).toBeTruthy();
    expect(getByText('Open')).toBeTruthy();
    expect(getByText('Urgent')).toBeTruthy();
    expect(getByText('Avg Match')).toBeTruthy();
    expect(getByText('All (2)')).toBeTruthy();
    expect(getByText('Urgent (1)')).toBeTruthy();
    expect(getByText('Upcoming (1)')).toBeTruthy();

    fireEvent.press(getByText('Urgent (1)'));
    await waitFor(() => expect(getByText('Global Fellowship')).toBeTruthy());
    expect(queryByText('Campus Internship')).toBeNull();

    fireEvent.press(getAllByText('View Details')[0]);
    expect(mockPush).toHaveBeenCalledWith('/opportunities/opp-urgent');
  });

  it('captures the selected tier before charging and keeps an unfulfilled upgrade pending', async () => {
    mockInitRevenueCat.mockResolvedValue(true);
    const productId = Platform.OS === 'android' ? 'edutu_pro_v1:monthly-auto' : 'edutu_pro_monthly_v1';
    const pkg = { identifier: '$rc_monthly', product: { identifier: productId, priceString: '$15.00', price: 15, currencyCode: 'USD' } };
    mockGetOfferings.mockResolvedValue({ availablePackages: [pkg] });
    mockPurchasePackage.mockResolvedValue({ success: true });
    const alert = jest.spyOn(Alert, 'alert');
    try {
      const { getByText } = render(<PaywallScreen />);
      await waitFor(() => expect(getByText(/^Start /)).toBeTruthy());
      await waitFor(() => expect(mockGetOfferings).toHaveBeenCalled());
      fireEvent.press(getByText(/^Start /));
      await waitFor(() => expect(mockPurchasePackage).toHaveBeenCalledWith(pkg));
      expect(mockCreatePurchaseFulfillmentCheck).toHaveBeenCalledWith(expect.anything(), 'user-1', 'pro', expect.any(Function));
      expect(mockCreatePurchaseFulfillmentCheck.mock.invocationCallOrder[0]).toBeLessThan(mockPurchasePackage.mock.invocationCallOrder[0]);
      await waitFor(() => expect(mockConfirmPurchase).toHaveBeenCalled());
      await waitFor(() => expect(alert).toHaveBeenCalledWith(
        'Payment is still processing', expect.any(String), expect.any(Array),
      ));
    } finally { alert.mockRestore(); }
  });

  it('shows plans that add Auto Apply attempts and checks the allowance again before the store purchase', async () => {
    mockPaywallSource = 'auto-apply';
    const current = { monthlyLimit: 3, used: 5, resetAt: '2026-12-01T00:00:00Z' };
    mockAutoApplyAllowance
      .mockResolvedValueOnce({ ...current, upgradeOptions: [
        { tier: 'lite', monthlyLimit: 5 }, { tier: 'pro', monthlyLimit: 8 },
      ] })
      .mockResolvedValue({ ...current, upgradeOptions: [{ tier: 'pro', monthlyLimit: 7 }] });
    mockInitRevenueCat.mockResolvedValue(true);
    const productId = Platform.OS === 'android' ? 'edutu_pro_v1:monthly-auto' : 'edutu_pro_monthly_v1';
    const pkg = { identifier: '$rc_monthly', product: { identifier: productId, priceString: '$15.00', price: 15, currencyCode: 'USD' } };
    mockGetOfferings.mockResolvedValue({ availablePackages: [pkg] });
    mockPurchasePackage.mockResolvedValue({ success: false, error: 'User cancelled' });
    const { findByText, queryByText, queryByLabelText } = render(<PaywallScreen />);

    expect(await findByText('Get more Auto Apply attempts')).toBeTruthy();
    expect(await findByText('8 Auto Apply attempts per month')).toBeTruthy();
    expect(queryByText('Lite')).toBeNull();
    expect(queryByText('Scholar')).toBeNull();
    expect(queryByLabelText('Weekly')).toBeNull();
    expect(queryByLabelText('Yearly')).toBeNull();
    fireEvent.press(await findByText(/^Start Pro /));
    expect(await findByText('7 Auto Apply attempts per month')).toBeTruthy();
    expect(await findByText(/Auto Apply options changed/)).toBeTruthy();
    expect(mockPurchasePackage).not.toHaveBeenCalled();

    fireEvent.press(await findByText(/^Start Pro /));
    await waitFor(() => expect(mockPurchasePackage).toHaveBeenCalledWith(pkg));
    expect(mockAutoApplyAllowance).toHaveBeenCalledTimes(3);
  });

  it('lets the learner return when their upgraded Auto Apply allowance is already active', async () => {
    mockPaywallSource = 'auto-apply';
    mockAutoApplyAllowance.mockResolvedValue({
      monthlyLimit: 8, used: 3, resetAt: '2026-12-01T00:00:00Z',
      upgradeOptions: [{ tier: 'scholar', monthlyLimit: 20 }],
    });
    const { findByText, queryByText } = render(<PaywallScreen />);
    expect(await findByText('You have 5 Auto Apply attempts available this month.')).toBeTruthy();
    expect(queryByText(/^Start /)).toBeNull();
    expect(mockPurchasePackage).not.toHaveBeenCalled();
  });

  it('checks a pending Auto Apply purchase again without restarting checkout and refreshes delayed allowance', async () => {
    mockPaywallSource = 'auto-apply';
    const current = { monthlyLimit: 3, used: 3, resetAt: '2026-12-01T00:00:00Z',
      upgradeOptions: [{ tier: 'pro', monthlyLimit: 8 }] };
    mockAutoApplyAllowance.mockResolvedValue(current);
    mockInitRevenueCat.mockResolvedValue(true);
    const productId = Platform.OS === 'android' ? 'edutu_pro_v1:monthly-auto' : 'edutu_pro_monthly_v1';
    const pkg = { identifier: '$rc_monthly', product: { identifier: productId, priceString: '$15.00', price: 15, currencyCode: 'USD' } };
    mockGetOfferings.mockResolvedValue({ availablePackages: [pkg] });
    mockPurchasePackage.mockResolvedValue({ success: true });
    mockConfirmPurchase.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const { findByText, queryByText } = render(<PaywallScreen />);

    fireEvent.press(await findByText(/^Start Pro /));
    expect(await findByText('The store accepted your purchase. Edutu is waiting for payment confirmation.')).toBeTruthy();
    expect(queryByText(/^Start /)).toBeNull();
    fireEvent.press(await findByText('Check payment'));
    expect(await findByText('Your plan is active. Your current Auto Apply allowance has no attempts available.')).toBeTruthy();

    mockAutoApplyAllowance.mockResolvedValue({ ...current, monthlyLimit: 8, upgradeOptions: [] });
    fireEvent.press(await findByText('Refresh allowance'));
    expect(await findByText('You have 5 Auto Apply attempts available this month.')).toBeTruthy();
    expect(mockConfirmPurchase).toHaveBeenCalledTimes(2);
    expect(mockPurchasePackage).toHaveBeenCalledTimes(1);
  });

  it('recovers an accepted Auto Apply purchase after reopening the paywall', async () => {
    mockPaywallSource = 'auto-apply';
    const current = { monthlyLimit: 3, used: 3, resetAt: '2026-12-01T00:00:00Z',
      upgradeOptions: [{ tier: 'pro', monthlyLimit: 8 }] };
    mockAutoApplyAllowance.mockResolvedValue(current);
    mockInitRevenueCat.mockResolvedValue(true);
    const productId = Platform.OS === 'android' ? 'edutu_pro_v1:monthly-auto' : 'edutu_pro_monthly_v1';
    const pkg = { identifier: '$rc_monthly', product: { identifier: productId, priceString: '$15.00', price: 15, currencyCode: 'USD' } };
    mockGetOfferings.mockResolvedValue({ availablePackages: [pkg] });
    mockPurchasePackage.mockResolvedValue({ success: true });
    mockConfirmPurchase.mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockImplementationOnce(async () => {
      mockAutoApplyAllowance.mockResolvedValue({ ...current, monthlyLimit: 8, upgradeOptions: [] });
      return true;
    });
    const key = 'edutu:pending-auto-apply-purchase:user-1';
    const first = render(<PaywallScreen />);
    fireEvent.press(await first.findByText(/^Start Pro /));
    await first.findByText('Check payment');
    expect(JSON.parse((await AsyncStorage.getItem(key))!)).toEqual({ tier: 'pro' });
    first.unmount();

    const reopened = render(<PaywallScreen />);
    expect(await reopened.findByText('The store accepted your purchase. Edutu is waiting for payment confirmation.')).toBeTruthy();
    expect(reopened.queryByText(/^Start /)).toBeNull();
    fireEvent.press(await reopened.findByText('Check payment'));
    expect(await reopened.findByText('You have 5 Auto Apply attempts available this month.')).toBeTruthy();
    expect(mockPurchasePackage).toHaveBeenCalledTimes(1);
    expect(mockConfirmPurchase).toHaveBeenCalledTimes(3);
    expect(await AsyncStorage.getItem(key)).toBeNull();
  });

  it('keeps an App Store test transaction out of live Auto Apply purchase recovery', async () => {
    mockPaywallSource = 'auto-apply';
    mockAutoApplyAllowance.mockResolvedValue({ monthlyLimit: 3, used: 3, resetAt: '2026-12-01T00:00:00Z',
      upgradeOptions: [{ tier: 'pro', monthlyLimit: 8 }] });
    mockInitRevenueCat.mockResolvedValue(true);
    const productId = Platform.OS === 'android' ? 'edutu_pro_v1:monthly-auto' : 'edutu_pro_monthly_v1';
    mockGetOfferings.mockResolvedValue({ availablePackages: [
      { identifier: '$rc_monthly', product: { identifier: productId, priceString: '$15.00', price: 15, currencyCode: 'USD' } },
    ] });
    mockPurchasePackage.mockResolvedValue({ success: true,
      customerInfo: { entitlements: { active: { pro: { store: 'APP_STORE', isSandbox: true } } } } });
    const alert = jest.spyOn(Alert, 'alert');
    try {
      const screen = render(<PaywallScreen />);
      fireEvent.press(await screen.findByText(/^Start Pro /));
      await waitFor(() => expect(alert).toHaveBeenCalledWith('Store test purchase received', expect.any(String)));
      expect(mockConfirmPurchase).not.toHaveBeenCalled();
      expect(await AsyncStorage.getItem('edutu:pending-auto-apply-purchase:user-1')).toBeNull();
    } finally {
      alert.mockRestore();
    }
  });

  it.each([
    [3, 'You have 5 Auto Apply attempts available this month.'],
    [8, 'Your plan is active. Your current Auto Apply allowance has no attempts available.'],
  ])('shows the confirmed plan and current allowance after purchase with %i attempts used', async (used, message) => {
    mockPaywallSource = 'auto-apply';
    const current = { monthlyLimit: 3, used: 3, resetAt: '2026-12-01T00:00:00Z' };
    mockAutoApplyAllowance.mockResolvedValue({
      ...current, upgradeOptions: [{ tier: 'pro', monthlyLimit: 8 }],
    });
    mockInitRevenueCat.mockResolvedValue(true);
    const productId = Platform.OS === 'android' ? 'edutu_pro_v1:monthly-auto' : 'edutu_pro_monthly_v1';
    const pkg = { identifier: '$rc_monthly', product: { identifier: productId, priceString: '$15.00', price: 15, currencyCode: 'USD' } };
    mockGetOfferings.mockResolvedValue({ availablePackages: [pkg] });
    mockPurchasePackage.mockResolvedValue({ success: true });
    mockConfirmPurchase.mockImplementation(async () => {
      mockAutoApplyAllowance.mockResolvedValue({ ...current, used, monthlyLimit: 8, upgradeOptions: [{ tier: 'scholar', monthlyLimit: 12 }] });
      return true;
    });
    const { findByText, queryByText } = render(<PaywallScreen />);

    fireEvent.press(await findByText(/^Start Pro /));
    expect(await findByText(message)).toBeTruthy();
    expect(await findByText('Back to Auto Apply')).toBeTruthy();
    expect(queryByText(/^Start /)).toBeNull();
    expect(mockPurchasePackage).toHaveBeenCalledWith(pkg);
    expect(mockConfirmPurchase).toHaveBeenCalledTimes(1);
  });

  it('retries a failed checkout catalog fetch without starting a purchase', async () => {
    const fetchCatalog = jest.mocked(fetchSubscriptionCatalog);
    fetchCatalog.mockRejectedValueOnce(new Error('Offline'));
    mockInitRevenueCat.mockResolvedValue(true);
    mockGetOfferings.mockResolvedValue({ availablePackages: [] });
    const { findByText, getByLabelText, queryByText } = render(<PaywallScreen />);
    expect(await findByText('Plans are temporarily unavailable.')).toBeTruthy();
    const callsBeforeRetry = fetchCatalog.mock.calls.length;
    fireEvent.press(getByLabelText('Retry loading plans'));
    await waitFor(() => expect(fetchCatalog).toHaveBeenCalledTimes(callsBeforeRetry + 1));
    await waitFor(() => expect(queryByText('Plans are temporarily unavailable.')).toBeNull());
    expect(mockPurchasePackage).not.toHaveBeenCalled();
  });

  it('renders the paywall, shows premium messaging, and surfaces subscribe handling', async () => {
    mockInitRevenueCat.mockResolvedValue(false);
    mockGetOfferings.mockResolvedValue(null);
    mockRestorePurchases.mockResolvedValue({ success: false });
    // No user → useProStatus resolves loading=false immediately (skips the
    // Supabase pro-status lookup) so the paywall renders past its loader.
    mockUserState = { user: null };

    const { getByText, queryByText } = render(<PaywallScreen />);

    await waitFor(() => expect(getByText('Your next opportunity')).toBeTruthy());
    // Offerings fail to load in this environment: once IAP loading settles the
    // CTA renders (disabled) and the unavailable note appears — never an
    // external checkout fallback. The CTA copy is now plan-based
    // ("Start {plan} — {price}") rather than a generic subscribe label, so
    // match the stem rather than a full string that moves with pricing.
    await waitFor(() => expect(getByText(/^Start /)).toBeTruthy());
    expect(
      getByText('Subscriptions are temporarily unavailable. Please try again in a moment.'),
    ).toBeTruthy();
    expect(queryByText('Restore purchases')).toBeNull();
    expect(mockRestorePurchases).not.toHaveBeenCalled();
  });

  it('does not report restoration complete until the server confirms access', async () => {
    mockInitRevenueCat.mockResolvedValue(true);
    mockRestorePurchases.mockResolvedValue({ success: true, customerInfo: { entitlements: { active: { pro: {} } } } });
    const alert = jest.spyOn(Alert, 'alert');
    try {
      const { getByText } = render(<PaywallScreen />);
      await waitFor(() => expect(getByText('Restore purchases')).toBeTruthy());
      fireEvent.press(getByText('Restore purchases'));
      await waitFor(() => expect(alert).toHaveBeenCalledWith('Restore is still processing', expect.any(String)));
      expect(mockHasRestoredServerEntitlement).toHaveBeenCalled();
    } finally { alert.mockRestore(); }
  });

  it('reports when the store account has no active subscription to restore', async () => {
    mockInitRevenueCat.mockResolvedValue(true);
    mockRestorePurchases.mockResolvedValue({ success: true, customerInfo: { entitlements: { active: {} } } });
    const alert = jest.spyOn(Alert, 'alert');
    try {
      const { getByText } = render(<PaywallScreen />);
      await waitFor(() => expect(getByText('Restore purchases')).toBeTruthy());
      fireEvent.press(getByText('Restore purchases'));
      await waitFor(() => expect(alert).toHaveBeenCalledWith('No active subscription found', expect.any(String)));
      expect(mockHasRestoredServerEntitlement).not.toHaveBeenCalled();
    } finally { alert.mockRestore(); }
  });

  it('reports restoration once the matching server entitlement is active', async () => {
    mockInitRevenueCat.mockResolvedValue(true);
    mockRestorePurchases.mockResolvedValue({ success: true, customerInfo: { entitlements: { active: { pro: {} } } } });
    mockHasRestoredServerEntitlement.mockResolvedValue(true);
    const alert = jest.spyOn(Alert, 'alert');
    try {
      const { getByText } = render(<PaywallScreen />);
      await waitFor(() => expect(getByText('Restore purchases')).toBeTruthy());
      fireEvent.press(getByText('Restore purchases'));
      await waitFor(() => expect(mockHasRestoredServerEntitlement).toHaveBeenCalledWith(expect.anything(), 'user-1', ['pro'], expect.any(Function)));
      await waitFor(() => expect(alert).toHaveBeenCalledWith('Restored', 'Your purchases have been restored.'));
    } finally { alert.mockRestore(); }
  });

  it('verifies Play sandbox checkout and restore without confirming live access', async () => {
    mockInitRevenueCat.mockResolvedValue(true);
    const productId = Platform.OS === 'android' ? 'edutu_pro_v1:monthly-auto' : 'edutu_pro_monthly_v1';
    const product = { identifier: productId, priceString: '$15.00', price: 15, currencyCode: 'USD' };
    const entitlement = { isSandbox: true, store: 'PLAY_STORE' };
    const result = { success: true, customerInfo: { entitlements: { active: { pro: entitlement } } } };
    mockGetOfferings.mockResolvedValue({ availablePackages: [{ identifier: '$rc_monthly', product }] });
    mockPurchasePackage.mockResolvedValue(result);
    mockRestorePurchases.mockResolvedValue(result);
    mockHasProcessedPlaySandboxSubscriptions.mockResolvedValue(true);
    const alert = jest.spyOn(Alert, 'alert');
    try {
      const { findByText, getByText } = render(<PaywallScreen />);
      fireEvent.press(await findByText(/^Start Pro Monthly.*\$15/));
      await waitFor(() => expect(alert).toHaveBeenCalledWith('Sandbox purchase verified'));
      expect(mockHasProcessedPlaySandboxSubscriptions).toHaveBeenCalledWith([entitlement], expect.any(Function), productId);

      fireEvent.press(getByText('Restore purchases'));
      await waitFor(() => expect(alert).toHaveBeenCalledWith('Sandbox restore verified'));
      expect(mockHasProcessedPlaySandboxSubscriptions).toHaveBeenCalledWith([entitlement], expect.any(Function));
      expect(mockConfirmPurchase).not.toHaveBeenCalled();
      expect(mockHasRestoredServerEntitlement).not.toHaveBeenCalled();
    } finally { alert.mockRestore(); }
  });

  it('explains a missing store key as a build setup issue without offering futile retries', async () => {
    mockRevenueCatBuildConfigured = false;
    mockInitRevenueCat.mockResolvedValue(false);
    mockGetOfferings.mockResolvedValue(null);
    const alert = jest.spyOn(Alert, 'alert');
    try {
      const { getByText, queryByText } = render(<PaywallScreen />);

      await waitFor(() => expect(getByText('In-app purchases are not set up for this app version yet. Please check back after an update.')).toBeTruthy());
      expect(queryByText('Try again')).toBeNull();
      expect(queryByText('Restore purchases')).toBeNull();

      fireEvent.press(getByText(/^Start /));
      expect(alert).toHaveBeenCalledWith(
        'Subscriptions unavailable right now',
        'In-app purchases are not set up for this app version yet. Please check back after an update.',
        [{ text: 'Got it', style: 'cancel' }],
      );
    } finally {
      alert.mockRestore();
    }
  });
});
