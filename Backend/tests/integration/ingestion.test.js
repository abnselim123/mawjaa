import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { IngestionService } from '../../src/modules/ingestion/ingestion.service.js';

describe('IngestionService', () => {
  it('populates a snapshot and cache for each beach', async () => {
    const marine = JSON.parse(await readFile('./tests/fixtures/open-meteo-marine.json', 'utf8'));
    const forecast = JSON.parse(
      await readFile('./tests/fixtures/open-meteo-forecast.json', 'utf8'),
    );
    const inserted = [];
    const cached = [];
    const invalidated = [];
    const database = {
      query: async () => [[{ id: 1, slug: 'agami', lat: '31.0936', lng: '29.7681' }]],
      execute: async (sql, params) => {
        inserted.push({ sql, params });
        return [{ insertId: 123 }, []];
      },
    };
    const openMeteo = {
      requestMarine: async () => marine,
      requestForecast: async () => forecast,
    };
    const service = new IngestionService({
      database,
      openMeteo,
      cacheGet: async () => null,
      cacheSet: async (key, value) => {
        cached.push({ key, value });
        return true;
      },
      adviceCacheInvalidator: async (beachId) => invalidated.push(beachId),
    });

    const summary = await service.ingestAll();

    expect(summary.beaches).toEqual({ ok: 1, failed: 0, failedIds: [] });
    expect(inserted).toHaveLength(1);
    expect(cached).toHaveLength(1);
    expect(cached[0].value.snapshotId).toBe(123);
    expect(invalidated).toEqual([1]);
  });

  it('falls back to the last snapshot and marks it stale', async () => {
    const database = {
      execute: async () => [
        [
          {
            id: 21,
            fetched_at: new Date(Date.now() - 20 * 60 * 1000),
            payload: {
              hourly: [{ time: '2026-11-21T10:00:00.000Z', waveHeight: 2.1 }],
            },
          },
        ],
      ],
    };
    const service = new IngestionService({
      database,
      cacheGet: async () => null,
      cacheSet: async () => true,
      adviceCacheInvalidator: async () => true,
    });

    const fallback = await service.getBeachForecast(1);

    expect(fallback.stale).toBe(true);
    expect(fallback.hourly).toHaveLength(1);
    expect(fallback.snapshotAgeSeconds).toBeGreaterThanOrEqual(1200);
  });

  it('counts a completely failed chunk as failed for all beaches', async () => {
    const database = {
      query: async () => [[{ id: 1, slug: 'agami', lat: '31.0936', lng: '29.7681' }]],
      execute: async () => [[], []],
    };
    const openMeteo = {
      requestMarine: async () => {
        throw new Error('marine outage');
      },
      requestForecast: async () => {
        throw new Error('forecast outage');
      },
    };
    const service = new IngestionService({
      database,
      openMeteo,
      cacheGet: async () => null,
      cacheSet: async () => true,
      cacheDelete: async () => true,
      adviceCacheInvalidator: async () => true,
    });

    const summary = await service.ingestAll();

    expect(summary.beaches.ok).toBe(0);
    expect(summary.beaches.failed).toBe(1);
  });

  it('invalidates cached fresh data after a malformed upstream response', async () => {
    const deleted = [];
    const invalidated = [];
    const database = {
      query: async () => [[{ id: 1, slug: 'agami', lat: 31, lng: 29 }]],
      execute: async () => [{ insertId: 1 }, []],
    };
    const service = new IngestionService({
      database,
      openMeteo: {
        requestMarine: async () => ({ malformed: true }),
        requestForecast: async () => ({ hourly: { time: [] } }),
      },
      cacheGet: async () => null,
      cacheSet: async () => true,
      cacheDelete: async (key) => deleted.push(key),
      adviceCacheInvalidator: async (beachId) => invalidated.push(beachId),
    });

    const summary = await service.ingestAll();

    expect(summary.beaches.failed).toBe(1);
    expect(deleted).toEqual(['forecast:beach:1:normalized']);
    expect(invalidated).toEqual([1]);
  });

  it('invalidates cached data and falls back to the last successful snapshot on outage', async () => {
    const deletedKeys = [];
    const invalidatedAdvice = [];
    const cached = {
      'forecast:beach:1:normalized': {
        beachId: 1,
        stale: false,
        hourly: [{ time: '2026-11-21T10:00:00.000Z', waveHeight: 1 }],
      },
    };
    const previousSnapshot = {
      id: 21,
      fetched_at: new Date(Date.now() - 20 * 60 * 1000),
      payload: {
        hourly: [{ time: '2026-11-21T10:00:00.000Z', waveHeight: 2.1 }],
      },
    };
    const database = {
      query: async () => [[{ id: 1, slug: 'agami', lat: '31.0936', lng: '29.7681' }]],
      execute: async (sql) => {
        if (sql.includes('SELECT id, payload')) return [[previousSnapshot], []];
        return [{ affectedRows: 1 }, []];
      },
    };
    const service = new IngestionService({
      database,
      openMeteo: {
        requestMarine: async () => {
          throw new Error('marine outage');
        },
        requestForecast: async () => {
          throw new Error('forecast outage');
        },
      },
      cacheGet: async (key) => cached[key] ?? null,
      cacheSet: async () => true,
      cacheDelete: async (key) => {
        deletedKeys.push(key);
        delete cached[key];
      },
      adviceCacheInvalidator: async (beachId) => invalidatedAdvice.push(beachId),
    });

    await service.ingestAll();
    const fallback = await service.getBeachForecast(1);

    expect(deletedKeys).toEqual(['forecast:beach:1:normalized']);
    expect(invalidatedAdvice).toEqual([1]);
    expect(fallback).toMatchObject({
      snapshotId: 21,
      stale: true,
      hourly: [{ waveHeight: 2.1 }],
    });
  });
});
