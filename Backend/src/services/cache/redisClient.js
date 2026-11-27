import { createClient } from 'redis';
import { env } from '../../config/env.js';
import { logger } from '../../utils/logger.js';

export const redis = createClient({
  url: env.REDIS_URL,
  socket: {
    reconnectStrategy: (retries) => (retries > 10 ? false : Math.min(retries * 100, 2000)),
  },
});

redis.on('error', (error) => {
  logger.warn({ err: error.message }, 'Redis unavailable');
});

let connectionPromise;

export async function connectRedis() {
  if (redis.isOpen) return;
  if (!connectionPromise) {
    connectionPromise = redis.connect().catch((error) => {
      connectionPromise = undefined;
      logger.warn({ err: error.message }, 'Redis connection failed');
    });
  }
  await connectionPromise;
}

export async function checkRedis() {
  await connectRedis();
  if (!redis.isReady) throw new Error('Redis is unavailable');
  await redis.ping();
}

export async function closeRedis() {
  if (redis.isOpen) await redis.quit();
}
