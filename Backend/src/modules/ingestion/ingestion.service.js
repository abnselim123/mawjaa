import { db } from '../../db/connection.js';
import { env } from '../../config/env.js';
import { del, get, set } from '../../services/cache/cache.js';
import { snapshotAgeSeconds } from '../../utils/time.js';
import { invalidateAdviceCache } from '../ai/adviceCache.js';
import { OpenMeteoClient } from './openMeteoClient.js';
import { normalizeBeachSeries } from './normalizer.js';

const CHUNK_SIZE = 50;

function cacheKey(beachId) {
  return `forecast:beach:${beachId}:normalized`;
}

function clampCacheTtl(value) {
  return Math.min(1800, Math.max(900, value));
}

export class IngestionService {
  constructor({
    database = db,
    openMeteo = new OpenMeteoClient(),
    cacheGet = get,
    cacheSet = set,
    cacheDelete = del,
    adviceCacheInvalidator = invalidateAdviceCache,
  } = {}) {
    this.database = database;
    this.openMeteo = openMeteo;
    this.cacheGet = cacheGet;
    this.cacheSet = cacheSet;
    this.cacheDelete = cacheDelete;
    this.adviceCacheInvalidator = adviceCacheInvalidator;
  }

  chunk(items, size = CHUNK_SIZE) {
    const chunks = [];
    for (let index = 0; index < items.length; index += size) {
      chunks.push(items.slice(index, index + size));
    }
    return chunks;
  }

  async ingestAll() {
    const startedAt = Date.now();
    const [rows] = await this.database.query(
      'SELECT id, slug, lat, lng FROM beaches WHERE is_active = 1',
    );
    const beaches = rows.map((row) => ({
      id: row.id,
      slug: row.slug,
      lat: Number(row.lat),
      lng: Number(row.lng),
    }));

    const ok = [];
    const failed = [];

    for (const chunk of this.chunk(beaches)) {
      const [marineResult, forecastResult] = await Promise.allSettled([
        this.openMeteo.requestMarine(chunk),
        this.openMeteo.requestForecast(chunk),
      ]);

      const marineResponse = marineResult.status === 'fulfilled' ? marineResult.value : null;
      const forecastResponse = forecastResult.status === 'fulfilled' ? forecastResult.value : null;
      const sourceStatus =
        marineResult.status === 'fulfilled' && forecastResult.status === 'fulfilled'
          ? 'ok'
          : marineResult.status === 'fulfilled' || forecastResult.status === 'fulfilled'
            ? 'partial'
            : 'error';

      for (let chunkIndex = 0; chunkIndex < chunk.length; chunkIndex += 1) {
        const beach = chunk[chunkIndex];
        try {
          if (sourceStatus === 'error') {
            const fetchedAt = new Date();
            await this.database.execute(
              `INSERT INTO forecast_snapshots
               (beach_id, fetched_at, payload, source_status)
               VALUES (?, ?, ?, ?)`,
              [
                beach.id,
                fetchedAt,
                JSON.stringify({
                  beachId: beach.id,
                  fetchedAt: fetchedAt.toISOString(),
                  sourceStatus,
                  marine: null,
                  forecast: null,
                  hourly: [],
                }),
                sourceStatus,
              ],
            );
            await this.cacheDelete(cacheKey(beach.id));
            await this.adviceCacheInvalidator(beach.id);
            failed.push({
              beachId: beach.id,
              error: 'Marine and forecast sources are unavailable',
            });
            continue;
          }

          const normalized = normalizeBeachSeries(
            beach,
            chunkIndex,
            marineResponse,
            forecastResponse,
          );
          const fetchedAt = new Date();
          const payload = {
            beachId: beach.id,
            fetchedAt: fetchedAt.toISOString(),
            sourceStatus,
            marine: marineResponse,
            forecast: forecastResponse,
            hourly: normalized.series,
          };

          const [snapshotResult] = await this.database.execute(
            `INSERT INTO forecast_snapshots
             (beach_id, fetched_at, payload, source_status)
             VALUES (?, ?, ?, ?)`,
            [beach.id, fetchedAt, JSON.stringify(payload), sourceStatus],
          );

          const snapshotId = snapshotResult.insertId ?? null;
          await this.cacheSet(
            cacheKey(beach.id),
            { beachId: beach.id, snapshotId, stale: false, hourly: normalized.series },
            clampCacheTtl(env.CACHE_TTL_SECONDS),
          );
          await this.adviceCacheInvalidator(beach.id);
          ok.push(beach.id);
        } catch (error) {
          await this.cacheDelete(cacheKey(beach.id));
          await this.adviceCacheInvalidator(beach.id);
          failed.push({ beachId: beach.id, error: error.message });
        }
      }
    }

    return {
      beaches: {
        ok: ok.length,
        failed: failed.length,
        failedIds: failed,
      },
      durationMs: Date.now() - startedAt,
    };
  }

  async getBeachForecast(beachId) {
    const cached = await this.cacheGet(cacheKey(beachId));
    if (cached !== null) return cached;

    const [rows] = await this.database.execute(
      `SELECT id, payload, fetched_at
       FROM forecast_snapshots
       WHERE beach_id = ? AND source_status IN ('ok', 'partial')
       ORDER BY fetched_at DESC
       LIMIT 1`,
      [beachId],
    );

    if (!rows.length) {
      return { beachId, snapshotId: null, stale: true, snapshotAgeSeconds: null, hourly: [] };
    }

    const row = rows[0];
    const payload = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
    const fallback = {
      beachId,
      snapshotId: row.id ?? null,
      stale: true,
      snapshotAgeSeconds: snapshotAgeSeconds(row.fetched_at),
      hourly: Array.isArray(payload?.hourly) ? payload.hourly : [],
    };
    await this.cacheSet(cacheKey(beachId), fallback, clampCacheTtl(env.CACHE_TTL_SECONDS));
    return fallback;
  }
}

export const ingestionService = new IngestionService();

export function ingestAll() {
  return ingestionService.ingestAll();
}

export function getBeachForecast(beachId) {
  return ingestionService.getBeachForecast(beachId);
}
