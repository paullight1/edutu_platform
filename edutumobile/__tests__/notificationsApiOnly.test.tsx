import { act, renderHook, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useNotifications } from '../packages/core/src/hooks/useNotifications';
import { requestProductApi } from '../packages/core/src/services/productApi';

jest.mock('../packages/core/src/services/productApi', () => ({ requestProductApi: jest.fn() }));
const api = jest.mocked(requestProductApi);

const previousAppState = AppState.currentState;
const supabase = { from: jest.fn() } as never;
afterAll(() => { AppState.currentState = previousAppState; });

beforeEach(() => {
  AppState.currentState = 'active';
  jest.clearAllMocks();
});

it('uses API timestamps and never falls back to database reads or mutations', async () => {
  const token = jest.fn(async () => 'token');
  api.mockResolvedValueOnce([{ id: 'n1', title: 'Hello', body: 'Hi', createdAt: '2026-11-02T00:00:00.000Z', readAt: null }]);
  const { result } = renderHook(() => useNotifications(supabase, 'user-api-only', token));
  await waitFor(() => expect(result.current.notifications.length).toBe(1));
  expect(result.current.notifications[0].createdAt).toBe('2026-11-02T00:00:00.000Z');
  api.mockResolvedValue(null);
  const error = jest.spyOn(console, 'error').mockImplementation(() => {});
  try {
    await act(async () => { await result.current.markAsRead('n1'); await result.current.deleteNotification('n1'); });
    expect(result.current.notifications[0].readAt).toBeNull();
    expect((supabase as any).from).not.toHaveBeenCalled();
  } finally { error.mockRestore(); }
});

it('shares notification refreshes between the app shell and inbox screen', async () => {
  const token = jest.fn(async () => 'token');
  api.mockResolvedValue([{ id: 'n2', title: 'Update', body: 'Ready', createdAt: '2026-11-04T00:00:00.000Z', readAt: null }]);
  const { result } = renderHook(() => ({
    shell: useNotifications(supabase, 'shared-notification-user', token),
    inbox: useNotifications(supabase, 'shared-notification-user', token),
  }));

  await waitFor(() => expect(result.current.inbox.notifications).toHaveLength(1));
  expect(result.current.shell.unreadCount).toBe(1);
  expect(api).toHaveBeenCalledTimes(1);
});

it('refreshes a fresh cache when the learner opens the inbox without a push', async () => {
  const token = jest.fn(async () => 'token');
  api.mockResolvedValueOnce([]);
  const { result } = renderHook(() => useNotifications(supabase, 'notification-missed-push-user', token));
  await waitFor(() => expect(result.current.isLoading).toBe(false));
  api.mockResolvedValueOnce([{
    id: 'auto-apply-review',
    kind: 'application-status',
    title: 'Review your application',
    body: 'The scholarship is ready for you to review.',
    metadata: { source: 'auto-apply-action', attemptId: 'a0000000-0000-4000-8000-000000000009' },
  }]);
  await act(async () => { await result.current.refreshNotifications(); });
  expect(result.current.notifications.map(row => row.id)).toEqual(['auto-apply-review']);
  expect(api).toHaveBeenCalledTimes(2);
});

it('does not replace live notifications with a late disk cache', async () => {
  let finishCache: (value: string | null) => void = () => {};
  jest.mocked(AsyncStorage.getItem).mockImplementationOnce(
    () => new Promise<string | null>(resolve => { finishCache = resolve; }),
  );
  api.mockResolvedValueOnce([{ id: 'live', title: 'Review your application', body: 'Ready' }]);
  const { result } = renderHook(() => useNotifications(supabase, 'notification-late-disk-user'));
  await waitFor(() => expect(result.current.notifications.map(row => row.id)).toEqual(['live']));
  await act(async () => { finishCache('[{"id":"old"}]'); });
  expect(result.current.notifications.map(row => row.id)).toEqual(['live']);
});

it('hides community notifications from both the inbox and unread badge', async () => {
  const token = jest.fn(async () => 'token');
  api.mockResolvedValueOnce([
    { id: 'message', kind: 'community-message', title: 'Message', body: 'Hello', readAt: null },
    { id: 'post', kind: 'system', metadata: { actionRoute: '/discussions/group/posts/post' }, title: 'Post', body: 'Reply', readAt: null },
    { id: 'event', kind: 'system', metadata: { actionRoute: '/events/career-day' }, title: 'Event', body: 'Today', readAt: null },
  ]);
  const { result } = renderHook(() => useNotifications(supabase, 'community-hidden-user', token));

  await waitFor(() => expect(result.current.notifications.map(row => row.id)).toEqual(['event']));
  expect(result.current.unreadCount).toBe(1);
  expect(api).toHaveBeenCalledTimes(1);
});
