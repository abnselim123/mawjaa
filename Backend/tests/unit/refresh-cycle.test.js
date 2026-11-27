import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { env } from '../../src/config/env.js';
import {
  createRedisLockManager,
  RiskRefreshService,
} from '../../src/modules/alerts/refresh.service.js';
import { AlertService } from '../../src/modules/alerts/alert.service.js';
import {
  EmailQueueChannel,
  WebPushChannel,
} from '../../src/modules/alerts/notificationChannels.js';

const require = createRequire(import.meta.url);
const riskConfig = require('../../config/risk-weights.json');

const vapidKeys = ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT'];
const originalVapid = Object.fromEntries(vapidKeys.map((key) => [key, env[key]]));

afterEach(() => {
  for (const key of vapidKeys) env[key] = originalVapid[key];
});

function createDatabase(initialState = { level: 'green', score: 10 }) {
  const state = {
    current: { beach_id: 1, ...initialState },
    alertLog: [],
    hourly: [],
    emailQueue: [],
    statements: [],
  };
  const connection = {
    beginTransaction: vi.fn(),
    commit: vi.fn(),
    rollback: vi.fn(),
    release: vi.fn(),
    execute: vi.fn(async (sql, params = []) => {
      state.statements.push({ sql, params, transaction: true });
      if (sql.includes('SELECT * FROM risk_current_state')) {
        return [state.current ? [{ ...state.current }] : [], []];
      }
      if (sql.includes('INSERT INTO risk_hourly')) {
        state.hourly.push({ sql, params });
      } else if (sql.includes('INSERT INTO alert_log')) {
        state.alertLog.push(params);
      } else if (sql.includes('INSERT INTO risk_current_state')) {
        state.current = {
          beach_id: params[0],
          level: params[1],
          score: params[2],
          pending_level: params[5],
          pending_from_level: params[6],
          pending_cycles: params[7],
          last_notified_at: null,
        };
      }
      return [{ affectedRows: 1, insertId: state.alertLog.length }, []];
    }),
  };
  const database = {
    state,
    connection,
    execute: vi.fn(async (sql, params = []) => {
      state.statements.push({ sql, params, transaction: false });
      if (sql.includes('SELECT * FROM beaches')) {
        return [
          [
            {
              id: 1,
              slug: 'agami',
              name_ar: 'أجامي',
              name_en: 'Agami',
              facing_direction_deg: 0,
              has_lifeguard: true,
              lifeguard_hours_open: '08:00:00',
              lifeguard_hours_close: '18:00:00',
            },
          ],
          [],
        ];
      }
      if (sql.includes('FROM alert_subscriptions')) {
        return [
          [
            {
              id: 1,
              beach_id: 1,
              channel: 'email',
              email: 'demo@example.test',
              unsubscribe_token: 'a'.repeat(64),
              min_level: 'orange',
            },
            {
              id: 2,
              beach_id: 1,
              channel: 'webpush',
              push_subscription: { endpoint: 'https://push.example.test' },
              min_level: 'orange',
            },
          ],
          [],
        ];
      }
      if (sql.includes('INSERT INTO email_queue')) state.emailQueue.push(params);
      if (sql.includes('UPDATE risk_current_state') && sql.includes('last_notified_at')) {
        state.current.last_notified_at = params[0];
        state.current.last_notified_level = params[1];
      }
      return [{ affectedRows: 1, insertId: state.emailQueue.length }, []];
    }),
    getConnection: vi.fn(async () => connection),
  };
  return database;
}

describe('risk refresh cycle integrations', () => {
  it('ingests, scores, records a level change, queues email, sends push, and publishes socket data', async () => {
    Object.assign(env, {
      VAPID_PUBLIC_KEY: 'public',
      VAPID_PRIVATE_KEY: 'private',
      VAPID_SUBJECT: 'mailto:security@example.test',
    });
    const database = createDatabase();
    const now = new Date('2026-11-21T12:00:00.000Z');
    const forecast = {
      stale: false,
      hourly: [
        {
          time: now.toISOString(),
          waveHeight: 3.8,
          wavePeriod: 5,
          waveDir: 0,
          swellHeight: 2,
          swellPeriod: 9,
          currentVelocity: 0.9,
          windSpeed: 40,
          windGust: 50,
          windDir: 0,
          weatherCode: 95,
          visibility: 500,
          uv: 7,
          airTemperature: 32,
        },
      ],
    };
    const push = {
      setVapidDetails: vi.fn(),
      sendNotification: vi.fn().mockResolvedValue(undefined),
    };
    const alerts = new AlertService({
      database,
      channels: {
        email: new EmailQueueChannel({ database }),
        webpush: new WebPushChannel({ database, push }),
      },
    });
    const publish = vi.fn();
    const service = new RiskRefreshService({
      database,
      ingestion: {
        ingestAll: vi.fn().mockResolvedValue({ beaches: { ok: 1, failed: 0 } }),
        getBeachForecast: vi.fn().mockResolvedValue(forecast),
      },
      riskConfigLoader: async () => ({
        ...riskConfig,
        alerting: { ...riskConfig.alerting, hysteresisCycles: 1 },
      }),
      alerts,
      publish,
      lockManager: {
        acquire: vi.fn().mockResolvedValue({ distributed: false }),
        release: vi.fn(),
      },
      now: () => now,
      log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });

    const result = await service.run();

    expect(result).toMatchObject({
      skipped: false,
      beaches: { processed: 1, failed: 0 },
      alerts: { transitions: 1, notifications: 2 },
    });
    expect(database.state.hourly).toHaveLength(1);
    expect(database.state.alertLog).toHaveLength(1);
    expect(database.state.emailQueue).toHaveLength(1);
    expect(push.sendNotification).toHaveBeenCalledOnce();
    expect(publish).toHaveBeenCalledWith(
      expect.objectContaining({
        beachSlug: 'agami',
        oldLevel: 'green',
        newLevel: 'red',
        score: expect.any(Number),
      }),
    );
    expect(database.state.current.last_notified_level).toBe('red');
  });

  it('skips locked refreshes and counts beaches without forecast hours as failed', async () => {
    const locked = new RiskRefreshService({
      lockManager: { acquire: vi.fn().mockResolvedValue(null), release: vi.fn() },
      log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });
    await expect(locked.run()).resolves.toEqual({ skipped: true, reason: 'refresh_locked' });

    const database = createDatabase(null);
    const empty = new RiskRefreshService({
      database,
      ingestion: {
        ingestAll: async () => ({ beaches: { ok: 1, failed: 0 } }),
        getBeachForecast: async () => ({ hourly: [], stale: true }),
      },
      riskConfigLoader: async () => riskConfig,
      lockManager: { acquire: async () => ({ distributed: false }), release: vi.fn() },
      log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });
    const result = await empty.run();
    expect(result.beaches).toEqual({ processed: 0, failed: 1 });
  });

  it('acquires, renews, and safely releases a distributed Redis lock', async () => {
    const client = {
      isReady: true,
      set: vi.fn().mockResolvedValue('OK'),
      eval: vi.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(1),
    };
    const manager = createRedisLockManager({
      client,
      connect: vi.fn(),
      log: { warn: vi.fn(), error: vi.fn() },
    });

    const lock = await manager.acquire();
    expect(lock.distributed).toBe(true);
    expect(await manager.renew(lock)).toBe(true);
    await manager.release(lock);
    expect(client.eval).toHaveBeenCalledTimes(2);
  });
});
