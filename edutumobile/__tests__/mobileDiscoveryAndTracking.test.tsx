import React from 'react';
import { AppState, FlatList } from 'react-native';
import { addNotificationReceivedListener, type Notification } from 'expo-notifications';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native';

const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockGetToken = jest.fn().mockResolvedValue('token');
const mockRefresh = jest.fn();
const mockRecordOpportunitySignal = jest.fn();
const mockSyncOpportunityWidgetSnapshot = jest.fn().mockResolvedValue(undefined);
const mockFetchTrackedApplications = jest.fn();
const mockUpdateTrackedApplicationStatus = jest.fn().mockResolvedValue(true);
const mockAutoApplyProgress = jest.fn();
const mockSyncAutoApplyActivity = jest.fn();
const mockFetchOpportunityDeadlines = jest.fn();
const mockSearchOpportunities = jest.fn();

let mockUserState: { user: { id: string; unsafeMetadata?: Record<string, unknown> } | null };
let mockRouteParams: Record<string, string | undefined> = {};
let mockOpportunities: Array<any> = [];
let mockApplications: Array<any> = [];
let mockDeadlines: Array<any> = [];
let mockLoading = false;
let mockUnstableTokenGetter = false;

jest.mock('expo-router', () => {
  const React = require('react');
  return {
    useRouter: () => ({ push: mockPush, replace: mockReplace, canGoBack: () => false, back: jest.fn() }),
    useLocalSearchParams: () => mockRouteParams,
    useFocusEffect: (callback: () => void | (() => void)) => {
      React.useEffect(() => {
        const cleanup = callback?.();
        return cleanup;
      }, [callback]);
    },
    Link: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  };
});

jest.mock('@clerk/clerk-expo', () => ({
  useAuth: () => ({ getToken: mockUnstableTokenGetter ? () => mockGetToken() : mockGetToken }),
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
      primary: '#2563EB',
    },
    isDark: false,
  }),
}));

jest.mock('react-native-svg', () => require('../test-utils/svgMock'));

jest.mock('expo-linear-gradient', () => ({
  LinearGradient: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

jest.mock('../components/ui/AnimatedPressable', () => {
  const React = require('react');
  const { TouchableOpacity } = require('react-native');
  return {
    AnimatedPressable: ({ children, ...props }: { children: React.ReactNode }) => (
      <TouchableOpacity {...props}>{children}</TouchableOpacity>
    ),
    AnimatedTouchableOpacity: ({ children, ...props }: { children: React.ReactNode }) => (
      <TouchableOpacity {...props}>{children}</TouchableOpacity>
    ),
  };
});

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

jest.mock('react-native/Libraries/Animated/Animated', () => {
  const React = require('react');
  const { FlatList, View } = require('react-native');
  const AnimatedView = React.forwardRef(({ children, ...props }: any, ref: any) => (
    <View ref={ref} {...props}>
      {children}
    </View>
  ));
  const AnimatedFlatList = React.forwardRef((props: any, ref: any) => (
    <FlatList ref={ref} {...props} />
  ));
  const builder = {
    duration: () => builder,
    delay: () => builder,
    springify: () => builder,
  };
  return {
    __esModule: true,
    default: {
      View: AnimatedView,
      Text: AnimatedView,
      FlatList: AnimatedFlatList,
      Image: AnimatedView,
      timing: () => ({ start: jest.fn(), stop: jest.fn() }),
      event: () => jest.fn(),
      Value: class {
        value: number;
        constructor(value: number) {
          this.value = value;
        }
        interpolate() {
          return 0;
        }
        setValue(value: number) {
          this.value = value;
        }
        resetAnimation() {
          this.value = 1;
        }
        stopAnimation(callback?: (value: number) => void) {
          callback?.(this.value);
        }
      },
      FadeIn: builder,
      FadeInDown: builder,
      FadeInUp: builder,
      Layout: builder,
      ZoomIn: builder,
      createAnimatedComponent: (Component: any) => Component,
    },
  };
});

jest.mock('../components/ui/ScreenHeader', () => ({
  ScreenHeader: ({ title, subtitle, right, showBack, onBack }: { title: string; subtitle?: string; right?: React.ReactNode; showBack?: boolean; onBack?: () => void }) => {
    const React = require('react');
    const { Text, View } = require('react-native');
    return (
      <View>
        {showBack ? <Text onPress={onBack}>Back</Text> : null}
        <Text>{title}</Text>
        {subtitle ? <Text>{subtitle}</Text> : null}
        {right}
      </View>
    );
  },
}));

jest.mock('../components/ui/BrandedLoader', () => ({
  BrandedLoader: ({ label }: { label?: string }) => {
    const React = require('react');
    const { Text } = require('react-native');
    return <Text>{label || 'Loading'}</Text>;
  },
}));

jest.mock('../components/ui/LottieState', () => ({
  LottieState: ({ title, description, actionLabel, onActionPress }: {
    title: string;
    description?: string;
    actionLabel?: string;
    onActionPress?: () => void;
  }) => {
    const React = require('react');
    const { Text, TouchableOpacity, View } = require('react-native');
    return (
      <View>
        <Text>{title}</Text>
        {description ? <Text>{description}</Text> : null}
        {actionLabel ? (
          <TouchableOpacity onPress={onActionPress}>
            <Text>{actionLabel}</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    );
  },
}));

jest.mock('../components/ui/AdBanner', () => ({
  BANNER_PRESETS: {
    buildCV: {
      title: 'Build your CV',
      subtitle: 'Create a profile',
      actionLabel: 'Build CV',
    },
  },
  AdBanner: ({
    config,
    onPress,
  }: {
    config: { title: string; subtitle: string; actionLabel: string };
    onPress?: () => void;
  }) => {
    const React = require('react');
    const { Text, TouchableOpacity, View } = require('react-native');
    return (
      <View>
        <Text>{config.title}</Text>
        <Text>{config.subtitle}</Text>
        <TouchableOpacity onPress={onPress}>
          <Text>{config.actionLabel}</Text>
        </TouchableOpacity>
      </View>
    );
  },
}));

jest.mock('../lib/discoveryCategoryIcons', () => ({
  getDiscoveryCategoryIconXml: (type: string) => `<svg>${type}</svg>`,
  getDiscoveryCategoryIconSource: () => 1,
}));

jest.mock('../lib/shareOpportunity', () => ({
  shareOpportunity: jest.fn(),
}));

// These MUST resolve to promises: lib/haptics `fire()` calls `.catch()` on the
// return value, so a bare jest.fn() (undefined) throws out of a render.
jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn(async () => undefined),
  selectionAsync: jest.fn(async () => undefined),
  notificationAsync: jest.fn(async () => undefined),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
}));

jest.mock('../lib/opportunityWidgetSync', () => ({
  syncAndUpdateOpportunityWidgetSnapshot: (...args: unknown[]) => mockSyncOpportunityWidgetSnapshot(...args),
}));

jest.mock('../lib/supabase', () => ({
  supabase: {
    ...require('../test-utils/supabaseMock').createSupabaseMock(),
    from: jest.fn(),
  },
}));

jest.mock('@edutu/core/src/hooks/useOpportunities', () => ({
  useOpportunities: () => ({
    data: mockOpportunities,
    loading: mockLoading,
    error: null,
    refresh: mockRefresh,
  }),
}), { virtual: true });

jest.mock('@edutu/core/src/services/opportunities', () => ({
  searchOpportunities: (...args: unknown[]) => mockSearchOpportunities(...args),
}), { virtual: true });

jest.mock('@edutu/core/src/services/opportunitySignals', () => ({
  recordOpportunitySignal: (...args: unknown[]) => mockRecordOpportunitySignal(...args),
}), { virtual: true });

jest.mock('@edutu/core/src/services/applications', () => ({
  // Keep the real pure helpers (APPLICATION_PIPELINE, getNextApplicationStage,
  // normalizeApplicationStatus): the applied rows call them during render, and
  // stubbing only the async fns made every row throw and unmount the list.
  ...jest.requireActual('../packages/core/src/services/applications'),
  fetchTrackedApplications: (...args: unknown[]) => mockFetchTrackedApplications(...args),
  updateTrackedApplicationStatus: (...args: unknown[]) => mockUpdateTrackedApplicationStatus(...args),
}), { virtual: true });

jest.mock('@edutu/core/src/services/deadlines', () => ({
  fetchOpportunityDeadlines: (...args: unknown[]) => mockFetchOpportunityDeadlines(...args),
}), { virtual: true });

jest.mock('/Users/MAC/Desktop/Desktop/app-projects/Edutu_Folder/edutumobile/packages/core/src/services/applications', () => ({
  ...jest.requireActual('../packages/core/src/services/applications'),
  fetchTrackedApplications: (...args: unknown[]) => mockFetchTrackedApplications(...args),
  updateTrackedApplicationStatus: (...args: unknown[]) => mockUpdateTrackedApplicationStatus(...args),
}), { virtual: true });

jest.mock('/Users/MAC/Desktop/Desktop/app-projects/Edutu_Folder/edutumobile/packages/core/src/services/deadlines', () => ({
  fetchOpportunityDeadlines: (...args: unknown[]) => mockFetchOpportunityDeadlines(...args),
}), { virtual: true });

jest.mock('../packages/core/src/services/applications', () => ({
  ...jest.requireActual('../packages/core/src/services/applications'),
  fetchTrackedApplications: (...args: unknown[]) => mockFetchTrackedApplications(...args),
  updateTrackedApplicationStatus: (...args: unknown[]) => mockUpdateTrackedApplicationStatus(...args),
}), { virtual: true });

jest.mock('../lib/autoApplyActivity', () => ({
  syncAutoApplyActivity: (...args: unknown[]) => mockSyncAutoApplyActivity(...args),
}));

jest.mock('../packages/core/src/services/productApi', () => {
  const actual = jest.requireActual('../packages/core/src/services/productApi');
  return { ...actual, requestProductApi: (path: string, ...args: unknown[]) =>
    path.startsWith('/me/auto-apply/attempts/') ? mockAutoApplyProgress(path, ...args)
      : actual.requestProductApi(path, ...args) };
});

jest.mock('../packages/core/src/services/deadlines', () => ({
  fetchOpportunityDeadlines: (...args: unknown[]) => mockFetchOpportunityDeadlines(...args),
}), { virtual: true });

const Alert = jest.requireActual('react-native').Alert as { alert: jest.Mock };
const alertSpy = jest.spyOn(Alert, 'alert');

const OpportunitiesScreen = require('../app/(app)/opportunities/index').default;
const AppliedScreen = require('../app/(app)/applied').default;
const DeadlinesScreen = require('../app/(app)/deadlines').default;

function pressNearestTouchTarget(node: any) {
  let current = node;
  while (current && !current.props?.onPress) {
    current = current.parent;
  }

  if (!current) {
    throw new Error('Could not find a pressable ancestor');
  }

  current.props.onPress?.({ stopPropagation: jest.fn() });
}

function profileChecked<T extends Record<string, unknown>>(row: T): T {
  return {
    ...row,
    eligibilityPolicy: 'profile_checked_v1',
    eligibilityStatus: 'matched',
  };
}

describe('mobile discovery and tracking routes', () => {
  beforeEach(() => {
    mockPush.mockClear();
    mockReplace.mockClear();
    mockGetToken.mockClear();
    mockUnstableTokenGetter = false;
    mockRefresh.mockClear();
    mockRecordOpportunitySignal.mockClear();
    mockSyncOpportunityWidgetSnapshot.mockClear();
    mockFetchTrackedApplications.mockReset();
    mockUpdateTrackedApplicationStatus.mockClear();
    mockFetchOpportunityDeadlines.mockReset();
    mockUserState = { user: { id: 'user-1', unsafeMetadata: { country: 'Nigeria' } } };
    mockRouteParams = {};
    mockOpportunities = [
      profileChecked({
        id: 'opp-featured',
        title: 'Global Fellowship',
        organization: 'Edutu',
        category: 'Fellowship',
        location: 'Remote',
        description: 'A featured opportunity',
        deadline: new Date(Date.now() + 18 * 86400000).toISOString(),
        image: null,
        requirements: ['Requirement 1'],
        benefits: ['Benefit 1'],
        applicationProcess: ['Step 1'],
        match: 82,
        featured: true,
      }),
      profileChecked({
        id: 'opp-regular',
        title: 'Campus Internship',
        organization: 'Edutu',
        category: 'Internship',
        location: 'Lagos',
        description: 'Another opportunity',
        deadline: new Date(Date.now() + 9 * 86400000).toISOString(),
        image: null,
        requirements: ['Requirement 2'],
        benefits: ['Benefit 2'],
        applicationProcess: ['Step 2'],
        match: 56,
        featured: false,
      }),
    ];
    mockApplications = [];
    mockDeadlines = [];
    mockLoading = false;
    mockSearchOpportunities.mockReset().mockRejectedValue(new Error('Search unavailable in route test'));
    mockFetchTrackedApplications.mockResolvedValue(mockApplications);
    mockFetchOpportunityDeadlines.mockResolvedValue(mockDeadlines);
    alertSpy.mockClear();
  });

  it('renders the opportunity chooser and focused for-you rail', async () => {
    const { getByText, getAllByText, queryByTestId } = render(<OpportunitiesScreen />);

    await waitFor(() => expect(getByText('Categories')).toBeTruthy());
    expect(queryByTestId('opportunities-cv-advert')).toBeNull();
    expect(getByText('For you')).toBeTruthy();
    expect(getByText('Scholarships')).toBeTruthy();
    expect(getByText('Internships')).toBeTruthy();
    expect(getByText('Programs')).toBeTruthy();
    expect(getByText('Fellowships')).toBeTruthy();
    expect(getByText('View all')).toBeTruthy();

    fireEvent.press(getByText('Programs'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/opportunities', params: { category: 'programs' } });

    fireEvent.press(getByText('View all'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/opportunities', params: { view: 'foryou' } });

    expect(getAllByText('Global Fellowship').length).toBeGreaterThan(0);
    expect(getAllByText('Campus Internship').length).toBeGreaterThan(0);

  });

  it('shows local matches immediately and preserves typo-tolerant catalog results', async () => {
    const { getByTestId, queryByText, findByText } = render(<OpportunitiesScreen />);
    const input = () => getByTestId('opportunities-search-input');
    fireEvent.changeText(input(), 'Campus');
    expect(queryByText('Global Fellowship')).toBeNull();
    expect(queryByText('Campus Internship')).toBeTruthy();

    mockSearchOpportunities.mockImplementation(async (_query, options) =>
      options.mode === 'lexical' ? [mockOpportunities[0]] : [mockOpportunities[1]],
    );
    fireEvent.changeText(input(), 'globla');
    expect(await findByText('Global Fellowship')).toBeTruthy();

    fireEvent(input(), 'submitEditing');
    expect(await findByText('Campus Internship')).toBeTruthy();
  });

  it('continues into the full rotated catalog below the landing sections', async () => {
    mockOpportunities = Array.from({ length: 20 }, (_, index) => profileChecked({
      id: `opp-endless-${index}`,
      title: `Endless Opportunity ${index}`,
      organization: 'Edutu',
      category: index % 2 === 0 ? 'Fellowship' : 'Scholarship',
      location: 'Remote',
      description: `Catalog opportunity ${index}`,
      deadline: new Date(Date.now() + (index + 10) * 86400000).toISOString(),
      createdAt: new Date(Date.now() - index * 86400000).toISOString(),
      image: null,
      requirements: [],
      benefits: [],
      applicationProcess: [],
      match: 90 - index,
      featured: false,
    }));

    const screen = render(<OpportunitiesScreen />);
    const feed = await waitFor(() => screen.getByTestId('opportunities-feed'));
    const feedRows = feed.props.data as Array<{ id: string }>;

    expect(screen.getByText('All opportunities')).toBeTruthy();
    expect(feedRows).toHaveLength(16);
    expect(new Set(feedRows.map((item) => item.id)).size).toBe(16);
  });

  it('returns a search deep link to the Explore root and clears its route query', async () => {
    mockRouteParams = { q: 'engineering' };
    const screen = render(<OpportunitiesScreen />);

    expect(screen.getByText('Search results')).toBeTruthy();
    expect(screen.getByTestId('opportunities-search-input').props.value).toBe('engineering');
    fireEvent.press(screen.getByText('Back'));
    expect(mockReplace).toHaveBeenCalledWith('/opportunities');

    mockRouteParams = {};
    screen.rerender(<OpportunitiesScreen />);
    await waitFor(() => expect(screen.getByTestId('opportunities-search-input').props.value).toBe(''));
    expect(screen.getByText('Explore')).toBeTruthy();
  });

  it('renders a focused category header, discovery filters, and search/settings menu actions', async () => {
    mockRouteParams = { category: 'programs' };
    mockOpportunities = [
      profileChecked({
        id: 'opp-program',
        title: 'Youth Leadership Forum',
        organization: 'Edutu',
        category: 'Program',
        canonicalCategory: 'programs',
        location: 'Abuja',
        description: 'A leadership forum',
        deadline: new Date(Date.now() + 3 * 86400000).toISOString(),
        image: null,
        requirements: ['Requirement 1'],
        benefits: ['Benefit 1'],
        applicationProcess: ['Step 1'],
        match: 61,
        featured: true,
      }),
      profileChecked({
        id: 'opp-scholarship',
        title: 'Scholarship Award',
        organization: 'Edutu',
        category: 'Scholarship',
        canonicalCategory: 'scholarships',
        location: 'Lagos',
        description: 'A scholarship opportunity',
        deadline: new Date(Date.now() + 8 * 86400000).toISOString(),
        image: null,
        requirements: ['Requirement 2'],
        benefits: ['Benefit 2'],
        applicationProcess: ['Step 2'],
        match: 74,
        featured: false,
      }),
    ];
    mockFetchTrackedApplications.mockResolvedValue([]);
    mockFetchOpportunityDeadlines.mockResolvedValue([]);

    const { getAllByText, getByPlaceholderText, getByText, getByRole, queryByText } = render(<OpportunitiesScreen />);

    await waitFor(() => expect(getAllByText('Programs').length).toBeGreaterThan(0));
    expect(getByText('Results')).toBeTruthy();
    expect(getByText('Grid')).toBeTruthy();
    expect(getByText('List')).toBeTruthy();
    expect(getAllByText('3d').length).toBeGreaterThan(0);
    expect(getByText('Youth Leadership Forum')).toBeTruthy();
    expect(queryByText('Scholarship Award')).toBeNull();

    fireEvent.press(getByText('List'));
    expect(getByText('Youth Leadership Forum')).toBeTruthy();
    expect(getByText('3d')).toBeTruthy();

    await act(async () => {
      fireEvent.press(getByRole('button', { name: 'Explore options' }));
    });
    expect(getAllByText('Search').length).toBeGreaterThan(1);
    expect(getAllByText('Settings').length).toBeGreaterThan(0);
    expect(getAllByText('Refresh').length).toBeGreaterThan(0);

    const searchMenuNode = getAllByText('Search').find((node: any) => {
      let current = node;
      while (current && !current.props?.onPress) {
        current = current.parent;
      }
      return Boolean(current?.props?.onPress);
    });

    if (!searchMenuNode) {
      throw new Error('Could not find the search menu item');
    }

    await act(async () => {
      pressNearestTouchTarget(searchMenuNode);
    });
    await waitFor(() => expect(getByPlaceholderText('Search scholarships, fellowships, jobs...')).toBeTruthy());
    fireEvent.changeText(getByPlaceholderText('Search scholarships, fellowships, jobs...'), 'forum');
    expect(getByText('Youth Leadership Forum')).toBeTruthy();
    expect(queryByText('Scholarship Award')).toBeNull();

    fireEvent.press(getByText('X'));
    await act(async () => {
      fireEvent.press(getByRole('button', { name: 'Explore options' }));
    });
    await act(async () => {
      const settingsMenuNode = getAllByText('Settings').find((node: any) => {
        let current = node;
        while (current && !current.props?.onPress) {
          current = current.parent;
        }
        return Boolean(current?.props?.onPress);
      });

      if (!settingsMenuNode) {
        throw new Error('Could not find the settings menu item');
      }

      pressNearestTouchTarget(settingsMenuNode);
    });
    expect(mockPush).toHaveBeenCalledWith('/profile/settings');
  });

  it('renders the browse empty state when the for-you feed has no matches', async () => {
    mockRouteParams = { view: 'foryou' };
    mockOpportunities = [];
    mockFetchTrackedApplications.mockResolvedValue([]);
    mockFetchOpportunityDeadlines.mockResolvedValue([]);

    const { getByText } = render(<OpportunitiesScreen />);

    await waitFor(() => expect(getByText('Personalized')).toBeTruthy());
    expect(getByText('No opportunities found')).toBeTruthy();
    expect(getByText('Check back later for new opportunities.')).toBeTruthy();
  });

  it('does not let public catalog search rows replace For You matches', async () => {
    mockRouteParams = { view: 'foryou', q: 'campus' };
    mockOpportunities = [profileChecked({
      id: 'profile-match',
      title: 'Profile-checked match',
      organization: 'Edutu',
      category: 'Internship',
      location: 'Lagos',
      description: 'A current profile match',
      deadline: new Date(Date.now() + 5 * 86400000).toISOString(),
      image: null,
      requirements: [],
      benefits: [],
      applicationProcess: [],
      match: 92,
    })];
    mockSearchOpportunities.mockResolvedValue([{
      id: 'public-search-row',
      title: 'Public catalog pick',
      organization: 'Public Provider',
      category: 'Internship',
      location: 'Lagos',
      description: 'Not profile checked',
      deadline: new Date(Date.now() + 5 * 86400000).toISOString(),
      image: null,
      requirements: [],
      benefits: [],
      applicationProcess: [],
      match: 100,
    }]);

    const screen = render(<OpportunitiesScreen />);

    await waitFor(() => expect(mockSearchOpportunities).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByText('No opportunities found')).toBeTruthy());
    expect(screen.queryByText('Public catalog pick')).toBeNull();
  });

  it('keeps explicit category catalog browsing usable when matched feed is empty', async () => {
    mockRouteParams = { category: 'programs', q: 'program' };
    mockOpportunities = [];
    mockSearchOpportunities.mockResolvedValue([{
      id: 'public-program',
      title: 'Public Program Catalog Pick',
      organization: 'Public Provider',
      category: 'Program',
      location: 'Abuja',
      description: 'Explicit catalog browse result',
      deadline: new Date(Date.now() + 5 * 86400000).toISOString(),
      image: null,
      requirements: [],
      benefits: [],
      applicationProcess: [],
      match: 0,
    }]);

    const screen = render(<OpportunitiesScreen />);

    await waitFor(() => expect(screen.getByText('Public Program Catalog Pick')).toBeTruthy());
    expect(screen.getByText('Results')).toBeTruthy();
  });

  it('keeps the browse list usable with a larger for-you set', async () => {
    mockRouteParams = { view: 'foryou' };
    mockOpportunities = Array.from({ length: 8 }, (_, index) => profileChecked({
      id: `opp-for-you-${index + 1}`,
      title: `Personalized Opportunity ${index + 1}`,
      organization: 'Edutu',
      category: index % 2 === 0 ? 'Fellowship' : 'Scholarship',
      location: 'Remote',
      description: `Opportunity ${index + 1}`,
      deadline: new Date(Date.now() + (index + 5) * 86400000).toISOString(),
      image: null,
      requirements: ['Requirement 1'],
      benefits: ['Benefit 1'],
      applicationProcess: ['Step 1'],
      match: 90 - index,
      featured: false,
    }));
    mockFetchTrackedApplications.mockResolvedValue([]);
    mockFetchOpportunityDeadlines.mockResolvedValue([]);

    const { getByText, UNSAFE_getByType } = render(<OpportunitiesScreen />);

    await waitFor(() => expect(getByText('Personalized')).toBeTruthy());
    expect(getByText('Grid')).toBeTruthy();
    expect(getByText('List')).toBeTruthy();

    fireEvent.press(getByText('List'));
    const feed = UNSAFE_getByType(FlatList);
    expect(feed.props.numColumns).toBe(1);
    expect(feed.props.data.map((item: { id: string }) => item.id).sort()).toEqual(
      mockOpportunities.map((item) => item.id).sort(),
    );
  });

  it('shows grouped applications and updates status from the picker', async () => {
    mockApplications = [
      {
        id: 'app-1',
        opportunity_id: 'opp-1',
        status: 'submitted',
        submitted_at: '2026-06-22T00:00:00.000Z',
        title: 'Global Fellowship',
        organization: 'Edutu',
        deadline: new Date(Date.now() + 4 * 86400000).toISOString(),
        location: 'Remote',
        image: null,
        category: 'Fellowship',
      },
    ];
    mockFetchTrackedApplications.mockResolvedValue(mockApplications);

    const { getByText, getAllByText, getByTestId } = render(<AppliedScreen />);

    await waitFor(() => expect(getByText('My Applications')).toBeTruthy());
    expect(getByText('1 applied')).toBeTruthy();
    expect(getByText('Global Fellowship')).toBeTruthy();
    const [missing, next] = within(getByTestId('application-coach-actions')).getAllByRole('button');
    expect(missing.props.accessibilityLabel).toBe("What's missing?");
    expect(next.props.accessibilityLabel).toBe('My next win move');
    // The stat board renders its own "Submitted" filter tile above the rows, so
    // the row's status button is the last match — that's the one that opens the
    // picker.
    const submittedLabels = getAllByText('Submitted');
    expect(submittedLabels).toHaveLength(2);

    fireEvent.press(submittedLabels[submittedLabels.length - 1], { stopPropagation: jest.fn() });
    await waitFor(() => expect(getByText('Update application status')).toBeTruthy());
    await act(async () => fireEvent.press(getAllByText('Interview').at(-1)!));
    expect(mockUpdateTrackedApplicationStatus).toHaveBeenCalledWith(
      expect.any(Object),
      'user-1',
      'app-1',
      'interview',
      expect.any(Function),
    );

    fireEvent.press(getByText('Global Fellowship'));
    expect(mockPush).toHaveBeenCalledWith('/opportunities/opp-1');
  });

  it('reopens the exact Auto Apply attempt from a tracked opportunity', async () => {
    const attemptId = '33333333-3333-4333-8333-333333333333';
    mockFetchTrackedApplications.mockResolvedValue([{
      id: 'draft-1', opportunity_id: 'opp-1', status: 'draft',
      title: 'Draft fellowship', organization: 'Edutu', category: 'Fellowship',
      autoApply: { id: attemptId, state: 'needs_input' },
    }]);
    const { getByRole, getByText, queryByText } = render(<AppliedScreen />);
    const action = await waitFor(() => getByRole('button', { name: 'Open Auto Apply for Draft fellowship' }));
    expect(getByText('Your input is needed')).toBeTruthy();
    expect(queryByText('Advance to Submitted')).toBeNull();
    fireEvent.press(action);
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/(app)/auto-apply/[id]', params: { id: attemptId } });
  });

  it('surfaces provider receipt provenance in the applied tracker', async () => {
    const attemptId = '33333333-3333-4333-8333-333333333333';
    mockFetchTrackedApplications.mockResolvedValue([{
      id: 'submitted-1', opportunity_id: 'opp-1', status: 'submitted',
      title: 'Confirmed fellowship', organization: 'Edutu', category: 'Fellowship',
      autoApply: { id: attemptId, state: 'submitted', receipt: 'PROVIDER-123', receiptStatus: 'confirmed' },
    }]);
    const screen = render(<AppliedScreen />);
    expect(await screen.findByText('Provider receipt confirmed')).toBeTruthy();
    expect(screen.getByText('Provider receipt · PROVIDER-123')).toBeTruthy();
  });

  it('labels a learner-recorded Auto Apply submission without a provider confirmation', async () => {
    mockFetchTrackedApplications.mockResolvedValue([{
      id: 'submitted-1', opportunity_id: 'opp-1', status: 'submitted',
      title: 'Recorded fellowship', organization: 'Edutu', category: 'Fellowship',
      autoApply: { id: '33333333-3333-4333-8333-333333333333', state: 'submitted', receiptStatus: 'self_reported' },
    }]);
    const screen = render(<AppliedScreen />);
    expect(await screen.findByText('Marked submitted by you')).toBeTruthy();
    expect(screen.getByText('Submission recorded')).toBeTruthy();
    expect(screen.queryByText('Provider receipt confirmed')).toBeNull();
  });

  it('shows waiting attempts above status filters and opens the matching application', async () => {
    const ids = [
      '11111111-1111-4111-8111-111111111111',
      '22222222-2222-4222-8222-222222222222',
      '33333333-3333-4333-8333-333333333333',
      '44444444-4444-4444-8444-444444444444',
    ];
    mockFetchTrackedApplications.mockResolvedValue(
      ['needs_input', 'needs_review', 'unconfirmed', 'running'].map((state, index) => ({
        id: 'app-' + index, opportunity_id: 'opp-' + index, status: 'draft',
        title: 'Fellowship ' + index, organization: 'Edutu', autoApply: { id: ids[index], state },
      })),
    );
    const screen = render(<AppliedScreen />);
    expect(await screen.findByRole('header', { name: 'Needs your attention' })).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Fellowship 1. Review your draft' }));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/(app)/auto-apply/[id]', params: { id: ids[1] } });
    fireEvent.press(screen.getByRole('button', { name: 'See all 3 waiting applications' }));
    expect(screen.queryByText('Fellowship 3')).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Fellowship 2. Check the submission receipt' }));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/(app)/auto-apply/[id]', params: { id: ids[2] } });
    fireEvent.press(screen.getByRole('button', { name: 'Show all applications' }));
    expect(screen.getByText('Fellowship 3')).toBeTruthy();
  });

  it('refreshes a visible tracker after a matching alert arrives during its first read', async () => {
    const attemptId = '33333333-3333-4333-8333-333333333333';
    const row = {
      id: 'app-1', opportunity_id: 'opp-1', status: 'draft',
      title: 'Draft fellowship', organization: 'Edutu', autoApply: { id: attemptId, state: 'running' },
    };
    let finish: (value: unknown) => void = () => undefined;
    mockFetchTrackedApplications.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
      .mockResolvedValueOnce([{ ...row, autoApply: { id: attemptId, state: 'needs_input' } }]);
    const appState = Object.getOwnPropertyDescriptor(AppState, 'currentState');
    Object.defineProperty(AppState, 'currentState', { configurable: true, value: 'active' });
    try {
      const screen = render(<AppliedScreen />);
      await waitFor(() => expect(mockFetchTrackedApplications).toHaveBeenCalledTimes(1));
      const receive = jest.mocked(addNotificationReceivedListener).mock.lastCall?.[0];
      expect(receive).toBeDefined();
      const notify = (source: string) => receive?.({ request: { content: { data: { source, attemptId } } } } as Notification);
      await act(async () => {
        notify('auto-apply-action');
        notify('auto-apply-action');
        finish([row]);
      });
      expect(await screen.findByRole('button', { name: 'Draft fellowship. Continue application' })).toBeTruthy();
      await act(async () => { notify('auto-apply-progress'); });
      expect(mockFetchTrackedApplications).toHaveBeenCalledTimes(2);
    } finally {
      if (appState) Object.defineProperty(AppState, 'currentState', appState);
      else Reflect.deleteProperty(AppState, 'currentState');
    }
  });

  it('ends the local Auto Apply activity after the tracker records a confirmed submission', async () => {
    const attemptId = '33333333-3333-4333-8333-333333333333';
    const progress = { id: attemptId, state: 'submitted', version: 6 };
    mockAutoApplyProgress.mockResolvedValueOnce(progress);
    mockFetchTrackedApplications.mockResolvedValue([{
      id: 'draft-1', opportunity_id: 'opp-1', status: 'draft', title: 'Draft fellowship',
      organization: 'Edutu', category: 'Fellowship', autoApply: { id: attemptId, state: 'needs_input' },
    }]);
    const screen = render(<AppliedScreen />);
    expect(await screen.findByText('Your input is needed')).toBeTruthy();
    fireEvent.press(screen.getAllByText('Draft').at(-1)!, { stopPropagation: jest.fn() });
    fireEvent.press(screen.getAllByText('Submitted').at(-1)!);
    expect(screen.getByText('Recording this submission will also close the Auto Apply attempt.')).toBeTruthy();
    expect(mockAutoApplyProgress).not.toHaveBeenCalled();
    await act(async () => fireEvent.press(screen.getByText('Yes, I submitted it')));
    await waitFor(() => expect(mockSyncAutoApplyActivity).toHaveBeenCalledWith(progress, { owner: 'user-1' }));
  });

  it('asks before moving a draft to submitted from the tracker', async () => {
    mockFetchTrackedApplications.mockResolvedValue([{
      id: 'draft-1', opportunity_id: 'opp-1', status: 'draft',
      title: 'Draft fellowship', organization: 'Edutu', category: 'Fellowship',
    }]);
    const { getByText, getAllByText } = render(<AppliedScreen />);
    await waitFor(() => expect(getByText('Draft fellowship')).toBeTruthy());

    fireEvent.press(getByText('Advance to Submitted'), { stopPropagation: jest.fn() });
    fireEvent.press(getByText('Not yet'));
    expect(mockUpdateTrackedApplicationStatus).not.toHaveBeenCalled();

    fireEvent.press(getAllByText('Draft').at(-1)!, { stopPropagation: jest.fn() });
    fireEvent.press(getAllByText('Submitted').at(-1)!);
    expect(getByText('Did you submit your application?')).toBeTruthy();
    expect(mockUpdateTrackedApplicationStatus).not.toHaveBeenCalled();
    await act(async () => fireEvent.press(getByText('Yes, I submitted it')));
    expect(mockUpdateTrackedApplicationStatus).toHaveBeenCalledTimes(1);
    expect(mockUpdateTrackedApplicationStatus).toHaveBeenCalledWith(
      expect.any(Object), 'user-1', 'draft-1', 'submitted', expect.any(Function),
    );
  });

  it('renders the applied empty state and routes to discovery', async () => {
    mockApplications = [];
    mockFetchTrackedApplications.mockResolvedValue([]);

    const { getByText } = render(<AppliedScreen />);

    await waitFor(() => expect(getByText('No applications yet')).toBeTruthy());
    fireEvent.press(getByText('Browse Opportunities'));
    expect(mockPush).toHaveBeenCalledWith('/opportunities');
  });

  it('loads applications once even when Clerk returns a new token getter on each render', async () => {
    mockUnstableTokenGetter = true;
    mockFetchTrackedApplications.mockResolvedValue([]);

    const { getByText, rerender } = render(<AppliedScreen />);
    await waitFor(() => expect(getByText('No applications yet')).toBeTruthy());
    await act(async () => rerender(<AppliedScreen />));

    expect(mockFetchTrackedApplications).toHaveBeenCalledTimes(1);
  });

  it('shows a retry after a failed load instead of an empty tracker', async () => {
    mockFetchTrackedApplications.mockRejectedValueOnce(new Error('Connection lost'));
    mockFetchTrackedApplications.mockResolvedValueOnce([]);

    const { getByText, queryByText } = render(<AppliedScreen />);
    await waitFor(() => expect(getByText("Couldn't load applications")).toBeTruthy());
    expect(queryByText('No applications yet')).toBeNull();

    fireEvent.press(getByText('Try again'));
    await waitFor(() => expect(getByText('No applications yet')).toBeTruthy());
    expect(mockFetchTrackedApplications).toHaveBeenCalledTimes(2);
  });

  it('keeps the applied list usable with a larger dataset', async () => {
    mockApplications = Array.from({ length: 8 }, (_, index) => ({
      id: `app-${index + 1}`,
      opportunity_id: `opp-${index + 1}`,
      status: 'submitted',
      submitted_at: new Date(Date.now() - index * 86400000).toISOString(),
      title: `Global Fellowship ${index + 1}`,
      organization: 'Edutu',
      deadline: new Date(Date.now() + (index + 4) * 86400000).toISOString(),
      location: 'Remote',
      image: null,
      category: 'Fellowship',
    }));
    mockFetchTrackedApplications.mockResolvedValue(mockApplications);

    const { getByText, getAllByText } = render(<AppliedScreen />);

    await waitFor(() => expect(getByText('My Applications')).toBeTruthy());
    expect(getByText('8 applied')).toBeTruthy();
    expect(getByText('Global Fellowship 8')).toBeTruthy();
    // 8 row status buttons, plus the stat board's "Submitted" filter tile.
    expect(getAllByText('Submitted')).toHaveLength(9);
  });

  it('groups deadlines and opens opportunity details from the list', async () => {
    mockDeadlines = [
      {
        id: 'dl-1',
        opportunityId: 'opp-1',
        title: 'Global Fellowship',
        organization: 'Edutu',
        daysRemaining: 3,
        type: 'applied',
        deadline: new Date(Date.now() + 3 * 86400000).toISOString(),
      },
      {
        id: 'dl-2',
        opportunityId: 'opp-2',
        title: 'Campus Internship',
        organization: 'Edutu',
        daysRemaining: 20,
        type: 'bookmarked',
        deadline: new Date(Date.now() + 20 * 86400000).toISOString(),
      },
    ];
    mockFetchOpportunityDeadlines.mockResolvedValue(mockDeadlines);

    const { getByText } = render(<DeadlinesScreen />);

    await waitFor(() => expect(getByText('Deadlines')).toBeTruthy());
    expect(getByText('This Week')).toBeTruthy();
    expect(getByText('This Month')).toBeTruthy();
    expect(getByText('Global Fellowship')).toBeTruthy();
    expect(getByText('Campus Internship')).toBeTruthy();

    fireEvent.press(getByText('Global Fellowship'));
    expect(mockPush).toHaveBeenCalledWith('/opportunities/opp-1');
  });

  it('renders the deadlines empty state and routes to discovery', async () => {
    mockDeadlines = [];
    mockFetchOpportunityDeadlines.mockResolvedValue([]);

    const { getByText } = render(<DeadlinesScreen />);

    await waitFor(() => expect(getByText('No Deadlines Yet')).toBeTruthy());
    fireEvent.press(getByText('Browse Opportunities'));
    expect(mockPush).toHaveBeenCalledWith('/opportunities');
  });

  it('shows all deadline buckets when the list spans the full range', async () => {
    mockDeadlines = [
      {
        id: 'dl-1',
        opportunityId: 'opp-1',
        title: 'Global Fellowship',
        organization: 'Edutu',
        daysRemaining: 2,
        type: 'applied',
        deadline: new Date(Date.now() + 2 * 86400000).toISOString(),
      },
      {
        id: 'dl-2',
        opportunityId: 'opp-2',
        title: 'Campus Internship',
        organization: 'Edutu',
        daysRemaining: 9,
        type: 'bookmarked',
        deadline: new Date(Date.now() + 9 * 86400000).toISOString(),
      },
      {
        id: 'dl-3',
        opportunityId: 'opp-3',
        title: 'Leadership Program',
        organization: 'Edutu',
        daysRemaining: 21,
        type: 'bookmarked',
        deadline: new Date(Date.now() + 21 * 86400000).toISOString(),
      },
      {
        id: 'dl-4',
        opportunityId: 'opp-4',
        title: 'Future Accelerator',
        organization: 'Edutu',
        daysRemaining: 45,
        type: 'bookmarked',
        deadline: new Date(Date.now() + 45 * 86400000).toISOString(),
      },
    ];
    mockFetchOpportunityDeadlines.mockResolvedValue(mockDeadlines);

    const { getByText } = render(<DeadlinesScreen />);

    await waitFor(() => expect(getByText('Deadlines')).toBeTruthy());
    expect(getByText('This Week')).toBeTruthy();
    expect(getByText('Next Week')).toBeTruthy();
    expect(getByText('This Month')).toBeTruthy();
    expect(getByText('Later')).toBeTruthy();
    expect(getByText('Future Accelerator')).toBeTruthy();

    fireEvent.press(getByText('Future Accelerator'));
    expect(mockPush).toHaveBeenCalledWith('/opportunities/opp-4');
  });
});
