import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { env } from '../../src/config/env.js';
import { ingestionService } from '../../src/modules/ingestion/ingestion.service.js';
import { RiskRefreshService } from '../../src/modules/alerts/refresh.service.js';
import { AlertService } from '../../src/modules/alerts/alert.service.js';
import {
  EmailQueueChannel,
  WebPushChannel,
} from '../../src/modules/alerts/notificationChannels.js';

const workflow = vi.hoisted(() => {
  const beach = {
    id: 1,
    slug: 'agami',
    name_ar: 'أجامي',
    name_en: 'Agami',
    sea: 'mediterranean',
    governorate_ar: 'الإسكندرية',
    governorate_en: 'Alexandria',
    lat: '31.0936',
    lng: '29.7681',
    facing_direction_deg: 0,
    has_lifeguard: 1,
    lifeguard_hours_open: '08:00:00',
    lifeguard_hours_close: '18:00:00',
    is_active: 1,
  };
  const state = {
    beaches: [beach],
    users: new Map([
      [
        1,
        {
          id: 1,
          email: 'admin@example.test',
          password_hash: '',
          role: 'admin',
          display_name: 'Admin',
          preferred_lang: 'en',
          default_user_type: 'swimmer',
          email_verified_at: new Date('2026-01-01T00:00:00.000Z'),
          is_active: 1,
          failed_login_count: 0,
          locked_until: null,
        },
      ],
      [
        2,
        {
          id: 2,
          email: 'guard@example.test',
          password_hash: '',
          role: 'lifeguard',
          display_name: 'Guard',
          preferred_lang: 'ar',
          default_user_type: 'swimmer',
          email_verified_at: new Date('2026-01-01T00:00:00.000Z'),
          is_active: 1,
          failed_login_count: 0,
          locked_until: null,
        },
      ],
    ]),
    assignments: [{ user_id: 2, beach_id: 1 }],
    verificationTokens: [],
    refreshTokens: [],
    favorites: [],
    subscriptions: [],
    densityReports: [],
    incidents: [],
    snapshots: [],
    alertLog: [],
    emailQueue: [],
    nextUserId: 3,
    nextId: 1,
    current: { beach_id: 1, level: 'green', score: 10, pending_cycles: 0 },
    cache: new Map(),
  };

  function tuple(rows = [], result = {}) {
    return [result.insertId === undefined && result.affectedRows === undefined ? rows : result, []];
  }

  async function dispatch(sql, params = []) {
    const query = sql.replace(/\s+/g, ' ').trim();
    if (query.startsWith('SELECT id, slug, lat, lng FROM beaches')) {
      return tuple(state.beaches.filter((item) => item.is_active));
    }
    if (query.startsWith('INSERT INTO users')) {
      const [
        email,
        passwordHash,
        displayName,
        firstName,
        lastName,
        language,
      ] = params;
      const id = state.nextUserId++;
      state.users.set(id, {
        id,
        email,
        password_hash: passwordHash,
        role: 'citizen',
        display_name: displayName,
        first_name: firstName,
        last_name: lastName,
        preferred_lang: language,
        default_user_type: 'swimmer',
        email_verified_at: null,
        is_active: 1,
        failed_login_count: 0,
        locked_until: null,
      });
      return tuple([], { insertId: id });
    }
    if (query.startsWith('UPDATE email_verification_tokens')) {
      const [identifier] = params;
      for (const token of state.verificationTokens) {
        if (
          query.includes('WHERE user_id = ?')
            ? token.user_id === identifier
            : token.id === identifier
        ) {
          token.used_at = new Date();
        }
      }
      return tuple([], { affectedRows: 1 });
    }
    if (query.startsWith('INSERT INTO email_verification_tokens')) {
      const [userId, tokenHash, expiresAt] = params;
      const id = state.nextId++;
      state.verificationTokens.push({
        id,
        user_id: userId,
        token_hash: tokenHash,
        expires_at: expiresAt,
      });
      return tuple([], { insertId: id });
    }
    if (query.startsWith('SELECT id, user_id FROM email_verification_tokens')) {
      const token = state.verificationTokens.find(
        (item) => item.token_hash === params[0] && !item.used_at,
      );
      return tuple(token ? [{ id: token.id, user_id: token.user_id }] : []);
    }
    if (query.startsWith('UPDATE users SET email_verified_at')) {
      const user = state.users.get(params[0]);
      if (user) user.email_verified_at = new Date();
      return tuple([], { affectedRows: user ? 1 : 0 });
    }
    if (query.startsWith('SELECT id, email, password_hash') && query.includes('WHERE email = ?')) {
      const user = [...state.users.values()].find((item) => item.email === params[0]);
      return tuple(user ? [{ ...user }] : []);
    }
    if (query.startsWith('SELECT id, email, role') && query.includes('WHERE id = ?')) {
      const user = state.users.get(Number(params[0]));
      return tuple(user?.is_active ? [{ ...user }] : []);
    }
    if (query.startsWith('UPDATE users SET failed_login_count = 0')) {
      const user = state.users.get(Number(params.at(-1)));
      if (user) {
        user.failed_login_count = 0;
        user.locked_until = null;
      }
      return tuple([], { affectedRows: user ? 1 : 0 });
    }
    if (query.startsWith('INSERT INTO refresh_tokens')) {
      state.refreshTokens.push(params);
      return tuple([], { insertId: state.nextId++ });
    }
    if (query.startsWith('INSERT INTO email_queue')) {
      state.emailQueue.push({
        id: state.nextId++,
        to: params[0],
        subject: params[1],
        body: params[2],
      });
      return tuple([], { insertId: state.nextId - 1 });
    }
    if (query.startsWith('SELECT config FROM risk_config')) return tuple([]);
    if (query.startsWith('SELECT * FROM risk_current_state')) {
      return tuple(state.current ? [{ ...state.current }] : []);
    }
    if (query.includes('JOIN lifeguard_assignments')) {
      const assigned = state.assignments.some(
        (item) => item.user_id === Number(params[1]) && item.beach_id === state.beaches[0].id,
      );
      return tuple(assigned ? [{ id: beach.id, slug: beach.slug }] : []);
    }
    if (query.startsWith('SELECT id, slug FROM beaches WHERE slug = ?')) {
      const row = state.beaches.find((item) => item.slug === params[0] && item.is_active);
      return tuple(row ? [{ id: row.id, slug: row.slug }] : []);
    }
    if (query.startsWith('SELECT id FROM beaches WHERE slug = ?')) {
      const row = state.beaches.find((item) => item.slug === params[0] && item.is_active);
      return tuple(row ? [{ id: row.id }] : []);
    }
    if (query.startsWith('SELECT id FROM beaches WHERE id = ?')) {
      const row = state.beaches.find((item) => item.id === Number(params[0]) && item.is_active);
      return tuple(row ? [{ id: row.id }] : []);
    }
    if (query.startsWith('INSERT INTO favorite_beaches')) {
      state.favorites.push({
        user_id: params[0],
        beach_id: params[1],
        created_at: new Date(),
      });
      return tuple([], { affectedRows: 1 });
    }
    if (query.startsWith('SELECT * FROM beaches WHERE is_active = 1')) {
      return tuple(state.beaches.filter((item) => item.is_active));
    }
    if (query.startsWith('SELECT b.* FROM favorite_beaches')) {
      return tuple(
        state.favorites
          .filter((item) => item.user_id === Number(params[0]))
          .map((item) => state.beaches.find((row) => row.id === item.beach_id))
          .filter(Boolean),
      );
    }
    if (query.startsWith('SELECT b.id, b.slug, b.name_ar') && query.includes('favorite_beaches')) {
      return tuple(
        state.favorites
          .filter((item) => item.user_id === Number(params[0]))
          .map((item) => {
            const row = state.beaches.find((entry) => entry.id === item.beach_id);
            return { ...row, created_at: item.created_at };
          })
          .filter(Boolean),
      );
    }
    if (query.startsWith('SELECT id, is_active FROM alert_subscriptions')) {
      const [beachId, channel, value] = params;
      const row = state.subscriptions.find((item) => {
        const channelValue = channel === 'email' ? item.email : item.push_endpoint;
        return item.beach_id === beachId && item.channel === channel && channelValue === value;
      });
      return tuple(row ? [{ id: row.id, is_active: row.is_active }] : []);
    }
    if (query.startsWith('INSERT INTO alert_subscriptions')) {
      const [beachId, channel, email, push, endpoint, language, minimum, userType, userId, token] =
        params;
      const id = state.nextId++;
      state.subscriptions.push({
        id,
        beach_id: beachId,
        channel,
        email,
        push_subscription: push,
        push_endpoint: endpoint,
        language,
        min_level: minimum,
        user_type: userType,
        user_id: userId,
        unsubscribe_token: token,
        is_active: 1,
      });
      return tuple([], { insertId: id });
    }
    if (query.startsWith('SELECT id, beach_id, channel, email')) {
      return tuple(
        state.subscriptions.filter((item) => item.is_active && item.beach_id === params[0]),
      );
    }
    if (query.startsWith('INSERT INTO forecast_snapshots')) {
      const [beachId, fetchedAt, payload, sourceStatus] = params;
      const id = state.nextId++;
      state.snapshots.push({
        id,
        beach_id: beachId,
        fetched_at: fetchedAt,
        payload: typeof payload === 'string' ? JSON.parse(payload) : payload,
        source_status: sourceStatus,
      });
      return tuple([], { insertId: id });
    }
    if (query.startsWith('SELECT id, payload, fetched_at FROM forecast_snapshots')) {
      const rows = state.snapshots
        .filter((item) => item.beach_id === Number(params[0]) && item.source_status !== 'error')
        .sort((a, b) => b.fetched_at - a.fetched_at);
      return tuple(rows.slice(0, 1));
    }
    if (query.startsWith('INSERT INTO density_reports')) {
      const [beachId, userId, crowdLevel] = params;
      const id = state.nextId++;
      state.densityReports.push({
        id,
        beach_id: beachId,
        reported_by: userId,
        crowd_level: crowdLevel,
        created_at: new Date(),
      });
      return tuple([], { insertId: id });
    }
    if (query.startsWith('SELECT id FROM forecast_snapshots')) {
      const snapshot = state.snapshots.at(-1);
      return tuple(snapshot ? [{ id: snapshot.id }] : []);
    }
    if (query.startsWith('INSERT INTO incidents')) {
      const [beachId, occurredAt, type, severity, description, reporter, snapshotId] = params;
      const id = state.nextId++;
      state.incidents.push({
        id,
        beach_id: beachId,
        occurred_at: occurredAt,
        type,
        severity,
        description,
        reported_by: reporter,
        nearest_risk_snapshot_id: snapshotId,
      });
      return tuple([], { insertId: id });
    }
    if (query.startsWith('SELECT i.id, i.occurred_at, i.type, i.severity, i.beach_id')) {
      return tuple(
        state.incidents.map((incident) => {
          const row = state.beaches.find((item) => item.id === incident.beach_id);
          const snapshot = state.snapshots.find(
            (item) => item.id === incident.nearest_risk_snapshot_id,
          );
          return {
            ...incident,
            slug: row.slug,
            name_ar: row.name_ar,
            name_en: row.name_en,
            facing_direction_deg: row.facing_direction_deg,
            has_lifeguard: row.has_lifeguard,
            lifeguard_hours_open: row.lifeguard_hours_open,
            lifeguard_hours_close: row.lifeguard_hours_close,
            payload: snapshot?.payload ?? null,
          };
        }),
      );
    }
    if (query.startsWith('SELECT beach_id, crowd_level, created_at FROM density_reports')) {
      return tuple(state.densityReports);
    }
    if (query.startsWith('SELECT al.id') && query.includes('FROM alert_log al JOIN beaches')) {
      return tuple(
        state.alertLog.map((row) => ({
          ...row,
          slug: beach.slug,
          name_ar: beach.name_ar,
          name_en: beach.name_en,
        })),
      );
    }
    if (query.startsWith('SELECT COUNT(*) AS total FROM alert_log')) {
      return tuple([{ total: state.alertLog.length }]);
    }
    if (query.startsWith('SELECT a.id') && query.includes('FROM announcements')) return tuple([]);
    if (query.startsWith('SELECT COUNT(*) AS total FROM announcements'))
      return tuple([{ total: 0 }]);
    if (query.startsWith('INSERT INTO risk_hourly')) return tuple([], { affectedRows: 1 });
    if (query.startsWith('INSERT INTO alert_log')) {
      const [beachId, fromLevel, toLevel, score, createdAt] = params;
      state.alertLog.push({
        id: state.nextId++,
        beach_id: beachId,
        from_level: fromLevel,
        to_level: toLevel,
        score,
        created_at: createdAt,
      });
      return tuple([], { insertId: state.nextId - 1 });
    }
    if (query.startsWith('INSERT INTO risk_current_state')) {
      state.current = {
        beach_id: params[0],
        level: params[1],
        score: params[2],
        pending_level: params[5],
        pending_from_level: params[6],
        pending_cycles: params[7],
        last_notified_at: null,
      };
      return tuple([], { affectedRows: 1 });
    }
    if (query.startsWith('UPDATE risk_current_state') && query.includes('last_notified_at')) {
      state.current.last_notified_at = params[0];
      state.current.last_notified_level = params[1];
      return tuple([], { affectedRows: 1 });
    }
    if (query.startsWith('DELETE FROM alert_subscriptions')) {
      return tuple([], { affectedRows: 1 });
    }
    return tuple([]);
  }

  const connection = {
    beginTransaction: async () => undefined,
    commit: async () => undefined,
    rollback: async () => undefined,
    release: () => undefined,
    execute: dispatch,
  };
  const db = {
    execute: dispatch,
    query: dispatch,
    getConnection: async () => connection,
  };
  return { state, db };
});

vi.mock('../../src/db/connection.js', () => ({
  db: workflow.db,
  checkDatabase: vi.fn(),
  closeDatabase: vi.fn(),
}));

vi.mock('../../src/services/cache/cache.js', () => ({
  get: async (key) => workflow.state.cache.get(key) ?? null,
  set: async (key, value) => {
    workflow.state.cache.set(key, value);
    return true;
  },
  del: async (key) => workflow.state.cache.delete(key),
}));

vi.mock('../../src/services/cache/redisClient.js', () => ({
  redis: { isReady: false },
  connectRedis: vi.fn(),
  checkRedis: vi.fn(),
  closeRedis: vi.fn(),
}));

let app;

beforeAll(async () => {
  const { createApp } = await import('../../src/app.js');
  app = createApp();
});

beforeEach(() => {
  workflow.state.cache.clear();
  workflow.state.verificationTokens.length = 0;
  workflow.state.refreshTokens.length = 0;
  workflow.state.favorites.length = 0;
  workflow.state.subscriptions.length = 0;
  workflow.state.densityReports.length = 0;
  workflow.state.incidents.length = 0;
  workflow.state.snapshots.length = 0;
  workflow.state.alertLog.length = 0;
  workflow.state.emailQueue.length = 0;
  workflow.state.current = {
    beach_id: 1,
    level: 'green',
    score: 10,
    pending_level: null,
    pending_from_level: null,
    pending_cycles: 0,
    last_notified_at: null,
  };
  workflow.state.users.delete(3);
  workflow.state.nextUserId = 3;
  workflow.state.nextId = 1;
});

function localDateHour(date) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Cairo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(date)
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:00`;
}

function stormResponses(now) {
  const currentHour = new Date(now);
  currentHour.setUTCMinutes(0, 0, 0);
  const time = Array.from({ length: 6 }, (_, index) =>
    localDateHour(new Date(currentHour.getTime() + index * 3600000)),
  );
  return {
    marine: [
      {
        latitude: 31.0936,
        longitude: 29.7681,
        hourly: {
          time,
          wave_height: [3.8, 3.8, 2.4, 1.2, 0.8, 0.5],
          wave_period: [5, 5, 6, 8, 8, 8],
          wave_direction: [0, 0, 0, 0, 0, 0],
          swell_wave_height: [2, 2, 1.5, 1, 0.8, 0.5],
          swell_wave_period: [9, 9, 9, 9, 8, 8],
          swell_wave_direction: [0, 0, 0, 0, 0, 0],
          ocean_current_velocity: [0.9, 0.9, 0.7, 0.4, 0.2, 0.1],
          ocean_current_direction: [0, 0, 0, 0, 0, 0],
          sea_surface_temperature: [24, 24, 24, 24, 24, 24],
        },
      },
    ],
    forecast: [
      {
        latitude: 31.0936,
        longitude: 29.7681,
        hourly: {
          time,
          wind_speed_10m: [40, 40, 30, 20, 10, 10],
          wind_gusts_10m: [50, 50, 38, 25, 12, 12],
          wind_direction_10m: [0, 0, 0, 0, 0, 0],
          precipitation: [0, 0, 0, 0, 0, 0],
          weather_code: [95, 95, 3, 2, 1, 1],
          visibility: [500, 500, 5000, 10000, 20000, 20000],
          uv_index: [3, 3, 3, 2, 2, 2],
          temperature_2m: [27, 27, 27, 26, 26, 26],
        },
      },
    ],
  };
}

describe('Phase 9 end-to-end operational workflow', () => {
  it('runs Open-Meteo through forecasts, alerts, citizen and lifeguard flows, and admin analysis', async () => {
    const now = new Date();
    const responses = stormResponses(now);
    ingestionService.openMeteo = {
      requestMarine: vi.fn().mockResolvedValue(responses.marine),
      requestForecast: vi.fn().mockResolvedValue(responses.forecast),
    };

    const registration = await request(app).post('/api/v1/auth/register').send({
      email: 'citizen@example.test',
      password: 'StrongPassword123',
      display_name: 'Citizen',
      lang: 'en',
      role: 'superadmin',
    });
    expect(registration.status).toBe(400);
    expect(workflow.state.users.has(3)).toBe(false);

    const acceptedRegistration = await request(app).post('/api/v1/auth/register').send({
      email: 'citizen@example.test',
      password: 'StrongPassword123',
      display_name: 'Citizen',
      lang: 'en',
    });
    expect(acceptedRegistration.status).toBe(202);
    expect(workflow.state.users.get(3)?.role).toBe('citizen');
    const verificationEmail = workflow.state.emailQueue.find(
      (row) => row.to === 'citizen@example.test',
    );
    const verificationToken = verificationEmail.body.match(/<code>([^<]+)<\/code>/)[1];
    const verification = await request(app).post('/api/v1/auth/verify-email').send({
      token: verificationToken,
    });
    expect(verification.body.status).toBe('verified');

    const login = await request(app).post('/api/v1/auth/login').send({
      email: 'citizen@example.test',
      password: 'StrongPassword123',
    });
    expect(login.status).toBe(200);
    const citizenAuth = { Authorization: `Bearer ${login.body.accessToken}` };

    const favorite = await request(app)
      .post('/api/v1/me/favorites')
      .set(citizenAuth)
      .send({ beach: 'agami' });
    expect(favorite.status).toBe(201);
    const linkedSubscription = await request(app)
      .post('/api/v1/me/subscriptions')
      .set(citizenAuth)
      .send({ beach: 'agami', channel: 'email', min_level: 'orange' });
    expect(linkedSubscription.status).toBe(201);

    const pushSubscription = await request(app)
      .post('/api/v1/alerts/subscribe')
      .send({
        beach_id: 1,
        channel: 'webpush',
        push_subscription: {
          endpoint: 'https://push.example.test/subscription',
          keys: { p256dh: 'public-key', auth: 'auth-key' },
        },
        language: 'en',
        min_level: 'orange',
        user_type: 'swimmer',
      });
    expect(pushSubscription.status).toBe(201);

    const ingestion = await ingestionService.ingestAll();
    expect(ingestion.beaches).toMatchObject({ ok: 1, failed: 0 });

    Object.assign(env, {
      VAPID_PUBLIC_KEY: 'test-public',
      VAPID_PRIVATE_KEY: 'test-private',
      VAPID_SUBJECT: 'mailto:security@example.test',
    });
    const push = {
      setVapidDetails: vi.fn(),
      sendNotification: vi.fn().mockResolvedValue(undefined),
    };
    const alerts = new AlertService({
      database: workflow.db,
      channels: {
        email: new EmailQueueChannel({ database: workflow.db }),
        webpush: new WebPushChannel({ database: workflow.db, push }),
      },
    });
    const socketEvents = [];
    const configModule = await import('../../src/config/riskWeights.js');
    const config = await configModule.loadRiskConfig();
    const refresh = new RiskRefreshService({
      database: workflow.db,
      ingestion: ingestionService,
      riskConfigLoader: async () => ({
        ...config,
        alerting: { ...config.alerting, hysteresisCycles: 1 },
      }),
      alerts,
      publish: (event) => socketEvents.push(event),
      lockManager: {
        acquire: async () => ({ distributed: false }),
        release: async () => undefined,
      },
      now: () => now,
      log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });
    const refreshed = await refresh.run();
    expect(refreshed.alerts).toMatchObject({ transitions: 1, notifications: 2 });
    expect(workflow.state.alertLog).toHaveLength(1);
    expect(workflow.state.emailQueue.some((row) => row.subject.includes('RED'))).toBe(true);
    expect(push.sendNotification).toHaveBeenCalledOnce();
    expect(socketEvents[0]).toMatchObject({
      beachSlug: 'agami',
      oldLevel: 'green',
      newLevel: 'red',
    });

    const mapForecast = await request(app).get('/api/v1/forecast');
    expect(mapForecast.status).toBe(200);
    expect(mapForecast.body.beaches[0]).toMatchObject({ level: 'red', stale: false });

    const adminToken = jwt.sign({ sub: '1' }, env.JWT_SECRET);
    const deployment = await request(app)
      .get('/api/v1/admin/deployment?hours=12')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(deployment.status).toBe(200);
    expect(deployment.body.ranking[0]).toMatchObject({ beach: { slug: 'agami' }, level: 'red' });

    const lifeguardToken = jwt.sign({ sub: '2' }, env.JWT_SECRET);
    const density = await request(app)
      .post('/api/v1/density-reports')
      .set('Authorization', `Bearer ${lifeguardToken}`)
      .send({ beach_slug: 'agami', crowd_level: 'high' });
    expect(density.status).toBe(201);

    const incident = await request(app)
      .post('/api/v1/incidents')
      .set('Authorization', `Bearer ${lifeguardToken}`)
      .send({
        beach_slug: 'agami',
        occurred_at: now.toISOString(),
        type: 'near_drowning',
        severity: 'high',
        description: 'Rescue completed',
      });
    expect(incident.status).toBe(201);
    expect(incident.body.risk_snapshot_id).toBe(workflow.state.snapshots.at(-1).id);

    const analysis = await request(app)
      .get('/api/v1/admin/incidents/analysis')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(analysis.status).toBe(200);
    expect(analysis.body.incidents[0]).toMatchObject({
      type: 'near_drowning',
      risk_level: 'red',
      beach: { slug: 'agami' },
    });

    const citizenFavorites = await request(app).get('/api/v1/me/favorites').set(citizenAuth);
    expect(citizenFavorites.body.data).toHaveLength(1);
  });
});
