import { beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';

vi.mock('../../src/modules/ai/ai.service.js', () => ({
  aiAdvisoryService: {
    getAdvice: vi.fn().mockResolvedValue({
      summary_ar: 'مستوى الخطر مرتفع. اتبع التعليمات.',
      summary_en: 'Risk is elevated. Follow instructions.',
      advice: [{ ar: 'ابق بعيداً.', en: 'Stay back.' }],
      disclaimer: { ar: 'تنبيه.', en: 'Disclaimer.' },
      generated_at: '2026-11-21T12:00:00.000Z',
      source: 'fallback',
      stale: true,
    }),
    getBrief: vi.fn().mockResolvedValue({
      generated_at: '2026-11-21T12:00:00.000Z',
      hours: 24,
      ranking: [],
      narrative_ar: 'لا توجد بيانات كافية. راجع التحديث لاحقاً.',
      narrative_en: 'Data is limited. Check again later.',
      source: 'fallback',
      stale: true,
    }),
  },
  resolveAdviceUserType: (req) => req.body?.userType || 'swimmer',
}));

vi.mock('../../src/db/connection.js', () => ({
  db: {
    execute: vi.fn().mockResolvedValue([[{ id: 1 }], []]),
  },
  checkDatabase: vi.fn().mockResolvedValue(undefined),
  closeDatabase: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../../src/modules/alerts/subscriptions.service.js', () => ({
  subscriptionService: {
    subscribe: vi.fn().mockResolvedValue({
      id: 4,
      unsubscribeToken: 'a'.repeat(64),
      reactivated: false,
    }),
    unsubscribe: vi.fn().mockResolvedValue({ status: 'unsubscribed' }),
  },
}));

vi.mock('../../src/services/cache/redisClient.js', () => ({
  checkRedis: vi.fn().mockResolvedValue(undefined),
  closeRedis: vi.fn().mockResolvedValue(undefined),
  connectRedis: vi.fn().mockResolvedValue(undefined),
  redis: { isReady: false },
}));

vi.mock('../../src/modules/public/public.service.js', () => ({
  publicService: {
    serializeBeach: vi.fn((beach) => ({
      id: beach.id,
      slug: beach.slug,
      name: { ar: beach.name_ar, en: beach.name_en },
    })),
    getMapForecast: vi.fn().mockResolvedValue({ hour: 3, beaches: [] }),
    getBeachList: vi.fn().mockResolvedValue({
      data: [{ id: 1, slug: 'agami', name: { ar: 'أجامي', en: 'Agami' } }],
      pagination: { limit: 50, offset: 0, total: 1, hasMore: false },
    }),
    getBeachBySlug: vi
      .fn()
      .mockImplementation(async (slug) =>
        slug === 'agami' ? { id: 1, slug, name_ar: 'أجامي', name_en: 'Agami' } : null,
      ),
    getBeachForecast: vi.fn().mockResolvedValue({
      beach: { slug: 'agami' },
      currentConditions: { waveHeight: null },
      currentRisk: { score: 0, level: 'green', factors: [], reasons_ar: [], reasons_en: [] },
      hourly: [],
      outlook: [],
      bestSwimmingWindow: null,
      trendWarnings: [],
      lifeguardStatus: 'not_available',
      stale: true,
      snapshotAgeSeconds: null,
    }),
    getSafestBeaches: vi.fn().mockResolvedValue({
      total: 1,
      data: [{ beach: { slug: 'agami' }, distanceKm: null }],
    }),
    getNearbyHelp: vi.fn().mockResolvedValue({
      services: [],
      emergencyNumbers: {
        ambulance: { number: '123', label: { ar: 'الإسعاف', en: 'Ambulance' } },
        police: { number: '122', label: { ar: 'الشرطة', en: 'Police' } },
        tourismPolice: { number: '126', label: { ar: 'شرطة السياحة', en: 'Tourism Police' } },
      },
    }),
    getAlertsFeed: vi.fn().mockResolvedValue({
      alerts: [],
      announcements: [],
      pagination: { limit: 50, offset: 0, alertsTotal: 0, announcementsTotal: 0 },
    }),
    getRiskModel: vi.fn().mockResolvedValue({ version: 1 }),
  },
}));

let app;
let database;
let subscriptionService;
let aiAdvisoryService;
let publicService;

beforeAll(async () => {
  ({ db: database } = await import('../../src/db/connection.js'));
  ({ subscriptionService } = await import('../../src/modules/alerts/subscriptions.service.js'));
  ({ aiAdvisoryService } = await import('../../src/modules/ai/ai.service.js'));
  ({ publicService } = await import('../../src/modules/public/public.service.js'));
  const module = await import('../../src/app.js');
  app = module.createApp();
});

describe('public API routes', () => {
  it('returns map risk data with the selected hour and cache headers', async () => {
    const response = await request(app).get('/api/v1/forecast?hour=3&lang=ar');
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ language: 'ar', hour: 3, beaches: [] });
    expect(response.headers['cache-control']).toContain('max-age=900');
    expect(response.headers.etag).toBeDefined();

    const conditionalResponse = await request(app)
      .get('/api/v1/forecast?hour=3&lang=ar')
      .set('If-None-Match', response.headers.etag);
    expect(conditionalResponse.status).toBe(304);
  });

  it('validates forecast slider offsets', async () => {
    const response = await request(app).get('/api/v1/forecast?hour=73');
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects invalid risk-field bounding boxes', async () => {
    const response = await request(app).get(
      '/api/v1/map/risk-field?bbox=33.85,31.10,33.75,31.17',
    );
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('returns a generic server error when a slow database query times out', async () => {
    publicService.getMapForecast.mockImplementationOnce(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      throw Object.assign(new Error('database query timed out'), { code: 'ETIMEDOUT' });
    });

    const response = await request(app).get('/api/v1/forecast?hour=1');

    expect(response.status).toBe(500);
    expect(response.body.error.message).toBe('An internal server error occurred');
    expect(response.text).not.toContain('database query timed out');
  });

  it('returns bilingual beach metadata and a forecast detail page', async () => {
    const beachResponse = await request(app).get('/api/v1/beaches/agami');
    expect(beachResponse.status).toBe(200);
    expect(beachResponse.body.data.name).toEqual({ ar: 'أجامي', en: 'Agami' });

    const forecastResponse = await request(app).get('/api/v1/beaches/agami/forecast');
    expect(forecastResponse.status).toBe(200);
    expect(forecastResponse.body.data).toMatchObject({
      stale: true,
      lifeguardStatus: 'not_available',
      hourly: [],
    });
  });

  it('requires location coordinates as a pair for safest beaches', async () => {
    const response = await request(app).get('/api/v1/beaches/safest?lat=31');
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('returns emergency contacts for nearby-help searches', async () => {
    const response = await request(app).get('/api/v1/help/nearest?lat=31&lng=29');
    expect(response.status).toBe(200);
    expect(response.body.emergencyNumbers.ambulance.number).toBe('123');
    expect(response.body.emergencyNumbers.tourismPolice.number).toBe('126');
  });

  it('serves the OpenAPI specification and Swagger UI', async () => {
    const spec = await request(app).get('/docs/openapi.yaml');
    const swagger = await request(app).get('/docs/');
    expect(spec.status).toBe(200);
    expect(spec.text).toContain('openapi: 3.0.3');
    expect(swagger.status).toBe(200);
    expect(swagger.text).toContain('swagger-ui');
  });

  it('selects Arabic from Accept-Language without omitting English fields', async () => {
    const response = await request(app)
      .get('/api/v1/beaches')
      .set('Accept-Language', 'ar-EG, en;q=0.8');
    expect(response.status).toBe(200);
    expect(response.body.language).toBe('ar');
    expect(response.body.data[0].name).toEqual({ ar: 'أجامي', en: 'Agami' });
  });

  it('validates subscription channel data and creates email subscriptions', async () => {
    const invalid = await request(app).post('/api/v1/alerts/subscribe').send({
      beach_id: 1,
      channel: 'email',
      language: 'en',
      min_level: 'orange',
      user_type: 'swimmer',
    });
    expect(invalid.status).toBe(400);

    const valid = await request(app).post('/api/v1/alerts/subscribe').send({
      beach_id: 1,
      channel: 'email',
      email: 'person@example.com',
      language: 'en',
      min_level: 'orange',
      user_type: 'swimmer',
    });
    expect(valid.status).toBe(201);
    expect(valid.body.unsubscribeToken).toHaveLength(64);
  });

  it('supports unsubscribe, VAPID key lookup, and fail-closed cron auth', async () => {
    const unsubscribed = await request(app).delete(`/api/v1/alerts/unsubscribe/${'b'.repeat(64)}`);
    const vapid = await request(app).get('/api/v1/alerts/vapid-public-key');
    const cron = await request(app).post('/api/v1/cron/refresh');

    expect(unsubscribed.status).toBe(200);
    expect(unsubscribed.body.status).toBe('unsubscribed');
    expect(vapid.status).toBe(200);
    expect(vapid.body.publicKey).toBeNull();
    expect(cron.status).toBe(503);
    expect(cron.body.error.code).toBe('CRON_NOT_CONFIGURED');
  });

  it('links verified citizens and uses their stored subscription preferences', async () => {
    database.execute.mockImplementation(async (sql) => {
      if (sql.includes('FROM beaches')) return [[{ id: 1 }], []];
      if (sql.includes('FROM users')) {
        return [
          [
            {
              id: 12,
              email: 'citizen@example.com',
              role: 'citizen',
              preferred_lang: 'ar',
              default_user_type: 'swimmer',
              email_verified_at: new Date('2026-11-21T12:00:00.000Z'),
            },
          ],
          [],
        ];
      }
      return [[{ id: 1 }], []];
    });
    const token = jwt.sign({ sub: 12 }, process.env.JWT_SECRET);

    const response = await request(app)
      .post('/api/v1/alerts/subscribe')
      .set('Authorization', `Bearer ${token}`)
      .send({
        beach_id: 1,
        channel: 'email',
        email: 'person@example.com',
        language: 'en',
        min_level: 'orange',
        user_type: 'swimmer',
      });

    expect(response.status).toBe(201);
    expect(subscriptionService.subscribe).toHaveBeenLastCalledWith(
      expect.objectContaining({
        user_id: 12,
        email: 'citizen@example.com',
        language: 'ar',
        user_type: 'swimmer',
      }),
    );
    database.execute.mockResolvedValue([[{ id: 1 }], []]);
  });

  it('serves public fallback advice and protects the operational brief', async () => {
    const advice = await request(app).post('/api/v1/ai/advice').send({
      beach: 'agami',
      userType: 'swimmer',
      lang: 'en',
    });
    const unauthorizedBrief = await request(app).get('/api/v1/ai/brief');

    expect(advice.status).toBe(200);
    expect(advice.body.source).toBe('fallback');
    expect(advice.body.stale).toBe(true);
    expect(unauthorizedBrief.status).toBe(401);
  });

  it('allows an assigned lifeguard to read only their beach brief', async () => {
    database.execute.mockImplementation(async (sql) => {
      if (sql.includes('FROM beaches')) return [[{ id: 1, slug: 'agami' }], []];
      if (sql.includes('FROM lifeguard_assignments')) return [[{ slug: 'agami' }], []];
      if (sql.includes('FROM users')) {
        return [
          [
            {
              id: 8,
              email: 'lifeguard@example.com',
              role: 'lifeguard',
              is_active: 1,
              email_verified_at: new Date(),
            },
          ],
          [],
        ];
      }
      return [[{ id: 1 }], []];
    });
    const token = jwt.sign({ sub: 8, role: 'lifeguard' }, process.env.JWT_SECRET);

    const response = await request(app)
      .get('/api/v1/ai/brief/beach/agami?hours=12')
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(response.body.source).toBe('fallback');
    expect(aiAdvisoryService.getBrief).toHaveBeenLastCalledWith({
      hours: 12,
      beachSlug: 'agami',
    });
    database.execute.mockResolvedValue([[{ id: 1 }], []]);
  });
});
