import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

const { redis, connectRedis } = vi.hoisted(() => ({
  redis: {
    isReady: true,
    get: vi.fn(),
    set: vi.fn(),
    del: vi.fn(),
    scanIterator: vi.fn(),
  },
  connectRedis: vi.fn(),
}));

vi.mock('../../src/services/cache/redisClient.js', () => ({ redis, connectRedis }));

import { del, delByPrefix, get, set, wrap } from '../../src/services/cache/cache.js';
import { clearRiskFieldCaches } from '../../src/modules/mapField/mapFieldCache.js';
import { cache } from '../../src/middleware/cache.js';

describe('Redis cache helpers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    redis.isReady = true;
    connectRedis.mockResolvedValue(undefined);
  });

  it('round-trips JSON values with the requested TTL', async () => {
    redis.get.mockResolvedValueOnce('{"level":"orange"}');
    redis.set.mockResolvedValueOnce('OK');
    redis.del.mockResolvedValueOnce(1);

    await expect(get('forecast:1')).resolves.toEqual({ level: 'orange' });
    await expect(set('forecast:1', { level: 'orange' }, 900)).resolves.toBe(true);
    await expect(del('forecast:1')).resolves.toBe(true);
    expect(redis.set).toHaveBeenCalledWith('forecast:1', '{"level":"orange"}', { EX: 900 });
  });

  it('degrades to cache misses when Redis is down or contains malformed JSON', async () => {
    redis.isReady = false;
    await expect(get('down')).resolves.toBeNull();
    await expect(set('down', { ok: true }, 30)).resolves.toBe(false);
    await expect(del('down')).resolves.toBe(false);

    redis.isReady = true;
    redis.get.mockResolvedValueOnce('{not-json');
    await expect(get('malformed')).resolves.toBeNull();
    connectRedis.mockRejectedValueOnce(new Error('Redis unavailable'));
    await expect(get('connection-error')).resolves.toBeNull();
  });

  it('loads once on a miss, caches best-effort, and returns loaded data on cache failure', async () => {
    const loader = vi.fn().mockResolvedValueOnce({ score: 42 });
    redis.get.mockResolvedValueOnce(null).mockResolvedValueOnce('{"score":42}');
    redis.set.mockRejectedValueOnce(new Error('Redis unavailable'));

    await expect(wrap('risk:1', 60, loader)).resolves.toEqual({ score: 42 });
    await expect(wrap('risk:1', 60, loader)).resolves.toEqual({ score: 42 });
    expect(loader).toHaveBeenCalledOnce();
  });

  it('deletes only keys matching a cache prefix', async () => {
    redis.scanIterator.mockImplementation(() =>
      (async function* () {
        yield 'map:risk-field:v2:hour0';
        yield 'map:risk-field:v2:hour1';
      })(),
    );
    redis.del.mockResolvedValue(2);

    await expect(delByPrefix('map:risk-field:v2:')).resolves.toBe(2);
    expect(redis.scanIterator).toHaveBeenCalledWith({
      MATCH: 'map:risk-field:v2:*',
      COUNT: 100,
    });
    expect(redis.del).toHaveBeenCalledWith([
      'map:risk-field:v2:hour0',
      'map:risk-field:v2:hour1',
    ]);
  });

  it('clears field tile, URL, and metadata cache namespaces', async () => {
    redis.scanIterator.mockImplementation(() => (async function* () {})());
    await clearRiskFieldCaches();

    expect(redis.scanIterator.mock.calls.map(([options]) => options.MATCH)).toEqual([
      'map:risk-field:v2:*',
      'http:/api/v1/map/risk-field?*',
      'http:/api/v1/map/risk-field:lang:*',
      'http:/api/v1/map/risk-field/meta*',
    ]);
  });

  it('uses a short non-stale-while-revalidate cache policy for stale data', async () => {
    redis.get.mockResolvedValue(null);
    redis.set.mockResolvedValue('OK');
    const agedDataTime = new Date(Date.now() - 91 * 60 * 1000).toISOString();
    const app = express();
    app.get('/stale', cache(900, { staleTtlSeconds: 60 }), (_req, res) =>
      res.json({ stale: true }),
    );
    app.get('/fresh', cache(900, { staleTtlSeconds: 60 }), (_req, res) =>
      res.json({ stale: false }),
    );
    app.get(
      '/aged',
      cache(900, { staleTtlSeconds: 60, staleAfterMinutes: 90 }),
      (_req, res) => res.json({ stale: false, dataTime: agedDataTime }),
    );

    const stale = await request(app).get('/stale');
    const fresh = await request(app).get('/fresh');
    const aged = await request(app).get('/aged');

    expect(stale.headers['cache-control']).toBe('public, max-age=60');
    expect(fresh.headers['cache-control']).toBe(
      'public, max-age=900, stale-while-revalidate=60',
    );
    expect(aged.body.stale).toBe(true);
    expect(aged.headers['cache-control']).toBe('public, max-age=60');
    await vi.waitFor(() =>
      expect(redis.set).toHaveBeenCalledWith(
        'http:/stale:lang:en',
        JSON.stringify({ stale: true }),
        { EX: 60 },
      ),
    );
  });
});
