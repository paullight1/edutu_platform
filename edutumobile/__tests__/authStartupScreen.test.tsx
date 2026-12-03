import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { AuthStartupScreen } from '../components/auth/AuthStartupScreen';

const mockReload = jest.fn();
jest.mock('expo-updates', () => ({ reloadAsync: () => mockReload() }));
beforeEach(() => { jest.useFakeTimers(); mockReload.mockReset(); });
afterEach(() => jest.useRealTimers());

it('offers recovery after authentication stalls without rendering protected content', () => {
  const screen = render(<AuthStartupScreen />);
  expect(screen.queryByRole('button', { name: 'Retry connection' })).toBeNull();
  act(() => jest.advanceTimersByTime(20000));
  expect(screen.getByText('Connecting is taking longer than expected.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Retry connection' })).toBeTruthy();
});

it('reloads on retry and reports a failed reload instead of hiding the error', async () => {
  mockReload.mockRejectedValue(new Error('Unavailable'));
  const screen = render(<AuthStartupScreen />);
  act(() => jest.advanceTimersByTime(20000));
  await act(async () => fireEvent.press(screen.getByRole('button', { name: 'Retry connection' })));
  expect(mockReload).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Please close and reopen Edutu to retry.')).toBeTruthy();
});
