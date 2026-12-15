// __tests__/services/bluetoothService.test.ts
//
// BUG-013: BluetoothService's constructor calls initialize() without handling its promise.
// With Bluetooth permissions denied, initialize()'s catch emits 'error' with no listener, which
// Node's EventEmitter turns into a throw, so the promise rejects and nobody handles it
// ("Uncaught (in promise) Error: Bluetooth permissions not granted" at app start).
//
// Red before the fix: both tests failed, because the constructor's unhandled rejection fails every
// test that loads the service. Green after. Test 2 also pins behavior that must not change: an explicit
// initialize() call (as made by OBDIIService.connect) still rejects with the permissions error.

jest.mock('react-native-bluetooth-classic', () => ({
  __esModule: true,
  default: {
    isBluetoothEnabled: jest.fn(async () => true),
  },
}));

function loadServiceWithDeniedPermissions(): any {
  // Fresh registry per test (new service singleton). Not isolateModules: react-native exposes Platform
  // through lazy getters, so after an isolateModules callback returns, later reads would hit a different,
  // unpatched copy (iOS by default in jest-expo).
  jest.resetModules();
  const { PermissionsAndroid, Platform } = require('react-native');
  Object.defineProperty(Platform, 'OS', { configurable: true, get: () => 'android' });
  jest
    .spyOn(PermissionsAndroid, 'requestMultiple')
    // Explicit denials: an empty result object would count as "all granted" ([].every(...) is true).
    .mockResolvedValue({
      [PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT]: PermissionsAndroid.RESULTS.DENIED,
      [PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN]: PermissionsAndroid.RESULTS.DENIED,
      [PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION]: PermissionsAndroid.RESULTS.DENIED,
    });
  return require('../../services/bluetooth/BluetoothService').default;
}

async function flushPromises() {
  for (let i = 0; i < 5; i++) {
    await new Promise<void>((resolve) => setImmediate(() => resolve()));
  }
}

// A fresh react-native registry per test is slow on a cold start (6 s seen), over Jest's 5 s default.
jest.setTimeout(30000);

describe('BluetoothService startup with Bluetooth permissions denied (BUG-013)', () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);

  beforeEach(() => {
    unhandled.length = 0;
    process.on('unhandledRejection', onUnhandled);
  });

  afterEach(() => {
    process.removeListener('unhandledRejection', onUnhandled);
    jest.restoreAllMocks();
  });

  it('does not leave an unhandled promise rejection when the module is loaded', async () => {
    loadServiceWithDeniedPermissions();
    await flushPromises();
    expect(unhandled).toEqual([]);
  });

  it('an explicit initialize() call still rejects with the permissions error', async () => {
    const service = loadServiceWithDeniedPermissions();
    await flushPromises();
    await expect(service.initialize()).rejects.toThrow('Bluetooth permissions not granted');
  });
});
