import {
  MESH_PACKET_TRANSITIONS,
  type BridgeCollectedPacket,
  type GossipRoundResult,
  type MeshForwardingEvent,
  type MeshForwardingOutcome,
  type MeshSimulationPacket,
  type MeshSimulationState,
  type MeshPacketStatus,
  type SimulatedDevice,
} from '@syncpay/shared';
import {
  MongooseMeshPacketRepository,
  type MeshPacketSnapshot,
} from './mongoose-mesh-packet-repository.js';
import { SimulatedDeviceRegistry } from './simulated-device-registry.js';

type Clock = () => Date;

type MeshPacketRepository = Pick<
  MongooseMeshPacketRepository,
  | 'get'
  | 'listSimulationPackets'
  | 'inject'
  | 'forward'
  | 'markExpired'
  | 'collect'
  | 'resetSimulation'
>;

function assertTransition(from: MeshPacketStatus, to: MeshPacketStatus): void {
  if (!MESH_PACKET_TRANSITIONS[from].some((candidate) => candidate === to)) {
    throw new Error(`INVALID_MESH_PACKET_TRANSITION:${from}->${to}`);
  }
}

function publicPacket(packet: MeshPacketSnapshot): MeshSimulationPacket {
  if (!packet.simulation) throw new Error('MESH_PACKET_NOT_INJECTED');
  return {
    packetId: packet.packetId,
    instructionId: packet.instructionId,
    ciphertextHash: packet.ciphertextHash,
    status: packet.status,
    hopCount: packet.hopCount,
    ttlRemaining: packet.ttlRemaining,
    sourceDeviceId: packet.simulation.sourceDeviceId,
    holderDeviceIds: [...packet.simulation.holderDeviceIds],
    forwardingHistory: packet.simulation.forwardingHistory.map((event) => ({ ...event })),
    collectedByBridgeIds: [...packet.simulation.collectedByBridgeIds],
    expiresAt: packet.expiresAt,
    updatedAt: packet.updatedAt,
  };
}

function forwardingEventId(packetId: string, fromDeviceId: string, toDeviceId: string): string {
  return `${packetId}:${fromDeviceId}:${toDeviceId}`;
}

export function createDefaultMeshDeviceRegistry(): SimulatedDeviceRegistry {
  const devices = new SimulatedDeviceRegistry();
  const senders = ['phone-alice', 'phone-bob', 'phone-carol', 'phone-dave'];
  for (const deviceId of senders) devices.register({ deviceId, role: 'SENDER' });
  devices.register({ deviceId: 'phone-relay-1', role: 'RELAY' });
  devices.register({ deviceId: 'phone-relay-2', role: 'RELAY' });
  devices.register({ deviceId: 'phone-bridge', role: 'BRIDGE' });
  for (const deviceId of senders) devices.connect(deviceId, 'phone-relay-1');
  devices.connect('phone-relay-1', 'phone-relay-2');
  devices.connect('phone-relay-2', 'phone-bridge');
  return devices;
}

export class MeshSimulationService {
  private roundQueue: Promise<void> = Promise.resolve();

  constructor(
    readonly devices = createDefaultMeshDeviceRegistry(),
    private readonly packets: MeshPacketRepository = new MongooseMeshPacketRepository(),
    private readonly clock: Clock = () => new Date(),
  ) {}

  async injectPacket(packetId: string, sourceDeviceId: string): Promise<MeshSimulationPacket> {
    const source = this.requireAvailableDevice(sourceDeviceId);
    const packet = await this.requirePacket(packetId);
    if (packet.simulation) {
      if (packet.simulation.sourceDeviceId !== source.deviceId) {
        throw new Error('MESH_PACKET_ALREADY_INJECTED');
      }
      return publicPacket(packet);
    }
    if (packet.status !== 'INJECTED') throw new Error('MESH_PACKET_NOT_INJECTABLE');
    const now = this.clock();
    if (Date.parse(packet.expiresAt) <= now.getTime()) {
      await this.packets.markExpired(packet, now);
      throw new Error('PAYMENT_INSTRUCTION_EXPIRED');
    }
    if (packet.ttlRemaining <= 0) {
      await this.packets.markExpired(packet, now);
      throw new Error('MESH_TTL_EXHAUSTED');
    }
    const injected = await this.packets.inject(packetId, source.deviceId);
    if (!injected) throw new Error('MESH_PACKET_ALREADY_INJECTED');
    return publicPacket(injected);
  }

  async runGossipRound(): Promise<GossipRoundResult> {
    return this.exclusiveRound(() => this.runRoundAt(this.clock()));
  }

  async getState(): Promise<MeshSimulationState> {
    const packets = await this.packets.listSimulationPackets();
    return {
      devices: this.devices.list(),
      packets: packets.map(publicPacket),
    };
  }

  async reset(): Promise<{ packetsReset: number }> {
    const packetsReset = await this.packets.resetSimulation();
    this.devices.reset();
    const defaults = createDefaultMeshDeviceRegistry();
    for (const device of defaults.list()) {
      this.devices.register({ deviceId: device.deviceId, role: device.role });
    }
    for (const device of defaults.list()) {
      for (const peerId of device.connectedPeerIds) {
        if (device.deviceId < peerId) this.devices.connect(device.deviceId, peerId);
      }
    }
    return { packetsReset };
  }

  async collectBridgePackets(bridgeDeviceId: string): Promise<BridgeCollectedPacket[]> {
    const bridge = this.requireAvailableDevice(bridgeDeviceId);
    if (!bridge.bridgeEnabled) throw new Error('SIMULATED_DEVICE_NOT_BRIDGE');
    const snapshots = await this.packets.listSimulationPackets();
    const collected: BridgeCollectedPacket[] = [];
    for (const packet of snapshots) {
      if (packet.status !== 'HELD_BY_BRIDGE') continue;
      if (!packet.simulation?.holderDeviceIds.includes(bridgeDeviceId)) continue;
      if (packet.simulation.collectedByBridgeIds.includes(bridgeDeviceId)) continue;
      if (Date.parse(packet.expiresAt) <= this.clock().getTime()) {
        await this.packets.markExpired(packet, this.clock());
        continue;
      }
      if (!packet.encryptedEnvelope || !packet.envelopeFingerprint) {
        throw new Error('MESH_PACKET_ENVELOPE_UNAVAILABLE');
      }
      if (!(await this.packets.collect(packet, bridgeDeviceId))) continue;
      collected.push({
        packetId: packet.packetId,
        instructionId: packet.instructionId,
        ciphertextHash: packet.ciphertextHash,
        envelopeFingerprint: packet.envelopeFingerprint,
        encryptedEnvelope: packet.encryptedEnvelope,
        hopCount: packet.hopCount,
        ttlRemaining: packet.ttlRemaining,
        expiresAt: packet.expiresAt,
      });
    }
    return collected;
  }

  private async runRoundAt(now: Date): Promise<GossipRoundResult> {
    const packets = await this.packets.listSimulationPackets();
    const outcomes: MeshForwardingOutcome[] = [];
    let forwarded = 0;
    let expired = 0;

    for (const initialPacket of packets) {
      let packet = initialPacket;
      if (packet.status === 'TTL_EXPIRED' || packet.status === 'UPLOAD_ACKNOWLEDGED') continue;
      if (Date.parse(packet.expiresAt) <= now.getTime()) {
        if (await this.packets.markExpired(packet, now)) {
          expired += 1;
          outcomes.push({
            packetId: packet.packetId,
            fromDeviceId: packet.simulation?.sourceDeviceId ?? '',
            toDeviceId: '',
            delivered: false,
            status: 'TTL_EXPIRED',
            reason: 'EXPIRED',
          });
        }
        continue;
      }
      if (packet.ttlRemaining <= 0) {
        if (packet.status !== 'HELD_BY_BRIDGE' && (await this.packets.markExpired(packet, now))) {
          expired += 1;
          outcomes.push({
            packetId: packet.packetId,
            fromDeviceId: packet.simulation?.sourceDeviceId ?? '',
            toDeviceId: '',
            delivered: false,
            status: 'TTL_EXPIRED',
            reason: 'TTL_EXHAUSTED',
          });
        }
        continue;
      }
      if (
        packet.status !== 'INJECTED' &&
        packet.status !== 'RELAYED' &&
        packet.status !== 'HELD_BY_BRIDGE'
      )
        continue;
      const holders = packet.simulation?.holderDeviceIds ?? [];
      const roundHolders = [...holders].sort((left, right) => left.localeCompare(right));
      for (const fromDeviceId of roundHolders) {
        const source = this.devices.get(fromDeviceId);
        if (source?.bridgeEnabled) continue;
        const peerIds = source?.connectedPeerIds ?? [];
        for (const toDeviceId of peerIds) {
          if (!source || source.availability !== 'AVAILABLE') {
            outcomes.push({
              packetId: packet.packetId,
              fromDeviceId,
              toDeviceId,
              delivered: false,
              reason: 'UNAVAILABLE_DEVICE',
            });
            continue;
          }
          const target = this.devices.get(toDeviceId);
          if (!target || target.availability !== 'AVAILABLE') {
            outcomes.push({
              packetId: packet.packetId,
              fromDeviceId,
              toDeviceId,
              delivered: false,
              reason: 'UNAVAILABLE_DEVICE',
            });
            continue;
          }
          if (packet.simulation?.holderDeviceIds.includes(toDeviceId)) {
            outcomes.push({
              packetId: packet.packetId,
              fromDeviceId,
              toDeviceId,
              delivered: false,
              status: packet.status,
              ttlRemaining: packet.ttlRemaining,
              reason: 'DUPLICATE',
            });
            continue;
          }
          if (Date.parse(packet.expiresAt) <= now.getTime()) {
            await this.packets.markExpired(packet, now);
            expired += 1;
            outcomes.push({
              packetId: packet.packetId,
              fromDeviceId,
              toDeviceId,
              delivered: false,
              status: 'TTL_EXPIRED',
              reason: 'EXPIRED',
            });
            break;
          }
          if (packet.ttlRemaining <= 0) {
            await this.packets.markExpired(packet, now);
            expired += 1;
            outcomes.push({
              packetId: packet.packetId,
              fromDeviceId,
              toDeviceId,
              delivered: false,
              status: 'TTL_EXPIRED',
              reason: 'TTL_EXHAUSTED',
            });
            break;
          }

          const status =
            target.bridgeEnabled || packet.status === 'HELD_BY_BRIDGE'
              ? 'HELD_BY_BRIDGE'
              : packet.ttlRemaining === 1
                ? 'TTL_EXPIRED'
                : 'RELAYED';
          this.assertForwardTransition(packet.status, status);
          const event: MeshForwardingEvent = {
            eventId: forwardingEventId(packet.packetId, fromDeviceId, toDeviceId),
            fromDeviceId,
            toDeviceId,
            hopCount: packet.hopCount + 1,
            ttlRemaining: packet.ttlRemaining - 1,
            occurredAt: now.toISOString(),
          };
          const updated = await this.packets.forward({ packet, event, status });
          if (!updated) {
            outcomes.push({
              packetId: packet.packetId,
              fromDeviceId,
              toDeviceId,
              delivered: false,
              reason: 'DUPLICATE',
            });
            packet = (await this.packets.get(packet.packetId)) ?? packet;
            if (packet.status === 'TTL_EXPIRED' || packet.ttlRemaining <= 0) {
              break;
            }
            continue;
          }
          packet = updated;
          forwarded += 1;
          if (status === 'TTL_EXPIRED') expired += 1;
          outcomes.push({
            packetId: packet.packetId,
            fromDeviceId,
            toDeviceId,
            delivered: true,
            status,
            ttlRemaining: packet.ttlRemaining,
          });
          if (packet.status === 'TTL_EXPIRED' || packet.ttlRemaining <= 0) break;
        }
        if (packet.status === 'TTL_EXPIRED' || packet.ttlRemaining <= 0) break;
      }
    }
    return { forwarded, expired, outcomes };
  }

  private assertForwardTransition(from: MeshPacketStatus, to: MeshPacketStatus): void {
    if (from === 'HELD_BY_BRIDGE') {
      assertTransition(from, to);
      return;
    }
    if (from === 'INJECTED' || from === 'RELAYED') assertTransition(from, 'FORWARDING');
    if (from === 'FORWARDING') assertTransition(from, to);
    else assertTransition('FORWARDING', to);
  }

  private async exclusiveRound<T>(operation: () => Promise<T>): Promise<T> {
    const previous = this.roundQueue;
    let release!: () => void;
    this.roundQueue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await operation();
    } finally {
      release();
    }
  }

  private requireAvailableDevice(deviceId: string): SimulatedDevice {
    const device = this.devices.get(deviceId);
    if (!device) throw new Error('SIMULATED_DEVICE_NOT_FOUND');
    if (device.availability !== 'AVAILABLE') throw new Error('SIMULATED_DEVICE_UNAVAILABLE');
    return device;
  }

  private async requirePacket(packetId: string): Promise<MeshPacketSnapshot> {
    const packet = await this.packets.get(packetId);
    if (!packet) throw new Error('MESH_PACKET_NOT_FOUND');
    return packet;
  }
}
