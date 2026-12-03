import { act, renderHook, waitFor } from '@testing-library/react-native';
import { Alert, AppState, Linking, type AppStateStatus } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useApplicationConfirmation, useApplicationHandoff } from '../hooks/useApplicationHandoff';
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: mockTranslate }),
}));
const mockTranslate = (_key: string, options?: { defaultValue: string }) => options?.defaultValue;
const token = async () => 'token';
const draft = { id: 'application', status: 'draft', version: 3 } as const;
let listener: (state: AppStateStatus) => void;
let alert: jest.SpyInstance;
let openUrl: jest.SpyInstance;
let fetchSpy: jest.SpyInstance;

beforeEach(async () => {
  jest.clearAllMocks();
  await AsyncStorage.clear();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, callback) => {
    listener = callback;
    return { remove: jest.fn() };
  });
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  openUrl = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(async (_url, options) => ({
    ok: true,
    json: async () => options?.method === 'PATCH' ? { ...draft, status: 'submitted' } : draft,
  } as Response));
});

afterEach(() => jest.restoreAllMocks());

function useObservedHandoff() {
  useApplicationConfirmation('user', token);
  return useApplicationHandoff('user', token);
}

async function returnToApp() {
  await act(async () => {
    listener('background');
    listener('active');
  });
}

it('opens the provider first and writes submitted only after explicit confirmation', async () => {
  const hook = renderHook(useObservedHandoff);
  await act(async () => hook.result.current('opportunity', 'https://example.test/form'));
  expect(openUrl).toHaveBeenCalledWith('https://example.test/form');
  await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
  expect(fetchSpy.mock.calls[0][0]).toMatch(/\/me\/applications$/);
  expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toMatchObject({ opportunityId: 'opportunity', status: 'draft' });
  expect(alert).not.toHaveBeenCalled();
  await returnToApp();
  expect(alert.mock.calls[0][0]).toBe('Did you submit your application?');
  expect(fetchSpy).toHaveBeenCalledTimes(1);
  await act(async () => alert.mock.calls[0][2][1].onPress());
  await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
  expect(fetchSpy.mock.calls[1][0]).toMatch(/\/me\/applications\/application$/);
  expect(fetchSpy.mock.calls[1][1].method).toBe('PATCH');
  expect(JSON.parse(fetchSpy.mock.calls[1][1].body)).toEqual({ status: 'submitted', expectedVersion: 3 });
});

it('leaves the draft unchanged when the user declines or the provider link fails', async () => {
  const hook = renderHook(useObservedHandoff);
  await act(async () => hook.result.current('opportunity', 'https://example.test/form'));
  await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
  await returnToApp();
  expect(alert.mock.calls[0][2][0].text).toBe('Not yet');
  await act(async () => alert.mock.calls[0][2][0].onPress());
  expect(fetchSpy).toHaveBeenCalledTimes(1);
  openUrl.mockRejectedValueOnce(new Error('browser unavailable'));
  await act(async () => hook.result.current('another', 'https://example.test/form'));
  await returnToApp();
  expect(fetchSpy).toHaveBeenCalledTimes(1);
  expect(alert.mock.calls.map(call => call[0])).toEqual(['Did you submit your application?', 'Unable to open application']);
});

it('prompts on return even while the draft write is still waiting for the network', async () => {
  let complete!: (response: Response) => void;
  fetchSpy.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
  const hook = renderHook(useObservedHandoff);
  await act(async () => hook.result.current('opportunity', 'https://example.test/form'));
  await returnToApp();
  expect(alert.mock.calls[0][0]).toBe('Did you submit your application?');
  expect(fetchSpy).toHaveBeenCalledTimes(1);
  await act(async () => { complete({ ok: true, json: async () => draft } as Response); });
  await act(async () => alert.mock.calls[0][2][0].onPress());
});

it('recovers a recent saved handoff only for its original account after a cold start', async () => {
  const key = '@edutu:application-handoff:v1';
  await AsyncStorage.setItem(key, JSON.stringify({ userId: 'user', opportunityId: 'opportunity', startedAt: Date.now() }));
  const other = renderHook(() => useApplicationConfirmation('other', token));
  await returnToApp();
  expect(alert).not.toHaveBeenCalled();
  other.unmount();
  renderHook(() => useApplicationConfirmation('user', token));
  await returnToApp();
  await waitFor(() => expect(alert.mock.calls[0]?.[0]).toBe('Did you submit your application?'));
  expect(fetchSpy).not.toHaveBeenCalled();
  await act(async () => alert.mock.calls[0][2][1].onPress());
  await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
  expect(JSON.parse(fetchSpy.mock.calls[1][1].body)).toEqual({ status: 'submitted', expectedVersion: 3 });
  await waitFor(async () => expect(await AsyncStorage.getItem(key)).toBeNull());
});
