import { Router } from 'express';
import mongoose from 'mongoose';
import { SHARED_PACKAGE } from '@syncpay/shared';

export const healthRouter = Router();

healthRouter.get('/health', (_request, response) => {
  response.status(200).json({
    status: 'ok',
    service: 'syncpay-server',
    sharedPackage: SHARED_PACKAGE.version,
  });
});

healthRouter.get('/health/live', (_request, response) => {
  response.status(200).json({ status: 'ok' });
});

healthRouter.get('/health/ready', (_request, response) => {
  const ready = mongoose.connection.readyState === 1;
  response.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'not-ready' });
});
