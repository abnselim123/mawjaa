import { describe, expect, it, vi } from 'vitest';
import { processEmailQueue } from '../../src/modules/alerts/emailQueueWorker.js';
import { createEmailNotification } from '../../src/modules/alerts/notificationChannels.js';
import { currentRecord, RiskRefreshService } from '../../src/modules/alerts/refresh.service.js';
import { SubscriptionService } from '../../src/modules/alerts/subscriptions.service.js';
import {
  evaluateRiskTransition,
  isSubscriptionEligible,
} from '../../src/modules/alerts/transition.js';

describe('risk transition and notification eligibility', () => {
  const options = {
    cooldownMinutes: 60,
    hysteresisCycles: 2,
    now: new Date('2026-11-21T12:00:00.000Z'),
  };

  it('logs a worsening immediately but waits for hysteresis before notifying', () => {
    const first = evaluateRiskTransition({
      previousLevel: 'green',
      currentLevel: 'orange',
      ...options,
    });

    expect(first).toMatchObject({
      writeAlertLog: true,
      worsened: true,
      shouldNotify: false,
      pendingLevel: 'orange',
      pendingFromLevel: 'green',
      pendingCycles: 1,
    });
  });

  it('notifies after a stable worsening and suppresses notifications during cooldown', () => {
    const second = evaluateRiskTransition({
      previousLevel: 'orange',
      currentLevel: 'orange',
      pendingLevel: 'orange',
      pendingFromLevel: 'green',
      pendingCycles: 1,
      ...options,
    });
    expect(second.shouldNotify).toBe(true);

    const coolingDown = evaluateRiskTransition({
      previousLevel: 'green',
      currentLevel: 'orange',
      pendingLevel: 'orange',
      pendingFromLevel: 'green',
      pendingCycles: 1,
      lastNotifiedAt: new Date('2026-11-21T11:30:00.000Z'),
      ...options,
    });
    expect(coolingDown.shouldNotify).toBe(false);
    expect(coolingDown.pendingCycles).toBe(2);
  });

  it('sends only worsening transitions at or above the subscription threshold', () => {
    expect(isSubscriptionEligible('orange', 'red', 'yellow')).toBe(true);
    expect(isSubscriptionEligible('red', 'orange', 'yellow')).toBe(false);
    expect(isSubscriptionEligible('yellow', 'yellow', 'green')).toBe(true);
  });

  it('clears a pending worsening when conditions improve before hysteresis completes', () => {
    const first = evaluateRiskTransition({
      previousLevel: 'green',
      currentLevel: 'orange',
      ...options,
    });
    const recovery = evaluateRiskTransition({
      previousLevel: 'orange',
      currentLevel: 'yellow',
      pendingLevel: first.pendingLevel,
      pendingFromLevel: first.pendingFromLevel,
      pendingCycles: first.pendingCycles,
      ...options,
    });
    expect(recovery.writeAlertLog).toBe(true);
    expect(recovery.shouldNotify).toBe(false);
    expect(recovery.pendingLevel).toBeNull();
  });
});

describe('email queue retry worker', () => {
  it('requeues failed email with exponential retry delay and increments attempts', async () => {
    const updates = [];
    const database = {
      execute: vi.fn(async (sql, parameters) => {
        if (sql.includes('SELECT id')) {
          return [
            [{ id: 8, to: 'user@example.com', subject: 'test', body: '<p>test</p>', attempts: 0 }],
            [],
          ];
        }
        if (sql.includes("status = 'sending'")) return [{ affectedRows: 1 }, []];
        updates.push({ sql, parameters });
        return [{ affectedRows: 1 }, []];
      }),
    };
    const now = new Date('2026-11-21T12:00:00.000Z');
    const log = { error: vi.fn() };

    const result = await processEmailQueue({
      database,
      transportFactory: () => ({
        sendMail: async () => {
          throw new Error('SMTP unavailable');
        },
      }),
      logger: log,
      now: () => now,
      maxAttempts: 5,
    });

    expect(result).toEqual({ sent: 0, failed: 0, retried: 1 });
    expect(updates[0].parameters[0]).toBe('pending');
    expect(updates[0].parameters[1]).toBe('SMTP unavailable');
    expect(updates[0].parameters[2].getTime()).toBe(now.getTime() + 60000);
  });

  it('marks a message terminally failed when the max attempt is reached', async () => {
    const updates = [];
    const database = {
      execute: async (sql, parameters) => {
        if (sql.includes('SELECT id')) {
          return [
            [{ id: 9, to: 'user@example.com', subject: 'test', body: '<p>test</p>', attempts: 4 }],
            [],
          ];
        }
        if (sql.includes("status = 'sending'")) return [{ affectedRows: 1 }, []];
        updates.push(parameters);
        return [{ affectedRows: 1 }, []];
      },
    };
    const result = await processEmailQueue({
      database,
      transportFactory: () => ({
        sendMail: async () => {
          throw new Error('permanent');
        },
      }),
      logger: { error: vi.fn() },
      maxAttempts: 5,
    });

    expect(result.failed).toBe(1);
    expect(updates[0][0]).toBe('failed');
  });
});

describe('subscription validation', () => {
  const emailSubscription = {
    beach_id: 1,
    channel: 'email',
    email: ' Person@Example.com ',
    language: 'en',
    min_level: 'orange',
    user_type: 'swimmer',
  };

  it('normalizes email and rejects duplicate active subscriptions', async () => {
    const database = {
      execute: vi.fn().mockResolvedValueOnce([[{ id: 2, is_active: 1 }], []]),
    };
    const service = new SubscriptionService({ database });

    await expect(service.subscribe(emailSubscription)).rejects.toMatchObject({
      code: 'DUPLICATE_SUBSCRIPTION',
      status: 409,
    });
    expect(database.execute.mock.calls[0][1][2]).toBe('person@example.com');
  });

  it('inserts a validated subscription with a fresh unsubscribe token', async () => {
    const database = {
      execute: vi
        .fn()
        .mockResolvedValueOnce([[], []])
        .mockResolvedValueOnce([{ insertId: 7 }, []]),
    };
    const service = new SubscriptionService({ database });

    const result = await service.subscribe(emailSubscription);

    expect(result.id).toBe(7);
    expect(result.unsubscribeToken).toMatch(/^[a-f0-9]{64}$/);
    expect(database.execute.mock.calls[1][1][2]).toBe('person@example.com');
  });

  it('reactivates an inactive email subscription with a fresh unsubscribe token', async () => {
    const database = {
      execute: vi
        .fn()
        .mockResolvedValueOnce([[{ id: 5, is_active: 0 }], []])
        .mockResolvedValueOnce([{ affectedRows: 1 }, []]),
    };
    const service = new SubscriptionService({ database });

    const result = await service.subscribe(emailSubscription);

    expect(result).toMatchObject({ id: 5, reactivated: true });
    expect(result.unsubscribeToken).toMatch(/^[a-f0-9]{64}$/);
    expect(database.execute.mock.calls[1][0]).toContain('SET language = ?, min_level = ?');
  });

  it('surfaces unique-key races as duplicate subscription conflicts', async () => {
    const database = {
      execute: vi
        .fn()
        .mockResolvedValueOnce([[], []])
        .mockRejectedValueOnce(Object.assign(new Error('duplicate key'), { code: 'ER_DUP_ENTRY' })),
    };
    const service = new SubscriptionService({ database });

    await expect(service.subscribe(emailSubscription)).rejects.toMatchObject({
      status: 409,
      code: 'DUPLICATE_SUBSCRIPTION',
    });
  });

  it('returns 404 when an unsubscribe token is absent or already inactive', async () => {
    const database = { execute: vi.fn().mockResolvedValue([{ affectedRows: 0 }, []]) };
    const service = new SubscriptionService({ database });

    await expect(service.unsubscribe('missing')).rejects.toMatchObject({
      status: 404,
      code: 'SUBSCRIPTION_NOT_FOUND',
    });
  });

  it('links account-owned subscriptions and deletes them when requested', async () => {
    const database = {
      execute: vi
        .fn()
        .mockResolvedValueOnce([[], []])
        .mockResolvedValueOnce([{ insertId: 11 }, []])
        .mockResolvedValueOnce([{ affectedRows: 2 }, []]),
    };
    const service = new SubscriptionService({ database });

    await service.subscribe({ ...emailSubscription, user_id: 7 });
    const deleted = await service.deleteSubscriptionsForUser(7);

    expect(database.execute.mock.calls[1][1][8]).toBe(7);
    expect(database.execute.mock.calls[2][0]).toContain('DELETE FROM alert_subscriptions');
    expect(database.execute.mock.calls[2][1]).toEqual([7]);
    expect(deleted).toBe(2);
  });
});

describe('alert email template', () => {
  it('includes bilingual RTL-safe text and a one-click unsubscribe URL', () => {
    const email = createEmailNotification(
      {
        beachName: { ar: 'شاطئ', en: 'Beach' },
        oldLevel: 'green',
        newLevel: 'red',
        score: 90,
        time: '2026-11-21T12:00:00.000Z',
      },
      'https://api.example.com/api/v1/alerts/unsubscribe/token',
    );

    expect(email.body).toContain('dir="rtl"');
    expect(email.body).toContain('Sea safety alert');
    expect(email.body).toContain('/alerts/unsubscribe/token');
    expect(email.subject).toContain('RED');
  });
});

describe('risk refresh persistence', () => {
  it('selects the current hour rather than a closer future hour', () => {
    const series = [
      { time: '2026-11-21T12:00:00.000Z', score: 30 },
      { time: '2026-11-21T13:00:00.000Z', score: 40 },
    ];

    expect(currentRecord(series, new Date('2026-11-21T12:40:00.000Z'))).toBe(series[0]);
  });

  it('writes a transition once and notifies after the configured stable cycle', async () => {
    let state = null;
    const alertLog = [];
    const connection = {
      beginTransaction: vi.fn(),
      commit: vi.fn(),
      rollback: vi.fn(),
      release: vi.fn(),
      execute: vi.fn(async (sql, params) => {
        if (sql.includes('SELECT * FROM risk_current_state')) {
          return [state ? [{ ...state }] : [], []];
        }
        if (sql.includes('INSERT INTO alert_log')) {
          alertLog.push(params);
          return [{ insertId: alertLog.length }, []];
        }
        if (sql.includes('INSERT INTO risk_current_state')) {
          state = {
            level: params[1],
            score: params[2],
            pending_level: params[5],
            pending_from_level: params[6],
            pending_cycles: params[7],
          };
          return [{ affectedRows: 1 }, []];
        }
        return [{ affectedRows: 1 }, []];
      }),
    };
    const service = new RiskRefreshService({
      database: { getConnection: async () => connection },
      now: () => new Date('2026-11-21T12:00:00.000Z'),
    });
    const beach = {
      id: 1,
      slug: 'agami',
      name_ar: 'أجامي',
      name_en: 'Agami',
    };
    const config = {
      alerting: { cooldownMinutes: 60, hysteresisCycles: 2 },
    };
    const risk = (level, score) => ({
      time: '2026-11-21T12:00:00.000Z',
      level,
      score,
      factors: [],
      reasons_ar: [],
      reasons_en: [],
    });

    const initial = await service.persistBeachCycle(beach, [], risk('green', 10), config);
    const change = await service.persistBeachCycle(beach, [], risk('orange', 60), config);
    const stable = await service.persistBeachCycle(beach, [], risk('orange', 60), config);

    expect(initial.transitionEvent).toBeNull();
    expect(change.transitionEvent).toMatchObject({ oldLevel: 'green', newLevel: 'orange' });
    expect(change.notificationEvent).toBeNull();
    expect(stable.transitionEvent).toBeNull();
    expect(stable.notificationEvent).toMatchObject({ oldLevel: 'green', newLevel: 'orange' });
    expect(alertLog).toHaveLength(1);
  });
});
