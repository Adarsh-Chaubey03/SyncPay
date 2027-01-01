import type {
  EncryptedEnvelope,
  EnvelopeFingerprint,
  MeshPacketStatus,
} from '@syncpay/shared';
import { DeviceModel } from '../models/device.model.js';
import { MeshPacketModel } from '../models/mesh-packet.model.js';
import { PaymentInstructionModel } from '../models/payment-instruction.model.js';
import { PaymentInstructionProcessor } from '../crypto/payment-instruction-processor.js';
import type { RsaKeyManager } from '../crypto/rsa-key-manager.js';
import type { MeshSimulationService } from './mesh-simulation-service.js';

type PacketSyncRequest = {
  packetId: string;
  instructionId: string;
  ciphertextHash: string;
  encryptedEnvelope: EncryptedEnvelope;
  envelopeFingerprint: EnvelopeFingerprint;
  hopCount: number;
  ttlRemaining: number;
  expiresAt: string;
};

type PacketAcceptanceResult = {
  packetId: string;
  instructionId: string;
  status: 'ACCEPTED' | 'DUPLICATE' | 'REJECTED';
  failureCode?: string;
};

type SyncResponse = {
  accepted: Array<{
    packetId: string;
    instructionId: string;
    status: 'ACCEPTED' | 'DUPLICATE';
  }>;
  rejected: Array<{
    packetId: string;
    instructionId: string;
    failureCode: string;
  }>;
};

export class ClientSyncService {
  private readonly processor: PaymentInstructionProcessor;

  constructor(
    private readonly dependencies: {
      rsaKeys: RsaKeyManager;
      meshService: MeshSimulationService;
    },
  ) {
    this.processor = new PaymentInstructionProcessor(dependencies.rsaKeys);
  }

  /**
   * Accept and validate packets from client devices
   */
  async acceptPackets(
    deviceId: string,
    packets: PacketSyncRequest[],
  ): Promise<SyncResponse> {
    // Verify device exists and is active
    const device = await DeviceModel.findOne({ deviceId, status: 'ACTIVE' }).exec();
    if (!device) {
      throw new Error('DEVICE_NOT_REGISTERED');
    }

    // Process each packet independently
    const results = await Promise.all(
      packets.map((packet) => this.acceptSinglePacket(deviceId, device._id.toString(), packet)),
    );

    // Separate accepted and rejected
    const accepted = results
      .filter((r) => r.status === 'ACCEPTED' || r.status === 'DUPLICATE')
      .map((r) => ({
        packetId: r.packetId,
        instructionId: r.instructionId,
        status: r.status as 'ACCEPTED' | 'DUPLICATE',
      }));

    const rejected = results
      .filter((r) => r.status === 'REJECTED')
      .map((r) => ({
        packetId: r.packetId,
        instructionId: r.instructionId,
        failureCode: r.failureCode!,
      }));

    return { accepted, rejected };
  }

  /**
   * Accept and validate a single packet
   */
  private async acceptSinglePacket(
    deviceId: string,
    deviceObjectId: string,
    packet: PacketSyncRequest,
  ): Promise<PacketAcceptanceResult> {
    try {
      // Check for duplicate packet
      const existing = await MeshPacketModel.findOne({ packetId: packet.packetId }).exec();
      if (existing) {
        return {
          packetId: packet.packetId,
          instructionId: packet.instructionId,
          status: 'DUPLICATE',
        };
      }

      // Check for duplicate by ciphertext hash
      const duplicateCiphertext = await MeshPacketModel.findOne({
        ciphertextHash: packet.ciphertextHash.toLowerCase(),
      }).exec();
      if (duplicateCiphertext) {
        return {
          packetId: packet.packetId,
          instructionId: packet.instructionId,
          status: 'DUPLICATE',
        };
      }

      // Validate and decrypt the packet
      let verified;
      let device;
      try {
        verified = await this.processor.process(
          packet.encryptedEnvelope,
          packet.envelopeFingerprint,
          packet.ciphertextHash,
        );

        // Get the signing device from the instruction
        device = await DeviceModel.findOne({
          deviceId: verified.instruction.signingDeviceId,
        }).exec();

        if (!device) {
          return {
            packetId: packet.packetId,
            instructionId: packet.instructionId,
            status: 'REJECTED',
            failureCode: 'SIGNING_DEVICE_NOT_FOUND',
          };
        }
      } catch (error) {
        return {
          packetId: packet.packetId,
          instructionId: packet.instructionId,
          status: 'REJECTED',
          failureCode: error instanceof Error ? error.message : 'VALIDATION_FAILED',
        };
      }

      // Verify the signing device matches the submitting device (development mode check)
      if (device.deviceId !== deviceId) {
        // For now, we'll allow cross-device submission in development
        console.warn(
          `Device ${deviceId} submitting packet signed by ${device.deviceId}`,
        );
      }

      // Check if instruction already exists
      const existingInstruction = await PaymentInstructionModel.findOne({
        instructionId: verified.instruction.instructionId,
      }).exec();
      if (existingInstruction) {
        return {
          packetId: packet.packetId,
          instructionId: packet.instructionId,
          status: 'DUPLICATE',
        };
      }

      // The processor already persisted the packet and instruction
      // Just retrieve it
      const meshPacket = await MeshPacketModel.findOne({ packetId: packet.packetId }).exec();
      if (!meshPacket) {
        // Packet should have been created by processor, this is unexpected
        return {
          packetId: packet.packetId,
          instructionId: packet.instructionId,
          status: 'REJECTED',
          failureCode: 'PACKET_PERSISTENCE_FAILED',
        };
      }

      // Inject into mesh simulation
      try {
        await this.dependencies.meshService.injectPacket(
          packet.packetId,
          device.deviceId,
        );
      } catch (error) {
        // If mesh injection fails, mark packet as failed but keep it persisted
        await MeshPacketModel.updateOne(
          { _id: meshPacket._id },
          { $set: { status: 'UPLOAD_FAILED' as MeshPacketStatus } },
        ).exec();

        return {
          packetId: packet.packetId,
          instructionId: packet.instructionId,
          status: 'REJECTED',
          failureCode: 'MESH_INJECTION_FAILED',
        };
      }

      return {
        packetId: packet.packetId,
        instructionId: packet.instructionId,
        status: 'ACCEPTED',
      };
    } catch (error) {
      // Unexpected error - return rejection
      return {
        packetId: packet.packetId,
        instructionId: packet.instructionId,
        status: 'REJECTED',
        failureCode: error instanceof Error ? error.message : 'UNEXPECTED_ERROR',
      };
    }
  }
}
