// __tests__/services/wifiService.test.ts
//
// BUG-017: an ELM327 Wi-Fi adapter's network has no internet. When the phone is also on mobile data,
// Android can keep mobile data as the default network, so a socket opened without naming a network
// may be routed there and never reach the adapter (192.168.0.10:35000). connectToOBDServer must ask
// react-native-tcp-socket for the Wi-Fi interface. Red before the fix, green after.

const mockCreateConnection = jest.fn();

jest.mock('react-native-tcp-socket', () => ({
  __esModule: true,
  default: { createConnection: (...args: any[]) => mockCreateConnection(...args) },
}));

jest.mock('react-native-wifi-reborn', () => ({
  __esModule: true,
  default: {},
}));

function fakeSocket() {
  return { setTimeout: jest.fn(), on: jest.fn(), destroy: jest.fn(), write: jest.fn() };
}

describe('WiFiService.connectToOBDServer (BUG-017)', () => {
  beforeEach(() => {
    mockCreateConnection.mockReset();
    mockCreateConnection.mockImplementation((_options: any, onConnect: () => void) => {
      const socket = fakeSocket();
      setImmediate(onConnect);
      return socket;
    });
  });

  it('opens the adapter socket on the Wi-Fi interface, with the default host and port', async () => {
    const service = require('../../services/wifi/WiFiService').default;
    try {
      await expect(service.connectToOBDServer()).resolves.toBe(true);
      expect(mockCreateConnection).toHaveBeenCalledTimes(1);
      expect(mockCreateConnection.mock.calls[0][0]).toEqual({
        host: '192.168.0.10',
        port: 35000,
        interface: 'wifi',
      });
    } finally {
      // A connect starts a 30 s heartbeat interval; closing the socket stops it so Jest can exit.
      await service.closeSocket();
    }
  });
});
