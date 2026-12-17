import { env } from '../../config/env.js';
import { redis, connectRedis } from './redisClient.js';

export async function get(key) {
  try {
    await connectRedis();
    if (!redis.isReady) return null;
    const value = await redis.get(key);
    return value === null ? null : JSON.parse(value);
  } catch {
    return null;
  }
}

export async function set(key, value, ttlSeconds = env.CACHE_TTL_SECONDS) {
  try {
    await connectRedis();
    if (!redis.isReady) return false;
    await redis.set(key, JSON.stringify(value), { EX: ttlSeconds });
    return true;
  } catch {
    return false;
  }
}

export async function del(key) {
  try {
    await connectRedis();
    if (!redis.isReady) return false;
    await redis.del(key);
    return true;
  } catch {
    return false;
  }
}

export async function delByPrefix(prefix) {
  if (!prefix) throw new TypeError('Cache key prefix is required');
  await connectRedis();
  if (!redis.isReady) throw new Error('Redis is unavailable while clearing cache keys');

  const keys = [];
  let deleted = 0;
  for await (const key of redis.scanIterator({ MATCH: `${prefix}*`, COUNT: 100 })) {
    keys.push(key);
    if (keys.length === 100) {
      deleted += await redis.del(keys.splice(0));
    }
  }
  if (keys.length > 0) deleted += await redis.del(keys);
  return deleted;
}

export async function wrap(key, ttlSeconds, loader) {
  const cached = await get(key);
  if (cached !== null) return cached;

  const value = await loader();
  await set(key, value, ttlSeconds);
  return value;
}
