import { describe, expect, it, vi } from 'vitest';
import { OpenMeteoClient } from '../../src/modules/ingestion/openMeteoClient.js';
import { EGYPT_OFFSHORE_POINTS, getSeaGridForecast } from '../../src/modules/ingestion/seaGrid.js';

describe('Sea-grid offshore forecast', () => {
  it('passes cell_selection=sea on marine requests only', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ hourly: { time: [] } }),
    });

    const client = new OpenMeteoClient({ fetchImpl });
    await client.requestMarine([{ lat: 31.24, lng: 33.78 }]);
    await client.requestForecast([{ lat: 31.24, lng: 33.78 }]);

    expect(fetchImpl.mock.calls[0][0]).toContain('cell_selection=sea');
    expect(fetchImpl.mock.calls[1][0]).not.toContain('cell_selection=sea');
  });

  it('covers all four Egyptian sea basins within a single 50-point batch', () => {
    expect(EGYPT_OFFSHORE_POINTS.length).toBeLessThanOrEqual(50);
    const basins = new Set(EGYPT_OFFSHORE_POINTS.map((p) => p.sea));
    expect(basins).toEqual(new Set(['mediterranean', 'gulf_suez', 'gulf_aqaba', 'red_sea']));
  });

  it('validates returned coordinates, skips land/empty cells, and caches results', async () => {
    const store = new Map();
    const cacheGet = vi.fn(async (key) => store.get(key) ?? null);
    const cacheSet = vi.fn(async (key, val) => {
      store.set(key, val);
    });

    const marineResponse = EGYPT_OFFSHORE_POINTS.map((pt, idx) => ({
      latitude: pt.lat + 0.01,
      longitude: pt.lng + 0.01,
      hourly: {
        time: ['2026-12-08T00:00'],
        wave_height: [idx === 0 ? null : 1.1],
        wave_period: [idx === 0 ? null : 7],
        wave_direction: [pt.facingDirectionDeg],
        swell_wave_height: [idx === 0 ? null : 0.4],
        swell_wave_period: [idx === 0 ? null : 8],
        swell_wave_direction: [pt.facingDirectionDeg],
        ocean_current_velocity: [idx === 0 ? null : 0.25],
        ocean_current_direction: [pt.facingDirectionDeg],
        sea_surface_temperature: [idx === 0 ? null : 23],
      },
    }));

    const forecastResponse = EGYPT_OFFSHORE_POINTS.map(() => ({
      hourly: {
        time: ['2026-12-08T00:00'],
        wind_speed_10m: [18],
        wind_gusts_10m: [25],
        wind_direction_10m: [0],
        precipitation: [0],
        weather_code: [0],
        visibility: [20000],
        uv_index: [3],
        temperature_2m: [24],
      },
    }));

    const openMeteo = {
      requestMarine: vi.fn().mockResolvedValue(marineResponse),
      requestForecast: vi.fn().mockResolvedValue(forecastResponse),
    };

    const first = await getSeaGridForecast({
      hour: 0,
      openMeteo,
      cacheGet,
      cacheSet,
      now: () => new Date('2026-12-07T22:00:00Z'),
    });

    expect(first.cached).toBe(false);
    expect(first.cellSelection).toBe('sea');
    expect(first.points.length).toBe(EGYPT_OFFSHORE_POINTS.length - 1);
    expect(first.points[0].gridLocation.lat).toBeCloseTo(EGYPT_OFFSHORE_POINTS[1].lat + 0.01, 4);
    expect(typeof first.points[0].score).toBe('number');
    expect(openMeteo.requestMarine).toHaveBeenCalledTimes(1);

    const second = await getSeaGridForecast({
      hour: 0,
      openMeteo,
      cacheGet,
      cacheSet,
      now: () => new Date('2026-12-07T22:00:00Z'),
    });

    expect(second.cached).toBe(true);
    expect(openMeteo.requestMarine).toHaveBeenCalledTimes(1);
  });
});
