import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  getPendingBookmarkMutations,
  flushPendingBookmarkMutations,
  requestBookmarkMutation,
} from '../packages/core/src/services/bookmarks';
import {
  enqueuePendingProfileUpdate,
  flushPendingProfileUpdate,
  getPendingProfileUpdate,
} from '../packages/core/src/services/profile';
import { ProductApiRequestError } from '../packages/core/src/services/productApi';
import { getDeviceTimezone, syncDeviceTimezone } from '../lib/timezoneSync';

const mockRequestProductApi = jest.fn();
const mockInvalidateProfileRecommendations = jest.fn();

jest.mock('../packages/core/src/services/productApi', () => ({
  ...jest.requireActual('../packages/core/src/services/productApi'),
  requestProductApi: (...args: unknown[]) => mockRequestProductApi(...args),
}));

jest.mock('../packages/core/src/services/opportunities', () => ({
  invalidateProfileRecommendations: (...args: unknown[]) => mockInvalidateProfileRecommendations(...args),
}));

const token = jest.fn().mockResolvedValue('session-token');

describe('mobile account-owned persistence', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
    mockRequestProductApi.mockReset();
    mockInvalidateProfileRecommendations.mockClear();
    token.mockClear();
  });

  it('preserves the order of opposite taps while the first network write is in flight', async () => {
    let finish!: (value: object) => void;
    mockRequestProductApi.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    mockRequestProductApi.mockResolvedValueOnce({});
    const save = requestBookmarkMutation(null, 'ordered', 'opportunity', 'save', token);
    const remove = requestBookmarkMutation(null, 'ordered', 'opportunity', 'remove', token);
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(mockRequestProductApi).toHaveBeenCalledTimes(1);
    finish({});
    await expect(save).resolves.toMatchObject({ confirmed: true, saved: true });
    await expect(remove).resolves.toMatchObject({ confirmed: true, saved: false });
    expect(mockRequestProductApi.mock.calls.map(call => call[1]?.method)).toEqual(['POST', 'DELETE']);
  });

  it.each([['save', false], ['remove', true]] as const)(
    'keeps the previous visible state when a %s is refused', async (operation, saved) => {
      mockRequestProductApi.mockRejectedValueOnce(new ProductApiRequestError('http', 403));
      const result = await requestBookmarkMutation(null, 'refused-learner', 'refused-opportunity', operation, token);
      expect(result).toMatchObject({ confirmed: false, pending: false, saved });
      expect(await getPendingBookmarkMutations('refused-learner')).toEqual([]);
    },
  );

  it('replays a transient bookmark with its mobile measurement context and drops permanent failures', async () => {
    const userId = 'bookmark-learner';
    const opportunityId = 'opportunity-transient';
    mockRequestProductApi.mockRejectedValueOnce(new ProductApiRequestError('http', 503));

    const queued = await requestBookmarkMutation(
      null,
      userId,
      opportunityId,
      'save',
      token,
      { platform: 'mobile', onboardingVariant: 'quick' },
    );

    expect(queued).toMatchObject({ confirmed: false, pending: true, saved: true });
    expect(await getPendingBookmarkMutations(userId)).toEqual([
      expect.objectContaining({
        userId,
        opportunityId,
        operation: 'save',
        context: { platform: 'mobile', onboardingVariant: 'quick' },
      }),
    ]);

    mockRequestProductApi.mockResolvedValueOnce({});
    const replay = await flushPendingBookmarkMutations(userId, token);
    expect(replay).toEqual({ synced: 1, failed: 0, remaining: 0 });
    expect(mockRequestProductApi).toHaveBeenLastCalledWith(
      `/me/opportunities/${opportunityId}/bookmark`,
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ platform: 'mobile', onboardingVariant: 'quick' }),
      }),
      token,
      12000,
      { throwOnError: true, forceRefreshToken: false },
    );

    const permanentOpportunityId = 'opportunity-deleted';
    mockRequestProductApi.mockRejectedValueOnce(new ProductApiRequestError('http', 503));
    await requestBookmarkMutation(null, userId, permanentOpportunityId, 'save', token);
    expect(await getPendingBookmarkMutations(userId)).toHaveLength(1);

    mockRequestProductApi.mockRejectedValueOnce(new ProductApiRequestError('http', 404));
    const permanentReplay = await flushPendingBookmarkMutations(userId, token);
    expect(permanentReplay).toEqual({ synced: 0, failed: 1, remaining: 0 });
    expect(await getPendingBookmarkMutations(userId)).toHaveLength(0);
  });

  it('keeps a newer profile patch queued when an older patch is in flight', async () => {
    const userId = 'profile-learner-newer-patch';
    await enqueuePendingProfileUpdate(userId, { country: 'Nigeria' });

    let resolveRequest!: (value: unknown) => void;
    mockRequestProductApi.mockReturnValueOnce(new Promise((resolve) => {
      resolveRequest = resolve;
    }));

    const replay = flushPendingProfileUpdate(userId, token);
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(mockRequestProductApi).toHaveBeenCalledTimes(1);

    await enqueuePendingProfileUpdate(userId, { interests: ['STEM'] });
    resolveRequest({ userId });
    await expect(replay).resolves.toMatchObject({ confirmed: true, pending: true });

    expect(await getPendingProfileUpdate(userId)).toMatchObject({
      userId,
      patch: { country: 'Nigeria', interests: ['STEM'] },
    });
    expect(mockInvalidateProfileRecommendations).toHaveBeenCalledWith(userId);
  });

  it('scopes timezone sync markers to each learner and retries after an unconfirmed write', async () => {
    const timezone = getDeviceTimezone();
    expect(timezone).toEqual(expect.any(String));

    const firstUser = 'timezone-learner-a';
    const secondUser = 'timezone-learner-b';
    mockRequestProductApi.mockResolvedValue({ timezone });

    await syncDeviceTimezone(token, firstUser);
    await syncDeviceTimezone(token, firstUser);
    await syncDeviceTimezone(token, secondUser);

    expect(mockRequestProductApi).toHaveBeenCalledTimes(2);
    expect(await AsyncStorage.getItem('@edutu_synced_timezone:v2:timezone-learner-a')).toBe(timezone);
    expect(await AsyncStorage.getItem('@edutu_synced_timezone:v2:timezone-learner-b')).toBe(timezone);

    const retryUser = 'timezone-learner-retry';
    mockRequestProductApi.mockReset();
    mockRequestProductApi.mockResolvedValueOnce(null).mockResolvedValueOnce({ timezone });
    await syncDeviceTimezone(token, retryUser);
    await syncDeviceTimezone(token, retryUser);
    expect(mockRequestProductApi).toHaveBeenCalledTimes(2);
    expect(await AsyncStorage.getItem('@edutu_synced_timezone:v2:timezone-learner-retry')).toBe(timezone);
  });
});
