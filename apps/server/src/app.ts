import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { errorHandler } from './middleware/error-handler.js';
import { healthRouter } from './routes/health.js';
import { loadEnvironment } from './config/env.js';
import { loadRsaKeyManager } from './crypto/rsa-key-manager.js';
import { createCryptoRouter } from './routes/crypto.js';
import { createMeshRouter } from './routes/mesh.js';
import { MeshSimulationService } from './services/mesh-simulation-service.js';

export function createApp(
  input: NodeJS.ProcessEnv = process.env,
  meshSimulation = new MeshSimulationService(),
) {
  const app = express();
  const env = loadEnvironment(input);
  const rsaKeys = loadRsaKeyManager(env);

  app.disable('x-powered-by');
  app.use(helmet());
  app.use(cors());
  app.use(express.json({ limit: '1mb' }));
  app.use(healthRouter);
  app.use(createCryptoRouter(rsaKeys, env));
  if (env.NODE_ENV !== 'production') {
    app.use(createMeshRouter(meshSimulation));
  }
  app.use(errorHandler);

  return app;
}
