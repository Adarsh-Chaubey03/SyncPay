import { createHash } from 'node:crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import type { ServerEnvironment } from '../config/env.js';
import { createBridgeAuth } from '../middleware/bridge-auth.js';
import { DeviceModel } from '../models/device.model.js';
import { BridgeIngestionService } from '../services/bridge-ingestion-service.js';

const envelopeSchema = z.object({
  envelopeVersion: z.literal(1),
  asymAlgorithm: z.literal('RSA-OAEP-256'),
  symAlgorithm: z.literal('AES-256-GCM'),
  rsaKeyId: z.string().min(1).max(128),
  encryptedAesKeyBase64: z.string().min(1),
  ivBase64: z.string().min(1),
  ciphertextBase64: z.string().min(1).max(87_400),
  authTagBase64: z.string().min(1),
  canonicalizationVersion: z.literal(1),
});

const uploadSchema = z
  .object({
    uploadId: z.string().trim().min(1).max(128).optional(),
    packets: z
      .array(
        z.object({
          packetId: z.string().trim().min(1).max(128),
          instructionId: z.string().trim().min(1).max(128),
          ciphertextHash: z.string().regex(/^[a-fA-F0-9]{64}$/),
          encryptedEnvelope: envelopeSchema,
          envelopeFingerprint: z.object({
            algorithm: z.literal('SHA-256'),
            value: z.string().regex(/^[a-fA-F0-9]{64}$/),
          }),
        }),
      )
      .min(1)
      .max(100),
  })
  .strict();

function statusForError(error: unknown): number {
  if (!(error instanceof Error)) return 500;
  if (error.message === 'MESH_PACKET_NOT_FOUND') return 404;
  if (error.message === 'UPLOAD_ID_CONFLICT') return 409;
  if (
    [
      'PAYMENT_INSTRUCTION_REFERENCE_INVALID',
      'MESH_PACKET_FINGERPRINT_INVALID',
      'MESH_PACKET_EXPIRED',
    ].includes(error.message)
  ) {
    return 422;
  }
  return 400;
}

function stableUploadId(bridgeDeviceId: string, packetIds: string[]): string {
  const digest = createHash('sha256')
    .update([bridgeDeviceId, ...packetIds.slice().sort()].join(':'))
    .digest('hex');
  return `upload-${digest}`;
}

export function createBridgeRouter(env: ServerEnvironment, service: BridgeIngestionService) {
  const router = Router();
  const auth = createBridgeAuth(env);

  const ingest = async (request: Request, response: Response, next: NextFunction) => {
    try {
      const parsed = uploadSchema.parse(request.body);
      const bridgeDeviceId = request.header('x-syncpay-bridge-device-id')?.trim() ?? '';
      const device = await DeviceModel.findOne({
        deviceId: bridgeDeviceId,
        bridgeEnabled: true,
        status: 'ACTIVE',
      }).exec();
      if (!device) {
        response.status(403).json({ error: 'BRIDGE_UNAUTHORIZED' });
        return;
      }

      const uploadId =
        parsed.uploadId ??
        stableUploadId(
          bridgeDeviceId,
          parsed.packets.map((packet) => packet.packetId),
        );
      const result = await service.submit(
        bridgeDeviceId,
        device._id.toString(),
        uploadId,
        parsed.packets,
      );
      response.status(result.duplicateUpload ? 200 : 202).json({
        ok: true,
        data: result.upload,
        meta: { requestId: uploadId },
      });
    } catch (error) {
      if (error instanceof z.ZodError) {
        response.status(400).json({
          ok: false,
          error: {
            code: 'INVALID_BRIDGE_UPLOAD',
            message: 'Invalid bridge upload',
            issues: error.issues,
          },
          meta: { requestId: 'invalid-request' },
        });
        return;
      }
      if (error instanceof Error && statusForError(error) !== 500) {
        const status = statusForError(error);
        response.status(status).json({
          ok: false,
          error: { code: error.message, message: error.message },
          meta: { requestId: 'bridge-upload' },
        });
        return;
      }
      next(error);
    }
  };

  router.post('/api/bridge/ingest', auth, ingest);
  router.post('/api/bridge/uploads', auth, ingest);

  router.get(
    '/api/bridge/uploads/:uploadId',
    auth,
    async (request: Request, response: Response, next: NextFunction) => {
      try {
        const bridgeDeviceId = request.header('x-syncpay-bridge-device-id')?.trim() ?? '';
        const uploadId = typeof request.params.uploadId === 'string' ? request.params.uploadId : '';
        const upload = await service.getUpload(uploadId);
        if (!upload) {
          response.status(404).json({
            ok: false,
            error: { code: 'BRIDGE_UPLOAD_NOT_FOUND', message: 'Bridge upload not found' },
            meta: { requestId: uploadId },
          });
          return;
        }
        if (upload.bridgeDeviceId !== bridgeDeviceId) {
          response.status(403).json({
            ok: false,
            error: { code: 'BRIDGE_UPLOAD_FORBIDDEN', message: 'Bridge upload is not accessible' },
            meta: { requestId: upload.uploadId },
          });
          return;
        }
        response.status(200).json({
          ok: true,
          data: upload,
          meta: { requestId: upload.uploadId },
        });
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
