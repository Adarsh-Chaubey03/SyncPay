import { Redis } from 'ioredis';

export type RedisLockResult = 'ACQUIRED' | 'CONTENDED' | 'UNAVAILABLE';

export class RedisCoordinator {
  private readonly redis: Redis;

  constructor(url: string) {
    this.redis = new Redis(url, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      connectTimeout: 250,
      retryStrategy: () => null,
    });
  }

  async acquire(key: string, owner: string, ttlMilliseconds = 30_000): Promise<RedisLockResult> {
    try {
      if (this.redis.status === 'wait') await this.redis.connect();
      if (this.redis.status !== 'ready') return 'UNAVAILABLE';
      const acquired = await this.redis.set(key, owner, 'PX', ttlMilliseconds, 'NX');
      if (acquired === 'OK') return 'ACQUIRED';
      return acquired === null ? 'CONTENDED' : 'UNAVAILABLE';
    } catch {
      return 'UNAVAILABLE';
    }
  }

  async release(key: string, owner: string): Promise<void> {
    try {
      await this.redis.eval(
        'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end',
        1,
        key,
        owner,
      );
    } catch {
      // Redis is coordination-only and unavailable; MongoDB remains authoritative.
    }
  }

  async close(): Promise<void> {
    this.redis.disconnect();
  }
}
