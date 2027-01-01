import { Router } from 'express';
import type {
  EncryptedEnvelope,
  EnvelopeFingerprint,
} from '@syncpay/shared';
import { ClientSyncService } from '../services/client-sync-service.js';
import type { RsaKeyManager } from '../crypto/rsa-key-manager.js';
import type { MeshSimulationService } from '../services/mesh-simulation-service.js';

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

type SyncPacketsRequestBody = {
  packets: PacketSyncRequest[];
};

/**
 * Simple device authentication middleware
 * In development, we accept X-SyncPay-Device-Id header
 * In production, this would be replaced with proper authentication
 */
function deviceAuthMiddleware(
  req: any,
  res: any,
  next: any,
): void {
  const deviceId = req.headers['x-syncpay-device-id'];

  if (!deviceId || typeof deviceId !== 'string') {
    res.status(401).json({ error: 'DEVICE_ID_REQUIRED' });
    return;
  }

  // Store device ID in request for downstream use
  req.deviceId = deviceId.trim();
  next();
}

export function createClientSyncRoutes(dependencies: {
  rsaKeys: RsaKeyManager;
  meshService: MeshSimulationService;
}): Router {
  const router = Router();
  const syncService = new ClientSyncService(dependencies);

  /**
   * POST /api/sync/packets
   * Accept encrypted packets from client devices
   */
  router.post('/packets', deviceAuthMiddleware, async (req, res, next) => {
    try {
      const body = req.body as SyncPacketsRequestBody;

      // Validate request
      if (!body || !Array.isArray(body.packets)) {
        res.status(400).json({ error: 'INVALID_REQUEST_BODY' });
        return;
      }

      if (body.packets.length === 0) {
        res.status(400).json({ error: 'NO_PACKETS_PROVIDED' });
        return;
      }

      if (body.packets.length > 100) {
        res.status(400).json({ error: 'TOO_MANY_PACKETS' });
        return;
      }

      // Validate each packet structure
      for (const packet of body.packets) {
        if (
          !packet.packetId ||
          !packet.instructionId ||
          !packet.ciphertextHash ||
          !packet.encryptedEnvelope ||
          !packet.envelopeFingerprint ||
          packet.hopCount === undefined ||
          packet.ttlRemaining === undefined ||
          !packet.expiresAt
        ) {
          res.status(400).json({ error: 'INVALID_PACKET_STRUCTURE' });
          return;
        }
      }

      const deviceId = (req as any).deviceId as string;
      const result = await syncService.acceptPackets(deviceId, body.packets);

      res.status(200).json(result);
    } catch (error) {
      if (error instanceof Error && error.message === 'DEVICE_NOT_REGISTERED') {
        res.status(403).json({ error: 'DEVICE_NOT_REGISTERED' });
        return;
      }
      next(error);
    }
  });

  return router;
}
