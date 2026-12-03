import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  controlApplicationFocus,
  endApplicationFocus,
  getApplicationFocus,
  startApplicationFocus,
} from '../lib/applicationFocus';
import { getApplicationFocusFactory } from '../widgets/ApplicationFocusActivity';

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(),
  setItem: jest.fn(),
  removeItem: jest.fn(),
}));
jest.mock('../widgets/ApplicationFocusActivity', () => ({
  getApplicationFocusFactory: jest.fn(),
}));

const clock = new Date('2026-11-26T08:00:00Z');
const opportunityId = 'test/opportunity';
const activity = { getId: () => 'focus-1', end: jest.fn(), update: jest.fn().mockResolvedValue(undefined) };
const factory = { getInstances: jest.fn(), start: jest.fn() };
const storage = jest.mocked(AsyncStorage);

beforeEach(() => {
  jest.useFakeTimers().setSystemTime(clock);
  jest.clearAllMocks();
  let stored: string | null = null;
  storage.getItem.mockImplementation(async () => stored);
  storage.setItem.mockImplementation(async (_key, value) => { stored = value; });
  storage.removeItem.mockImplementation(async () => { stored = null; });
  factory.getInstances.mockReturnValue([]);
  factory.start.mockImplementation(() => {
    factory.getInstances.mockReturnValue([activity]);
    return activity;
  });
  activity.end.mockImplementation(async () => { factory.getInstances.mockReturnValue([]); });
  jest.mocked(getApplicationFocusFactory).mockReturnValue(
    factory as unknown as ReturnType<typeof getApplicationFocusFactory>,
  );
});

afterEach(() => jest.useRealTimers());

it('uses one native activity for concurrent starts and keeps its opportunity link', async () => {
  const [first, second] = await Promise.all([
    startApplicationFocus(opportunityId),
    startApplicationFocus('another-opportunity'),
  ]);
  const endsAt = clock.getTime() + 25 * 60_000;

  expect(factory.start).toHaveBeenCalledTimes(1);
  expect(factory.start).toHaveBeenCalledWith(
    expect.objectContaining({
      startedAt: clock.getTime(),
      endsAt,
      controlsUrl: `edutu://focus-control?id=test%2Fopportunity&focusKey=${clock.getTime()}`,
    }),
    'edutu://opportunity/test%2Fopportunity',
    new Date(endsAt),
  );
  expect(second).toEqual(first);
  await expect(getApplicationFocus()).resolves.toEqual(first);
  await endApplicationFocus();
  expect(activity.end).toHaveBeenCalledWith('immediate');
  await expect(getApplicationFocus()).resolves.toBeNull();
});

it('ends an expired session on the next check', async () => {
  await startApplicationFocus(opportunityId);
  jest.setSystemTime(new Date(clock.getTime() + 25 * 60_000));

  await expect(getApplicationFocus()).resolves.toBeNull();
  expect(activity.end).toHaveBeenCalledWith('immediate');
  expect(storage.removeItem).toHaveBeenCalledTimes(1);
});

it('ends an activity if its session record cannot be stored', async () => {
  storage.setItem.mockRejectedValueOnce(new Error('storage unavailable'));

  await expect(startApplicationFocus(opportunityId)).rejects.toThrow('storage unavailable');
  expect(activity.end).toHaveBeenCalledWith('immediate');
  await expect(getApplicationFocus()).resolves.toBeNull();
});


it('freezes remaining time, resumes it, and rejects stale activity controls', async () => {
  const session = await startApplicationFocus(opportunityId);
  const pausedAt = clock.getTime() + 60_000;
  jest.setSystemTime(pausedAt);

  const paused = await controlApplicationFocus('pause', session);
  expect(paused?.pausedAt).toBe(pausedAt);
  expect(activity.update).toHaveBeenLastCalledWith(expect.objectContaining({ pausedAt }), undefined);
  await controlApplicationFocus('pause', session);
  expect(activity.update).toHaveBeenCalledTimes(1);

  const resumeAt = pausedAt + 30 * 60_000;
  jest.setSystemTime(resumeAt);
  const resumed = await controlApplicationFocus('resume', session);
  const endsAt = resumeAt + 24 * 60_000;
  expect(resumed?.endsAt).toBe(endsAt);
  expect(resumed?.pausedAt).toBeUndefined();
  expect(activity.update).toHaveBeenLastCalledWith(expect.objectContaining({ endsAt }), new Date(endsAt));

  await expect(controlApplicationFocus('end', { ...session, controlKey: -1 })).resolves.toEqual(resumed);
  expect(activity.end).not.toHaveBeenCalled();
  await expect(controlApplicationFocus('end', session)).resolves.toBeNull();
  expect(activity.end).toHaveBeenCalledWith('immediate');
});
