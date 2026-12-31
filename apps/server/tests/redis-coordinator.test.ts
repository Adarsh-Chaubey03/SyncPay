import { RedisCoordinator } from '../src/services/redis-coordinator.js';

describe('RedisCoordinator', () => {
  it('fails open as an unavailable coordination mechanism', async () => {
    const redis = new RedisCoordinator('redis://127.0.0.1:1');
    await expect(redis.acquire('syncpay:test', 'owner')).resolves.toBe('UNAVAILABLE');
    await expect(redis.release('syncpay:test', 'owner')).resolves.toBeUndefined();
    await redis.close();
  });
});
