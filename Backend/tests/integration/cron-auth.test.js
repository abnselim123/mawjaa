import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { env } from '../../src/config/env.js';

const cron = vi.hoisted(() => ({ run: vi.fn(), grid: vi.fn(), clear: vi.fn() }));

vi.mock('../../src/modules/alerts/refresh.service.js', () => ({
  runRefreshCycle: cron.run,
}));

vi.mock('../../src/modules/ingestion/gridIngestion.service.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, refreshGridTelemetry: cron.grid };
});

vi.mock('../../src/modules/mapField/mapFieldCache.js', () => ({
  clearRiskFieldCaches: cron.clear,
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

let app;
const originalCronSecret = env.CRON_SECRET;

beforeAll(async () => {
  const { createApp } = await import('../../src/app.js');
  app = createApp();
});

beforeEach(() => {
  env.CRON_SECRET = 'c'.repeat(32);
  cron.run.mockReset();
  cron.run.mockResolvedValue({ beaches: { processed: 1, failed: 0 } });
  cron.grid.mockReset();
  cron.grid.mockResolvedValue({ ok: 12, partial: false });
  cron.clear.mockReset();
  cron.clear.mockResolvedValue(undefined);
});

afterEach(() => {
  env.CRON_SECRET = originalCronSecret;
});

describe('external risk refresh endpoint', () => {
  it('fails closed when no cron secret is configured or a secret is incorrect', async () => {
    env.CRON_SECRET = undefined;
    const disabled = await request(app).post('/api/v1/cron/refresh');
    env.CRON_SECRET = 'c'.repeat(32);
    const invalid = await request(app)
      .post('/api/v1/cron/refresh')
      .set('X-Cron-Secret', 'wrong-secret');

    expect(disabled.status).toBe(503);
    expect(invalid.status).toBe(401);
    expect(cron.run).not.toHaveBeenCalled();
    expect(cron.grid).not.toHaveBeenCalled();
    expect(cron.clear).not.toHaveBeenCalled();
  });

  it('accepts a matching secret and reports refresh failures through the central error handler', async () => {
    const accepted = await request(app)
      .post('/api/v1/cron/refresh')
      .set('X-Cron-Secret', 'c'.repeat(32));
    expect(accepted.status).toBe(202);
    expect(accepted.body).toMatchObject({
      accepted: true,
      result: { beaches: { processed: 1, failed: 0 } },
      gridResult: { ok: 12, partial: false },
    });
    expect(cron.grid).toHaveBeenCalledOnce();
    expect(cron.clear).toHaveBeenCalledOnce();
    expect(cron.clear.mock.invocationCallOrder[0]).toBeGreaterThan(
      cron.grid.mock.invocationCallOrder[0],
    );

    cron.run.mockRejectedValueOnce(new Error('database connection unavailable'));
    const failed = await request(app)
      .post('/api/v1/cron/refresh')
      .set('X-Cron-Secret', 'c'.repeat(32));
    expect(failed.status).toBe(500);
    expect(failed.body.error.message).toBe('An internal server error occurred');
    expect(failed.text).not.toContain('database connection unavailable');
  });
});
