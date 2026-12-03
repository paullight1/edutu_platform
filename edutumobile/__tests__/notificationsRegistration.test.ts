import * as Notifications from 'expo-notifications';
import { notificationService, registerForPushNotificationsAsync, resetPushTokenSync } from '../lib/notifications';
import { bindAndroidAutoApplyPush, receiveAutoApplyAndroidProgress } from '../lib/autoApplyAndroidProgress';

jest.mock('react-native', () => ({ Platform: { OS: 'android' } }));
jest.mock('../lib/config', () => ({ getConfig: () => ({ apiBaseUrl: 'https://backend.invalid' }) }));
jest.mock('../lib/i18n', () => ({ __esModule: true, default: { t: (key: string) => key } }));
jest.mock('../lib/notificationCategories', () => ({ registerNotificationCategoriesAsync: jest.fn(async () => {}) }));
jest.mock('../lib/notificationActionTask', () => ({ registerNotificationActionTask: jest.fn(async () => {}) }));
jest.mock('../lib/autoApplyAndroidProgress', () => ({
  bindAndroidAutoApplyPush: jest.fn(async () => {}),
  clearAutoApplyAndroidProgress: jest.fn(async () => {}),
  receiveAutoApplyAndroidProgress: jest.fn(async () => {}),
}));
jest.mock('expo-notifications', () => ({
  setNotificationHandler: jest.fn(),
  AndroidImportance: { MAX: 5, HIGH: 4 },
  getPermissionsAsync: jest.fn(),
  requestPermissionsAsync: jest.fn(),
  getExpoPushTokenAsync: jest.fn(),
  setNotificationChannelAsync: jest.fn(),
}));

const permissions = Notifications.getPermissionsAsync as jest.Mock;
const prompt = Notifications.requestPermissionsAsync as jest.Mock;
const token = Notifications.getExpoPushTokenAsync as jest.Mock;
const channel = Notifications.setNotificationChannelAsync as jest.Mock;
const foregroundHandler = (Notifications.setNotificationHandler as jest.Mock).mock.calls[0][0];

beforeEach(async () => {
  jest.clearAllMocks();
  await resetPushTokenSync();
  permissions.mockResolvedValue({ status: 'undetermined' });
  prompt.mockResolvedValue({ status: 'granted' });
  token.mockResolvedValue({ data: 'ExponentPushToken[own-device-fixture]' });
  channel.mockResolvedValue(null);
});

it('reports an explicit registration failure and allows an immediate retry', async () => {
  const fetchMock = jest.fn()
    .mockResolvedValueOnce({ ok: false, status: 503 })
    .mockResolvedValueOnce({ ok: true });
  const previousFetch = global.fetch;
  global.fetch = fetchMock;
  const getAuthToken = jest.fn(async () => 'fresh-session-token');
  try {
    await expect(registerForPushNotificationsAsync('owner', getAuthToken, { requireServerSync: true }))
      .rejects.toThrow('register');
    expect(bindAndroidAutoApplyPush).not.toHaveBeenCalled();
    await expect(registerForPushNotificationsAsync('owner', getAuthToken, { requireServerSync: true }))
      .resolves.toBe('ExponentPushToken[own-device-fixture]');
    expect(bindAndroidAutoApplyPush).toHaveBeenCalledWith('ExponentPushToken[own-device-fixture]', getAuthToken);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenLastCalledWith('https://backend.invalid/notifications/push-token', expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer fresh-session-token' }),
      signal: expect.anything(),
    }));
  } finally { global.fetch = previousFetch; }
});

it('keeps background failures quiet but never confirms registration without authentication', async () => {
  const getAuthToken = jest.fn(async () => null);
  await expect(registerForPushNotificationsAsync('owner', getAuthToken, { promptIfNeeded: false }))
    .resolves.toBeNull();
  await expect(registerForPushNotificationsAsync('owner', getAuthToken, { requireServerSync: true }))
    .rejects.toThrow('register');
});

it('waits for Android channels before the permission prompt and token request', async () => {
  let release!: () => void;
  channel.mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve; }));
  const registration = registerForPushNotificationsAsync();
  await Promise.resolve();
  await Promise.resolve();
  try {
    expect(channel).toHaveBeenCalled();
    expect(prompt).not.toHaveBeenCalled();
    expect(token).not.toHaveBeenCalled();
  } finally {
    release?.();
    await registration;
  }
  expect(prompt).toHaveBeenCalledTimes(1);
  expect(token).toHaveBeenCalledTimes(1);
  expect(channel.mock.calls.map(([id]) => id).sort()).toEqual([
    'achievements', 'applications', 'deadlines', 'default', 'goals', 'opportunities',
  ]);
});

it('does not create channels or raise the permission prompt during a noninteractive launch', async () => {
  await expect(registerForPushNotificationsAsync(undefined, undefined, { promptIfNeeded: false })).resolves.toBeNull();
  expect(channel).not.toHaveBeenCalled();
  expect(prompt).not.toHaveBeenCalled();
  expect(token).not.toHaveBeenCalled();
});

it('silences Community notifications in the foreground and keeps deadline reminders visible', async () => {
  const handle = (data: object) => foregroundHandler.handleNotification({ request: { content: { data } } });
  await expect(handle({ kind: 'community-message' })).resolves.toMatchObject({
    shouldShowBanner: false, shouldPlaySound: false, shouldSetBadge: false,
  });
  await expect(handle({ actionRoute: '/discussions/group' })).resolves.toMatchObject({ shouldShowList: false });
  await expect(handle({ kind: 'deadline-reminder' })).resolves.toMatchObject({ shouldShowBanner: true });
});

it('handles foreground progress updates without displaying an empty extra notification', async () => {
  const attemptId = 'a0000000-0000-4000-8000-000000000001';
  const data = { source: 'auto-apply-progress', attemptId, state: 'needs_review', version: 3 };
  const handle = (payload: object) => foregroundHandler.handleNotification({ request: { content: { data: payload } } });

  await expect(handle(data)).resolves.toEqual({
    shouldShowAlert: false, shouldPlaySound: false, shouldSetBadge: false, shouldShowBanner: false, shouldShowList: false,
  });
  expect(receiveAutoApplyAndroidProgress).toHaveBeenCalledWith(data);
  await expect(handle({ source: data.source, attemptId, version: 3, url: '/auto-apply/' + attemptId }))
    .resolves.toMatchObject({ shouldShowList: true, shouldShowBanner: false, shouldPlaySound: false });
  expect(receiveAutoApplyAndroidProgress).toHaveBeenCalledTimes(1);
});

it('initializes channels before a manual settings permission request', async () => {
  await expect(notificationService.requestPermissions()).resolves.toBe(true);
  expect(channel).toHaveBeenCalled();
  expect(Math.max(...channel.mock.invocationCallOrder)).toBeLessThan(prompt.mock.invocationCallOrder[0]);
});

it('does not report a background registration as successful when the backend rejected it', async () => {
  permissions.mockResolvedValue({ status: 'granted' });
  const previousFetch = global.fetch;
  global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 503 });
  try {
    await expect(registerForPushNotificationsAsync('owner', async () => 'auth', { promptIfNeeded: false }))
      .resolves.toBeNull();
  } finally { global.fetch = previousFetch; }
});

it('starts the API timeout after fresh authentication resolves', async () => {
  jest.useFakeTimers();
  permissions.mockResolvedValue({ status: 'granted' });
  let resolveAuth!: (value: string) => void;
  const getAuthToken = jest.fn(() => new Promise<string>(resolve => { resolveAuth = resolve; }));
  const previousFetch = global.fetch;
  global.fetch = jest.fn(async (_url, init) => ({ ok: !init?.signal?.aborted, status: 499 } as Response));
  try {
    const registration = registerForPushNotificationsAsync('owner', getAuthToken, { requireServerSync: true });
    // Drain the permission, channel, category and storage promises before auth.
    for (let i = 0; i < 40; i++) await Promise.resolve();
    expect(getAuthToken).toHaveBeenCalled();
    jest.advanceTimersByTime(13000);
    resolveAuth('fresh-token');
    await expect(registration).resolves.toBe('ExponentPushToken[own-device-fixture]');
    expect(global.fetch).toHaveBeenCalled();
  } finally {
    global.fetch = previousFetch;
    jest.useRealTimers();
  }
});
