import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

const cacheState = vi.hoisted(() => ({
  values: new Map(),
  get: vi.fn(),
  set: vi.fn(),
  getMapForecast: vi.fn(),
}));

vi.mock('../../src/services/cache/cache.js', () => ({
  get: cacheState.get,
  set: cacheState.set,
  del: vi.fn(),
}));

vi.mock('../../src/db/connection.js', () => ({
  db: { execute: vi.fn(), getConnection: vi.fn() },
  checkDatabase: vi.fn(),
  closeDatabase: vi.fn(),
}));

vi.mock('../../src/services/cache/redisClient.js', () => ({
  redis: { isReady: false },
  connectRedis: vi.fn(),
  checkRedis: vi.fn(),
  closeRedis: vi.fn(),
}));

vi.mock('../../src/modules/public/public.service.js', () => ({
  publicService: {
    getMapForecast: cacheState.getMapForecast,
    getBeachList: vi.fn(),
    getBeachBySlug: vi.fn(),
    getBeachForecast: vi.fn(),
    getSafestBeaches: vi.fn(),
    getNearbyHelp: vi.fn(),
    getAlertsFeed: vi.fn(),
    getRiskModel: vi.fn(),
    serializeBeach: vi.fn(),
  },
}));

let app;

beforeEach(async () => {
  cacheState.values.clear();
  vi.clearAllMocks();
  cacheState.get.mockImplementation(async (key) => cacheState.values.get(key) ?? null);
  cacheState.set.mockImplementation(async (key, value) => {
    cacheState.values.set(key, value);
    return true;
  });
  cacheState.getMapForecast.mockImplementation(async () => {
    await new Promise((resolve) => setTimeout(resolve, 100));
    return { hour: 0, beaches: [{ beach: { slug: 'agami' }, level: 'orange', score: 60 }] };
  });
  if (!app) {
    const { createApp } = await import('../../src/app.js');
    app = createApp();
  }
});

describe('forecast HTTP cache', () => {
  it('serves repeated map forecasts from cache without recomputing the result', async () => {
    const firstStarted = performance.now();
    const first = await request(app).get('/api/v1/forecast');
    const firstDuration = performance.now() - firstStarted;
    const secondStarted = performance.now();
    const second = await request(app).get('/api/v1/forecast');
    const secondDuration = performance.now() - secondStarted;

    expect(first.status).toBe(200);
    expect(first.headers['x-cache']).toBe('MISS');
    expect(second.status).toBe(200);
    expect(second.headers['x-cache']).toBe('HIT');
    expect(second.body).toEqual(first.body);
    expect(cacheState.getMapForecast).toHaveBeenCalledOnce();
    expect(secondDuration).toBeLessThan(firstDuration);
  });
});
