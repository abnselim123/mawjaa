import { beforeEach, describe, expect, it, vi } from 'vitest';

const { redis, connectRedis } = vi.hoisted(() => ({
  redis: {
    isReady: true,
    get: vi.fn(),
    set: vi.fn(),
    del: vi.fn(),
  },
  connectRedis: vi.fn(),
}));

vi.mock('../../src/services/cache/redisClient.js', () => ({ redis, connectRedis }));

import { del, get, set, wrap } from '../../src/services/cache/cache.js';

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
});
