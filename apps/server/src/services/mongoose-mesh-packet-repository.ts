import type {
  EncryptedEnvelope,
  EnvelopeFingerprint,
  MeshForwardingEvent,
  MeshPacket,
  MeshPacketSimulationRecord,
  MeshPacketStatus,
} from '@syncpay/shared';
import { MeshPacketModel } from '../models/mesh-packet.model.js';
import { PaymentInstructionModel } from '../models/payment-instruction.model.js';

export type MeshPacketSnapshot = Omit<MeshPacket, 'createdAt' | 'updatedAt'> & {
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
  simulation?: MeshPacketSimulationRecord;
};

export type ForwardPacketInput = {
  packet: MeshPacketSnapshot;
  event: MeshForwardingEvent;
  status: MeshPacketStatus;
};

export class MongooseMeshPacketRepository {
  async resetSimulation(): Promise<number> {
    const result = await MeshPacketModel.updateMany(
      {
        status: { $in: ['INJECTED', 'FORWARDING', 'RELAYED', 'HELD_BY_BRIDGE'] },
        'simulation.sourceDeviceId': { $exists: true },
      },
      {
        $set: { status: 'INJECTED', updatedAt: new Date() },
        $unset: { simulation: 1 },
      },
    ).exec();
    return result.modifiedCount;
  }

  async get(packetId: string): Promise<MeshPacketSnapshot | undefined> {
    const packet = await MeshPacketModel.findOne({ packetId }).exec();
    return packet ? this.snapshot(packet) : undefined;
  }

  async listSimulationPackets(): Promise<MeshPacketSnapshot[]> {
    const packets = await MeshPacketModel.find({
      'simulation.sourceDeviceId': { $exists: true },
    })
      .sort({ packetId: 1 })
      .exec();
    const snapshots = await Promise.all(packets.map((packet) => this.snapshot(packet)));
    return snapshots;
  }

  async inject(packetId: string, sourceDeviceId: string): Promise<MeshPacketSnapshot | undefined> {
    const packet = await MeshPacketModel.findOneAndUpdate(
      {
        packetId,
        status: 'INJECTED',
        'simulation.sourceDeviceId': { $exists: false },
      },
      {
        $set: {
          simulation: {
            sourceDeviceId,
            holderDeviceIds: [sourceDeviceId],
            forwardingHistory: [],
            collectedByBridgeIds: [],
          },
        },
      },
      { returnDocument: 'after', runValidators: true },
    ).exec();
    if (packet) return this.snapshot(packet);

    const existing = await this.get(packetId);
    if (existing?.simulation?.sourceDeviceId === sourceDeviceId) return existing;
    return undefined;
  }

  async forward(input: ForwardPacketInput): Promise<MeshPacketSnapshot | undefined> {
    const { packet, event, status } = input;
    const updated = await MeshPacketModel.findOneAndUpdate(
      {
        packetId: packet.packetId,
        status: packet.status,
        hopCount: packet.hopCount,
        ttlRemaining: packet.ttlRemaining,
        'simulation.forwardingHistory.eventId': { $ne: event.eventId },
        $and: [
          { 'simulation.holderDeviceIds': event.fromDeviceId },
          { 'simulation.holderDeviceIds': { $ne: event.toDeviceId } },
        ],
      },
      {
        $set: { status, updatedAt: new Date(event.occurredAt) },
        $inc: { hopCount: 1, ttlRemaining: -1 },
        $addToSet: { 'simulation.holderDeviceIds': event.toDeviceId },
        $push: { 'simulation.forwardingHistory': event },
      },
      { returnDocument: 'after', runValidators: true },
    ).exec();
    return updated ? this.snapshot(updated, packet.expiresAt) : undefined;
  }

  async markExpired(packet: MeshPacketSnapshot, now: Date): Promise<boolean> {
    const updated = await MeshPacketModel.updateOne(
      {
        packetId: packet.packetId,
        hopCount: packet.hopCount,
        ttlRemaining: packet.ttlRemaining,
        $and: [
          { status: packet.status },
          { status: { $in: ['INJECTED', 'FORWARDING', 'RELAYED', 'HELD_BY_BRIDGE'] } },
        ],
      },
      { $set: { status: 'TTL_EXPIRED', updatedAt: now } },
      { runValidators: true },
    ).exec();
    return updated.modifiedCount === 1;
  }

  async collect(packet: MeshPacketSnapshot, bridgeDeviceId: string): Promise<boolean> {
    const updated = await MeshPacketModel.updateOne(
      {
        packetId: packet.packetId,
        status: 'HELD_BY_BRIDGE',
        'simulation.holderDeviceIds': bridgeDeviceId,
        'simulation.collectedByBridgeIds': { $ne: bridgeDeviceId },
      },
      { $addToSet: { 'simulation.collectedByBridgeIds': bridgeDeviceId } },
      { runValidators: true },
    ).exec();
    return updated.modifiedCount === 1;
  }

  private async snapshot(
    packet: NonNullable<Awaited<ReturnType<typeof MeshPacketModel.findOne>>>,
    knownExpiry?: string,
  ): Promise<MeshPacketSnapshot> {
    const instruction = knownExpiry
      ? undefined
      : await PaymentInstructionModel.findById(packet.instructionId).select('expiresAt').exec();
    const expiresAt = knownExpiry ?? instruction?.expiresAt?.toISOString();
    if (!expiresAt) throw new Error('PAYMENT_INSTRUCTION_NOT_FOUND');
    const storedEnvelope = packet.encryptedEnvelope;
    if (
      storedEnvelope.envelopeVersion !== 1 ||
      storedEnvelope.asymAlgorithm !== 'RSA-OAEP-256' ||
      storedEnvelope.symAlgorithm !== 'AES-256-GCM' ||
      storedEnvelope.canonicalizationVersion !== 1
    ) {
      throw new Error('MESH_PACKET_ENVELOPE_INVALID');
    }
    const encryptedEnvelope: EncryptedEnvelope = {
      envelopeVersion: 1,
      asymAlgorithm: 'RSA-OAEP-256',
      symAlgorithm: 'AES-256-GCM',
      rsaKeyId: storedEnvelope.rsaKeyId,
      encryptedAesKeyBase64: storedEnvelope.encryptedAesKeyBase64,
      ivBase64: storedEnvelope.ivBase64,
      ciphertextBase64: storedEnvelope.ciphertextBase64,
      authTagBase64: storedEnvelope.authTagBase64,
      canonicalizationVersion: 1,
    };
    const storedFingerprint = packet.envelopeFingerprint;
    if (storedFingerprint.algorithm !== 'SHA-256') {
      throw new Error('MESH_PACKET_FINGERPRINT_INVALID');
    }
    const envelopeFingerprint: EnvelopeFingerprint = {
      algorithm: 'SHA-256',
      value: storedFingerprint.value,
    };
    const simulation = packet.simulation
      ? {
          sourceDeviceId: packet.simulation.sourceDeviceId,
          holderDeviceIds: [...packet.simulation.holderDeviceIds],
          forwardingHistory: packet.simulation.forwardingHistory.map(
            (event): MeshForwardingEvent => ({
              eventId: event.eventId,
              fromDeviceId: event.fromDeviceId,
              toDeviceId: event.toDeviceId,
              hopCount: event.hopCount,
              ttlRemaining: event.ttlRemaining,
              occurredAt: event.occurredAt.toISOString(),
            }),
          ),
          collectedByBridgeIds: [...packet.simulation.collectedByBridgeIds],
        }
      : undefined;
    return {
      packetId: packet.packetId,
      instructionId: packet.instructionId.toString(),
      ciphertextHash: packet.ciphertextHash,
      encryptedEnvelope,
      envelopeFingerprint,
      hopCount: packet.hopCount,
      ttlRemaining: packet.ttlRemaining,
      status: packet.status,
      createdAt: packet.createdAt.toISOString(),
      updatedAt: packet.updatedAt.toISOString(),
      expiresAt,
      simulation,
    };
  }
}
