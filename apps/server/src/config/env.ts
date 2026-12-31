import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  MONGODB_URI: z.string().min(1).default('mongodb://localhost:27017/syncpay'),
  REDIS_URL: z.string().min(1).default('redis://localhost:6379'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('debug'),
  SYNC_PAY_RSA_PRIVATE_KEY_PEM: z.string().optional(),
  SYNC_PAY_RSA_PUBLIC_KEY_PEM: z.string().optional(),
  SYNC_PAY_RSA_KEY_ID: z.string().trim().min(1).default('syncpay-rsa-dev-1'),
  SYNC_PAY_DEV_BRIDGE_TOKEN: z.string().trim().min(16).optional(),
});

export type ServerEnvironment = z.infer<typeof envSchema>;

export function loadEnvironment(input: NodeJS.ProcessEnv = process.env): ServerEnvironment {
  return envSchema.parse(input);
}
