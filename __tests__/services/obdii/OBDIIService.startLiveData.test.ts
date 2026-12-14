// __tests__/services/obdii/OBDIIService.startLiveData.test.ts
//
// Characterization tests for OBDIIService.startLiveData() (REF-025).
// Pins which PIDs are polled, in which order, and at which interval, so the PID lists can be
// moved into PIDDefinitions without changing behavior. Written against the code BEFORE REF-025.
//
// Native transports and the fraud monitor are mocked: only the polling decision is under test.
// startPollingPID is stubbed, so no timers start and no commands are sent.

jest.mock('../../../services/bluetooth/BluetoothService', () => ({ __esModule: true, default: {} }));
jest.mock('../../../services/wifi/WiFiManager', () => ({ __esModule: true, default: {} }));
jest.mock('../../../services/fraud/OdometerFraudDetectionService', () => ({
  __esModule: true,
  default: { initializeRealTimeMonitoring: jest.fn() },
}));

import OBDIIService from '../../../services/obdii/OBDIIService';
import { PIDDefinitions } from '../../../services/obdii/PIDDefinitions';

const svc: any = OBDIIService;

const DASHBOARD = [
  'ENGINE_RPM',
  'VEHICLE_SPEED',
  'ENGINE_COOLANT_TEMP',
  'ENGINE_LOAD',
  'THROTTLE_POSITION',
  'FUEL_LEVEL',
];
const FRAUD = ['DISTANCE_SINCE_CODES_CLEARED', 'DISTANCE_WITH_MIL_ON', 'RUNTIME_SINCE_ENGINE_START'];

const expectedDefault: [string, number][] = [
  ...DASHBOARD.map((n): [string, number] => [n, 1500]),
  ...FRAUD.map((n): [string, number] => [n, 5000]),
];

let pollSpy: jest.SpyInstance;

function setState(opts: {
  status?: string;
  type?: string | null;
  supported?: string[];
  odometer?: string | null;
  mode22?: boolean;
}) {
  svc.connectionInfo = { status: opts.status ?? 'connected', type: opts.type ?? 'bluetooth' };
  svc.supportedPIDs = new Set(opts.supported ?? []);
  svc.activeOdometerPID = opts.odometer ?? null;
  svc.mode22Supported = opts.mode22 ?? false;
}

function polled(): [string, number][] {
  return pollSpy.mock.calls.map((c) => [c[0], c[1]]);
}

beforeEach(() => {
  pollSpy = jest.spyOn(svc, 'startPollingPID').mockImplementation(() => {});
});

afterEach(() => {
  pollSpy.mockRestore();
});

describe('OBDIIService.startLiveData', () => {
  it('polls nothing when not connected', () => {
    setState({ status: 'disconnected' });
    svc.startLiveData();
    expect(pollSpy).not.toHaveBeenCalled();
  });

  it('simulation: polls 6 dashboard PIDs at 1500 ms then 3 fraud PIDs at 5000 ms, in order', () => {
    setState({ type: 'simulation' });
    svc.startLiveData();
    expect(polled()).toEqual(expectedDefault);
  });

  it('real connection with no discovered PIDs: same 9 PIDs and intervals', () => {
    setState({ type: 'bluetooth', supported: [] });
    svc.startLiveData();
    expect(polled()).toEqual(expectedDefault);
  });

  it('real connection with discovered PIDs: polls only the supported ones', () => {
    setState({ type: 'wifi', supported: ['ENGINE_RPM', 'DISTANCE_WITH_MIL_ON'] });
    svc.startLiveData();
    expect(polled()).toEqual([
      ['ENGINE_RPM', 1500],
      ['DISTANCE_WITH_MIL_ON', 5000],
    ]);
  });

  it('appends a Mode 01 odometer PID at 5000 ms, even if not in the discovered set', () => {
    setState({ type: 'bluetooth', supported: ['ENGINE_RPM'], odometer: 'ODOMETER_STANDARD' });
    svc.startLiveData();
    expect(polled()).toEqual([
      ['ENGINE_RPM', 1500],
      ['ODOMETER_STANDARD', 5000],
    ]);
  });

  it('appends a Mode 22 odometer PID only when Mode 22 is supported', () => {
    setState({ type: 'bluetooth', supported: ['ENGINE_RPM'], odometer: 'ODOMETER_TOYOTA', mode22: false });
    svc.startLiveData();
    expect(polled()).toEqual([['ENGINE_RPM', 1500]]);

    pollSpy.mockClear();
    setState({ type: 'bluetooth', supported: ['ENGINE_RPM'], odometer: 'ODOMETER_TOYOTA', mode22: true });
    svc.startLiveData();
    expect(polled()).toEqual([
      ['ENGINE_RPM', 1500],
      ['ODOMETER_TOYOTA', 5000],
    ]);
  });

  it('ignores an active odometer PID that is not in the PID registry', () => {
    setState({ type: 'simulation', odometer: 'NOT_A_REAL_PID' });
    svc.startLiveData();
    expect(polled()).toEqual(expectedDefault);
  });
});

// Since REF-025 startLiveData takes its lists from these helpers. They drop names missing from the
// registry, so pin their exact output: a renamed or removed PID must fail here, not silently stop polling.
describe('PIDDefinitions lists used by startLiveData', () => {
  it('getDashboardPIDs returns exactly the 6 polled dashboard PIDs, in order', () => {
    expect(PIDDefinitions.getDashboardPIDs().map((p) => p.name)).toEqual(DASHBOARD);
  });

  it('getFraudDetectionPIDs returns exactly the 3 fraud PIDs, in order', () => {
    expect(PIDDefinitions.getFraudDetectionPIDs().map((p) => p.name)).toEqual(FRAUD);
  });
});
