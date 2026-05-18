import Redis from 'ioredis';
import { env } from '../config/env.js';

export const redis = new Redis(env.REDIS_URL, {
  lazyConnect: true,
  maxRetriesPerRequest: 3,
  enableReadyCheck: true,
});

export async function pingRedis(): Promise<boolean> {
  try {
    if (redis.status === 'wait' || redis.status === 'end' || redis.status === 'close') {
      await redis.connect();
    }
    const reply = await redis.ping();
    return reply === 'PONG';
  } catch {
    return false;
  }
}

export async function closeRedis(): Promise<void> {
  if (redis.status !== 'end') {
    redis.disconnect();
  }
}
