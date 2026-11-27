import { readFile } from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';
import { OpenMeteoClient } from '../../src/modules/ingestion/openMeteoClient.js';
import { normalizeBeachSeries } from '../../src/modules/ingestion/normalizer.js';

describe('Open-Meteo ingestion', () => {
  it('preserves null gaps and normalizes merged hourly fields', async () => {
    const marine = JSON.parse(await readFile('./tests/fixtures/open-meteo-marine.json', 'utf8'));
    const forecast = JSON.parse(
      await readFile('./tests/fixtures/open-meteo-forecast.json', 'utf8'),
    );
    const result = normalizeBeachSeries({ id: 1, slug: 'agami' }, 0, marine, forecast);

    expect(result.series).toHaveLength(3);
    expect(result.series[1].waveHeight).toBeNull();
    expect(result.series[1].precipitation).toBeNull();
    expect(result.series[0].windGust).toBe(42);
    expect(result.series[0].time).toMatch(/Z$/);
  });

  it('retries a 429 response and succeeds', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
        headers: { get: () => '0' },
        text: async () => 'rate limited',
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ hourly: { time: [] } }),
      });

    const client = new OpenMeteoClient({
      fetchImpl,
      retries: 1,
      baseDelayMs: 1,
    });
    const result = await client.requestMarine([{ lat: 31.0936, lng: 29.7681 }]);

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(result.hourly.time).toEqual([]);
  });

  it('returns normalized beach series even when one source fails in a chunk', async () => {
    const marine = JSON.parse(await readFile('./tests/fixtures/open-meteo-marine.json', 'utf8'));
    const result = normalizeBeachSeries({ id: 1, slug: 'agami' }, 0, marine, null);

    expect(result.series[0].windSpeed).toBeNull();
    expect(result.series[0].waveHeight).toBe(2.1);
  });

  it('rejects malformed successful responses instead of treating them as empty safe forecasts', () => {
    expect(() => normalizeBeachSeries({ id: 1 }, 0, { error: 'bad payload' }, null)).toThrow(
      'Open-Meteo marine response is malformed',
    );
    expect(() => normalizeBeachSeries({ id: 1 }, 1, [{ hourly: { time: [] } }], null)).toThrow(
      'Open-Meteo response did not contain data for the requested beach',
    );
  });
});
