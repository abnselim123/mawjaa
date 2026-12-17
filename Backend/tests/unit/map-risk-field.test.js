import { gzipSync } from 'node:zlib';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import * as turf from '@turf/turf';
import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import publicRoutes from '../../src/modules/public/public.routes.js';
import { errorHandler } from '../../src/middleware/errors.js';
import {
  buildOpenSeaWaterMask,
  clipPolygonToOpenSea,
  clipPolygonToWater,
  extractEgyptCoastSegments,
  isPointInWater,
  loadEgyptCoastLines,
  loadEgyptLandMask,
  loadEgyptOpenSeaMask,
  seawardNormalAtPoint,
} from '../../src/utils/geoMask.js';
import { snapAndDedupePoints } from '../../scripts/build-sea-grid.js';
import {
  GridIngestionService,
  selectFetchPointsForBudget,
} from '../../src/modules/ingestion/gridIngestion.service.js';
import {
  buildEvaluationIndex,
  buildHourRiskField,
  conservativeIdw,
} from '../../src/modules/mapField/fieldBuilder.js';
import { createMapFieldService } from '../../src/modules/mapField/mapField.service.js';

describe('Map sea-risk field', () => {
  it('detects water vs land and clips polygons strictly to water', async () => {
    const landData = await loadEgyptLandMask();

    // Cairo (inland) vs Mediterranean Sea offshore Alexandria
    expect(isPointInWater(30.0444, 31.2357, landData)).toBe(false);
    expect(isPointInWater(31.35, 29.95, landData)).toBe(true);
    // El Arish city (inland) vs offshore Mediterranean
    expect(isPointInWater(31.12, 33.8, landData)).toBe(false);
    expect(isPointInWater(31.24, 33.78, landData)).toBe(true);

    // Polygon overlapping El Arish coast & land
    const coastalOverlap = turf.polygon([
      [
        [33.7, 31.05],
        [33.9, 31.05],
        [33.9, 31.25],
        [33.7, 31.25],
        [33.7, 31.05],
      ],
    ]);
    const clipped = clipPolygonToWater(coastalOverlap, landData);
    expect(clipped).not.toBeNull();

    // Every sample point inside the clipped polygon must be in water
    const interior = turf.pointOnFeature(clipped);
    expect(
      isPointInWater(interior.geometry.coordinates[1], interior.geometry.coordinates[0], landData),
    ).toBe(true);
    // Zero land overlap
    expect(turf.intersect(turf.featureCollection([clipped, landData.landFeature]))).toBeNull();

    // Open-sea water mask excludes inland lagoons (Bardawil, Manzala, Burullus)
    const openSea = await loadEgyptOpenSeaMask();
    const bardawilBox = turf.polygon([
      [
        [32.95, 31.05],
        [33.4, 31.05],
        [33.4, 31.26],
        [32.95, 31.26],
        [32.95, 31.05],
      ],
    ]);
    const openClipped = clipPolygonToOpenSea(bardawilBox, openSea);
    if (openClipped) {
      expect(turf.intersect(turf.featureCollection([openClipped, landData.landFeature]))).toBeNull();
      // Bardawil lagoon interior (31.10, 33.00) must not be in open-sea clipped polygon
      expect(turf.booleanPointInPolygon(turf.point([33.0, 31.1]), openClipped)).toBe(false);
    }
  }, 20000);

  it('computes seaward normals for north-facing Mediterranean and west-coast Gulf of Suez', async () => {
    const landData = await loadEgyptLandMask();

    // North-facing Mediterranean segment near Alexandria/Rashid
    const medSegment = turf.lineString([
      [29.7, 31.12],
      [30.0, 31.28],
      [30.2, 31.33],
    ]);
    const medNormal = seawardNormalAtPoint(medSegment, 15, landData);
    expect(medNormal.bearingDeg).toBeGreaterThanOrEqual(290);
    // Northward bearing wraps around 0/360
    const medIsNorthward = medNormal.bearingDeg >= 290 || medNormal.bearingDeg <= 60;
    expect(medIsNorthward).toBe(true);

    // West coast of Gulf of Suez (actual extracted coastline near Ain Sokhna / Zafarana)
    const segments = extractEgyptCoastSegments(landData);
    const suezSeg = segments.find((seg) =>
      seg.geometry.coordinates.some(([lng, lat]) => lat >= 28.8 && lat <= 29.6 && lng >= 32.3 && lng <= 32.7),
    );
    expect(suezSeg).toBeDefined();
    // Pick a point along the west coast of Gulf of Suez (lng < 32.7)
    const westIdx = suezSeg.geometry.coordinates.findIndex(
      ([lng, lat]) => lat >= 28.8 && lat <= 29.5 && lng >= 32.3 && lng <= 32.68,
    );
    const westPt = suezSeg.geometry.coordinates[westIdx];
    const distToWest = turf.length(
      turf.lineString(suezSeg.geometry.coordinates.slice(0, Math.max(2, westIdx + 1))),
      { units: 'kilometers' },
    );
    const suezNormal = seawardNormalAtPoint(suezSeg, distToWest, landData);
    expect(westPt).toBeDefined();
    expect(suezNormal.bearingDeg).toBeGreaterThanOrEqual(20);
    expect(suezNormal.bearingDeg).toBeLessThanOrEqual(160);
  });

  it('snaps and deduplicates points to the Open-Meteo model grid', async () => {
    const landData = await loadEgyptLandMask();
    const raw = [
      { sea: 'mediterranean', lat: 31.351, lng: 29.951, ringKm: 1, facing_direction_deg: 0, nearest_beach_slug: 'stanley' },
      { sea: 'mediterranean', lat: 31.359, lng: 29.959, ringKm: 3, facing_direction_deg: 0, nearest_beach_slug: 'stanley' },
      { sea: 'mediterranean', lat: 31.65, lng: 31.12, ringKm: 1, facing_direction_deg: 0, nearest_beach_slug: 'baltim' },
    ];
    const deduped = snapAndDedupePoints(raw, 0.08, landData);
    expect(deduped).toHaveLength(2);
    expect(deduped[0].minRingKm).toBe(1);
  });

  it('uses conservative max-preserving interpolation so Red/Orange is never diluted', () => {
    const result = conservativeIdw([
      { level: 'red', score: 85, distKm: 8, reasons_ar: [], reasons_en: [], data_time: null },
      { level: 'green', score: 10, distKm: 2, reasons_ar: [], reasons_en: [], data_time: null },
      { level: 'green', score: 12, distKm: 3, reasons_ar: [], reasons_en: [], data_time: null },
      { level: 'green', score: 15, distKm: 4, reasons_ar: [], reasons_en: [], data_time: null },
    ]);
    expect(result.level).toBe('red');
    expect(result.score).toBeGreaterThanOrEqual(85);
  });

  it('enforces budget cutoff by coarsening outer rings first and serving stale on exhaustion', async () => {
    const fetchPoints = [
      { id: 'c1', lat: 31.2, lng: 29.8, minRingKm: 1 },
      { id: 'c2', lat: 31.3, lng: 29.9, minRingKm: 6 },
      { id: 'c3', lat: 31.4, lng: 30.0, minRingKm: 20 },
    ];
    const reduced = selectFetchPointsForBudget(fetchPoints, 4, 2);
    expect(reduced.reduced).toBe(true);
    expect(reduced.maxRingKm).toBeLessThanOrEqual(12);
    expect(reduced.selected.map((p) => p.id)).toEqual(['c1', 'c2']);

    const store = new Map([['ingestion:budget:2026-12-08', 8000]]);
    const service = new GridIngestionService({
      openMeteo: { requestMarine: vi.fn(), requestForecast: vi.fn() },
      cacheGet: async (k) => store.get(k) ?? null,
      cacheSet: async (k, v) => store.set(k, v),
      gridLoader: async () => ({ fetchPoints }),
      configLoader: async () => ({ dailyBudgetLimit: 8000, openMeteoFreeTierDailyLimit: 10000 }),
      now: () => new Date('2026-12-08T12:00:00Z'),
    });

    const res = await service.refreshGrid();
    expect(res.skipped).toBe(true);
    expect(res.stale).toBe(true);
    expect(res.reason).toBe('BUDGET_EXCEEDED');
  });

  it('handles null values, enforces beach consistency, OSM shoreline proximity (<50m), lagoon exclusion, bbox tiling, and builds 73 hours fast', async () => {
    const [grid, config, landData, openSeaMask, coastLines, riskConfig] = await Promise.all([
      readFile(resolve('config/sea-risk-grid.json'), 'utf8').then(JSON.parse),
      readFile(resolve('config/sea-grid-config.json'), 'utf8').then(JSON.parse),
      loadEgyptLandMask(),
      loadEgyptOpenSeaMask(),
      loadEgyptCoastLines(),
      readFile(resolve('config/risk-weights.json'), 'utf8').then(JSON.parse),
    ]);

    const evalIndex = buildEvaluationIndex(grid, landData, config, { openSeaMask, coastLines });

    // Populate 73 hours of telemetry: first 10% of fetchPoints are null (no_data),
    // some are rough (red), rest are calm (green).
    const telemetryByFetchId = {};
    const hourlyCalm = Array.from({ length: 73 }, (_, h) => ({
      time: new Date(Date.UTC(2026, 11, 8, h)).toISOString(),
      waveHeight: 0.4,
      wavePeriod: 8,
      waveDir: 0,
      swellHeight: 0.2,
      swellPeriod: 8,
      swellDir: 0,
      currentVelocity: 0.1,
      currentDir: 0,
      sst: 24,
      windSpeed: 10,
      windGust: 14,
      windDir: 0,
      precipitation: 0,
      weatherCode: 0,
      visibility: 20000,
      uv: 3,
      airTemperature: 24,
    }));
    const hourlyRed = hourlyCalm.map((r) => ({ ...r, waveHeight: 3.8, windSpeed: 55, windGust: 70 }));

    grid.fetchPoints.forEach((fp, idx) => {
      if (idx % 10 === 0 || fp.sea === 'gulf_aqaba') return; // local gap (filled) + distant gap (no_data)
      telemetryByFetchId[fp.id] = idx % 7 === 0 ? hourlyRed : hourlyCalm;
    });

    // Beach consistency: force 'stanley' marker to 'red' even if nearby cells are calm
    const beachesWithRisk = [
      {
        beach: { slug: 'stanley', name: { ar: 'ستانلي', en: 'Stanley' } },
        level: 'red',
        score: 88,
        reasons_ar: ['موج مرتفع عند ستانلي'],
        reasons_en: ['High waves at Stanley'],
        forecastTime: hourlyCalm[0].time,
      },
    ];

    const fullField = buildHourRiskField({
      hour: 0,
      grid,
      evalIndex,
      telemetryByFetchId,
      beachesWithRisk,
      riskConfig,
      simplifyTolerance: 12.0 / 1500,
      maxGapFillDistanceKm: config.maxGapFillDistanceKm,
      shoreBlendKm: config.shoreBlendKm,
      seaFieldOpacity: config.seaFieldOpacity,
      offshoreFade: config.offshoreFade,
    });
    const smallField = buildHourRiskField({
      hour: 0,
      grid,
      evalIndex,
      telemetryByFetchId,
      beachesWithRisk,
      riskConfig,
      simplifyTolerance: 0.5 / 1500,
      maxGapFillDistanceKm: config.maxGapFillDistanceKm,
      shoreBlendKm: config.shoreBlendKm,
      seaFieldOpacity: config.seaFieldOpacity,
      offshoreFade: config.offshoreFade,
    });

    // Verify shore_strip, sea_halo, sea_field layers and NO no_data layer
    const layers = new Set(fullField.features.map((f) => f.properties.layer));
    expect(layers).toContain('shore_strip');
    expect(layers).toContain('sea_halo');
    expect(layers).toContain('sea_field');
    expect(layers).not.toContain('no_data');

    // Verify properties: source: 'model_cell', cell_distance_km, label payload
    for (const f of fullField.features) {
      expect(f.properties.source).toBe('model_cell');
      expect(typeof f.properties.cell_distance_km).toBe('number');
      expect(f.properties).toHaveProperty('level');
      expect(f.properties).toHaveProperty('estimated');
      expect(f.properties.reasons_ar.length).toBeLessThanOrEqual(2);
      expect(f.properties.reasons_en.length).toBeLessThanOrEqual(2);
    }

    // Verify shore_strip proximity (<50m of OSM shoreline), continuity Port Said -> Arish, no lagoon, no land overlap
    const shoreStrips = smallField.features.filter((f) => f.properties.layer === 'shore_strip');
    const portSaidToArishStrips = shoreStrips.filter((f) => {
      const [minX, minY, maxX, maxY] = turf.bbox(f);
      return maxX >= 32.3 && minX <= 33.8 && maxY >= 31.05 && minY <= 31.3;
    });
    expect(portSaidToArishStrips.length).toBeGreaterThan(0);

    const minDistToOsmCoastM = (feature) => {
      let minM = Infinity;
      const pts = turf.coordAll(feature);
      for (let i = 0; i < pts.length; i += Math.max(1, Math.floor(pts.length / 40))) {
        const pt = turf.point(pts[i]);
        for (const cl of coastLines) {
          const d = turf.pointToLineDistance(pt, cl.line, { units: 'meters' });
          if (d < minM) minM = d;
        }
      }
      return minM;
    };

    expect(minDistToOsmCoastM(portSaidToArishStrips[0])).toBeLessThanOrEqual(50);

    // Red Sea beach sample (Hurghada ~ 27.25, 33.81)
    const redSeaStrips = shoreStrips.filter((f) => {
      const [minX, minY, maxX, maxY] = turf.bbox(f);
      return maxX >= 33.7 && minX <= 34.0 && maxY >= 27.1 && minY <= 27.4;
    });
    expect(redSeaStrips.length).toBeGreaterThan(0);
    expect(minDistToOsmCoastM(redSeaStrips[0])).toBeLessThanOrEqual(50);

    // No segment on excluded lagoon (Bardawil 31.10, 33.00) and zero land overlap at interior points
    for (const s of shoreStrips.slice(0, 10)) {
      expect(turf.booleanPointInPolygon(turf.point([33.0, 31.1]), s)).toBe(false);
      const pt = turf.pointOnFeature(s);
      expect(isPointInWater(pt.geometry.coordinates[1], pt.geometry.coordinates[0], landData)).toBe(true);
    }

    // Verify label anchors are inside water and carry priority
    expect(Array.isArray(fullField.labels)).toBe(true);
    expect(fullField.labels.length).toBeGreaterThan(0);
    expect(fullField.labels.every((l) => typeof l.priority === 'number' && isPointInWater(l.lat, l.lng, landData))).toBe(true);

    // Verify beach consistency at stanley
    const stanleyRibbons = shoreStrips.filter(
      (f) => f.properties.nearest_beach_slug === 'stanley',
    );
    expect(stanleyRibbons.some((f) => f.properties.level === 'red' && f.properties.score >= 88)).toBe(true);

    // Verify gzipped payload size targets (whole coast + small bbox)
    const fullGzBytes = gzipSync(JSON.stringify(fullField)).length;
    const riskFieldCache = new Map();
    const smallBboxService = createMapFieldService({
      ingestion: {
        getCachedTelemetry: async () => ({ fetchedAt: hourlyCalm[0].time, telemetryByFetchId, meta: { stale: false } }),
        getBudgetStatus: async () => ({ date: '2026-12-13', used: 0, limit: 8000, remaining: 8000 }),
      },
      mapForecastLoader: async () => ({ beaches: beachesWithRisk }),
      gridLoader: async () => grid,
      configLoader: async () => config,
      landMaskLoader: async () => landData,
      openSeaLoader: async () => openSeaMask,
      coastLinesLoader: async () => coastLines,
      riskConfigLoader: async () => riskConfig,
      cacheGet: async (key) => riskFieldCache.get(key) ?? null,
      cacheSet: async (key, value) => riskFieldCache.set(key, value),
    });
    riskFieldCache.set('map:risk-field:v2:h0', {
      type: 'FeatureCollection',
      features: fullField.features,
      labels: fullField.labels,
      beachMarkers: [],
      stale: false,
      partial: false,
      failed_chunks: 0,
      dataTime: hourlyCalm[0].time,
    });
    const fullBboxRes = await smallBboxService.getRiskField({ hour: 0 });
    const smallBboxRes = await smallBboxService.getRiskField({
      hour: 0,
      bbox: [33.75, 31.10, 33.85, 31.17],
    });
    const fullCoordinateCount = turf.coordAll(fullBboxRes).length;
    const clippedCoordinates = turf.coordAll(smallBboxRes);
    expect(clippedCoordinates.length).toBeGreaterThan(0);
    expect(clippedCoordinates.length).toBeLessThan(fullCoordinateCount);
    expect(
      clippedCoordinates.every(
        ([lng, lat]) => lng >= 33.75 && lng <= 33.85 && lat >= 31.10 && lat <= 31.17,
      ),
    ).toBe(true);
    const smallGzBytes = gzipSync(JSON.stringify(smallBboxRes)).length;
    expect(fullGzBytes).toBeLessThan(config.payloadTargets.overviewMaxGzipBytes);
    expect(smallGzBytes).toBeLessThan(config.payloadTargets.overviewMaxGzipBytes);

    // Performance test: build all 73 hours
    const t0 = performance.now();
    for (let h = 0; h < 73; h += 1) {
      buildHourRiskField({
        hour: h,
        grid,
        evalIndex,
        telemetryByFetchId,
        beachesWithRisk,
        riskConfig,
        simplifyTolerance: 12.0 / 1500,
        maxGapFillDistanceKm: config.maxGapFillDistanceKm,
        shoreBlendKm: config.shoreBlendKm,
        seaFieldOpacity: config.seaFieldOpacity,
        offshoreFade: config.offshoreFade,
      });
    }
    const elapsedMs = performance.now() - t0;
    expect(elapsedMs).toBeLessThan(25000);

    // Verify stale fallback when telemetry is empty (no detail field, no no_data)
    const mapService = createMapFieldService({
      ingestion: {
        getCachedTelemetry: async () => ({ fetchedAt: null, telemetryByFetchId: {}, meta: { stale: true } }),
        getBudgetStatus: async () => ({ date: '2026-12-13', used: 0, limit: 8000, remaining: 8000 }),
      },
      mapForecastLoader: async () => ({ beaches: [] }),
      cacheGet: async (key) => key === 'map:risk-field:v2:h0' ? staleFieldPayload : null,
      cacheSet: async () => {},
    });
    const staleField = buildHourRiskField({
      hour: 0,
      grid,
      evalIndex,
      telemetryByFetchId: {},
      beachesWithRisk: [],
      riskConfig,
      simplifyTolerance: 12.0 / 1500,
      maxGapFillDistanceKm: config.maxGapFillDistanceKm,
      shoreBlendKm: config.shoreBlendKm,
      seaFieldOpacity: config.seaFieldOpacity,
      offshoreFade: config.offshoreFade,
    });
    const staleFieldPayload = {
      type: 'FeatureCollection',
      features: staleField.features,
      labels: staleField.labels,
      beachMarkers: [],
      stale: true,
      partial: false,
      failed_chunks: 0,
      dataTime: null,
    };
    const staleRes = await mapService.getRiskField({ hour: 0 });
    expect(staleRes.stale).toBe(true);
    expect(staleRes).not.toHaveProperty('detail');
    expect(staleRes.features.every((f) => f.properties.layer !== 'no_data' && f.properties.estimated === true)).toBe(true);

    console.info(
      `METRICS: fullFeatures=${fullField.features.length}, fullGz=${fullGzBytes}B, smallBboxFeatures=${smallBboxRes.features.length}, smallGz=${smallGzBytes}B, labels=${fullField.labels.length}, 73hBuildMs=${Math.round(elapsedMs)}ms`,
    );
  }, 180000);

  it('returns 400 on GET /map/risk-field when bbox is invalid', async () => {
    const app = express();
    app.use('/api/v1', publicRoutes);
    app.use(errorHandler);

    const badInverted = await request(app).get('/api/v1/map/risk-field?bbox=34,31,33,32');
    expect(badInverted.status).toBe(400);

    const badNorthSouth = await request(app).get('/api/v1/map/risk-field?bbox=33,32,34,31');
    expect(badNorthSouth.status).toBe(400);

    const badCount = await request(app).get('/api/v1/map/risk-field?bbox=33,31,34');
    expect(badCount.status).toBe(400);
  });
});
