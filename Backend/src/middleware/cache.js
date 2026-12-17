import { createHash } from 'node:crypto';
import { get, set } from '../services/cache/cache.js';
import { env } from '../config/env.js';

function cachePolicy(body, ttlSeconds, options) {
  const { staleTtlSeconds, staleAfterMinutes, timestampField = 'dataTime' } = options;
  const timestampMs = staleAfterMinutes === undefined
    ? Number.NaN
    : Date.parse(body?.[timestampField] ?? '');
  const ageMs = Number.isFinite(timestampMs) ? Math.max(0, Date.now() - timestampMs) : null;
  const expiredByAge =
    staleAfterMinutes !== undefined &&
    (ageMs === null || ageMs > staleAfterMinutes * 60 * 1000);
  const stale = staleTtlSeconds !== undefined && (body?.stale === true || expiredByAge);
  const maxAge = stale ? staleTtlSeconds : ttlSeconds;
  const cacheTtl =
    stale || ageMs === null || staleAfterMinutes === undefined
      ? maxAge
      : Math.min(
          maxAge,
          Math.max(1, Math.ceil((staleAfterMinutes * 60 * 1000 - ageMs) / 1000)),
        );
  const responseBody =
    expiredByAge && body?.stale !== true && body && typeof body === 'object'
      ? { ...body, stale: true }
      : body;
  return {
    maxAge,
    cacheTtl,
    body: responseBody,
    header: stale
      ? `public, max-age=${maxAge}`
      : `public, max-age=${maxAge}, stale-while-revalidate=60`,
  };
}

function sendCached(req, res, body, ttlSeconds, options) {
  const policy = cachePolicy(body, ttlSeconds, options);
  if (policy.body !== body) void set(
    `http:${req.originalUrl}:lang:${req.language || 'en'}`,
    policy.body,
    policy.cacheTtl,
  );
  const etag = `"${createHash('sha256').update(JSON.stringify(policy.body)).digest('hex')}"`;
  res.set('Cache-Control', policy.header);
  res.set('ETag', etag);
  if (req.get('if-none-match') === etag) return res.status(304).end();
  return res.json(policy.body);
}

export function cache(ttlSeconds = env.CACHE_TTL_SECONDS, options = {}) {
  return async (req, res, next) => {
    if (req.method !== 'GET') return next();

    const key = `http:${req.originalUrl}:lang:${req.language || 'en'}`;
    const value = await get(key);
    if (value !== null) {
      res.set('X-Cache', 'HIT');
      return sendCached(req, res, value, ttlSeconds, options);
    }

    res.set('X-Cache', 'MISS');
    const originalJson = res.json.bind(res);
    res.json = (body) => {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        const policy = cachePolicy(body, ttlSeconds, options);
        void set(key, policy.body, policy.cacheTtl);
        const etag = `"${createHash('sha256').update(JSON.stringify(policy.body)).digest('hex')}"`;
        res.set('Cache-Control', policy.header);
        res.set('ETag', etag);
        if (req.get('if-none-match') === etag) return res.status(304).end();
        return originalJson(policy.body);
      }
      return originalJson(body);
    };
    return next();
  };
}
