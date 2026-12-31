import { Router, type NextFunction, type Response } from 'express';
import { z } from 'zod';
import { MeshSimulationService } from '../services/mesh-simulation-service.js';

const registerDeviceSchema = z
  .object({
    deviceId: z.string().trim().min(1).max(128),
    role: z.enum(['SENDER', 'RELAY', 'BRIDGE']),
  })
  .strict();

const availabilitySchema = z
  .object({
    availability: z.enum(['AVAILABLE', 'UNAVAILABLE']),
  })
  .strict();

const injectPacketSchema = z
  .object({
    sourceDeviceId: z.string().trim().min(1).max(128),
  })
  .strict();

const MESH_ERROR_STATUS: Record<string, number> = {
  SIMULATED_DEVICE_NOT_FOUND: 404,
  MESH_PACKET_NOT_FOUND: 404,
  PAYMENT_INSTRUCTION_NOT_FOUND: 404,
  SIMULATED_DEVICE_ALREADY_REGISTERED: 409,
  MESH_PACKET_ALREADY_INJECTED: 409,
  MESH_PACKET_NOT_INJECTED: 409,
  MESH_PACKET_NOT_INJECTABLE: 409,
  SIMULATED_DEVICE_UNAVAILABLE: 409,
  PAYMENT_INSTRUCTION_EXPIRED: 422,
  MESH_TTL_EXHAUSTED: 422,
  SIMULATED_DEVICE_NOT_BRIDGE: 422,
  MESH_PACKET_ENVELOPE_UNAVAILABLE: 422,
  MESH_PACKET_ENVELOPE_INVALID: 422,
  MESH_PACKET_FINGERPRINT_INVALID: 422,
  SIMULATED_DEVICE_CANNOT_CONNECT_TO_SELF: 422,
  INVALID_SIMULATED_DEVICE_ID: 400,
  INVALID_SIMULATED_DEVICE_ROLE: 400,
  INVALID_SIMULATED_DEVICE_AVAILABILITY: 400,
};

function handleMeshError(error: unknown, response: Response, next: NextFunction): void {
  if (error instanceof z.ZodError) {
    response.status(400).json({ error: 'Invalid mesh request', issues: error.issues });
    return;
  }
  if (error instanceof Error) {
    const statusCode = MESH_ERROR_STATUS[error.message];
    if (statusCode) {
      response.status(statusCode).json({ error: error.message });
      return;
    }
  }
  if (error instanceof Error && error.message.startsWith('INVALID_MESH_PACKET_TRANSITION:')) {
    response.status(409).json({ error: error.message });
    return;
  }
  next(error);
}

export function createMeshRouter(service: MeshSimulationService) {
  const router = Router();

  router.get('/api/mesh/devices', (_request, response) => {
    response.status(200).json({ devices: service.devices.list() });
  });

  router.post('/api/mesh/devices', (request, response, next) => {
    try {
      const input = registerDeviceSchema.parse(request.body);
      response.status(201).json({ device: service.devices.register(input) });
    } catch (error) {
      handleMeshError(error, response, next);
    }
  });

  router.patch('/api/mesh/devices/:deviceId', (request, response, next) => {
    try {
      const { availability } = availabilitySchema.parse(request.body);
      response.status(200).json({
        device: service.devices.updateAvailability(request.params.deviceId ?? '', availability),
      });
    } catch (error) {
      handleMeshError(error, response, next);
    }
  });

  router.put('/api/mesh/devices/:deviceId/peers/:peerId', (request, response, next) => {
    try {
      response.status(200).json({
        connection: service.devices.connect(
          request.params.deviceId ?? '',
          request.params.peerId ?? '',
        ),
      });
    } catch (error) {
      handleMeshError(error, response, next);
    }
  });

  router.delete('/api/mesh/devices/:deviceId/peers/:peerId', (request, response, next) => {
    try {
      service.devices.disconnect(request.params.deviceId ?? '', request.params.peerId ?? '');
      response.status(204).send();
    } catch (error) {
      handleMeshError(error, response, next);
    }
  });

  router.post('/api/mesh/packets/:packetId/inject', async (request, response, next) => {
    try {
      const { sourceDeviceId } = injectPacketSchema.parse(request.body);
      const packet = await service.injectPacket(request.params.packetId ?? '', sourceDeviceId);
      response.status(202).json({ packet });
    } catch (error) {
      handleMeshError(error, response, next);
    }
  });

  router.post('/api/mesh/gossip-rounds', async (_request, response, next) => {
    try {
      response.status(200).json(await service.runGossipRound());
    } catch (error) {
      next(error);
    }
  });

  router.get('/api/mesh/state', async (_request, response, next) => {
    try {
      response.status(200).json(await service.getState());
    } catch (error) {
      next(error);
    }
  });

  router.post('/api/mesh/bridges/:deviceId/collect', async (request, response, next) => {
    try {
      const packets = await service.collectBridgePackets(request.params.deviceId ?? '');
      response.status(200).json({ packets });
    } catch (error) {
      handleMeshError(error, response, next);
    }
  });

  return router;
}
