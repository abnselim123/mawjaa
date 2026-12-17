import { describe, expect, it, vi } from 'vitest';
import { validateEnv } from '../../src/config/env.js';
import {
  getGridSnapshotFreshness,
  GridIngestionService,
} from '../../src/modules/ingestion/gridIngestion.service.js';

describe('grid snapshot freshness', () => {
  it('uses a configurable 90-minute default age threshold and requires usable cells', () => {
    expect(validateEnv({}).GRID_STALE_THRESHOLD_MINUTES).toBe(90);

    const fetchedAt = '2026-12-14T00:00:00.000Z';
    const telemetryByFetchId = { cell: [{ time: fetchedAt }] };
    expect(
      getGridSnapshotFreshness({
        fetchedAt,
        telemetryByFetchId,
        now: new Date('2026-12-14T01:30:00.000Z'),
        staleThresholdMinutes: 90,
      }).stale,
    ).toBe(false);
    expect(
      getGridSnapshotFreshness({
        fetchedAt,
        telemetryByFetchId,
        now: new Date('2026-12-14T01:30:00.001Z'),
        staleThresholdMinutes: 90,
      }).stale,
    ).toBe(true);
    expect(
      getGridSnapshotFreshness({
        fetchedAt,
        telemetryByFetchId: {},
        now: new Date(fetchedAt),
        staleThresholdMinutes: 90,
      }).stale,
    ).toBe(true);
  });

  it('keeps a partial grid fresh and reports failed chunks while omitting only their cells', async () => {
    const fetchPoints = Array.from({ length: 51 }, (_, index) => ({
      id: `cell-${index}`,
      lat: 31 + index / 1000,
      lng: 30 + index / 1000,
      minRingKm: 1,
    }));
    const makeLocations = (points) =>
      points.map(() => ({
        hourly: {
          time: ['2026-12-14T03:00'],
          wave_height: [0.5],
          wind_speed_10m: [10],
        },
      }));
    const failedChunk = (chunk) => chunk[0].id === 'cell-50';
    const openMeteo = {
      requestMarine: vi.fn((chunk) =>
        failedChunk(chunk)
          ? Promise.reject(new Error('marine request failed'))
          : Promise.resolve(makeLocations(chunk)),
      ),
      requestForecast: vi.fn((chunk) =>
        failedChunk(chunk)
          ? Promise.reject(new Error('forecast request failed'))
          : Promise.resolve(makeLocations(chunk)),
      ),
    };
    const store = new Map();
    const fetchedAt = new Date('2026-12-14T01:00:00.000Z');
    const service = new GridIngestionService({
      openMeteo,
      cacheGet: async (key) => store.get(key) ?? null,
      cacheSet: async (key, value) => store.set(key, value),
      gridLoader: async () => ({ fetchPoints }),
      configLoader: async () => ({ dailyBudgetLimit: 8000, cacheTtlSeconds: 3600 }),
      now: () => fetchedAt,
      staleThresholdMinutes: 90,
      log: { warn: vi.fn() },
    });

    const result = await service.refreshGrid();
    const cached = await service.getCachedTelemetry();

    expect(result).toMatchObject({ partial: true, failed_chunks: 1 });
    expect(cached).toMatchObject({ stale: false, partial: true, failed_chunks: 1 });
    expect(Object.keys(cached.telemetryByFetchId)).toHaveLength(50);
    expect(cached.telemetryByFetchId).not.toHaveProperty('cell-50');
  });
});
