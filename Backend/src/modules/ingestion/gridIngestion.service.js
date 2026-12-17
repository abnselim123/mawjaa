import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { env } from '../../config/env.js';
import { get, set } from '../../services/cache/cache.js';
import { logger } from '../../utils/logger.js';
import { normalizeBeachSeries } from './normalizer.js';
import { OpenMeteoClient } from './openMeteoClient.js';

const CHUNK_SIZE = 50;
const GRID_TELEMETRY_CACHE_KEY = 'map:risk-grid:telemetry:v1';
const GRID_META_CACHE_KEY = 'map:risk-grid:meta:v1';

export function getGridSnapshotFreshness({
  fetchedAt,
  telemetryByFetchId,
  now = new Date(),
  staleThresholdMinutes = env.GRID_STALE_THRESHOLD_MINUTES,
} = {}) {
  const usableCells = Object.values(telemetryByFetchId ?? {}).filter(
    (series) => Array.isArray(series) && series.length > 0,
  ).length;
  const refreshedAtMs = fetchedAt ? Date.parse(fetchedAt) : Number.NaN;
  const ageMs = Number.isFinite(refreshedAtMs)
    ? Math.max(0, now.getTime() - refreshedAtMs)
    : null;

  return {
    stale:
      usableCells === 0 ||
      ageMs === null ||
      ageMs > staleThresholdMinutes * 60 * 1000,
    ageSeconds: ageMs === null ? null : Math.floor(ageMs / 1000),
    usableCells,
  };
}

function budgetKeyForDate(date = new Date()) {
  const day = date.toISOString().slice(0, 10);
  return `ingestion:budget:${day}`;
}

export async function loadGridConfig(path = resolve('config/sea-grid-config.json')) {
  return JSON.parse(await readFile(path, 'utf8'));
}

export async function loadSeaRiskGrid(path = resolve('config/sea-risk-grid.json')) {
  return JSON.parse(await readFile(path, 'utf8'));
}

/**
 * Selects a subset of fetchPoints that fits within the remaining daily API call-weight budget
 * by dropping the outermost offshore rings first when budget is constrained.
 */
export function selectFetchPointsForBudget(
  fetchPoints,
  remainingBudget,
  apiMultiplier = 2,
) {
  const fullWeight = fetchPoints.length * apiMultiplier;
  if (fullWeight <= remainingBudget) {
    return { selected: fetchPoints, reduced: false, maxRingKm: Infinity };
  }

  // Progressively drop outer offshore rings first: 20km -> 12km -> 6km -> 3km -> 1km
  for (const maxRingKm of [12, 6, 3, 1]) {
    const subset = fetchPoints.filter((pt) => (pt.minRingKm ?? 1) <= maxRingKm);
    if (subset.length * apiMultiplier <= remainingBudget && subset.length > 0) {
      return { selected: subset, reduced: true, maxRingKm };
    }
  }

  // Final fallback: stride the 1 km coastal cells to fit remaining budget
  const coastalOnly = fetchPoints.filter((pt) => (pt.minRingKm ?? 1) <= 1);
  const maxLocations = Math.floor(remainingBudget / apiMultiplier);
  if (maxLocations <= 0) {
    return { selected: [], reduced: true, maxRingKm: 0 };
  }
  const stride = Math.max(1, Math.ceil(coastalOnly.length / maxLocations));
  const strided = coastalOnly.filter((_pt, idx) => idx % stride === 0).slice(0, maxLocations);
  return { selected: strided, reduced: true, maxRingKm: 1 };
}

export class GridIngestionService {
  constructor({
    openMeteo = new OpenMeteoClient(),
    cacheGet = get,
    cacheSet = set,
    gridLoader = loadSeaRiskGrid,
    configLoader = loadGridConfig,
    now = () => new Date(),
    staleThresholdMinutes = env.GRID_STALE_THRESHOLD_MINUTES,
    log = logger,
  } = {}) {
    this.openMeteo = openMeteo;
    this.cacheGet = cacheGet;
    this.cacheSet = cacheSet;
    this.gridLoader = gridLoader;
    this.configLoader = configLoader;
    this.now = now;
    this.staleThresholdMinutes = staleThresholdMinutes;
    this.log = log;
  }

  async getBudgetStatus() {
    const config = await this.configLoader();
    const key = budgetKeyForDate(this.now());
    const used = Number((await this.cacheGet(key)) ?? 0);
    const limit = config.dailyBudgetLimit ?? 8000;
    return {
      date: this.now().toISOString().slice(0, 10),
      used,
      limit,
      remaining: Math.max(0, limit - used),
      openMeteoFreeTierDailyLimit: config.openMeteoFreeTierDailyLimit ?? 10000,
    };
  }

  async recordBudgetUsage(weight) {
    const key = budgetKeyForDate(this.now());
    const current = Number((await this.cacheGet(key)) ?? 0);
    const updated = current + weight;
    // Keep counter for 48 hours
    await this.cacheSet(key, updated, 172800);
    return updated;
  }

  async refreshGrid() {
    const startedAt = Date.now();
    const [grid, config, budget] = await Promise.all([
      this.gridLoader(),
      this.configLoader(),
      this.getBudgetStatus(),
    ]);

    const { selected, reduced, maxRingKm } = selectFetchPointsForBudget(
      grid.fetchPoints,
      budget.remaining,
      2,
    );

    if (selected.length === 0) {
      this.log.warn(
        { budgetUsed: budget.used, budgetLimit: budget.limit },
        'Daily Open-Meteo budget exhausted; skipping grid refresh and preserving stale field',
      );
      const existingMeta = (await this.cacheGet(GRID_META_CACHE_KEY)) || {};
      await this.cacheSet(
        GRID_META_CACHE_KEY,
        {
          ...existingMeta,
          budgetExhausted: true,
          lastAttemptAt: this.now().toISOString(),
        },
        86400,
      );
      return {
        ok: 0,
        skipped: true,
        reason: 'BUDGET_EXCEEDED',
        stale: (await this.getCachedTelemetry()).stale,
      };
    }

    if (reduced) {
      this.log.warn(
        {
          requestedCells: grid.fetchPoints.length,
          selectedCells: selected.length,
          maxRingKm,
          budgetRemaining: budget.remaining,
        },
        'Reduced sea-grid density to stay within daily Open-Meteo budget',
      );
    }

    const telemetryByFetchId = {};
    let callWeightUsed = 0;
    let failedChunks = 0;

    for (let i = 0; i < selected.length; i += CHUNK_SIZE) {
      const chunk = selected.slice(i, i + CHUNK_SIZE);
      const [marineRes, forecastRes] = await Promise.allSettled([
        this.openMeteo.requestMarine(chunk),
        this.openMeteo.requestForecast(chunk),
      ]);

      const marineOk = marineRes.status === 'fulfilled';
      const forecastOk = forecastRes.status === 'fulfilled';
      if (marineOk) callWeightUsed += chunk.length;
      if (forecastOk) callWeightUsed += chunk.length;

      if (!marineOk || !forecastOk) {
        failedChunks += 1;
        continue;
      }

      const marineData = marineOk ? marineRes.value : null;
      const forecastData = forecastOk ? forecastRes.value : null;
      let chunkHadNormalizationFailure = false;

      for (let idx = 0; idx < chunk.length; idx += 1) {
        const pt = chunk[idx];
        try {
          const normalized = normalizeBeachSeries(
            { id: pt.id, slug: pt.id },
            idx,
            marineData,
            forecastData,
          );
          telemetryByFetchId[pt.id] = normalized.series;
        } catch {
          chunkHadNormalizationFailure = true;
        }
      }
      if (chunkHadNormalizationFailure) failedChunks += 1;
    }

    if (callWeightUsed > 0) {
      await this.recordBudgetUsage(callWeightUsed);
    }

    const fetchedCount = Object.keys(telemetryByFetchId).length;
    if (fetchedCount === 0) {
      const existingMeta = (await this.cacheGet(GRID_META_CACHE_KEY)) || {};
      await this.cacheSet(
        GRID_META_CACHE_KEY,
        {
          ...existingMeta,
          lastAttemptAt: this.now().toISOString(),
        },
        86400,
      );
      return {
        ok: 0,
        failedChunks,
        failed_chunks: failedChunks,
        partial: false,
        stale: (await this.getCachedTelemetry()).stale,
        durationMs: Date.now() - startedAt,
      };
    }

    const ttl = config.cacheTtlSeconds ?? 3600;
    const fetchedAt = this.now().toISOString();
    await this.cacheSet(
      GRID_TELEMETRY_CACHE_KEY,
      { fetchedAt, telemetryByFetchId },
      ttl * 2,
    );
    await this.cacheSet(
      GRID_META_CACHE_KEY,
      {
        lastRefreshAt: fetchedAt,
        partial: failedChunks > 0,
        failed_chunks: failedChunks,
        reducedDensity: reduced,
        maxRingKm: reduced ? maxRingKm : null,
        fetchedCells: fetchedCount,
        totalCells: grid.fetchPoints.length,
        lastCallWeight: callWeightUsed,
      },
      86400,
    );

    return {
      ok: fetchedCount,
      failedChunks,
      failed_chunks: failedChunks,
      partial: failedChunks > 0,
      reduced,
      callWeightUsed,
      durationMs: Date.now() - startedAt,
    };
  }

  async getCachedTelemetry() {
    const [telemetry, meta] = await Promise.all([
      this.cacheGet(GRID_TELEMETRY_CACHE_KEY),
      this.cacheGet(GRID_META_CACHE_KEY),
    ]);
    const fetchedAt = telemetry?.fetchedAt ?? null;
    const telemetryByFetchId = telemetry?.telemetryByFetchId ?? {};
    const freshness = getGridSnapshotFreshness({
      fetchedAt,
      telemetryByFetchId,
      now: this.now(),
      staleThresholdMinutes: this.staleThresholdMinutes,
    });
    return {
      fetchedAt,
      telemetryByFetchId,
      meta: meta ?? { lastRefreshAt: null, stale: true },
      stale: freshness.stale,
      snapshotAgeSeconds: freshness.ageSeconds,
      partial: Boolean(meta?.partial),
      failed_chunks: Number(meta?.failed_chunks ?? 0),
    };
  }
}

export const gridIngestionService = new GridIngestionService();
export const refreshGridTelemetry = () => gridIngestionService.refreshGrid();
