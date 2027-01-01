import type {
  RegisterSimulatedDeviceRequest,
  SimulatedDevice,
  SimulatedDeviceAvailability,
  SimulatedDeviceRole,
} from '@syncpay/shared';

type DeviceClock = () => Date;

export class SimulatedDeviceRegistry {
  private readonly devices = new Map<string, SimulatedDevice>();

  constructor(private readonly clock: DeviceClock = () => new Date()) {}

  reset(): void {
    this.devices.clear();
  }

  register(input: RegisterSimulatedDeviceRequest): SimulatedDevice {
    const deviceId = input.deviceId.trim();
    if (!deviceId || deviceId.length > 128) throw new Error('INVALID_SIMULATED_DEVICE_ID');
    if (!this.isRole(input.role)) throw new Error('INVALID_SIMULATED_DEVICE_ROLE');
    if (this.devices.has(deviceId)) throw new Error('SIMULATED_DEVICE_ALREADY_REGISTERED');
    const now = this.clock().toISOString();
    const device: SimulatedDevice = {
      deviceId,
      role: input.role,
      availability: 'AVAILABLE',
      bridgeEnabled: input.role === 'BRIDGE',
      connectedPeerIds: [],
      createdAt: now,
      lastActivityAt: now,
    };
    this.devices.set(deviceId, device);
    return this.copy(device);
  }

  updateAvailability(deviceId: string, availability: SimulatedDeviceAvailability): SimulatedDevice {
    const device = this.requireDevice(deviceId);
    if (availability !== 'AVAILABLE' && availability !== 'UNAVAILABLE') {
      throw new Error('INVALID_SIMULATED_DEVICE_AVAILABILITY');
    }
    device.availability = availability;
    device.lastActivityAt = this.clock().toISOString();
    return this.copy(device);
  }

  connect(deviceId: string, peerId: string): { device: SimulatedDevice; peer: SimulatedDevice } {
    if (deviceId === peerId) throw new Error('SIMULATED_DEVICE_CANNOT_CONNECT_TO_SELF');
    const device = this.requireDevice(deviceId);
    const peer = this.requireDevice(peerId);
    if (device.availability !== 'AVAILABLE' || peer.availability !== 'AVAILABLE') {
      throw new Error('SIMULATED_DEVICE_UNAVAILABLE');
    }
    this.addPeer(device, peer.deviceId);
    this.addPeer(peer, device.deviceId);
    const now = this.clock().toISOString();
    device.lastActivityAt = now;
    peer.lastActivityAt = now;
    return { device: this.copy(device), peer: this.copy(peer) };
  }

  disconnect(deviceId: string, peerId: string): { device: SimulatedDevice; peer: SimulatedDevice } {
    if (deviceId === peerId) throw new Error('SIMULATED_DEVICE_CANNOT_CONNECT_TO_SELF');
    const device = this.requireDevice(deviceId);
    const peer = this.requireDevice(peerId);
    this.removePeer(device, peer.deviceId);
    this.removePeer(peer, device.deviceId);
    const now = this.clock().toISOString();
    device.lastActivityAt = now;
    peer.lastActivityAt = now;
    return { device: this.copy(device), peer: this.copy(peer) };
  }

  get(deviceId: string): SimulatedDevice | undefined {
    const device = this.devices.get(deviceId);
    return device ? this.copy(device) : undefined;
  }

  list(): SimulatedDevice[] {
    return [...this.devices.values()]
      .sort((left, right) => left.deviceId.localeCompare(right.deviceId))
      .map((device) => this.copy(device));
  }

  listAvailable(): SimulatedDevice[] {
    return this.list().filter((device) => device.availability === 'AVAILABLE');
  }

  isConnected(deviceId: string, peerId: string): boolean {
    return this.devices.get(deviceId)?.connectedPeerIds.includes(peerId) ?? false;
  }

  private requireDevice(deviceId: string): SimulatedDevice {
    const device = this.devices.get(deviceId);
    if (!device) throw new Error('SIMULATED_DEVICE_NOT_FOUND');
    return device;
  }

  private addPeer(device: SimulatedDevice, peerId: string): void {
    if (!device.connectedPeerIds.includes(peerId)) {
      device.connectedPeerIds.push(peerId);
      device.connectedPeerIds.sort((left, right) => left.localeCompare(right));
    }
  }

  private removePeer(device: SimulatedDevice, peerId: string): void {
    device.connectedPeerIds = device.connectedPeerIds.filter(
      (connectedPeer) => connectedPeer !== peerId,
    );
  }

  private isRole(role: SimulatedDeviceRole): boolean {
    return role === 'SENDER' || role === 'RELAY' || role === 'BRIDGE';
  }

  private copy(device: SimulatedDevice): SimulatedDevice {
    return { ...device, connectedPeerIds: [...device.connectedPeerIds] };
  }
}
