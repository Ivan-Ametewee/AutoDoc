# CLAUDE.md

Guidance for Claude Code when working in this repository.

## READ FIRST
A behavior-preserving refactor is in progress. **`REFACTOR_STATE.md` (project root) is the project memory**: governing rules (Sec. 1), bug/debt register (5), task log (6), roadmap (9), deleted-files ledger (10, authoritative), parked feature work (11), working method and gotchas (12), and the "NEXT: CURRENT TASK" block at the end. Read it before changing anything. If it contradicts the code, trust the code, tell the user, and fix the file.

## Working rules (summary; full version in REFACTOR_STATE.md)
- One task at a time. Do not assume: confirm with evidence (read code, grep import paths, run tests).
- Refactors must not change behavior. Bug fixes are separate tasks with their own IDs.
- Tests first for logic changes. Smallest possible diff. Preserve line endings (CRLF) and UTF-8 without BOM.
- Verify deletions explicitly (`Test-Path`/`ls`). Never leave a `.js` and `.ts` with the same module name (Jest resolves `.js` first).
- After each task: `npm test` must stay green (107 tests, 12 suites at last count), Problems panel clean, update `REFACTOR_STATE.md`, and give the user a conventional-commit message. Do not commit or push unless asked.
- Product decisions belong to the user: ask, don't guess.
- Ask before adding dependencies, deleting beyond the plan, or touching `android/` or `services/obdii/OBDIIService.ts` (about 2300 lines, highest risk).
- Never run `npm audit fix --force`.

## Project Overview
React Native / Expo SDK 57 app (React 19) for OBD-II diagnostics. Connects to ELM327 adapters over Bluetooth or WiFi to read live data, DTCs and reports. A simulation mode allows testing without hardware. Dev environment: Windows / PowerShell.

## Commands
- `npm install --legacy-peer-deps` (required: jest-expo vs react-native peer conflict; `@react-native/jest-preset` is pinned to 0.86.2)
- `npm start` (add `-c` to clear the Metro cache after changing which file a module path resolves to)
- `npm run android` / `npm run ios` / `npm run web`
- `npm run lint`
- `npm test` (Jest, `jest-expo` preset; tests are in `__tests__/`)

## Architecture
**Navigation:** Expo Router. `app/_layout.tsx` (providers), `app/(tabs)/_layout.tsx` (tabs: Dashboard, Diagnostics, History, Settings). Modal screens: vehicle profile, alerts, reports. `alerts`, `history` and `vehicle-profile` still show mock data (see Parked work).

**Redux (Toolkit + redux-persist):** three slices: `connection`, `data`, `vehicle`. Only `vehicle` is persisted (whitelist). There is no settings slice. `immutableCheck` is disabled deliberately. `store/reducers/vehicleReducer.js` still contains many dead cases (REF-039, deferred). TD-021 notes double persistence of `vehicle`.

**Settings:** `services/settings/SettingsService.ts` is the live system (singleton, AsyncStorage key `@VehicleDiagnostics:Settings`, own event emitter). It loads asynchronously and emits `'settingsLoaded'` and `'settingChanged:<key>'`. Anything that reads settings once at mount can see defaults; `ThemeContext` listens for `'settingsLoaded'`.

**OBD stack (`services/`):**
- `obdii/OBDIIService.ts`: central coordinator (connection, command queue, PID polling, events). High risk.
- `obdii/ELM327Handler.ts`, `OBDIIParser.ts`, `PIDDefinitions.ts`: protocol handling, parsing, PID registry.
- `dtc/UnifiedDTCService.ts` plus four split code tables (Powertrain/Body/Chassis/Network), kept split on purpose.
- `BluetoothService.ts`, `WiFiService.ts`, `WiFiManager.ts`: transports.
- `simulation/SimulationService.ts` plus `MockDataGenerator.ts`: the only simulation engine.
- `database/DatabaseService.ts`: expo-sqlite persistence.
- `export/ExportService.ts`: CSV/PDF export (uses `expo-file-system/legacy`).
- `OdometerFraudDetectionService.ts` and `store/actions/fraudDetectionActions.ts`: fraud detection, deliberately dormant until the feature-completion initiative.

**Hooks / utils:** `hooks/useLiveOBDData.ts` dispatches connection and `updatePIDData` actions. In-use utils: `dataProcessing.ts`, `unitConversion.ts`, `deviceFilters.ts`. Scaffolding kept for later: `utils/validators.js`, `utils/fraudValidators.ts`.

**Data flow:** raw adapter response, then `OBDIIParser`, then `OBDIIService` events, then Redux (`data/updatePIDData`) via `useLiveOBDData`, then UI.

## Development notes
- TypeScript strict mode; path alias `@/*` maps to the root (unverified in this update). Codebase is mostly TypeScript; a few `.js` files remain.
- Hand-written `.d.ts` files can drift from the code and hide bugs; prefer derived types.
- Expo: use `expo-file-system/legacy` for the old file API; `SafeAreaView` from react-native is deprecated (TD-022).
- No render-test libraries are installed; UI changes are checked manually by the user in demo mode.
- Real-vehicle behavior (BUG-008) is not verified on hardware.

## Platform notes (not re-verified during the refactor)
- Android: Bluetooth permissions (BLUETOOTH_CONNECT, BLUETOOTH_SCAN, ACCESS_FINE_LOCATION), network security config for WiFi adapters, file provider for exports. `android/` has not been inspected yet (roadmap Phase 7).
- iOS: Bluetooth and local-network permissions, document picker for imports.

## Parked work (do not start unprompted)
Feature-completion initiative (REFACTOR_STATE.md Sec. 11): wire the mock screens to real data, revive odometer fraud detection. Also deferred: REF-039, `npm audit` triage (37 vulnerabilities), TD-021.