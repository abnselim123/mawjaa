import { randomUUID } from 'node:crypto';
import { db } from '../../db/connection.js';
import { loadRiskConfig } from '../../config/riskWeights.js';
import { redis, connectRedis } from '../../services/cache/redisClient.js';
import { ingestionService } from '../ingestion/ingestion.service.js';
import { computeSeries } from '../risk/riskEngine.js';
import { emitRiskUpdate } from '../../realtime/socket.js';
import { logger } from '../../utils/logger.js';
import { alertService } from './alert.service.js';
import { evaluateRiskTransition } from './transition.js';

const LOCK_KEY = 'mawja:lock:risk-refresh';
const LOCK_TTL_SECONDS = 35 * 60;
const KNOWN_LEVELS = new Set(['green', 'yellow', 'orange', 'red']);

export function createRedisLockManager({
  client = redis,
  connect = connectRedis,
  log = logger,
} = {}) {
  return {
    async acquire() {
      try {
        await connect();
        if (!client.isReady) {
          log.warn('Redis is unavailable; skipping refresh because a distributed lock is required');
          return null;
        }
        const token = randomUUID();
        const result = await client.set(LOCK_KEY, token, {
          NX: true,
          EX: LOCK_TTL_SECONDS,
        });
        return result === 'OK' ? { token, distributed: true } : null;
      } catch (error) {
        log.error({ err: error.message }, 'Redis refresh lock unavailable; skipping refresh');
        return null;
      }
    },

    async release(lock) {
      if (!lock?.distributed || !client.isReady) return;
      await client.eval(
        "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
        { keys: [LOCK_KEY], arguments: [lock.token] },
      );
    },

    async renew(lock) {
      if (!lock?.distributed || !client.isReady) return false;
      const renewed = await client.eval(
        "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('expire', KEYS[1], ARGV[2]) else return 0 end",
        { keys: [LOCK_KEY], arguments: [lock.token, String(LOCK_TTL_SECONDS)] },
      );
      return renewed === 1;
    },
  };
}

export function currentRecord(series, now) {
  const valid = series.filter(
    (item) => item.time && Number.isFinite(new Date(item.time).getTime()),
  );
  if (valid.length === 0) return null;
  const target = now.getTime();
  const elapsed = valid.filter((item) => new Date(item.time).getTime() <= target);
  return (elapsed.length ? elapsed : valid).reduce((closest, item) =>
    elapsed.length
      ? new Date(item.time).getTime() > new Date(closest.time).getTime()
        ? item
        : closest
      : new Date(item.time).getTime() < new Date(closest.time).getTime()
        ? item
        : closest,
  );
}

function dbBeach(row) {
  return {
    ...row,
    has_lifeguard: Boolean(row.has_lifeguard),
    facing_direction_deg: Number(row.facing_direction_deg),
  };
}

function alertCopy(event) {
  const names = {
    green: { ar: 'أخضر', en: 'Green' },
    yellow: { ar: 'أصفر', en: 'Yellow' },
    orange: { ar: 'برتقالي', en: 'Orange' },
    red: { ar: 'أحمر', en: 'Red' },
  };
  const oldLevel = names[event.oldLevel];
  const newLevel = names[event.newLevel];
  return {
    ...event,
    titleAr: `تنبيه سلامة بحرية - ${event.beachName.ar}`,
    titleEn: `Sea safety alert - ${event.beachName.en}`,
    bodyAr: `تغير مستوى الخطر من ${oldLevel.ar} إلى ${newLevel.ar}. درجة الخطر ${event.score} من 100.`,
    bodyEn: `Risk level changed from ${oldLevel.en} to ${newLevel.en}. Risk score ${event.score} of 100.`,
  };
}

export class RiskRefreshService {
  constructor({
    database = db,
    ingestion = ingestionService,
    riskConfigLoader = loadRiskConfig,
    alerts = alertService,
    publish = emitRiskUpdate,
    lockManager = createRedisLockManager(),
    log = logger,
    now = () => new Date(),
  } = {}) {
    this.database = database;
    this.ingestion = ingestion;
    this.riskConfigLoader = riskConfigLoader;
    this.alerts = alerts;
    this.publish = publish;
    this.lockManager = lockManager;
    this.logger = log;
    this.now = now;
    this.running = false;
  }

  async run() {
    if (this.running) return { skipped: true, reason: 'already_running' };
    this.running = true;
    const startedAt = Date.now();
    let lock;
    let lockHeartbeat;
    let lockLost = false;

    try {
      lock = await this.lockManager.acquire();
      if (!lock) return { skipped: true, reason: 'refresh_locked' };
      if (lock.distributed && this.lockManager.renew) {
        lockHeartbeat = setInterval(() => {
          this.lockManager
            .renew(lock)
            .then((renewed) => {
              if (!renewed) {
                lockLost = true;
                this.logger.error('Risk refresh distributed lock renewal failed');
              }
            })
            .catch((error) => {
              lockLost = true;
              this.logger.error({ err: error.message }, 'Risk refresh lock heartbeat failed');
            });
        }, 60 * 1000);
        lockHeartbeat.unref();
      }

      const ingestionSummary = await this.ingestion.ingestAll();
      const [beaches] = await this.database.execute(
        'SELECT * FROM beaches WHERE is_active = 1 ORDER BY id ASC',
      );
      const config = await this.riskConfigLoader();
      const summary = {
        skipped: false,
        beaches: { processed: 0, failed: 0 },
        ingestion: ingestionSummary,
        alerts: { transitions: 0, notifications: 0 },
      };

      for (const rawBeach of beaches) {
        if (lockLost) throw new Error('Risk refresh distributed lock was lost');
        const beach = dbBeach(rawBeach);
        try {
          const stored = await this.ingestion.getBeachForecast(beach.id);
          const riskSeries = computeSeries(
            beach,
            Array.isArray(stored.hourly) ? stored.hourly : [],
            config,
          );
          const current = currentRecord(riskSeries, this.now());
          if (!current) {
            summary.beaches.failed += 1;
            this.logger.warn({ beachId: beach.id, slug: beach.slug }, 'No forecast hours to score');
            continue;
          }

          const cycleResult = await this.persistBeachCycle(beach, riskSeries, current, config);
          summary.beaches.processed += 1;
          if (cycleResult.transitionEvent) {
            summary.alerts.transitions += 1;
            try {
              this.publish(cycleResult.transitionEvent);
            } catch (error) {
              this.logger.error(
                { beachId: beach.id, err: error.message },
                'Socket risk update failed',
              );
            }
          }
          if (cycleResult.notificationEvent) {
            try {
              const notification = await this.alerts.notifyWorsening(
                alertCopy({
                  ...cycleResult.notificationEvent,
                  beachName: { ar: beach.name_ar, en: beach.name_en },
                }),
              );
              if (notification.sent > 0) {
                await this.database.execute(
                  `UPDATE risk_current_state
                   SET last_notified_at = ?, last_notified_level = ?,
                       pending_level = NULL, pending_from_level = NULL,
                       pending_cycles = 0, updated_at = UTC_TIMESTAMP()
                   WHERE beach_id = ?`,
                  [this.now(), cycleResult.notificationEvent.newLevel, beach.id],
                );
                summary.alerts.notifications += notification.sent;
              }
            } catch (error) {
              this.logger.error(
                { beachId: beach.id, err: error.message },
                'Worsening-risk notifications failed',
              );
            }
          }
        } catch (error) {
          summary.beaches.failed += 1;
          this.logger.error(
            { beachId: beach.id, slug: beach.slug, err: error.message },
            'Beach risk refresh failed',
          );
        }
      }

      if (lockLost) throw new Error('Risk refresh distributed lock was lost');
      summary.durationMs = Date.now() - startedAt;
      this.logger.info(summary, 'Risk refresh cycle completed');
      return summary;
    } catch (error) {
      this.logger.error(
        { durationMs: Date.now() - startedAt, err: error.message },
        'Risk refresh cycle failed',
      );
      throw error;
    } finally {
      if (lockHeartbeat) clearInterval(lockHeartbeat);
      try {
        if (lock) await this.lockManager.release(lock);
      } catch (error) {
        this.logger.error({ err: error.message }, 'Unable to release risk refresh lock');
      }
      this.running = false;
    }
  }

  async persistBeachCycle(beach, series, current, config) {
    const connection = await this.database.getConnection();
    const computedAt = this.now();
    let transitionEvent = null;
    let notificationEvent = null;
    try {
      await connection.beginTransaction();
      const [stateRows] = await connection.execute(
        'SELECT * FROM risk_current_state WHERE beach_id = ? FOR UPDATE',
        [beach.id],
      );
      const state = stateRows[0] || null;

      const validSeries = series.filter(
        (item) => item.time && Number.isFinite(new Date(item.time).getTime()),
      );
      if (validSeries.length) {
        const placeholders = validSeries.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ');
        const values = validSeries.flatMap((item) => [
          beach.id,
          new Date(item.time),
          item.score,
          item.level,
          JSON.stringify(item.factors),
          JSON.stringify(item.reasons_ar),
          JSON.stringify(item.reasons_en),
          computedAt,
          computedAt,
          computedAt,
        ]);
        await connection.execute(
          `INSERT INTO risk_hourly
           (beach_id, forecast_time, score, level, factors, reasons_ar, reasons_en,
            computed_at, created_at, updated_at)
           VALUES ${placeholders}
           ON DUPLICATE KEY UPDATE
             score = VALUES(score), level = VALUES(level), factors = VALUES(factors),
             reasons_ar = VALUES(reasons_ar), reasons_en = VALUES(reasons_en),
             computed_at = VALUES(computed_at), updated_at = VALUES(updated_at)`,
          values,
        );
      }

      const transition = evaluateRiskTransition({
        previousLevel: state?.level ?? null,
        currentLevel: current.level,
        pendingLevel: state?.pending_level ?? null,
        pendingFromLevel: state?.pending_from_level ?? null,
        pendingCycles: Number(state?.pending_cycles || 0),
        lastNotifiedAt: state?.last_notified_at ?? null,
        now: computedAt,
        cooldownMinutes: config.alerting.cooldownMinutes,
        hysteresisCycles: config.alerting.hysteresisCycles,
      });

      if (transition.writeAlertLog) {
        await connection.execute(
          `INSERT INTO alert_log (beach_id, from_level, to_level, score, created_at)
           VALUES (?, ?, ?, ?, ?)`,
          [beach.id, state.level, current.level, current.score, computedAt],
        );
        transitionEvent = {
          beachId: beach.id,
          beachSlug: beach.slug,
          oldLevel: state.level,
          newLevel: current.level,
          score: current.score,
          time: current.time,
        };
      }
      if (transition.shouldNotify) {
        notificationEvent = {
          beachId: beach.id,
          beachSlug: beach.slug,
          oldLevel: transition.pendingFromLevel,
          newLevel: current.level,
          score: current.score,
          time: current.time,
        };
      }

      await connection.execute(
        `INSERT INTO risk_current_state
         (beach_id, level, score, forecast_time, computed_at,
          pending_level, pending_from_level, pending_cycles)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           changed_at = IF(level <> VALUES(level), VALUES(computed_at), changed_at),
           level = VALUES(level), score = VALUES(score),
           forecast_time = VALUES(forecast_time), computed_at = VALUES(computed_at),
           pending_level = VALUES(pending_level),
           pending_from_level = VALUES(pending_from_level),
           pending_cycles = VALUES(pending_cycles),
           updated_at = VALUES(computed_at)`,
        [
          beach.id,
          current.level,
          current.score,
          new Date(current.time),
          computedAt,
          transition.pendingLevel,
          transition.pendingFromLevel,
          transition.pendingCycles,
        ],
      );
      await connection.commit();
      return { transitionEvent, notificationEvent };
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }
}

export const riskRefreshService = new RiskRefreshService();

export function runRefreshCycle() {
  return riskRefreshService.run();
}

export { KNOWN_LEVELS };
