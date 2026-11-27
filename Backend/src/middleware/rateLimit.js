import { env } from '../config/env.js';
import { redis, connectRedis } from '../services/cache/redisClient.js';
import { logger } from '../utils/logger.js';

export function createRateLimit({
  max = env.RATE_LIMIT_MAX,
  windowMs = env.RATE_LIMIT_WINDOW_MS,
  prefix = 'rate-limit',
  localFallback = true,
} = {}) {
  const localCounters = new Map();
  let localFallbackWarned = false;

  function reject(res) {
    res.set('Retry-After', Math.ceil(windowMs / 1000).toString());
    return res.status(429).json({
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many requests',
      },
    });
  }

  function consumeLocal(key) {
    const now = Date.now();
    for (const [counterKey, counter] of localCounters) {
      if (counter.expiresAt <= now) localCounters.delete(counterKey);
    }
    let counter = localCounters.get(key);
    if (!counter) {
      if (localCounters.size >= 10000) {
        const oldestKey = localCounters.keys().next().value;
        if (oldestKey) localCounters.delete(oldestKey);
      }
      counter = { count: 0, expiresAt: now + windowMs };
      localCounters.set(key, counter);
    }
    counter.count += 1;
    return counter.count;
  }

  function applyLocalFallback(key) {
    if (!localFallbackWarned) {
      localFallbackWarned = true;
      logger.warn(
        { prefix },
        'Rate limiting is using process-local counters because Redis is unavailable',
      );
    }
    return consumeLocal(key);
  }

  return function rateLimitMiddleware(req, res, next) {
    if (env.NODE_ENV === 'test') return next();
    const key = `${prefix}:${req.ip}:${req.method}:${req.path}`;
    void (async () => {
      await connectRedis();
      if (!redis.isReady) {
        if (!localFallback) return next();
        return applyLocalFallback(key) > max ? reject(res) : next();
      }

      const count = await redis.incr(key);
      if (count === 1) await redis.pExpire(key, windowMs);

      if (count > max) return reject(res);
      return next();
    })().catch((error) => {
      if (!localFallback) return next(error);
      return applyLocalFallback(key) > max ? reject(res) : next();
    });
  };
}

export const rateLimit = createRateLimit();
