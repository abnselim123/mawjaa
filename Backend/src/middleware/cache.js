import { createHash } from 'node:crypto';
import { get, set } from '../services/cache/cache.js';
import { env } from '../config/env.js';

function sendCached(req, res, body, ttlSeconds) {
  const etag = `"${createHash('sha256').update(JSON.stringify(body)).digest('hex')}"`;
  res.set('Cache-Control', `public, max-age=${ttlSeconds}, stale-while-revalidate=60`);
  res.set('ETag', etag);
  if (req.get('if-none-match') === etag) return res.status(304).end();
  return res.json(body);
}

export function cache(ttlSeconds = env.CACHE_TTL_SECONDS) {
  return async (req, res, next) => {
    if (req.method !== 'GET') return next();

    const key = `http:${req.originalUrl}:lang:${req.language || 'en'}`;
    const value = await get(key);
    if (value !== null) {
      res.set('X-Cache', 'HIT');
      return sendCached(req, res, value, ttlSeconds);
    }

    res.set('X-Cache', 'MISS');
    const originalJson = res.json.bind(res);
    res.json = (body) => {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        void set(key, body, ttlSeconds);
        const etag = `"${createHash('sha256').update(JSON.stringify(body)).digest('hex')}"`;
        res.set('Cache-Control', `public, max-age=${ttlSeconds}, stale-while-revalidate=60`);
        res.set('ETag', etag);
        if (req.get('if-none-match') === etag) return res.status(304).end();
      }
      return originalJson(body);
    };
    return next();
  };
}
