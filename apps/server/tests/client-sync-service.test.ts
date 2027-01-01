import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import mongoose from 'mongoose';
import type { EncryptedEnvelope, EnvelopeFingerprint } from '@syncpay/shared';
import { ClientSyncService } from '../src/services/client-sync-service.js';
import { DeviceModel } from '../src/models/device.model.js';
import { MeshPacketModel } from '../src/models/mesh-packet.model.js';
import { PaymentInstructionModel } from '../src/models/payment-instruction.model.js';
import type { RsaKeyManager } from '../src/crypto/rsa-key-manager.js';
import type { MeshSimulationService } from '../src/services/mesh-simulation-service.js';

describe('ClientSyncService', () => {
  let syncService: ClientSyncService;
  let mockRsaKeys: RsaKeyManager;
  let mockMeshService: MeshSimulationService;

  beforeEach(async () => {
    await mongoose.connect('mongodb://localhost:27017/syncpay-test', {
      serverSelectionTimeoutMS: 5000,
    });

    // Clear test data
    await DeviceModel.deleteMany({});
    await MeshPacketModel.deleteMany({});
    await PaymentInstructionModel.deleteMany({});

    mockRsaKeys = {} as RsaKeyManager;
    mockMeshService = {
      injectPacket: vi.fn().mockResolvedValue({}),
    } as unknown as MeshSimulationService;

    syncService = new ClientSyncService({
      rsaKeys: mockRsaKeys,
      meshService: mockMeshService,
    });
  });

  afterEach(async () => {
    await mongoose.disconnect();
  });

  describe('acceptPackets', () => {
    it('should reject packets from unregistered devices', async () => {
      const packets = [
        {
          packetId: 'packet-1',
          instructionId: 'instruction-1',
          ciphertextHash: 'abc123',
          encryptedEnvelope: {} as EncryptedEnvelope,
          envelopeFingerprint: {} as EnvelopeFingerprint,
          hopCount: 0,
          ttlRemaining: 3,
          expiresAt: new Date(Date.now() + 10000).toISOString(),
        },
      ];

      await expect(
        syncService.acceptPackets('unregistered-device', packets),
      ).rejects.toThrow('DEVICE_NOT_REGISTERED');
    });

    it('should detect duplicate packets by packetId', async () => {
      // Create a registered device
      const device = await DeviceModel.create({
        deviceId: 'device-1',
        ownerId: new mongoose.Types.ObjectId(),
        status: 'ACTIVE',
        publicKeyMetadata: {
          keyId: 'key-1',
          publicKeyPem: 'mock-pem',
          fingerprint: 'mock-fingerprint',
        },
      });

      // Create an existing packet
      const instruction = await PaymentInstructionModel.create({
        instructionId: 'instruction-1',
        senderAccountId: new mongoose.Types.ObjectId(),
        recipientAccountId: new mongoose.Types.ObjectId(),
        amountMinor: 1000,
        currency: 'INR',
        nonce: 'nonce-1',
        status: 'ENCRYPTED',
        expiresAt: new Date(Date.now() + 10000),
      });

      await MeshPacketModel.create({
        packetId: 'packet-1',
        instructionId: instruction._id,
        ciphertextHash: 'abc123',
        encryptedEnvelope: {},
        envelopeFingerprint: { algorithm: 'SHA-256', value: 'fingerprint' },
        hopCount: 0,
        ttlRemaining: 3,
        status: 'INJECTED',
      });

      const packets = [
        {
          packetId: 'packet-1',
          instructionId: 'instruction-1',
          ciphertextHash: 'abc123',
          encryptedEnvelope: {} as EncryptedEnvelope,
          envelopeFingerprint: { algorithm: 'SHA-256', value: 'fingerprint' } as EnvelopeFingerprint,
          hopCount: 0,
          ttlRemaining: 3,
          expiresAt: new Date(Date.now() + 10000).toISOString(),
        },
      ];

      const result = await syncService.acceptPackets(device.deviceId, packets);

      expect(result.accepted).toHaveLength(1);
      expect(result.accepted[0]?.status).toBe('DUPLICATE');
      expect(result.rejected).toHaveLength(0);
    });

    it('should detect duplicate packets by ciphertextHash', async () => {
      // Create a registered device
      const device = await DeviceModel.create({
        deviceId: 'device-1',
        ownerId: new mongoose.Types.ObjectId(),
        status: 'ACTIVE',
        publicKeyMetadata: {
          keyId: 'key-1',
          publicKeyPem: 'mock-pem',
          fingerprint: 'mock-fingerprint',
        },
      });

      // Create an existing packet with different ID but same ciphertext
      const instruction = await PaymentInstructionModel.create({
        instructionId: 'instruction-1',
        senderAccountId: new mongoose.Types.ObjectId(),
        recipientAccountId: new mongoose.Types.ObjectId(),
        amountMinor: 1000,
        currency: 'INR',
        nonce: 'nonce-1',
        status: 'ENCRYPTED',
        expiresAt: new Date(Date.now() + 10000),
      });

      await MeshPacketModel.create({
        packetId: 'packet-1',
        instructionId: instruction._id,
        ciphertextHash: 'abc123',
        encryptedEnvelope: {},
        envelopeFingerprint: { algorithm: 'SHA-256', value: 'fingerprint' },
        hopCount: 0,
        ttlRemaining: 3,
        status: 'INJECTED',
      });

      const packets = [
        {
          packetId: 'packet-2', // Different packet ID
          instructionId: 'instruction-2',
          ciphertextHash: 'abc123', // Same ciphertext hash
          encryptedEnvelope: {} as EncryptedEnvelope,
          envelopeFingerprint: { algorithm: 'SHA-256', value: 'fingerprint' } as EnvelopeFingerprint,
          hopCount: 0,
          ttlRemaining: 3,
          expiresAt: new Date(Date.now() + 10000).toISOString(),
        },
      ];

      const result = await syncService.acceptPackets(device.deviceId, packets);

      expect(result.accepted).toHaveLength(1);
      expect(result.accepted[0]?.status).toBe('DUPLICATE');
      expect(result.rejected).toHaveLength(0);
    });
  });
});
