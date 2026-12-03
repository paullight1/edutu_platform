import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { DeadlineMonthGrid } from '../components/opportunity-path/DeadlineMonthGrid';
import EventsScreen from '../app/(app)/events';
import EventDetailScreen from '../app/(app)/events/[slug]';
import CommunityPostScreen from '../app/(app)/discussions/[id]/posts/[postId]';
import { fetchEvent, fetchEventPage, joinEvent, readCachedEvents } from '../lib/events';
import { fetchPostThread, sendPostComment } from '@edutu/core/src/services/communities';

const mockPush = jest.fn();
const mockToken = async () => 'token';
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush }),
  useLocalSearchParams: () => ({ slug: 'career-day', id: 'group', postId: 'post' }),
}));
jest.mock('@clerk/clerk-expo', () => ({
  useAuth: () => ({ userId: 'user', getToken: mockToken }),
  useUser: () => ({ user: { primaryEmailAddress: { emailAddress: 'test@example.com' } } }),
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: require('react-native').View,
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ i18n: { language: 'en' }, t: (key: string, options?: { defaultValue: string }) => options?.defaultValue ?? key }),
}));
jest.mock('../components/context/ThemeContext', () => ({
  useTheme: () => ({
    colors: { background: '#fff', foreground: '#000', accent: '#55a', textSecondary: '#444', card: '#eee', border: '#ddd' },
  }),
}));
jest.mock('../components/ui/ScreenHeader', () => ({ ScreenHeader: () => null }));
jest.mock('../components/community/MessageBubble', () => ({
  MessageBubble: ({ message }: { message: { body: string } }) => {
    const { Text } = require('react-native');
    return <Text>{message.body}</Text>;
  },
}));
jest.mock('../lib/events', () => ({
  EVENT_PAGE_SIZE: 12, fetchEvent: jest.fn(), fetchEventPage: jest.fn(), joinEvent: jest.fn(), readCachedEvents: jest.fn(),
}));
jest.mock('@edutu/core/src/services/communities', () => ({
  fetchPostThread: jest.fn(), sendPostComment: jest.fn(), isCommunityApiError: () => false,
}));

const event = { id: 'event', slug: 'career-day', title: 'Career day', startsAt: '2026-12-01T12:00:00Z' };
const message = (id: string, body: string) => ({
  id, body, groupId: 'group', userId: 'user', kind: 'text', opportunityId: null,
  createdAt: '2026-11-07T12:00:00Z', deletedAt: null, deletedBy: null,
});

beforeEach(() => jest.clearAllMocks());

it('opens a cached event while the directory refresh is still pending', async () => {
  jest.mocked(readCachedEvents).mockResolvedValue([event]);
  jest.mocked(fetchEventPage).mockImplementation(() => new Promise(() => {}));
  render(<EventsScreen />);
  fireEvent.press(await screen.findByText('Career day'));
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/events/[slug]', params: { slug: 'career-day' } });
});

it('registers for an event using the editable email', async () => {
  jest.mocked(fetchEvent).mockResolvedValue(event);
  jest.mocked(joinEvent).mockResolvedValue({ success: true });
  render(<EventDetailScreen />);
  fireEvent.changeText(await screen.findByLabelText('Registration email'), 'another@example.com');
  fireEvent.press(screen.getByText('Join event'));
  expect(await screen.findByText('You’re registered for this event.')).toBeTruthy();
  expect(joinEvent).toHaveBeenCalledWith('career-day', 'another@example.com', expect.anything());
});

it('loads the next comment page and adds a posted comment without refetching', async () => {
  const post = message('post', 'The original post');
  jest.mocked(fetchPostThread)
    .mockResolvedValueOnce({ post, comments: [], canComment: true, nextOffset: 20 })
    .mockResolvedValueOnce({ post, comments: [message('old', 'An existing comment')], canComment: true, nextOffset: null });
  jest.mocked(sendPostComment).mockResolvedValue(message('new', 'My new comment'));
  render(<CommunityPostScreen />);
  fireEvent.press(await screen.findByText('Load more comments'));
  expect(await screen.findByText('An existing comment')).toBeTruthy();
  expect(fetchPostThread).toHaveBeenLastCalledWith('group', 'post', 20, expect.any(Function), expect.anything());
  fireEvent.changeText(screen.getByLabelText('Write a comment'), 'My new comment');
  fireEvent.press(screen.getByText('Post'));
  expect(await screen.findByText('My new comment')).toBeTruthy();
  await waitFor(() => expect(fetchPostThread).toHaveBeenCalledTimes(2));
  expect(sendPostComment).toHaveBeenCalledTimes(1);
});

it('lets the learner select a date and move between calendar months', () => {
  const onSelect = jest.fn();
  const onMonthChange = jest.fn();
  render(<DeadlineMonthGrid month={new Date(2028, 1, 1)} selected={new Date(2028, 1, 1)}
    items={[]} onSelect={onSelect} onMonthChange={onMonthChange} />);
  fireEvent.press(screen.getByLabelText('Tuesday, February 29, 2028'));
  expect(onSelect).toHaveBeenCalledWith(new Date(2028, 1, 29));
  fireEvent.press(screen.getByLabelText('Next month'));
  expect(onMonthChange).toHaveBeenCalledWith(1);
});
