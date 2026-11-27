import { get, set } from '../../services/cache/cache.js';
import { redis, connectRedis } from '../../services/cache/redisClient.js';

export function adviceCacheKey({ beachId, snapshotId, userType, lang }) {
  return `ai:advice:${beachId}:${snapshotId ?? 'none'}:${userType}:${lang}`;
}

export function getCachedAdvice(key) {
  return get(key);
}

export function setCachedAdvice(key, value, ttlSeconds = 1800) {
  return set(key, value, ttlSeconds);
}

export async function invalidateAdviceCache(
  beachId,
  { client = redis, connect = connectRedis } = {},
) {
  try {
    await connect();
    if (!client.isReady) return false;
    for await (const key of client.scanIterator({
      MATCH: `ai:advice:${beachId}:*`,
      COUNT: 100,
    })) {
      await client.del(key);
    }
    return true;
  } catch {
    return false;
  }
}
