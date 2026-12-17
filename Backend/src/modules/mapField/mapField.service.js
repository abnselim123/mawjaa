import * as turf from '@turf/turf';
import bboxClip from '@turf/bbox-clip';
import { loadRiskConfig } from '../../config/riskWeights.js';
import { ApiError } from '../../middleware/errors.js';
import { get, set } from '../../services/cache/cache.js';
import {
  loadEgyptCoastLines,
  loadEgyptLandMask,
  loadEgyptOpenSeaMask,
  snapPointToShoreline,
} from '../../utils/geoMask.js';
import {
  getGridSnapshotFreshness,
  gridIngestionService,
  loadGridConfig,
  loadSeaRiskGrid,
} from '../ingestion/gridIngestion.service.js';
import { publicService } from '../public/public.service.js';
import { buildEvaluationIndex, buildHourRiskField } from './fieldBuilder.js';

function hasCoordinates(geometry) {
  if (!geometry || !Array.isArray(geometry.coordinates)) return false;
  if (geometry.type === 'Polygon') {
    return Array.isArray(geometry.coordinates[0]) && geometry.coordinates[0].length > 0;
  }
  if (geometry.type === 'MultiPolygon') {
    return geometry.coordinates.some((poly) => Array.isArray(poly?.[0]) && poly[0].length > 0);
  }
  return geometry.coordinates.length > 0;
}

function clipByBbox(featureCollection, bbox) {
  if (!bbox) return featureCollection;
  const [minLng, minLat, maxLng, maxLat] = bbox;
  const features = [];
  for (const feature of featureCollection.features) {
    const [featureMinLng, featureMinLat, featureMaxLng, featureMaxLat] = turf.bbox(feature);
    if (
      featureMaxLng < minLng ||
      featureMinLng > maxLng ||
      featureMaxLat < minLat ||
      featureMinLat > maxLat
    ) {
      continue;
    }
    const clipped = bboxClip(feature, bbox);
    if (hasCoordinates(clipped.geometry)) features.push(clipped);
  }
  return {
    type: 'FeatureCollection',
    features,
    labels: (featureCollection.labels ?? []).filter(
      (l) => l.lng >= minLng && l.lng <= maxLng && l.lat >= minLat && l.lat <= maxLat,
    ),
  };
}

function riskFieldCacheKey(hour) {
  return `map:risk-field:v2:h${hour}`;
}

export function createMapFieldService({
  ingestion = gridIngestionService,
  mapForecastLoader = (hour) => publicService.getMapForecast({ hour }),
  riskConfigLoader = loadRiskConfig,
  gridLoader = loadSeaRiskGrid,
  configLoader = loadGridConfig,
  landMaskLoader = loadEgyptLandMask,
  openSeaLoader = loadEgyptOpenSeaMask,
  coastLinesLoader = loadEgyptCoastLines,
  cacheGet = get,
  cacheSet = set,
} = {}) {
  let preparedPromise = null;

  async function ensurePrepared() {
    if (!preparedPromise) {
      preparedPromise = (async () => {
        const [grid, config, landData, openSeaMask, coastLines] = await Promise.all([
          gridLoader(),
          configLoader(),
          landMaskLoader(),
          openSeaLoader().catch(() => null),
          coastLinesLoader().catch(() => []),
        ]);
        const evalIndex = buildEvaluationIndex(grid, landData, config, {
          openSeaMask,
          coastLines,
        });
        return { grid, config, landData, coastLines, evalIndex };
      })();
    }
    return preparedPromise;
  }

  async function buildAndCacheRiskField(
    hour,
    { grid, config, coastLines, evalIndex },
    telemetry,
    riskConfig,
  ) {
    const { fetchedAt, telemetryByFetchId, meta } = telemetry;
    const freshness = getGridSnapshotFreshness({ fetchedAt, telemetryByFetchId });
    const stale = telemetry.stale ?? freshness.stale;
    const partial = telemetry.partial ?? Boolean(meta?.partial);
    const failed_chunks = telemetry.failed_chunks ?? Number(meta?.failed_chunks ?? 0);
    let beachesWithRisk = [];
    try {
      const mapData = await mapForecastLoader(hour);
      beachesWithRisk = mapData?.beaches ?? [];
    } catch {
      beachesWithRisk = [];
    }

    const fullField = buildHourRiskField({
      hour,
      grid,
      evalIndex,
      telemetryByFetchId,
      beachesWithRisk,
      riskConfig,
      simplifyTolerance: 12.0 / 1500,
      maxGapFillDistanceKm: config.maxGapFillDistanceKm ?? 150,
      shoreBlendKm: config.shoreBlendKm ?? 2,
      seaFieldOpacity: config.seaFieldOpacity ?? 0.12,
      offshoreFade: config.offshoreFade,
    });

    const thresholdM = config.beachSnapThresholdM ?? 150;
    const beachMarkers = beachesWithRisk
      .filter(
        (b) => Number.isFinite(b.beach?.location?.lat) && Number.isFinite(b.beach?.location?.lng),
      )
      .map((b) => {
        const snap =
          coastLines.length > 0
            ? snapPointToShoreline(
                b.beach.location.lat,
                b.beach.location.lng,
                coastLines,
                thresholdM,
              )
            : {
                storedLat: b.beach.location.lat,
                storedLng: b.beach.location.lng,
                drawnLat: b.beach.location.lat,
                drawnLng: b.beach.location.lng,
                shoreDistanceM: 0,
                snappedToShore: false,
              };
        return {
          slug: b.beach.slug,
          level: b.level,
          score: b.score,
          ...snap,
        };
      });

    const payload = {
      type: 'FeatureCollection',
      features: fullField.features,
      labels: fullField.labels ?? [],
      beachMarkers,
      stale,
      partial,
      failed_chunks,
      dataTime: fetchedAt,
    };
    const ttl = config.cacheTtlSeconds ?? 3600;
    const cached = await cacheSet(riskFieldCacheKey(hour), payload, ttl);
    if (cached === false) throw new Error(`Failed to cache risk field for hour ${hour}`);
    return payload;
  }

  async function refreshRiskFields({
    hours = Array.from({ length: 73 }, (_value, hour) => hour),
  } = {}) {
    const [{ grid, config, coastLines, evalIndex }, telemetry, riskConfig] = await Promise.all([
      ensurePrepared(),
      ingestion.getCachedTelemetry(),
      riskConfigLoader(),
    ]);
    for (const hour of hours) {
      await buildAndCacheRiskField(
        hour,
        { grid, config, coastLines, evalIndex },
        telemetry,
        riskConfig,
      );
    }
    return { refreshedHours: hours.length };
  }

  async function getRiskField({ hour = 0, bbox = null } = {}) {
    const cached = await cacheGet(riskFieldCacheKey(hour));
    if (!cached) {
      throw new ApiError(503, 'RISK_FIELD_UNAVAILABLE', 'Risk field is not ready');
    }
    const clipped = clipByBbox(cached, bbox);
    const beachMarkers = bbox
      ? cached.beachMarkers.filter(
          (marker) =>
            marker.drawnLng >= bbox[0] &&
            marker.drawnLng <= bbox[2] &&
            marker.drawnLat >= bbox[1] &&
            marker.drawnLat <= bbox[3],
        )
      : cached.beachMarkers;
    return {
      hour,
      ...cached,
      features: clipped.features,
      labels: clipped.labels ?? [],
      beachMarkers,
    };
  }

  async function getRiskFieldMeta() {
    const [{ grid, config }, telemetry, budget] = await Promise.all([
      ensurePrepared(),
      ingestion.getCachedTelemetry(),
      ingestion.getBudgetStatus(),
    ]);
    const { fetchedAt, meta, snapshotAgeSeconds } = telemetry;
    const freshness = getGridSnapshotFreshness({
      fetchedAt,
      telemetryByFetchId: telemetry.telemetryByFetchId,
    });
    const stale = telemetry.stale ?? freshness.stale;
    const partial = telemetry.partial ?? Boolean(meta?.partial);
    const failed_chunks = telemetry.failed_chunks ?? Number(meta?.failed_chunks ?? 0);

    return {
      gridSpacing: {
        coastalKm: config.coastalSpacingKm,
        beachDenseKm: config.beachDenseSpacingKm,
        offshoreRingsKm: config.offshoreDistancesKm,
        coastalRibbonKm: config.coastalRibbonKm,
        maxOffshoreDistanceKm: config.maxOffshoreDistanceKm,
      },
      gridStats: grid.stats,
      modelResolution: {
        ...config.modelResolutions,
        snapResolutionDeg: config.snapResolutionDeg,
      },
      lastRefreshTime: meta?.lastRefreshAt ?? fetchedAt ?? null,
      stale,
      snapshotAgeSeconds: snapshotAgeSeconds ?? freshness.ageSeconds,
      partial,
      failed_chunks,
      reducedDensity: Boolean(meta?.reducedDensity),
      maxRingKm: meta?.maxRingKm ?? null,
      requestBudgetUsed: budget,
      interpolationMethod: 'conservative-max-preserving-idw',
      dataSourceNote:
        'Open-Meteo Marine (cell_selection=sea) and Forecast numerical weather models; forecasts are estimates, not physical buoy measurements.',
      payloadTargets: config.payloadTargets,
    };
  }

  return {
    getRiskField,
    getRiskFieldMeta,
    refreshRiskFields,
    ensurePrepared,
  };
}

export const mapFieldService = createMapFieldService();
