import { Router } from 'express';
import { SHARED_PACKAGE } from '@syncpay/shared';

export const healthRouter = Router();

healthRouter.get('/health', (_request, response) => {
  response.status(200).json({
    status: 'ok',
    service: 'syncpay-server',
    sharedPackage: SHARED_PACKAGE.version,
  });
});
