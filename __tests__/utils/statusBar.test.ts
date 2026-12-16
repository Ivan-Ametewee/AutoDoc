// __tests__/utils/statusBar.test.ts
//
// TD-022 part 2: on Android the app draws under the status bar (edge-to-edge) and the
// react-native-safe-area-context shim in metro.config.js reports 0 insets, so screens add
// ANDROID_STATUS_BAR_HEIGHT to their top padding. It must be 0 on iOS (layout unchanged there).

function loadWith(os: string, currentHeight: number | undefined): number {
  // Fresh registry per case; not isolateModules (react-native exposes Platform via lazy getters).
  jest.resetModules();
  const { Platform, StatusBar } = require('react-native');
  Object.defineProperty(Platform, 'OS', { configurable: true, get: () => os });
  Object.defineProperty(StatusBar, 'currentHeight', { configurable: true, get: () => currentHeight });
  return require('../../utils/statusBar').ANDROID_STATUS_BAR_HEIGHT;
}

describe('ANDROID_STATUS_BAR_HEIGHT', () => {
  it('is the status bar height on Android', () => {
    expect(loadWith('android', 24)).toBe(24);
  });

  it('is 0 on Android when the height is unknown', () => {
    expect(loadWith('android', undefined)).toBe(0);
  });

  it('is 0 on iOS', () => {
    expect(loadWith('ios', 24)).toBe(0);
  });
});
