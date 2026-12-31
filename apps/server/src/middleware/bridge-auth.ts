import type { NextFunction, Request, Response } from 'express';
import { DeviceModel } from '../models/device.model.js';
import type { ServerEnvironment } from '../config/env.js';

export type AuthenticatedBridgeRequest = Request & {
  bridgeDeviceId: string;
};

export function createBridgeAuth(env: ServerEnvironment) {
  return async (request: Request, response: Response, next: NextFunction): Promise<void> => {
    if (env.NODE_ENV === 'production') {
      response.status(404).json({ error: 'Not found' });
      return;
    }
    const authorization = request.header('authorization');
    const bridgeDeviceId = request.header('x-syncpay-bridge-device-id')?.trim();
    if (!authorization?.startsWith('Bearer ') || !bridgeDeviceId) {
      response.status(401).json({ error: 'BRIDGE_AUTHENTICATION_REQUIRED' });
      return;
    }
    const token = authorization.slice('Bearer '.length);
    if (token !== (env.SYNC_PAY_DEV_BRIDGE_TOKEN ?? 'syncpay-dev-bridge-token')) {
      response.status(401).json({ error: 'INVALID_BRIDGE_CREDENTIALS' });
      return;
    }
    try {
      const device = await DeviceModel.findOne({
        deviceId: bridgeDeviceId,
        bridgeEnabled: true,
        status: 'ACTIVE',
      }).exec();
      if (!device) {
        response.status(403).json({ error: 'BRIDGE_UNAUTHORIZED' });
        return;
      }
      (request as AuthenticatedBridgeRequest).bridgeDeviceId = bridgeDeviceId;
      next();
    } catch {
      response.status(503).json({ error: 'BRIDGE_AUTHORIZATION_UNAVAILABLE' });
    }
  };
}
