import type { Redis } from 'ioredis';
import { redis as defaultRedis } from './redis';

export interface CacheClient {
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T, ttlSeconds: number): Promise<void>;
  del(key: string): Promise<void>;
  cached<T>(key: string, ttlSeconds: number, fetcher: () => Promise<T>): Promise<T>;
}

const KEY_PREFIX = 'vestalyze:';

async function ensureConnected(client: Redis): Promise<void> {
  if (client.status === 'wait' || client.status === 'end' || client.status === 'close') {
    await client.connect();
  }
}

export function createCache(client: Redis = defaultRedis): CacheClient {
  return {
    async get<T>(key: string): Promise<T | null> {
      await ensureConnected(client);
      const raw = await client.get(KEY_PREFIX + key);
      if (raw === null) return null;
      try {
        return JSON.parse(raw) as T;
      } catch {
        return null;
      }
    },

    async set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
      await ensureConnected(client);
      await client.set(KEY_PREFIX + key, JSON.stringify(value), 'EX', ttlSeconds);
    },

    async del(key: string): Promise<void> {
      await ensureConnected(client);
      await client.del(KEY_PREFIX + key);
    },

    async cached<T>(key: string, ttlSeconds: number, fetcher: () => Promise<T>): Promise<T> {
      const hit = await this.get<T>(key);
      if (hit !== null) return hit;
      const fresh = await fetcher();
      await this.set(key, fresh, ttlSeconds);
      return fresh;
    },
  };
}

export const cache = createCache();
