import { db } from '../db/connection.js';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';

const BATCH_SIZE = 500;

function parsePayload(value) {
  if (typeof value === 'string') {
    try {
      return JSON.parse(value);
    } catch {
      return null;
    }
  }
  return value && typeof value === 'object' ? value : null;
}

function aggregateSnapshots(rows) {
  const aggregates = new Map();
  for (const row of rows) {
    const fetchedAt = new Date(row.fetched_at);
    if (!Number.isFinite(fetchedAt.getTime())) {
      throw new TypeError(`Snapshot ${row.id} has an invalid fetched_at timestamp`);
    }
    const date = fetchedAt.toISOString().slice(0, 10);
    const key = `${row.beach_id}:${date}`;
    let aggregate = aggregates.get(key);
    if (!aggregate) {
      aggregate = {
        beachId: row.beach_id,
        date,
        snapshots: 0,
        partial: 0,
        stale: 0,
        error: 0,
        invalid: 0,
        waveSum: 0,
        waveSamples: 0,
        maxWave: null,
        maxGust: null,
      };
      aggregates.set(key, aggregate);
    }

    aggregate.snapshots += 1;
    if (row.source_status === 'partial') aggregate.partial += 1;
    if (row.source_status === 'stale') aggregate.stale += 1;
    if (row.source_status === 'error') aggregate.error += 1;
    const payload = parsePayload(row.payload);
    if (!payload || !Array.isArray(payload.hourly)) {
      aggregate.invalid += 1;
      continue;
    }

    for (const hour of payload.hourly) {
      if (typeof hour?.waveHeight === 'number' && Number.isFinite(hour.waveHeight)) {
        aggregate.waveSum += hour.waveHeight;
        aggregate.waveSamples += 1;
        aggregate.maxWave =
          aggregate.maxWave === null
            ? hour.waveHeight
            : Math.max(aggregate.maxWave, hour.waveHeight);
      }
      if (typeof hour?.windGust === 'number' && Number.isFinite(hour.windGust)) {
        aggregate.maxGust =
          aggregate.maxGust === null ? hour.windGust : Math.max(aggregate.maxGust, hour.windGust);
      }
    }
  }
  return [...aggregates.values()];
}

function aggregateValues(aggregate) {
  return [
    aggregate.beachId,
    aggregate.date,
    aggregate.snapshots,
    aggregate.partial,
    aggregate.stale,
    aggregate.error,
    aggregate.invalid,
    aggregate.waveSum,
    aggregate.waveSamples,
    aggregate.maxWave,
    aggregate.maxGust,
  ];
}

function aggregateUpsertSql(count) {
  const row = '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)';
  const values = Array.from({ length: count }, () => row).join(', ');
  return `INSERT INTO forecast_daily_aggregates
    (beach_id, forecast_date, snapshot_count, partial_count, stale_count, error_count,
     invalid_payload_count, wave_height_sum, wave_height_samples, max_wave_height, max_wind_gust)
    VALUES ${values}
    ON DUPLICATE KEY UPDATE
      snapshot_count = snapshot_count + VALUES(snapshot_count),
      partial_count = partial_count + VALUES(partial_count),
      stale_count = stale_count + VALUES(stale_count),
      error_count = error_count + VALUES(error_count),
      invalid_payload_count = invalid_payload_count + VALUES(invalid_payload_count),
      wave_height_sum = wave_height_sum + VALUES(wave_height_sum),
      wave_height_samples = wave_height_samples + VALUES(wave_height_samples),
      max_wave_height = CASE
        WHEN VALUES(max_wave_height) IS NULL THEN max_wave_height
        WHEN max_wave_height IS NULL THEN VALUES(max_wave_height)
        ELSE GREATEST(max_wave_height, VALUES(max_wave_height)) END,
      max_wind_gust = CASE
        WHEN VALUES(max_wind_gust) IS NULL THEN max_wind_gust
        WHEN max_wind_gust IS NULL THEN VALUES(max_wind_gust)
        ELSE GREATEST(max_wind_gust, VALUES(max_wind_gust)) END,
      updated_at = UTC_TIMESTAMP()`;
}

export class SnapshotRetentionJob {
  constructor({
    database = db,
    retentionDays = env.SNAPSHOT_RETENTION_DAYS,
    batchSize = BATCH_SIZE,
    now = () => new Date(),
    log = logger,
  } = {}) {
    this.database = database;
    this.retentionDays = retentionDays;
    this.batchSize = batchSize;
    this.now = now;
    this.logger = log;
    this.running = false;
  }

  async run() {
    if (this.running) return { skipped: true, reason: 'already_running' };
    this.running = true;
    const cutoff = new Date(this.now().getTime() - this.retentionDays * 86400000);
    let prunedSnapshots = 0;
    try {
      while (true) {
        const connection = await this.database.getConnection();
        try {
          await connection.beginTransaction();
          const [rows] = await connection.execute(
            `SELECT id, beach_id, fetched_at, payload, source_status
             FROM forecast_snapshots
             WHERE fetched_at < ?
             ORDER BY id ASC LIMIT ? FOR UPDATE`,
            [cutoff, this.batchSize],
          );
          if (!rows.length) {
            await connection.commit();
            break;
          }

          const aggregates = aggregateSnapshots(rows);
          if (aggregates.length) {
            await connection.execute(
              aggregateUpsertSql(aggregates.length),
              aggregates.flatMap(aggregateValues),
            );
          }
          const ids = rows.map((row) => row.id);
          await connection.execute(
            `DELETE FROM forecast_snapshots WHERE id IN (${ids.map(() => '?').join(', ')})`,
            ids,
          );
          await connection.commit();
          prunedSnapshots += rows.length;
        } catch (error) {
          await connection.rollback();
          throw error;
        } finally {
          connection.release();
        }
      }

      const summary = {
        skipped: false,
        prunedSnapshots,
        cutoff: cutoff.toISOString(),
        retentionDays: this.retentionDays,
      };
      this.logger.info(summary, 'Forecast snapshot retention completed');
      return summary;
    } catch (error) {
      this.logger.error(
        { err: error.message, prunedSnapshots },
        'Forecast snapshot retention failed',
      );
      throw error;
    } finally {
      this.running = false;
    }
  }
}

export const snapshotRetentionJob = new SnapshotRetentionJob();

export function runSnapshotRetention() {
  return snapshotRetentionJob.run();
}

export { aggregateSnapshots };
