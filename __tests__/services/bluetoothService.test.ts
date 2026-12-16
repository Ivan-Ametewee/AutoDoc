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

// BUG-016: BLUETOOTH_CONNECT and BLUETOOTH_SCAN exist only from Android 12 (API 31); the library's
// manifest declares them with minSdkVersion 31. On Android 11 and older the system denies them without
// a dialog, so asking for them there made every Bluetooth start fail with "permissions not granted".
// The fake below answers the way such a phone does: location can be granted, the two API 31 permissions
// come back NEVER_ASK_AGAIN before API 31. Red before the fix (API 30 case), green after.
function loadServiceOnAndroid(apiLevel: number): { service: any; requested: () => string[] } {
  jest.resetModules();
  const { PermissionsAndroid, Platform } = require('react-native');
  Object.defineProperty(Platform, 'OS', { configurable: true, get: () => 'android' });
  Object.defineProperty(Platform, 'Version', { configurable: true, get: () => apiLevel });
  const api31Only = [
    PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
    PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
  ];
  const spy = jest
    .spyOn(PermissionsAndroid, 'requestMultiple')
    .mockImplementation(async (perms: any) =>
      Object.fromEntries(
        (perms as string[]).map((p) => [
          p,
          apiLevel < 31 && api31Only.includes(p)
            ? PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN
            : PermissionsAndroid.RESULTS.GRANTED,
        ])
      ) as any
    );
  const service = require('../../services/bluetooth/BluetoothService').default;
  return { service, requested: () => (spy.mock.calls[0]?.[0] as string[]) ?? [] };
}

describe('BluetoothService permissions by Android version (BUG-016)', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('on Android 11 (API 30) asks only for location and starts when it is granted', async () => {
    const { service, requested } = loadServiceOnAndroid(30);
    await flushPromises();
    await expect(service.initialize()).resolves.toBe(true);
    expect(requested()).toEqual(['android.permission.ACCESS_FINE_LOCATION']);
  });

  it('on Android 12 (API 31) still asks for BLUETOOTH_CONNECT, BLUETOOTH_SCAN and location', async () => {
    const { service, requested } = loadServiceOnAndroid(31);
    await flushPromises();
    await expect(service.initialize()).resolves.toBe(true);
    expect(requested()).toEqual([
      'android.permission.BLUETOOTH_CONNECT',
      'android.permission.BLUETOOTH_SCAN',
      'android.permission.ACCESS_FINE_LOCATION',
    ]);
  });
});
