import { act, renderHook, waitFor } from '@testing-library/react-native';
import { useGoals, type Goal } from '../packages/core/src/hooks/useGoals';
import { requestProductApi } from '../packages/core/src/services/productApi';

jest.mock('../packages/core/src/services/productApi', () => ({ requestProductApi: jest.fn() }));

const request = jest.mocked(requestProductApi);
const goal = { id: 'goal-1', title: 'Prepare portfolio', status: 'active', progress: 0 } as Goal;

beforeEach(() => {
  request.mockReset();
});

it('distinguishes a failed goal request from an empty list and retries through the API', async () => {
  request.mockResolvedValueOnce(null).mockResolvedValueOnce([goal]);
  const { result } = renderHook(() => useGoals({} as never, 'user-1'));

  await waitFor(() => expect(result.current.loadFailed).toBe(true));
  await act(async () => { await result.current.loadGoals(); });

  expect(request.mock.calls).toEqual([['/goals'], ['/goals']]);
  expect(result.current.loadFailed).toBe(false);
  expect(result.current.goals).toEqual([goal]);
});

it('skips the list on a create-only screen and adds the server-confirmed goal', async () => {
  request.mockResolvedValueOnce(goal);
  const { result } = renderHook(() => useGoals({} as never, 'user-1', { loadOnMount: false }));

  expect(request).not.toHaveBeenCalled();
  await act(async () => { await result.current.createGoal({ title: '  Prepare portfolio  ' }); });

  expect(request).toHaveBeenCalledWith('/goals', {
    method: 'POST',
    body: JSON.stringify({ title: 'Prepare portfolio' }),
  }, undefined, undefined, { throwOnError: true });
  expect(result.current.goals).toEqual([goal]);
});

it('clears the previous account goals and ignores a response from its pending refresh', async () => {
  let finish!: (goals: Goal[]) => void;
  request.mockResolvedValueOnce([goal])
    .mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  const { result, rerender } = renderHook(({ userId }) => useGoals({} as never, userId), {
    initialProps: { userId: 'user-1' as string | null },
  });
  await waitFor(() => expect(result.current.goals).toEqual([goal]));

  act(() => { void result.current.loadGoals(); });
  rerender({ userId: null });
  await act(async () => { finish([goal]); });

  expect(result.current.goals).toEqual([]);
  expect(result.current.isLoading).toBe(false);
});
