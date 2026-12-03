import { fireEvent, render } from '@testing-library/react-native';
import { ApplicationFocusAction } from '../components/opportunity/ApplicationFocusAction';
import { controlApplicationFocus, getApplicationFocus } from '../lib/applicationFocus';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush }),
  useFocusEffect: (effect: () => void) => require('react').useEffect(effect, [effect]),
}));
jest.mock('../components/context/ThemeContext', () => ({ useTheme: () => ({ colors: {} }) }));
jest.mock('../lib/widgetsNative', () => ({ hasWidgetsNativeModule: () => true }));
jest.mock('../lib/applicationFocus', () => ({
  APPLICATION_FOCUS_MINUTES: 25,
  getApplicationFocus: jest.fn(),
  controlApplicationFocus: jest.fn(),
  startApplicationFocus: jest.fn(),
}));

const session = {
  id: 'native-focus', opportunityId: 'first', controlKey: Date.now(), startedAt: Date.now(),
  endsAt: Date.now() + 60_000,
};

beforeEach(() => jest.clearAllMocks());

it('routes to the active session when another opportunity is open', async () => {
  jest.mocked(getApplicationFocus).mockResolvedValue(session);
  const screen = render(<ApplicationFocusAction opportunityId="other" />);
  fireEvent.press(await screen.findByRole('button', { name: 'View active focus session' }));
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/opportunities/[id]', params: { id: 'first' } });
  expect(screen.queryByRole('button', { name: 'End focus session' })).toBeNull();
  expect(controlApplicationFocus).not.toHaveBeenCalled();
});

it('shows the frozen countdown and resume action after pausing', async () => {
  jest.mocked(getApplicationFocus).mockResolvedValue(session);
  const paused = { ...session, pausedAt: session.endsAt - 35_000 };
  jest.mocked(controlApplicationFocus).mockImplementation(async () => {
    jest.mocked(getApplicationFocus).mockResolvedValue(paused);
    return paused;
  });
  const screen = render(<ApplicationFocusAction opportunityId="first" />);
  fireEvent.press(await screen.findByRole('button', { name: 'Pause' }));
  expect(await screen.findByRole('button', { name: 'Resume' })).toBeTruthy();
  expect(screen.getByText('Paused · 0:35')).toBeTruthy();
  expect(controlApplicationFocus).toHaveBeenCalledWith('pause', session);
});
