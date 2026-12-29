import { createApp } from './app.js';
import { loadEnvironment } from './config/env.js';

const env = loadEnvironment();
const app = createApp();

app.listen(env.PORT, () => {
  console.log(`SyncPay server listening on port ${env.PORT}`);
});
