import { describe, expect, it, vi } from 'vitest';
import * as turf from '@turf/turf';

vi.mock('../../src/modules/mapField/fieldBuilder.js', () => ({
  buildEvaluationIndex: vi.fn(() => ({})),
  buildHourRiskField: vi.fn(() => {
    const ring = [];
    for (let i = 0; i <= 10; i += 1) ring.push([33.65 + i * 0.04, 31.0]);
    for (let i = 1; i <= 10; i += 1) ring.push([34.05, 31.0 + i * 0.03]);
    for (let i = 1; i <= 10; i += 1) ring.push([34.05 - i * 0.04, 31.3]);
    for (let i = 1; i <= 10; i += 1) ring.push([33.65, 31.3 - i * 0.03]);
    ring.push(ring[0]);
    return {
      features: [
        {
          type: 'Feature',
          properties: {},
          geometry: { type: 'Polygon', coordinates: [ring] },
        },
      ],
      labels: [],
    };
  }),
}));

import { buildHourRiskField } from '../../src/modules/mapField/fieldBuilder.js';
import { createMapFieldService } from '../../src/modules/mapField/mapField.service.js';

describe('map risk-field cache', () => {
  it('prebuilds each hour once and clips the cached geometry to an El Arish bbox', async () => {
    const store = new Map();
    const service = createMapFieldService({
      ingestion: {
        getCachedTelemetry: async () => ({
          fetchedAt: new Date().toISOString(),
          telemetryByFetchId: {},
          meta: {},
        }),
      },
      mapForecastLoader: async () => ({ beaches: [] }),
      gridLoader: async () => ({}),
      configLoader: async () => ({ cacheTtlSeconds: 3600 }),
      landMaskLoader: async () => ({}),
      openSeaLoader: async () => null,
      coastLinesLoader: async () => [],
      riskConfigLoader: async () => ({}),
      cacheGet: async (key) => store.get(key) ?? null,
      cacheSet: async (key, value) => {
        store.set(key, value);
        return true;
      },
    });

    await service.refreshRiskFields({ hours: [0] });
    expect(store.has('map:risk-field:v2:h0')).toBe(true);

    const fullField = await service.getRiskField({ hour: 0 });
    const clippedField = await service.getRiskField({
      hour: 0,
      bbox: [33.75, 31.1, 33.85, 31.17],
    });
    const coordinateList = (field) => field.features.flatMap((feature) => turf.coordAll(feature));

    expect(buildHourRiskField).toHaveBeenCalledTimes(1);
    expect(coordinateList(clippedField).length).toBeLessThan(coordinateList(fullField).length);
    expect(
      coordinateList(clippedField).every(
        ([lng, lat]) => lng >= 33.75 && lng <= 33.85 && lat >= 31.1 && lat <= 31.17,
      ),
    ).toBe(true);
    expect(buildHourRiskField).toHaveBeenCalledTimes(1);
  });
});
