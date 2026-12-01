import React from 'react';
import { AppState, Text, View } from 'react-native';
import { act, render, renderHook } from '@testing-library/react-native';
import { InboxProvider, useInbox } from '../components/context/InboxContext';
import { useCommunityUnreadCounts } from '../hooks/useCommunityUnreadCounts';
import { createImageLookahead } from '../lib/imageLookahead';

let mockOwner = 'first';
let mockFocused = true;
const mockToken = jest.fn(async () => 'token');
const mockSubscribe = jest.fn();
const mockChannel = jest.fn(() => ({ on: () => ({ subscribe: mockSubscribe }) }));
const mockRemove = jest.fn();
const mockGroups = jest.fn();
const mockDm = jest.fn(async () => []);
const mockUnsubscribe = jest.fn();
jest.mock('@clerk/clerk-expo', () => ({ useAuth: () => ({ userId: mockOwner, getToken: mockToken }) }));
jest.mock('../lib/supabase', () => ({ supabase: { channel: (...args: []) => mockChannel(...args), removeChannel: () => mockRemove() } }));
jest.mock('@edutu/core/src/services/communities', () => ({ fetchGroups: () => mockGroups() }));
jest.mock('@edutu/core/src/services/communityDms', () => ({ fetchDmConversations: () => mockDm() }));
jest.mock('@edutu/core/src/services/communityRealtime', () => ({ subscribeToCommunityGroupInbox: () => mockUnsubscribe }));
jest.mock('../lib/communityReadState', () => ({ readGroupReadMap: async () => ({}) }));
jest.mock('expo-router', () => ({
  useFocusEffect: (callback: () => void) => require('react').useEffect(
    () => mockFocused ? callback() : undefined, [mockFocused, callback],
  ),
}));

const initialAppState = AppState.currentState;
beforeEach(() => { AppState.currentState = 'active'; });
afterEach(() => { AppState.currentState = initialAppState; });

function Badge({ id }: { id: string }) {
  const { notifications } = useInbox();
  return <Text testID={id}>{notifications[0]?.title}</Text>;
}

it('shares one subscription, refreshes both consumers on push, and discards the previous account', async () => {
  const push = require('expo-notifications').addNotificationReceivedListener as jest.Mock;
  let title = 'First inbox';
  const fetch = jest.spyOn(global, 'fetch').mockImplementation(async () => ({
    ok: true, json: async () => [{ id: 'id', title }],
  }) as Response);
  mockSubscribe.mockReturnValue({});
  const tree = () => <View><InboxProvider key={mockOwner}><Badge id="badge" /><Badge id="screen" /></InboxProvider></View>;
  try {
    const screen = render(tree());
    expect(await screen.findAllByText('First inbox')).toHaveLength(2);
    expect(mockChannel).toHaveBeenCalledTimes(1);
    title = 'Needs review';
    await act(async () => push.mock.calls[push.mock.calls.length - 1][0]());
    expect(screen.getAllByText('Needs review')).toHaveLength(2);
    mockOwner = 'second';
    title = 'Second inbox';
    screen.rerender(tree());
    expect(screen.queryAllByText('Needs review')).toHaveLength(0);
    expect(await screen.findAllByText('Second inbox')).toHaveLength(2);
    expect(mockRemove).toHaveBeenCalledTimes(1);
    screen.unmount();
  } finally {
    fetch.mockRestore();
  }
});

it('coalesces discussion reads and drops pending refreshes when leaving Discussions', async () => {
  jest.useFakeTimers();
  let finish!: (rows: never[]) => void;
  mockGroups.mockReturnValueOnce(new Promise<never[]>(resolve => { finish = resolve; }));
  mockGroups.mockResolvedValue([]);
  try {
    const hook = renderHook(() => useCommunityUnreadCounts('learner', mockToken));
    act(() => jest.advanceTimersByTime(120_000));
    expect(mockGroups).toHaveBeenCalledTimes(1);
    AppState.currentState = 'background';
    act(() => jest.advanceTimersByTime(60_000));
    mockFocused = false;
    hook.rerender({});
    await act(async () => finish([]));
    act(() => jest.advanceTimersByTime(120_000));
    expect(mockGroups).toHaveBeenCalledTimes(1);
    expect(mockUnsubscribe).toHaveBeenCalledTimes(1);
    AppState.currentState = 'active';
    mockFocused = true;
    await act(async () => hook.rerender({}));
    expect(mockGroups).toHaveBeenCalledTimes(2);
    AppState.currentState = 'background';
    await act(async () => jest.advanceTimersByTime(180_000));
    expect(mockGroups).toHaveBeenCalledTimes(2);
    hook.unmount();
  } finally {
    jest.useRealTimers();
  }
});

it('warms at most two images and discards obsolete queued images on scroll and blur', async () => {
  const pending = new Map<string, (ok: boolean) => void>();
  const fetch = jest.fn((url: string) => new Promise<boolean>(done => pending.set(url, done)));
  const queue = createImageLookahead(fetch);
  queue.focus();
  queue.show(['a', 'b', 'old']);
  queue.show(['a', 'b', 'new']);
  expect(fetch.mock.calls.flat()).toEqual(['a', 'b']);
  pending.get('a')!(true);
  await act(async () => {});
  expect(fetch.mock.calls.flat()).toEqual(['a', 'b', 'new']);
  queue.show(['discard']);
  queue.blur();
  pending.get('b')!(true);
  pending.get('new')!(true);
  await act(async () => {});
  queue.focus();
  queue.show(['a', 'b', 'new']);
  expect(fetch).toHaveBeenCalledTimes(3);
});
