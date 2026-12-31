import { SimulatedDeviceRegistry } from '../src/services/simulated-device-registry.js';

describe('SimulatedDeviceRegistry', () => {
  let now: Date;
  let registry: SimulatedDeviceRegistry;

  beforeEach(() => {
    now = new Date('2026-12-31T00:00:00.000Z');
    registry = new SimulatedDeviceRegistry(() => new Date(now));
  });

  it('registers devices and derives bridge capability from the simulation role', () => {
    const sender = registry.register({ deviceId: ' sender-1 ', role: 'SENDER' });
    const bridge = registry.register({ deviceId: 'bridge-1', role: 'BRIDGE' });

    expect(sender).toMatchObject({
      deviceId: 'sender-1',
      availability: 'AVAILABLE',
      bridgeEnabled: false,
      connectedPeerIds: [],
    });
    expect(bridge.bridgeEnabled).toBe(true);
    expect(registry.listAvailable().map(({ deviceId }) => deviceId)).toEqual([
      'bridge-1',
      'sender-1',
    ]);
  });

  it('rejects invalid and duplicate device IDs and roles', () => {
    expect(() => registry.register({ deviceId: ' ', role: 'RELAY' })).toThrow(
      'INVALID_SIMULATED_DEVICE_ID',
    );
    registry.register({ deviceId: 'device-1', role: 'BRIDGE' });
    expect(() => registry.register({ deviceId: 'device-1', role: 'RELAY' })).toThrow(
      'SIMULATED_DEVICE_ALREADY_REGISTERED',
    );
    expect(() => registry.register({ deviceId: 'device-2', role: 'UNKNOWN' as never })).toThrow(
      'INVALID_SIMULATED_DEVICE_ROLE',
    );
  });

  it('creates symmetric peer links idempotently and removes both ends', () => {
    registry.register({ deviceId: 'sender-1', role: 'SENDER' });
    registry.register({ deviceId: 'relay-1', role: 'RELAY' });

    registry.connect('sender-1', 'relay-1');
    registry.connect('sender-1', 'relay-1');
    expect(registry.isConnected('sender-1', 'relay-1')).toBe(true);
    expect(registry.get('relay-1')?.connectedPeerIds).toEqual(['sender-1']);

    registry.disconnect('sender-1', 'relay-1');
    expect(registry.isConnected('sender-1', 'relay-1')).toBe(false);
    expect(registry.get('relay-1')?.connectedPeerIds).toEqual([]);
  });

  it('rejects self-links, missing peers, and unavailable connection targets', () => {
    registry.register({ deviceId: 'sender-1', role: 'SENDER' });
    registry.register({ deviceId: 'relay-1', role: 'RELAY' });

    expect(() => registry.connect('sender-1', 'sender-1')).toThrow(
      'SIMULATED_DEVICE_CANNOT_CONNECT_TO_SELF',
    );
    expect(() => registry.connect('sender-1', 'missing')).toThrow('SIMULATED_DEVICE_NOT_FOUND');
    registry.updateAvailability('relay-1', 'UNAVAILABLE');
    expect(() => registry.connect('sender-1', 'relay-1')).toThrow('SIMULATED_DEVICE_UNAVAILABLE');
    expect(registry.listAvailable().map(({ deviceId }) => deviceId)).toEqual(['sender-1']);
  });

  it('updates activity on availability changes and returns defensive copies', () => {
    const registered = registry.register({ deviceId: 'relay-1', role: 'RELAY' });
    registered.connectedPeerIds.push('forged-peer');
    now = new Date('2026-12-31T00:01:00.000Z');

    const unavailable = registry.updateAvailability('relay-1', 'UNAVAILABLE');
    expect(unavailable).toMatchObject({
      availability: 'UNAVAILABLE',
      lastActivityAt: now.toISOString(),
      connectedPeerIds: [],
    });
    expect(registry.get('relay-1')?.connectedPeerIds).toEqual([]);
  });
});
