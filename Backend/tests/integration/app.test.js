import { beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

vi.mock('../../src/db/connection.js', () => ({
  db: {},
  checkDatabase: vi.fn().mockResolvedValue(undefined),
  closeDatabase: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../../src/services/cache/redisClient.js', () => ({
  checkRedis: vi.fn().mockResolvedValue(undefined),
  closeRedis: vi.fn().mockResolvedValue(undefined),
  connectRedis: vi.fn().mockResolvedValue(undefined),
  redis: { isReady: false },
}));

let app;

beforeAll(async () => {
  const module = await import('../../src/app.js');
  app = module.createApp();
});

describe('Mawja API', () => {
  it('returns API metadata at /api/v1', async () => {
    const response = await request(app).get('/api/v1');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ name: 'Mawja API', version: 'v1' });
  });

  it('returns OK health details', async () => {
    const response = await request(app).get('/health');
    expect(response.status).toBe(200);
    expect(response.body.status).toBe('ok');
    expect(response.body.checks).toEqual({ database: 'ok', redis: 'ok' });
  });

  it('returns the consistent JSON 404 shape', async () => {
    const response = await request(app).get('/missing');
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
  });
});
