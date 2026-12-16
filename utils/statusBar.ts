import { Platform, StatusBar } from 'react-native';

// TD-022: on Android the app draws under the status bar (edge-to-edge), and the
// react-native-safe-area-context shim in metro.config.js always reports 0 insets.
// Screens add this to their top padding so headers start below the status bar. 0 on iOS.
export const ANDROID_STATUS_BAR_HEIGHT = Platform.OS === 'android' ? (StatusBar.currentHeight ?? 0) : 0;
