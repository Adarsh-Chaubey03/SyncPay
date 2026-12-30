import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { errorHandler } from './middleware/error-handler.js';
import { healthRouter } from './routes/health.js';
import { loadEnvironment } from './config/env.js';
import { loadRsaKeyManager } from './crypto/rsa-key-manager.js';
import { createCryptoRouter } from './routes/crypto.js';

export function createApp() {
  const app = express();
  const rsaKeys = loadRsaKeyManager(loadEnvironment());

  app.disable('x-powered-by');
  app.use(helmet());
  app.use(cors());
  app.use(express.json({ limit: '1mb' }));
  app.use(healthRouter);
  app.use(createCryptoRouter(rsaKeys));
  app.use(errorHandler);

  return app;
}
