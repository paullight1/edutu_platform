import { isDefinitelyOffline } from '../components/context/OfflineContext';

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));

describe('offline detection', () => {
  it('does not label a connected Android device offline when its reachability probe is blocked', () => {
    expect(isDefinitelyOffline({
      isConnected: true,
      isInternetReachable: false,
      type: 'WIFI' as never,
    })).toBe(false);
  });

  it('reports offline only when the OS says the device has no connection', () => {
    expect(isDefinitelyOffline({
      isConnected: false,
      isInternetReachable: false,
      type: 'NONE' as never,
    })).toBe(true);
  });
});
