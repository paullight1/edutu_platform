import { act, renderHook, waitFor } from '@testing-library/react-native';
import { AppState, Platform } from 'react-native';
import { usePushRegistration } from '../hooks/usePushRegistration';
import { notificationService, registerForPushNotificationsAsync } from '../lib/notifications';
import { bindAndroidAutoApplyPush, refreshAndroidAutoApplyProgress } from '../lib/autoApplyAndroidProgress';
import { refreshAutoApplyActivity } from '../lib/autoApplyActivity';

jest.mock('../lib/notifications', () => ({
  notificationService: { loadSettings: jest.fn(async () => ({ pushEnabled: true })) },
  registerForPushNotificationsAsync: jest.fn(),
  getStoredPushToken: jest.fn(async () => 'device-token'),
}));
jest.mock('../lib/autoApplyAndroidProgress', () => ({
  refreshAndroidAutoApplyProgress: jest.fn(async () => {}),
  bindAndroidAutoApplyPush: jest.fn(async () => {}),
}));
jest.mock('../lib/autoApplyActivity', () => ({ refreshAutoApplyActivity: jest.fn(async () => {}) }));
const register = registerForPushNotificationsAsync as jest.Mock;
let resume: (state: string) => void;
const remove = jest.fn();
beforeEach(() => {
  jest.clearAllMocks();
  Object.defineProperty(AppState, 'currentState', { configurable: true, value: 'active' });
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, callback) => {
    resume = callback;
    return { remove };
  });
  (notificationService.loadSettings as jest.Mock).mockResolvedValue({ pushEnabled: true });
});
afterEach(() => jest.restoreAllMocks());

it('retries after a denied permission or API failure when returning from settings', async () => {
  register.mockResolvedValueOnce(null).mockResolvedValueOnce('device-token');
  const getToken = jest.fn(async () => 'fresh-auth');
  const hook = renderHook(() => usePushRegistration('owner', getToken));
  await waitFor(() => expect(register).toHaveBeenCalledTimes(1));
  await act(async () => resume('active'));
  expect(register).toHaveBeenCalledTimes(2);
  expect(register).toHaveBeenLastCalledWith('owner', expect.any(Function), { promptIfNeeded: false });
  await act(async () => resume('active'));
  expect(register).toHaveBeenCalledTimes(2);
  hook.unmount();
  expect(remove).toHaveBeenCalled();
});

it('recovers after token creation throws and uses the latest auth getter', async () => {
  register.mockRejectedValueOnce(new Error('FCM unavailable')).mockResolvedValueOnce('token');
  const first = jest.fn(async () => 'old');
  const latest = jest.fn(async () => 'new');
  const hook = renderHook(({ getToken }) => usePushRegistration('owner', getToken), { initialProps: { getToken: first } });
  await waitFor(() => expect(register).toHaveBeenCalledTimes(1));
  hook.rerender({ getToken: latest });
  await act(async () => resume('active'));
  expect(register).toHaveBeenCalledTimes(2);
  expect(await register.mock.calls[1][1]()).toBe('new');
});

it('respects an explicit in-app opt-out', async () => {
  (notificationService.loadSettings as jest.Mock).mockResolvedValue({ pushEnabled: false });
  renderHook(() => usePushRegistration('owner', async () => 'auth'));
  await act(async () => resume('active'));
  expect(register).not.toHaveBeenCalled();
});

it('refreshes Android progress on foreground return even after push registration has succeeded', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  register.mockResolvedValueOnce('device-token');
  const getToken = jest.fn(async () => 'auth');
  renderHook(() => usePushRegistration('owner', getToken));
  await waitFor(() => expect(register).toHaveBeenCalledTimes(1));

  expect(refreshAndroidAutoApplyProgress).toHaveBeenCalledTimes(1);
  await act(async () => resume('background'));
  expect(refreshAndroidAutoApplyProgress).toHaveBeenCalledTimes(1);
  await act(async () => resume('active'));
  expect(refreshAndroidAutoApplyProgress).toHaveBeenCalledTimes(2);
  expect(bindAndroidAutoApplyPush).toHaveBeenCalledWith('device-token', expect.any(Function));
  expect(register).toHaveBeenCalledTimes(1);
});

it('refreshes existing iOS activities on resume and aborts an old session on account switch', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const refresh = jest.mocked(refreshAutoApplyActivity);
  const hook = renderHook(({ userId }) => usePushRegistration(userId, async () => 'auth'),
    { initialProps: { userId: 'first' } });
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  const signal = refresh.mock.calls[0]![1];
  await act(async () => resume('background'));
  expect(refresh).toHaveBeenCalledTimes(1);
  await act(async () => resume('active'));
  expect(refresh).toHaveBeenCalledTimes(2);
  hook.rerender({ userId: 'second' });
  expect(signal.aborted).toBe(true);
  expect(refresh).toHaveBeenCalledTimes(3);
  expect(refresh.mock.calls[2]![1].aborted).toBe(false);
});

it('aborts the Android refresh and stops providing tokens for the previous account', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const refresh = jest.mocked(refreshAndroidAutoApplyProgress);
  const hook = renderHook(({ userId }) => usePushRegistration(userId, async () => userId + '-token'),
    { initialProps: { userId: 'first' } });
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  const [oldAuth, oldSignal] = refresh.mock.calls[0]!;
  expect(await oldAuth()).toBe('first-token');
  hook.rerender({ userId: 'second' });
  expect(oldSignal?.aborted).toBe(true);
  expect(await oldAuth()).toBeNull();
  expect(refresh).toHaveBeenCalledTimes(2);
  const [newAuth, newSignal] = refresh.mock.calls[1]!;
  expect(newSignal?.aborted).toBe(false);
  expect(await newAuth()).toBe('second-token');
});
