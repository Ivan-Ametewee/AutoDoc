# BEHAVIOR_CHANGE_PLAN.md — real-adapter connection and live-data behaviour

**Status:** DRAFT for the user's review (2026-12-17). No behaviour has been changed under this plan yet.
**Template:** `REFACTOR_STATE.md` (same rules, register, roadmap tables and task-log format).
**Trigger:** first real-phone test of the release APK (`dist/AutoDoc-release-bedfc64.apk`) with a real ELM327 adapter on 2026-12-17.

---

## 0. PRECONDITION: IS THE REFACTOR FINISHED?

Yes, apart from items the user parked. Checked against `REFACTOR_STATE.md` Sec. 9 and the register on 2026-12-17:

| Area | State |
|---|---|
| Phases 0–5, 7, 8 | COMPLETE |
| Phase 9 (REF-029 build, REF-030 smoke pass) | Release APK built (REF-029), demo-mode pass done; the real-hardware pass is the user's test that produced this plan |
| Phase 6 (component/UI) | Never scoped (by design: UI debt was handled in Phase 5) |
| TD-023 (last `tsc` error) | Fixed 2026-12-17 (`cbe1a55`); `tsc` now 0 errors |
| Stale register rows (TD-001/002/004/005/007/008, BUG-012) | Refreshed 2026-12-17 (`cbe1a55`); the work was done long ago |
| Parked by the user (not refactor blockers) | REF-039, `npm audit`, TD-021, Sec. 11 (mock screens, fraud detection, alerts + notifications) |
| Folded into this plan | TD-017 (five duplicate `A6` odometer PIDs: affects which PID is polled) |
| Left open, UI only | TD-022 remainder (deprecated `SafeAreaView` / safe-area shim): independent of this plan |

Tests: 110/110 (13 suites). This plan therefore starts from a finished, verified refactor.

---

## 1. GOVERNING RULES (inherited from REFACTOR_STATE.md Sec. 1, adapted)

1. **One task at a time**, each with an ID (`BHV-xxx`), its own evidence, tests and commit. Behaviour changes are now allowed, but only the one a task names.
2. **Evidence before change.** Each task states the finding it fixes (Sec. 4) and how it was confirmed: probe test, code reading, or device log.
3. **Tests first.** Every pipeline change starts with a failing test against a fake adapter (Phase B harness). Characterization tests pin behaviour that must not change.
4. **Smallest diff.** No rewrite of `OBDIIService.ts` in one go. It is the highest-risk file. The user's OK is required before each task that touches it (standing rule), so each such task asks first.
5. **Real-device check per phase.** Unit tests cannot prove adapter timing. Each phase ends with an APK build and a scripted phone test (Sec. 8), using the in-app connection log from Phase A.
6. **Product decisions belong to the user** (Sec. 9 questions). Unanswered questions block only the tasks that depend on them.
7. **Unchanged:** no attribution lines in commits; preserve line endings; ask before adding dependencies or touching `android/`; never `npm audit fix --force`; Sec. 11 of the refactor plan stays parked.

---

## 2. FIELD REPORT (user, 2026-12-17, release APK on a real phone)

| # | Observation |
|---|---|
| R1 | **Wi-Fi:** the adapter's network did not appear in the app until the phone had been joined to it in Android Wi-Fi settings. |
| R2 | **Wi-Fi:** after connecting, it took a long time before any value appeared on the Dashboard. |
| R3 | **Wi-Fi:** once some values showed, they did not keep updating the way demo mode does. |
| R4 | **Bluetooth:** the adapter's name never appeared, **not even in the phone's own Bluetooth settings screen**. |

Not yet known (Sec. 9): adapter make/model, whether it is Wi-Fi-only, BLE or classic Bluetooth; phone model and Android version; vehicle make/year; whether real-time fraud monitoring was on.

---

## 3. HOW IT WORKS TODAY (as-is, read from the code on 2026-12-17)

### 3.1 Wi-Fi connection path
1. `app/index.tsx` "Connect via Wi-Fi": `WiFiService.requestPermissions()`, then `WiFiService.scanNetworks()` (`services/wifi/WiFiService.ts` ~l.180), which calls `WifiManager.loadWifiList()` (l.198). That returns **Android's cached scan results**; it does not start a new scan. Results are name-filtered (`utils/deviceFilters.ts`).
2. Selecting a network: `OBDIIService.connect({ssid, password: ''}, 'wifi')` → `WiFiManager.connectToOBDNetwork` → `WiFiService.connectToNetwork` → `connectToProtectedSSID(ssid, '', …)` (l.228; password is always empty), then polls `getCurrentWifiSSID()` for up to 20 s (l.266 ff.). On Android 10+ the library joins through a network request and binds the app to it.
3. `WiFiService.connectToOBDServer()` opens TCP `192.168.0.10:35000` (`interface: 'wifi'` since BUG-017) and starts a **30 s heartbeat that writes `0100\r` straight to the socket** (l.616–623), outside the command queue.
4. Incoming bytes: `WiFiService.handleIncomingData` → `parseAndEmitResponses` splits on CR/LF and also emits a buffer that merely "looks complete" (`isCompleteResponse`, l.532: any even-length hex of ≥ 4 chars) → `'dataReceived'` → `WiFiManager` re-emits → `OBDIIService.handleDataReceived`.

### 3.2 Bluetooth connection path
1. "Connect via Bluetooth": `BluetoothService.getBondedDevices()` lists **already-paired** devices only (no discovery), name/MAC-filtered (l.146).
2. `connectToDevice` → `device.connect()` with **default options** (library delimiter `"\n"`, `StandardOption.java:43`), then installs **two readers at once**: an `onDataReceived` listener (l.206) and a `read()` loop every 100 ms (`startContinuousRead`, l.375–402).
3. `OBDIIService.initializeAdapter` for Bluetooth first waits 500 ms and runs `runAdapterDiagnostics` (l.1723): raw writes of `\r\n`, `ATI`, `AT`, `ATZ`, 1 s apart, **outside the queue, responses not awaited**.

### 3.3 Adapter initialization (`OBDIIService.initializeAdapter`, l.589)
`ATZ` (then a fixed 2000 ms sleep), `ATE0`, `ATL0`, `ATH0`, `ATS0`, `ATM0`, `ATSP0`, `ATAT1` (each followed by a fixed 500 ms sleep); Wi-Fi adds `ATST32`, `ATAT2` (500 ms each); then `ATDP`. Only then `status = 'connected'`. Estimated 7–9 s on Wi-Fi and about 12 s on Bluetooth before the UI moves on, regardless of how fast the adapter answers.

After "connected", `discoverSupportedPIDsInBackground` (l.736) queues `0100`, possibly `0120`, `2200` (Mode 22 test) and three validation queries, and the fake odometer starts. These compete with polling in the same queue.

### 3.4 Command queue (`sendELM327Command` l.1002, `processQueue` l.1096)
- One command in flight. Before each send: throttle (Wi-Fi 50 ms, Bluetooth 100 ms) and `clearStaleCommands` (HIGH priority drops after 5 s in queue, others after 30 s).
- Queue **sorted by priority, then newest first** (l.1122–1127). Priority comes from `command.split(' ')`, but commands are built without spaces (`010C`), so **every command is MEDIUM**: the priority system is inert, and ordering is effectively LIFO.
- Timeout per command from `ELM327Handler.getCommandTimeout` (2000 ms for any OBD command; the `timeout` passed in the command object is ignored).
- On timeout with retries left (default 3), the command is re-queued at the front (l.1165–1180), but `processQueue` keeps awaiting the original promise (l.1216–1231). See F-01.
- After each answer: fixed 100 ms sleep (200 ms for Mode 22).
- `deduplicateQueue` rejects older queued duplicates of the same command.

### 3.5 Response assembly (`handleDataReceived` l.1264, `parseResponseBuffer` l.1481)
Appends to `responseBuffer` and splits it either at the **first** `>` or by lines; then a fallback "looks complete" check on the whole buffer. A response counts as complete as soon as it is even-length hex (`ELM327Handler.isCompleteResponse` l.447 / `isHexData`); the `>` prompt, which is the ELM327's real end-of-response marker, is not required. Lines that arrive while no command is pending are parsed and published as data.

### 3.6 Polling (`startPollingPID` l.1856, `startLiveData` l.1990)
One independent `setInterval` per PID: 6 dashboard PIDs at 1500 ms and 3 fraud-related PIDs at 5000 ms, plus the Dashboard's MIL query every 10 s. Each tick calls `queryPID` → `sendCommand` without waiting for the previous tick, so there is no backpressure. Demand is about 4.7 commands/s. At roughly 250–350 ms per command (throttle + round trip + fixed 100 ms sleep), capacity is about 3–4 commands/s.

### 3.7 Who starts and stops polling
`startLiveData`/`stopLiveData` are called from `app/(tabs)/dashboard.tsx` (focus effect l.181–220, stop on blur), `hooks/useLiveOBDData.ts` (l.181/202 effect and l.221–230 connection effect), and `app/(tabs)/diagnostics.tsx` (l.191 mount, l.297 unmount, l.310 focus). `stopLiveData` stops **all** PIDs, whoever started them.

### 3.8 Data to UI
Parsed value → `notifySubscribers('dataUpdate')` → `useLiveOBDData` dispatches `data/updatePIDData` per value, and the Dashboard keeps its own local state from the same subscription. Each `VEHICLE_SPEED` value also produces a fake `ODOMETER` event (`handlePIDDataUpdate` l.551).

### 3.9 Observability
Almost all logging was stripped earlier (the many blank lines in these files). A real-device failure today leaves no trace the user can send.

---

## 4. FINDINGS REGISTER

Confirmation levels: **PROBE** = reproduced by a temporary Jest probe on 2026-12-17 (deleted afterwards; it becomes a real test in Phase B); **CODE** = read in the code with line references; **HYPOTHESIS** = plausible, needs the device log.

| ID | Severity | Finding | Evidence | Explains |
|---|---|---|---|---|
| **F-01** | CRITICAL | **Queue stalls permanently after one timeout with retries left.** The retry is pushed to the queue front and `currentCommand` cleared, but `processQueue` still awaits the original command's promise, which only resolves when the retry is answered, and the retry can't be sent while the loop is waiting. `isProcessingQueue` stays `true`, so nothing is ever sent again. | **PROBE:** `010C` silent, then `010D` queued: after 6 s only `010C` had been sent; queue `['010C','010D']`, `isProcessingQueue = true`. | R2, R3 (values appear, then freeze) |
| **F-02** | HIGH | **Partial responses accepted as complete.** Even-length hex counts as complete without the `>` prompt, both in `OBDIIService` and in `WiFiService.isCompleteResponse`. A reply split across packets resolves with its first half; the rest is later taken as another command's answer. | **PROBE:** `410C` + `1AF8\r\r>` resolved `010C` with `"410C"` (no RPM value). CODE: `ELM327Handler.isHexData` l.382, `WiFiService` l.552–557. | R3 (missing or wrong values) |
| **F-03** | HIGH | **2 s timeout for every OBD command, including the first one after `ATSP0`**, when the ELM327 is still searching for the vehicle protocol (often several seconds, "SEARCHING..."). The `timeout` in the command object (e.g. 3000 for `0100`) is ignored. With F-01, one slow first answer stalls everything. | CODE: `processQueue` l.1156 uses `getCommandTimeout`; `ELM327Handler` l.437–438. | R2, R3 |
| **F-04** | HIGH | **Polling demand exceeds queue capacity, and ordering is LIFO.** 9 independent intervals plus MIL ≈ 4.7 cmds/s vs ≈ 3–4/s capacity; newest-first ordering, deduplication and the 5 s / 30 s stale purge make some PIDs update rarely or never. | CODE: §3.4, §3.6. | R3 ("not real time") |
| **F-05** | MEDIUM | **Priority system inert:** priority/category parsing splits on spaces; commands have none, so all are MEDIUM and `pid` is undefined. | CODE: l.1546, l.1067 vs `queryPID` l.1828. | R3 |
| **F-06** | MEDIUM | **Out-of-band traffic corrupts command/response pairing:** Wi-Fi heartbeat `0100` every 30 s; Bluetooth `runAdapterDiagnostics` raw writes (including a second `ATZ` reset) just before init. Their replies arrive while another command is current. | CODE: `WiFiService` l.616–623; `OBDIIService` l.1723–1752. | R3 (periodic glitches) |
| **F-07** | MEDIUM | **Fixed sleeps make connecting slow:** 2 s after `ATZ`, 500 ms after every init command, plus 4.5 s of Bluetooth diagnostics; 100 ms after every command. | CODE: l.638–640, l.667, l.1240, l.595–601. | R2 |
| **F-08** | MEDIUM | **Background discovery competes with live polling** (`0100`/`0120`/`2200`/validation queries queued while polling starts); a discovery timeout triggers F-01. | CODE: l.736–759, l.764–798. | R2, R3 |
| **F-09** | MEDIUM | **`testMode22Support` passes a timeout as the retry count:** `sendCommand('2200', 2000)`; the second parameter is `retries`, and `sendCommand` doesn't forward it anyway. Same pattern l.224 (`3000`). | CODE: l.152, l.986–1000. | — (latent) |
| **F-10** | MEDIUM | **Several owners start and stop polling;** `stopLiveData` stops everything. Leaving the Dashboard tab stops polling that Diagnostics or the hook started; with fraud monitoring on, `useLiveOBDData`'s effect depends on `lastOdometerReading`, so each new odometer value stops and restarts all polling (timers restart, first tick only after a full interval). | CODE: §3.7; `useLiveOBDData` l.204 deps. | R3 (stalls after tab changes) |
| **F-11** | HIGH (Wi-Fi) | **Wi-Fi scan uses cached results** (`loadWifiList`), so an adapter switched on after Android's last scan is invisible until something triggers a scan, e.g. opening Wi-Fi settings. | CODE: `WiFiService` l.198. | **R1** |
| **F-12** | MEDIUM (Wi-Fi) | **Always re-joins and always sends an empty password:** even when the phone is already on the adapter's network, `connectToProtectedSSID` runs again (on Android 10+ a system dialog each time); password-protected adapters can't be used. No way to enter a custom IP/port in the UI. | CODE: `app/index.tsx` (`password: ''`), `WiFiService` l.228. | R1 (workaround friction) |
| **F-13** | HIGH (Bluetooth) | **Bluetooth framing:** connection uses the library default delimiter `"\n"`, but `ATL0` turns ELM327 line feeds off, so delimited reads may never deliver data; and two readers (`onDataReceived` + `read()` loop) share one buffer. | CODE: library `StandardOption.java:43`, `DelimitedStringDeviceConnectionImpl`; `BluetoothService` l.206, l.375. | Future Bluetooth tests |
| **F-14** | INFO (Bluetooth) | **Only paired devices are listed** (no discovery). R4 says the adapter is not visible even in Android's own Bluetooth screen, so the app cannot be the cause there: likely a Wi-Fi-only adapter, a BLE-only adapter (Android's settings often don't list BLE devices that aren't advertising as audio/HID), or the adapter not powered. | CODE: `getBondedDevices`; R4. Needs Sec. 9 Q1. | **R4** |
| **F-15** | LOW | **Name filter hides adapters** with names like "V-LINK", "iCar", "Konnwei". | CODE: `utils/deviceFilters.ts`. | R1/R4 edge cases |
| **F-16** | LOW | **Fake odometer event on every speed update** adds a Redux dispatch per speed value; harmless alone, multiplies UI work. | CODE: l.551–585. | — |
| **F-17** | HIGH (process) | **No observability:** no persistent connection/command log, so field failures can't be diagnosed. | CODE: §3.9. | All |

---

## 5. SYMPTOM → CAUSE MAP

| Symptom | Most likely causes (in order) | Confirm with |
|---|---|---|
| R1 adapter not listed until joined | F-11, then F-15 | Phase F fix + phone test |
| R2 long wait for first values | F-07 (≈ 8 s fixed init), F-03/F-01 (first OBD command times out during protocol search), F-08 | Phase A log: timestamps of init steps and first `41xx` |
| R3 values freeze / not real time | F-01 (stall), F-02 (half answers), F-04/F-05 (starvation), F-06, F-10 | Phase A log: last command sent, queue length over time |
| R4 Bluetooth adapter invisible everywhere | F-14 (hardware/BLE, not the app) | Sec. 9 Q1 (adapter model) |

---

## 6. TARGET DESIGN (principles)

1. **One serial pipeline, framed by the prompt.** A response is complete only when the ELM327 prompt `>` arrives (or `NO DATA`/`ERROR`/`?`/`UNABLE TO CONNECT`, which are also followed by `>`). Bytes are accumulated per command. Data that arrives with no command in flight is logged and discarded, never published as a value.
2. **Timeouts that match the adapter:** a long timeout (e.g. 10 s) for the first OBD command after protocol selection, short ones after that; the per-command timeout is honoured. A timeout either retries the same command in place or fails it; the loop never waits on a re-queued item.
3. **No out-of-band writes.** Heartbeat and wake-up probes go through the queue, or are removed.
4. **A polling scheduler instead of N intervals.** One loop asks for the next due PID only after the previous answer: round-robin over the fast set (RPM, speed, ...) with the slow set (coolant, fuel, fraud PIDs, MIL) interleaved every Nth cycle. The rate adapts to the adapter instead of overflowing a queue. PIDs that answer `NO DATA` repeatedly are paused. Optional later: CAN multi-PID requests (`010C0D11…`, up to 6 PIDs per request) for a large speed-up (user decision, Sec. 9 Q6).
5. **One owner of the polling lifecycle:** `OBDIIService` runs live data while connected; screens subscribe and unsubscribe but don't stop the engine (or use reference-counted start/stop).
6. **Connect fast:** init steps wait for the prompt, not fixed sleeps; Bluetooth diagnostics removed; discovery runs before polling or through the scheduler, not alongside it.
7. **Wi-Fi setup that works first time:** fresh scan with fallback, detect "already on the adapter network", password support, manual IP/port.
8. **Bluetooth framing that works:** delimiter `>` (or raw byte mode) and a single reader.
9. **Observable:** a bounded in-app connection log (timestamped TX/RX/state lines) that the user can view and share from Settings.

---

## 7. ROADMAP (phases; each task is its own commit; IDs stable)

**Risk key** as in the refactor plan: LOW isolated; MEDIUM shared file or a few dependents; HIGH touches `OBDIIService.ts` / ELM327 comms or changes behaviour users depend on.

### Phase A — Observability first (so the next phone test produces data)
| ID | Title | Concern | Files | Deps | Risk | Scope |
|---|---|---|---|---|---|---|
| BHV-001 | Connection log service | Bounded ring buffer (e.g. 2,000 lines) of timestamped events: state changes, TX command, RX raw chunks (escaped `\r`/`>`), timeouts, queue length. No behaviour change. Unit-tested. | new `services/diagnostics/ConnectionLog.ts`, tests | none | LOW | S |
| BHV-002 | Log hooks in the transports and the queue | Call the log from `WiFiService`/`BluetoothService` send/receive and `OBDIIService` queue events (send, resolve, timeout, retry, reject). Logging only. | `WiFiService.ts`, `BluetoothService.ts`, `OBDIIService.ts` (user OK) | BHV-001 | MEDIUM | S |
| BHV-003 | "Connection log" screen in Settings | View, clear and share the log (existing share sheet, as in Export). | `app/(tabs)/settings.tsx`, `services/export/ExportService.ts` | BHV-001 | LOW | S |
| BHV-004 | Phone test #2 (baseline) | Build APK; user repeats R1–R3 and shares the log. Fixes in Phases C–F are then checked against it. | — | BHV-001..003 | LOW | S |

### Phase B — Safety net for the pipeline
| ID | Title | Concern | Files | Deps | Risk | Scope |
|---|---|---|---|---|---|---|
| BHV-010 | Fake ELM327 harness for tests | Scriptable fake adapter (per-command replies, chunking, delays, silence, prompt) driving `OBDIIService` through a mock `commService`. | `__tests__/helpers/fakeElm327.ts` | none | LOW | S |
| BHV-011 | Reproduce F-01 (stall) as a failing test | From the 2026-12-17 probe. | tests | BHV-010 | LOW | XS |
| BHV-012 | Reproduce F-02 (split reply) as a failing test | Same, plus the `WiFiService` variant. | tests | BHV-010 | LOW | XS |
| BHV-013 | Characterize what must not change | Parsing of normal replies, `NO DATA` handling, `ERROR`, ATZ banner, disconnect rejection of pending commands. | tests | BHV-010 | LOW | S |

### Phase C — Command pipeline correctness (each task: user OK, `OBDIIService.ts`)
| ID | Title | Concern | Files | Deps | Risk | Scope |
|---|---|---|---|---|---|---|
| BHV-020 | Fix F-01: timeout/retry never stalls the loop | Retry in place (resend the same item, same promise) or fail it, and always settle the awaited promise. BHV-011 goes green. | `OBDIIService.ts` | BHV-011 | HIGH | S |
| BHV-021 | Fix F-02: prompt-framed responses | Complete only on `>` (or a terminal status followed by `>`); per-command accumulation; data with no pending command is logged, not published. Apply the same rule in `WiFiService.parseAndEmitResponses` (or make it a pass-through). BHV-012 green. | `OBDIIService.ts`, `ELM327Handler.ts`, `WiFiService.ts` | BHV-012, BHV-013 | HIGH | M |
| BHV-022 | Fix F-03: honour per-command timeouts; long first-OBD timeout | `processQueue` uses the command's timeout; the first OBD command after `ATSP0` gets ~10 s. | `OBDIIService.ts`, `ELM327Handler.ts` | BHV-020 | MEDIUM | S |
| BHV-023 | Fix F-06: no out-of-band writes | Remove the Wi-Fi heartbeat (polling already keeps the link busy) or route it through the queue; remove `runAdapterDiagnostics`. | `WiFiService.ts`, `OBDIIService.ts` | BHV-021 | MEDIUM | S |
| BHV-024 | Fix F-09: `sendCommand` timeout/retries arguments | Make the call sites pass what they mean. | `OBDIIService.ts` | BHV-020 | LOW | XS |
| BHV-025 | Phone test #3 | APK; compare the log with BHV-004. Expect: no freeze. | — | BHV-020..024 | LOW | S |

### Phase D — Polling scheduler (fixes F-04, F-05, F-08, F-16)
| ID | Title | Concern | Files | Deps | Risk | Scope |
|---|---|---|---|---|---|---|
| BHV-030 | Scheduler design note + tests | Fast/slow sets, round-robin, pause after N× `NO DATA`, adaptive pacing; written as tests against the harness first. Needs Sec. 9 Q5 (target refresh rate). | doc + tests | BHV-021 | LOW | S |
| BHV-031 | Implement the scheduler | Replace per-PID `setInterval`s in `startLiveData`/`startPollingPID`; keep their public signatures so screens don't change. Remove the inert priority code (F-05). | `OBDIIService.ts` | BHV-030 | HIGH | M |
| BHV-032 | Discovery before polling | Run `0100`/`0120`/Mode 22 test as the scheduler's first steps (or before `connected`), so they don't compete. | `OBDIIService.ts` | BHV-031 | MEDIUM | S |
| BHV-033 | MIL and readiness through the scheduler | Dashboard MIL 10 s timer and Diagnostics readiness queries become scheduler slow-set items. | `dashboard.tsx`, `diagnostics.tsx`, `OBDIIService.ts` | BHV-031 | MEDIUM | S |
| BHV-034 | TD-017: one odometer PID entry | Collapse the five `A6` duplicates without changing name-based lookups. | `PIDDefinitions.ts`, tests | BHV-031 | LOW | S |
| BHV-035 | Optional: CAN multi-PID requests | Only if the user wants it (Sec. 9 Q6) and the protocol is CAN. | `OBDIIService.ts`, `OBDIIParser.ts` | BHV-031 | HIGH | M |

### Phase E — Polling lifecycle (fixes F-10)
| ID | Title | Concern | Files | Deps | Risk | Scope |
|---|---|---|---|---|---|---|
| BHV-040 | Single owner of live data | Service polls while connected (or reference-counted `startLiveData`/`stopLiveData`); screens only subscribe. | `OBDIIService.ts`, `useLiveOBDData.ts`, `dashboard.tsx`, `diagnostics.tsx` | BHV-031 | MEDIUM | S |
| BHV-041 | Stop restarting polling on every odometer value | Remove `lastOdometerReading` (and other per-value state) from the effect that starts polling (use a ref). | `useLiveOBDData.ts` | BHV-040 | LOW | XS |

### Phase F — Connection setup (fixes F-07, F-11, F-12, F-15)
| ID | Title | Concern | Files | Deps | Risk | Scope |
|---|---|---|---|---|---|---|
| BHV-050 | Init without fixed sleeps | Each init command waits for its prompt; keep only the datasheet minimum after `ATZ`. | `OBDIIService.ts` | BHV-021 | MEDIUM | S |
| BHV-051 | Fresh Wi-Fi scan | `reScanAndLoadWifiList()` with fallback to `loadWifiList()` (Android throttles scans to 4 per 2 min), plus a "Scan again" action. Location must be on: show that hint. | `WiFiService.ts`, `app/index.tsx` | none | LOW | S |
| BHV-052 | Already on the adapter network | If the current SSID is an OBD network (or the adapter answers at 192.168.0.10:35000), skip re-joining and connect directly. | `WiFiService.ts`, `WiFiManager.ts`, `app/index.tsx` | BHV-051 | MEDIUM | S |
| BHV-053 | Password and manual host/port | Ask for a password when the network is secured; "Advanced" entry for SSID/IP/port (`connectToCustomServer` already exists). Product decision: Sec. 9 Q4. | `app/index.tsx`, `WiFiManager.ts` | BHV-052 | LOW | S |
| BHV-054 | Show all networks / devices option | "Show all" toggle when the name filter hides the adapter. | `app/index.tsx`, `deviceFilters.ts` | none | LOW | XS |

### Phase G — Bluetooth (fixes F-13; F-14 depends on hardware)
| ID | Title | Concern | Files | Deps | Risk | Scope |
|---|---|---|---|---|---|---|
| BHV-060 | Prompt delimiter and one reader | `device.connect({ delimiter: '>' })` (or byte mode) and keep only `onDataReceived`; remove the `read()` loop. | `BluetoothService.ts` | BHV-021 | MEDIUM | S |
| BHV-061 | Discover unpaired adapters | `startDiscovery()` + pairing from the app, so the user needn't go to Android settings first. Product decision (Sec. 9 Q3). | `BluetoothService.ts`, `app/index.tsx` | BHV-060 | MEDIUM | M |
| BHV-062 | BLE adapters (only if the user's adapter is BLE) | Needs a BLE library (new dependency, user OK) and a GATT UART transport. Separate feature. | new transport | Sec. 9 Q1/Q2 | HIGH | L |

### Phase H — Verification
| ID | Title | Concern | Files | Deps | Risk | Scope |
|---|---|---|---|---|---|---|
| BHV-070 | Final phone test and metrics | Time from "Connect" to first value; updates per second per PID over 2 minutes; no freeze over 10 minutes; tab switching; disconnect/reconnect. Recorded from the connection log. | — | all | LOW | M |

**Suggested order:** A → B → C → (phone test) → E → D → F → G → H. Phase F's Wi-Fi scan task (BHV-051) is independent and can go early, because it is low risk and fixes R1 directly.

---

## 8. PHONE TEST PROTOCOL (used by BHV-004, 025, 070)

1. Fresh install of the APK from `dist/` (same signature, data kept).
2. Location on; ignition on (engine running for live values); adapter plugged in.
3. Wi-Fi: open AutoDoc **before** joining the adapter network; note whether it is listed. Connect; note the seconds until the first Dashboard value; watch RPM while revving for 1 minute; switch to Diagnostics and back; wait 5 minutes.
4. Bluetooth (classic adapters only): pair in Android settings; connect; same checks.
5. Settings → Connection log → Share; send it with phone model, Android version, adapter model and vehicle.

---

## 9. OPEN QUESTIONS FOR THE USER

| # | Question | Blocks |
|---|---|---|
| Q1 | Adapter make/model (label or listing)? Is it the same device for Wi-Fi and Bluetooth, or two adapters? | Phase G, R4 |
| Q2 | If it is a BLE ("iOS compatible") adapter: should AutoDoc support BLE? (new dependency) | BHV-062 |
| Q3 | Should the app discover and pair new Bluetooth adapters itself, or keep "pair in Android settings first"? | BHV-061 |
| Q4 | Support password-protected Wi-Fi adapters and manual IP/port entry? | BHV-053 |
| Q5 | Target refresh: e.g. RPM/speed several times per second, coolant/fuel every few seconds? | BHV-030 |
| Q6 | Allow multi-PID requests on CAN cars (faster, more complex)? | BHV-035 |
| Q7 | Phone model and Android version; vehicle make/year; was real-time fraud monitoring switched on? | Test interpretation |

---

## 10. RISKS AND ROLLBACK

- **OBDIIService changes** (HIGH): one task per commit; the harness tests run first; each phase ends with a phone test; revert by commit if the phone test is worse than the previous log.
- **Timing differs per adapter/car:** keep timeouts and pacing as named constants; the connection log records real round-trip times to tune them.
- **Demo mode must not regress:** simulation path checked on the emulator after every phase.

---

## 11. TASK LOG

Format (same as REFACTOR_STATE.md Sec. 6):
```
### BHV-XXX: <title>
- Status: DONE / FAILED / ROLLED BACK
- Date confirmed:
- Finding(s) fixed:
- What changed:
- Tests (red before / green after):
- Phone/emulator result:
- Commit message used:
- Implications for future tasks:
```

### Plan drafted (2026-12-17)
- Read: `OBDIIService.ts` (connect, init, discovery, queue, response assembly, polling), `ELM327Handler.ts` (timeouts, completion, init sequence), `WiFiService.ts`/`WiFiManager.ts`, `BluetoothService.ts`, `useLiveOBDData.ts`, Dashboard/Diagnostics start/stop sites, `react-native-wifi-reborn`/`react-native-tcp-socket`/`react-native-bluetooth-classic` native code.
- Probes (temporary Jest tests, deleted, not committed): F-01 stall and F-02 split reply both reproduced.
- No behaviour changed.
