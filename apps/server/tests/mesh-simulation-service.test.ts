import type { EncryptedEnvelope, EnvelopeFingerprint } from '@syncpay/shared';
import type {
  ForwardPacketInput,
  MeshPacketSnapshot,
  MongooseMeshPacketRepository,
} from '../src/services/mongoose-mesh-packet-repository.js';
import { MeshSimulationService } from '../src/services/mesh-simulation-service.js';
import { SimulatedDeviceRegistry } from '../src/services/simulated-device-registry.js';

const envelope: EncryptedEnvelope = {
  envelopeVersion: 1,
  asymAlgorithm: 'RSA-OAEP-256',
  symAlgorithm: 'AES-256-GCM',
  rsaKeyId: 'rsa-1',
  encryptedAesKeyBase64: 'AQID',
  ivBase64: 'BAUGBwgJCgsMDQ4P',
  ciphertextBase64: 'AAECAw==',
  authTagBase64: 'EBESExQVFhcYGRobHB0eHw==',
  canonicalizationVersion: 1,
};
const fingerprint: EnvelopeFingerprint = { algorithm: 'SHA-256', value: 'a'.repeat(64) };

class MemoryMeshPacketRepository {
  readonly packets = new Map<string, MeshPacketSnapshot>();

  add(packet: Partial<MeshPacketSnapshot> = {}): MeshPacketSnapshot {
    const now = new Date('2026-12-31T00:00:00.000Z').toISOString();
    const record: MeshPacketSnapshot = {
      packetId: 'packet-1',
      instructionId: 'instruction-1',
      ciphertextHash: 'b'.repeat(64),
      encryptedEnvelope: envelope,
      envelopeFingerprint: fingerprint,
      hopCount: 0,
      ttlRemaining: 3,
      status: 'INJECTED',
      createdAt: now,
      updatedAt: now,
      expiresAt: '2026-12-31T00:15:00.000Z',
      ...packet,
    };
    this.packets.set(record.packetId, record);
    return record;
  }

  async get(packetId: string): Promise<MeshPacketSnapshot | undefined> {
    return this.packets.get(packetId);
  }

  async resetSimulation(): Promise<number> {
    let reset = 0;
    for (const packet of this.packets.values()) {
      if (!packet.simulation || packet.status === 'UPLOAD_ACKNOWLEDGED') continue;
      packet.simulation = undefined;
      packet.status = 'INJECTED';
      packet.updatedAt = new Date().toISOString();
      reset += 1;
    }
    return reset;
  }

  async listSimulationPackets(): Promise<MeshPacketSnapshot[]> {
    return [...this.packets.values()].filter((packet) => packet.simulation);
  }

  async inject(packetId: string, sourceDeviceId: string): Promise<MeshPacketSnapshot | undefined> {
    const packet = this.packets.get(packetId);
    if (!packet) return undefined;
    if (packet.simulation) {
      return packet.simulation.sourceDeviceId === sourceDeviceId ? packet : undefined;
    }
    if (packet.status !== 'INJECTED') return undefined;
    packet.simulation = {
      sourceDeviceId,
      holderDeviceIds: [sourceDeviceId],
      forwardingHistory: [],
      collectedByBridgeIds: [],
    };
    return packet;
  }

  async forward(input: ForwardPacketInput): Promise<MeshPacketSnapshot | undefined> {
    const packet = this.packets.get(input.packet.packetId);
    if (
      !packet?.simulation ||
      packet.status !== input.packet.status ||
      packet.hopCount !== input.packet.hopCount ||
      packet.ttlRemaining !== input.packet.ttlRemaining ||
      packet.simulation.forwardingHistory.some((event) => event.eventId === input.event.eventId) ||
      !packet.simulation.holderDeviceIds.includes(input.event.fromDeviceId) ||
      packet.simulation.holderDeviceIds.includes(input.event.toDeviceId)
    ) {
      return undefined;
    }
    packet.status = input.status;
    packet.hopCount += 1;
    packet.ttlRemaining -= 1;
    packet.updatedAt = input.event.occurredAt;
    packet.simulation.holderDeviceIds.push(input.event.toDeviceId);
    packet.simulation.forwardingHistory.push(input.event);
    return packet;
  }

  async markExpired(packet: MeshPacketSnapshot, now: Date): Promise<boolean> {
    const current = this.packets.get(packet.packetId);
    if (!current || current.status !== packet.status || current.status === 'TTL_EXPIRED')
      return false;
    current.status = 'TTL_EXPIRED';
    current.updatedAt = now.toISOString();
    return true;
  }

  async collect(packet: MeshPacketSnapshot, bridgeDeviceId: string): Promise<boolean> {
    const current = this.packets.get(packet.packetId);
    if (
      !current?.simulation ||
      current.status !== 'HELD_BY_BRIDGE' ||
      !current.simulation.holderDeviceIds.includes(bridgeDeviceId) ||
      current.simulation.collectedByBridgeIds.includes(bridgeDeviceId)
    ) {
      return false;
    }
    current.simulation.collectedByBridgeIds.push(bridgeDeviceId);
    return true;
  }
}

describe('MeshSimulationService', () => {
  let now: Date;
  let devices: SimulatedDeviceRegistry;
  let repository: MemoryMeshPacketRepository;
  let service: MeshSimulationService;

  beforeEach(() => {
    now = new Date('2026-12-31T00:00:00.000Z');
    devices = new SimulatedDeviceRegistry(() => new Date(now));
    repository = new MemoryMeshPacketRepository();
    service = new MeshSimulationService(
      devices,
      repository as unknown as MongooseMeshPacketRepository,
      () => new Date(now),
    );
    repository.add();
    devices.register({ deviceId: 'sender-1', role: 'SENDER' });
    devices.register({ deviceId: 'relay-1', role: 'RELAY' });
    devices.register({ deviceId: 'bridge-1', role: 'BRIDGE' });
  });

  it('injects only persisted eligible packets and makes repeated injection idempotent', async () => {
    const injected = await service.injectPacket('packet-1', 'sender-1');
    expect(injected).toMatchObject({
      sourceDeviceId: 'sender-1',
      holderDeviceIds: ['sender-1'],
      status: 'INJECTED',
      hopCount: 0,
      ttlRemaining: 3,
    });
    expect(await service.injectPacket('packet-1', 'sender-1')).toEqual(injected);
    await expect(service.injectPacket('packet-1', 'relay-1')).rejects.toThrow(
      'MESH_PACKET_ALREADY_INJECTED',
    );
    await expect(service.injectPacket('missing', 'sender-1')).rejects.toThrow(
      'MESH_PACKET_NOT_FOUND',
    );
  });

  it('rejects injection from unavailable devices and expired or exhausted packets', async () => {
    devices.updateAvailability('sender-1', 'UNAVAILABLE');
    await expect(service.injectPacket('packet-1', 'sender-1')).rejects.toThrow(
      'SIMULATED_DEVICE_UNAVAILABLE',
    );

    devices.updateAvailability('sender-1', 'AVAILABLE');
    repository.add({ packetId: 'expired', expiresAt: '2026-12-30T23:59:59.000Z' });
    await expect(service.injectPacket('expired', 'sender-1')).rejects.toThrow(
      'PAYMENT_INSTRUCTION_EXPIRED',
    );
    expect(repository.packets.get('expired')?.status).toBe('TTL_EXPIRED');
    repository.add({ packetId: 'zero-ttl', ttlRemaining: 0 });
    await expect(service.injectPacket('zero-ttl', 'sender-1')).rejects.toThrow(
      'MESH_TTL_EXHAUSTED',
    );
  });

  it('forwards in deterministic rounds across multiple hops without changing the envelope', async () => {
    devices.connect('sender-1', 'relay-1');
    devices.connect('relay-1', 'bridge-1');
    await service.injectPacket('packet-1', 'sender-1');

    const firstRound = await service.runGossipRound();
    expect(firstRound.forwarded).toBe(1);
    expect(repository.packets.get('packet-1')).toMatchObject({
      status: 'RELAYED',
      hopCount: 1,
      ttlRemaining: 2,
      encryptedEnvelope: envelope,
    });
    const secondRound = await service.runGossipRound();
    expect(secondRound.forwarded).toBe(1);
    expect(repository.packets.get('packet-1')).toMatchObject({
      status: 'HELD_BY_BRIDGE',
      hopCount: 2,
      ttlRemaining: 1,
      encryptedEnvelope: envelope,
    });
    expect(repository.packets.get('packet-1')?.simulation?.forwardingHistory).toHaveLength(2);
  });

  it('records multiple eligible peers and prevents cyclic re-delivery', async () => {
    devices.connect('sender-1', 'relay-1');
    devices.register({ deviceId: 'relay-2', role: 'RELAY' });
    devices.connect('sender-1', 'relay-2');
    devices.connect('relay-1', 'relay-2');
    await service.injectPacket('packet-1', 'sender-1');

    const firstRound = await service.runGossipRound();
    expect(firstRound.forwarded).toBe(2);
    expect(repository.packets.get('packet-1')?.simulation?.holderDeviceIds).toEqual([
      'sender-1',
      'relay-1',
      'relay-2',
    ]);
    const beforeRepeatedRound = repository.packets.get('packet-1')?.ttlRemaining;
    const repeatedRound = await service.runGossipRound();
    expect(repeatedRound.forwarded).toBe(0);
    expect(repository.packets.get('packet-1')?.ttlRemaining).toBe(beforeRepeatedRound);
    expect(repeatedRound.outcomes.some((outcome) => outcome.reason === 'DUPLICATE')).toBe(true);
  });

  it('does not forward through unavailable devices and does not decrement TTL on failed attempts', async () => {
    devices.connect('sender-1', 'relay-1');
    devices.updateAvailability('relay-1', 'UNAVAILABLE');
    await service.injectPacket('packet-1', 'sender-1');

    const result = await service.runGossipRound();
    expect(result.forwarded).toBe(0);
    expect(result.outcomes).toContainEqual(
      expect.objectContaining({ reason: 'UNAVAILABLE_DEVICE', delivered: false }),
    );
    expect(repository.packets.get('packet-1')).toMatchObject({ hopCount: 0, ttlRemaining: 3 });
  });

  it('expires a packet at zero TTL and never forwards it again', async () => {
    devices.connect('sender-1', 'relay-1');
    repository.add({ ttlRemaining: 1 });
    await service.injectPacket('packet-1', 'sender-1');

    const result = await service.runGossipRound();
    expect(result).toMatchObject({ forwarded: 1, expired: 1 });
    expect(repository.packets.get('packet-1')).toMatchObject({
      status: 'TTL_EXPIRED',
      hopCount: 1,
      ttlRemaining: 0,
    });
    expect((await service.runGossipRound()).forwarded).toBe(0);
  });

  it('expires absolute instruction deadlines separately from hop TTL', async () => {
    devices.connect('sender-1', 'relay-1');
    await service.injectPacket('packet-1', 'sender-1');
    now = new Date('2026-12-31T00:16:00.000Z');
    const result = await service.runGossipRound();
    expect(result.expired).toBe(1);
    expect(repository.packets.get('packet-1')).toMatchObject({
      status: 'TTL_EXPIRED',
      ttlRemaining: 3,
    });
  });

  it('serializes concurrent gossip rounds so one edge decrements TTL once', async () => {
    devices.connect('sender-1', 'relay-1');
    await service.injectPacket('packet-1', 'sender-1');

    const results = await Promise.all([service.runGossipRound(), service.runGossipRound()]);
    expect(results.reduce((sum, result) => sum + result.forwarded, 0)).toBe(1);
    expect(repository.packets.get('packet-1')).toMatchObject({
      hopCount: 1,
      ttlRemaining: 2,
      status: 'RELAYED',
    });
  });

  it('delivers to multiple reachable bridges in deterministic order without stopping other branches', async () => {
    devices.register({ deviceId: 'bridge-2', role: 'BRIDGE' });
    devices.connect('sender-1', 'bridge-1');
    devices.connect('sender-1', 'bridge-2');
    await service.injectPacket('packet-1', 'sender-1');

    const result = await service.runGossipRound();

    expect(result.forwarded).toBe(2);
    expect(repository.packets.get('packet-1')).toMatchObject({
      status: 'HELD_BY_BRIDGE',
      hopCount: 2,
      ttlRemaining: 1,
      simulation: {
        holderDeviceIds: ['sender-1', 'bridge-1', 'bridge-2'],
      },
    });
    expect(repository.packets.get('packet-1')?.simulation?.forwardingHistory).toHaveLength(2);
    expect(await service.collectBridgePackets('bridge-1')).toHaveLength(1);
    expect(await service.collectBridgePackets('bridge-2')).toHaveLength(1);
  });

  it('collects bridge-held encrypted packets once without acknowledging or settling them', async () => {
    devices.connect('sender-1', 'bridge-1');
    await service.injectPacket('packet-1', 'sender-1');
    await service.runGossipRound();

    const collected = await service.collectBridgePackets('bridge-1');
    expect(collected).toHaveLength(1);
    expect(collected[0]).toMatchObject({
      packetId: 'packet-1',
      encryptedEnvelope: envelope,
      envelopeFingerprint: fingerprint,
      hopCount: 1,
      ttlRemaining: 2,
    });
    expect(await service.collectBridgePackets('bridge-1')).toEqual([]);
    expect(repository.packets.get('packet-1')).toMatchObject({
      status: 'HELD_BY_BRIDGE',
      simulation: { collectedByBridgeIds: ['bridge-1'] },
    });
    expect(repository.packets.get('packet-1')?.status).not.toBe('UPLOAD_ACKNOWLEDGED');
  });

  it('resets simulated routes without restoring consumed TTL or affecting the ledger', async () => {
    devices.connect('sender-1', 'relay-1');
    await service.injectPacket('packet-1', 'sender-1');
    await service.runGossipRound();

    const result = await service.reset();

    expect(result.packetsReset).toBe(1);
    expect(repository.packets.get('packet-1')).toMatchObject({
      status: 'INJECTED',
      hopCount: 1,
      ttlRemaining: 2,
      simulation: undefined,
    });
    expect(devices.list()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ deviceId: 'phone-alice', role: 'SENDER' }),
        expect.objectContaining({ deviceId: 'phone-bridge', role: 'BRIDGE' }),
      ]),
    );
    expect(devices.list()).toHaveLength(7);
  });

  it('rejects non-bridge collection and returns packet state without encrypted payload', async () => {
    await expect(service.collectBridgePackets('relay-1')).rejects.toThrow(
      'SIMULATED_DEVICE_NOT_BRIDGE',
    );
    await service.injectPacket('packet-1', 'sender-1');
    const state = await service.getState();
    expect(state.packets[0]).not.toHaveProperty('encryptedEnvelope');
    expect(state.packets[0]).toMatchObject({
      status: 'INJECTED',
      holderDeviceIds: ['sender-1'],
    });
  });
});
