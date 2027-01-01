import { createApp } from './app.js';
import { loadEnvironment } from './config/env.js';
import mongoose from 'mongoose';
import { initializeDemoData } from './services/demo-initialization-service.js';

const env = loadEnvironment();

async function startServer(): Promise<void> {
  await mongoose.connect(env.MONGODB_URI);
  if (env.NODE_ENV !== 'production') await initializeDemoData();
  const app = createApp();
  app.listen(env.PORT, () => {
    console.log(`SyncPay server listening on port ${env.PORT}`);
  });
}

void startServer().catch((error: unknown) => {
  console.error('SyncPay server startup failed', error);
  process.exitCode = 1;
});
