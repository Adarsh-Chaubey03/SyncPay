import { createHash } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { BridgePacketUploadItem } from '@syncpay/shared';
import { DEFAULT_MESH_TTL } from '@syncpay/shared';
import { PaymentInstructionProcessor } from '../crypto/payment-instruction-processor.js';
import type { RsaKeyManager } from '../crypto/rsa-key-manager.js';
import { DeviceModel } from '../models/device.model.js';
import type { MeshSimulationService } from '../services/mesh-simulation-service.js';
import type { BridgeIngestionService } from '../services/bridge-ingestion-service.js';

const demoSendSchema = z
  .object({
    sourceDeviceId: z.string().trim().min(1).max(128),
    ttlRemaining: z.number().int().min(1).max(DEFAULT_MESH_TTL).default(DEFAULT_MESH_TTL),
    encryptedEnvelope: z
      .object({
        envelopeVersion: z.literal(1),
        asymAlgorithm: z.literal('RSA-OAEP-256'),
        symAlgorithm: z.literal('AES-256-GCM'),
        rsaKeyId: z.string().min(1).max(128),
        encryptedAesKeyBase64: z.string().min(1),
        ivBase64: z.string().min(1),
        ciphertextBase64: z.string().min(1).max(87_400),
        authTagBase64: z.string().min(1),
        canonicalizationVersion: z.literal(1),
      })
      .strict(),
    envelopeFingerprint: z
      .object({
        algorithm: z.literal('SHA-256'),
        value: z.string().regex(/^[a-fA-F0-9]{64}$/),
      })
      .strict(),
    ciphertextHash: z.string().regex(/^[a-fA-F0-9]{64}$/),
  })
  .strict();

function stableUploadId(bridgeDeviceId: string, packetIds: string[]): string {
  const digest = createHash('sha256')
    .update([bridgeDeviceId, ...packetIds.slice().sort()].join(':'))
    .digest('hex');
  return `upload-${digest}`;
}

export function createDemoRouter(dependencies: {
  rsaKeys: RsaKeyManager;
  meshService: MeshSimulationService;
  bridgeService: BridgeIngestionService;
}) {
  const router = Router();
  const processor = new PaymentInstructionProcessor(dependencies.rsaKeys);

  router.post('/api/demo/send', async (request, response, next) => {
    try {
      const input = demoSendSchema.parse(request.body);
      const source = dependencies.meshService.devices.get(input.sourceDeviceId);
      if (!source || source.role !== 'SENDER') {
        response.status(source ? 422 : 404).json({
          error: source ? 'SIMULATED_DEVICE_NOT_SENDER' : 'SIMULATED_DEVICE_NOT_FOUND',
        });
        return;
      }
      if (source.availability !== 'AVAILABLE') {
        response.status(409).json({ error: 'SIMULATED_DEVICE_UNAVAILABLE' });
        return;
      }

      const verified = await processor.process(
        input.encryptedEnvelope,
        input.envelopeFingerprint,
        input.ciphertextHash,
        input.ttlRemaining,
        input.sourceDeviceId,
      );
      if (verified.instruction.signingDeviceId !== input.sourceDeviceId) {
        response.status(403).json({ error: 'SIGNING_DEVICE_SOURCE_MISMATCH' });
        return;
      }
      const packetId = `packet-${verified.instruction.instructionId}`;
      const packet = await dependencies.meshService.injectPacket(packetId, input.sourceDeviceId);
      response.status(202).json({
        packetId: packet.packetId,
        instructionId: packet.instructionId,
        status: packet.status,
        sourceDeviceId: packet.sourceDeviceId,
        ttlRemaining: packet.ttlRemaining,
      });
    } catch (error) {
      if (error instanceof z.ZodError) {
        response.status(400).json({ error: 'INVALID_DEMO_PAYMENT', issues: error.issues });
        return;
      }
      if (error instanceof Error) {
        const status =
          error.message === 'DUPLICATE_NONCE_OR_INSTRUCTION'
            ? 409
            : [
                  'SIMULATED_DEVICE_UNAVAILABLE',
                  'MESH_PACKET_ALREADY_INJECTED',
                  'MESH_PACKET_NOT_INJECTABLE',
                ].includes(error.message)
              ? 409
              : error.message === 'SIMULATED_DEVICE_NOT_FOUND'
                ? 404
                : error.message === 'PAYMENT_INSTRUCTION_EXPIRED' ||
                    error.message === 'MESH_TTL_EXHAUSTED'
                  ? 422
                  : error.message === 'INVALID_MESH_TTL'
                    ? 400
                    : [
                          'UNSUPPORTED_ENVELOPE_VERSION',
                          'UNSUPPORTED_ASYMMETRIC_ALGORITHM',
                          'UNSUPPORTED_SYMMETRIC_ALGORITHM',
                          'UNSUPPORTED_CANONICALIZATION_VERSION',
                          'INVALID_FINGERPRINT',
                          'INVALID_CIPHERTEXT_HASH',
                          'UNKNOWN_RSA_KEY',
                          'AUTHENTICATION_FAILED',
                          'INSTRUCTION_EXPIRED',
                          'INVALID_SIGNATURE',
                          'INVALID_SIGNED_INSTRUCTION',
                          'INVALID_CANONICAL_INSTRUCTION',
                          'INVALID_CANONICAL_FIELD',
                          'INVALID_CANONICAL_EXPIRY',
                          'INVALID_SIGNING_TIMESTAMP',
                          'INVALID_INSTRUCTION_TTL',
                          'UNKNOWN_SIGNING_DEVICE',
                          'REVOKED_SIGNING_DEVICE',
                          'SIGNING_KEY_NOT_REGISTERED',
                          'UNKNOWN_SIGNING_KEY',
                          'UNKNOWN_ACCOUNT',
                          'CURRENCY_MISMATCH',
                          'SELF_TRANSFER',
                        ].includes(error.message)
                      ? 422
                      : 0;
        if (status) {
          response.status(status).json({ error: error.message });
          return;
        }
        if (error.message === 'SIGNING_DEVICE_SOURCE_MISMATCH') {
          response.status(403).json({ error: error.message });
          return;
        }
      }
      next(error);
    }
  });

  router.post('/api/mesh/flush', async (_request, response, next) => {
    try {
      const bridges = dependencies.meshService.devices
        .listAvailable()
        .filter((device) => device.role === 'BRIDGE');
      const uploads = await Promise.all(
        bridges.map(async (bridge) => {
          const packets = await dependencies.meshService.collectBridgePackets(bridge.deviceId);
          if (packets.length === 0) return undefined;
          const registeredBridge = await DeviceModel.findOne({
            deviceId: bridge.deviceId,
            bridgeEnabled: true,
            status: 'ACTIVE',
          }).exec();
          if (!registeredBridge) throw new Error('SIMULATED_BRIDGE_NOT_REGISTERED');
          const result = await dependencies.bridgeService.submit(
            bridge.deviceId,
            registeredBridge._id.toString(),
            stableUploadId(
              bridge.deviceId,
              packets.map((packet) => packet.packetId),
            ),
            packets.map((packet): BridgePacketUploadItem => ({
              packetId: packet.packetId,
              instructionId: packet.instructionId,
              ciphertextHash: packet.ciphertextHash,
              encryptedEnvelope: packet.encryptedEnvelope,
              envelopeFingerprint: packet.envelopeFingerprint,
            })),
          );
          return result.upload;
        }),
      );
      response.status(200).json({ uploads: uploads.filter((upload) => upload !== undefined) });
    } catch (error) {
      if (error instanceof Error && error.message === 'SIMULATED_BRIDGE_NOT_REGISTERED') {
        response.status(409).json({ error: error.message });
        return;
      }
      next(error);
    }
  });

  router.post('/api/mesh/reset', async (_request, response, next) => {
    try {
      response.status(200).json(await dependencies.meshService.reset());
    } catch (error) {
      next(error);
    }
  });

  return router;
}
