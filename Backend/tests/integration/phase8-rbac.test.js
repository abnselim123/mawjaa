import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { env } from '../../src/config/env.js';
import { createCsrfToken } from '../../src/modules/auth/auth.service.js';

vi.mock('../../src/db/connection.js', () => ({
  db: {
    execute: vi.fn(),
    getConnection: vi.fn(),
  },
  checkDatabase: vi.fn().mockResolvedValue(undefined),
  closeDatabase: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../../src/services/cache/redisClient.js', () => ({
  checkRedis: vi.fn().mockResolvedValue(undefined),
  closeRedis: vi.fn().mockResolvedValue(undefined),
  connectRedis: vi.fn().mockResolvedValue(undefined),
  redis: { isReady: false },
}));

vi.mock('../../src/modules/alerts/subscriptions.service.js', () => ({
  subscriptionService: { subscribe: vi.fn(), unsubscribe: vi.fn() },
}));

let app;
let database;
let authService;
const users = {
  10: {
    id: 10,
    email: 'citizen@example.com',
    role: 'citizen',
    display_name: 'Citizen',
    preferred_lang: 'en',
    default_user_type: 'swimmer',
    email_verified_at: null,
    is_active: 1,
  },
  20: {
    id: 20,
    email: 'lifeguard@example.com',
    role: 'lifeguard',
    display_name: 'Lifeguard',
    preferred_lang: 'en',
    default_user_type: 'swimmer',
    email_verified_at: new Date(),
    is_active: 1,
  },
  30: {
    id: 30,
    email: 'admin@example.com',
    role: 'admin',
    display_name: 'Admin',
    preferred_lang: 'en',
    default_user_type: 'swimmer',
    email_verified_at: new Date(),
    is_active: 1,
  },
};

function token(id, forgedRole) {
  return jwt.sign({ sub: id, role: forgedRole }, env.JWT_SECRET, { expiresIn: '5m' });
}

beforeAll(async () => {
  ({ db: database } = await import('../../src/db/connection.js'));
  ({ authService } = await import('../../src/modules/auth/auth.service.js'));
  const { createApp } = await import('../../src/app.js');
  app = createApp();
});

beforeEach(() => {
  database.execute.mockImplementation(async (sql, params = []) => {
    if (sql.includes('FROM users WHERE id = ? AND is_active = 1')) {
      return [[users[Number(params[0])]].filter(Boolean), []];
    }
    if (sql.includes('lifeguard_assignments')) {
      return params[0] === 'agami' ? [[{ id: 1, slug: 'agami' }], []] : [[], []];
    }
    if (sql.includes('FROM beaches WHERE slug = ? AND is_active = 1')) {
      return [[{ id: 1, slug: params[0] }], []];
    }
    if (sql.includes('INSERT INTO density_reports')) return [{ insertId: 77 }, []];
    if (sql.includes('FROM favorite_beaches')) {
      return [
        [
          {
            id: 1,
            slug: 'agami',
            name_ar: 'أجامي',
            name_en: 'Agami',
            sea: 'mediterranean',
            created_at: new Date(),
          },
        ],
        [],
      ];
    }
    if (sql.includes('SELECT id, email, role') && sql.includes('FROM users')) {
      return [[users[30]], []];
    }
    if (sql.includes('SELECT COUNT(*) AS total FROM users')) return [[{ total: 3 }], []];
    if (sql.includes('FROM users ORDER BY id DESC')) return [[users[30]], []];
    return [[], []];
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Phase 8 role matrix and authorization boundaries', () => {
  it('requires authentication for citizen, lifeguard, and admin endpoints', async () => {
    const [favorites, reports, adminUsers] = await Promise.all([
      request(app).get('/api/v1/me/favorites'),
      request(app).post('/api/v1/density-reports').send({
        beach_slug: 'agami',
        crowd_level: 'high',
      }),
      request(app).get('/api/v1/admin/users'),
    ]);

    expect(favorites.status).toBe(401);
    expect(reports.status).toBe(401);
    expect(adminUsers.status).toBe(401);
  });

  it('allows citizens their own endpoints but denies lifeguard and admin routes', async () => {
    const auth = { Authorization: `Bearer ${token(10, 'admin')}` };
    const [favorites, deniedAdmin, deniedLifeguard, unverifiedFavorite] = await Promise.all([
      request(app).get('/api/v1/me/favorites').set(auth),
      request(app).get('/api/v1/admin/users').set(auth),
      request(app)
        .post('/api/v1/density-reports')
        .set(auth)
        .send({ beach_slug: 'agami', crowd_level: 'high' }),
      request(app).post('/api/v1/me/favorites').set(auth).send({ beach: 'agami' }),
    ]);

    expect(favorites.status).toBe(200);
    expect(deniedAdmin.status).toBe(403);
    expect(deniedLifeguard.status).toBe(403);
    expect(unverifiedFavorite.status).toBe(403);
    expect(unverifiedFavorite.body.error.code).toBe('EMAIL_NOT_VERIFIED');
  });

  it('allows lifeguards only assigned-beach reporting and denies citizen/admin endpoints', async () => {
    const auth = { Authorization: `Bearer ${token(20, 'admin')}` };
    const [assigned, unassigned, deniedCitizen, deniedAdmin] = await Promise.all([
      request(app)
        .post('/api/v1/density-reports')
        .set(auth)
        .send({ beach_slug: 'agami', crowd_level: 'high' }),
      request(app)
        .post('/api/v1/density-reports')
        .set(auth)
        .send({ beach_slug: 'stanley', crowd_level: 'high' }),
      request(app).get('/api/v1/me/favorites').set(auth),
      request(app).get('/api/v1/admin/users').set(auth),
    ]);

    expect(assigned.status).toBe(201);
    expect(assigned.body.id).toBe(77);
    expect(unassigned.status).toBe(404);
    expect(unassigned.body.error.code).toBe('BEACH_NOT_FOUND');
    expect(deniedCitizen.status).toBe(403);
    expect(deniedAdmin.status).toBe(403);
  });

  it('allows admins only admin endpoints and ignores forged token roles', async () => {
    const auth = { Authorization: `Bearer ${token(30, 'citizen')}` };
    const [usersList, deniedCitizen, deniedLifeguard] = await Promise.all([
      request(app).get('/api/v1/admin/users').set(auth),
      request(app).get('/api/v1/me/favorites').set(auth),
      request(app)
        .post('/api/v1/density-reports')
        .set(auth)
        .send({ beach_slug: 'agami', crowd_level: 'high' }),
    ]);

    expect(usersList.status).toBe(200);
    expect(deniedCitizen.status).toBe(403);
    expect(deniedLifeguard.status).toBe(403);
  });

  it('rejects unknown role injection during public registration', async () => {
    const response = await request(app).post('/api/v1/auth/register').send({
      email: 'attacker@example.com',
      password: 'StrongPassword12',
      display_name: 'Attacker',
      lang: 'en',
      role: 'superadmin',
    });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(database.execute).not.toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO users'),
      expect.anything(),
    );
  });

  it('requires a valid signed CSRF token bound to the refresh cookie for logout', async () => {
    const refreshToken = 'refresh-cookie-value';
    const csrfToken = createCsrfToken(refreshToken);
    const invalid = await request(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', `mawja_csrf=${csrfToken}; mawja_refresh=${refreshToken}`)
      .set('X-CSRF-Token', 'other-token');
    const valid = await request(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', `mawja_csrf=${csrfToken}; mawja_refresh=${refreshToken}`)
      .set('X-CSRF-Token', csrfToken);

    expect(invalid.status).toBe(403);
    expect(invalid.body.error.code).toBe('CSRF_INVALID');
    expect(valid.status).toBe(204);
  });

  it('keeps verification, reset, and refresh endpoints generic and CSRF-protected', async () => {
    vi.spyOn(authService, 'resendVerification').mockResolvedValue({ accepted: true });
    vi.spyOn(authService, 'forgotPassword').mockResolvedValue({
      message: { ar: 'generic', en: 'generic' },
    });
    vi.spyOn(authService, 'resetPassword').mockResolvedValue({ status: 'password_reset' });
    vi.spyOn(authService, 'rotateRefreshToken').mockResolvedValue({
      accessToken: 'new-access-token',
      refreshToken: 'rotated-refresh-token',
      user: { id: 10, role: 'citizen' },
    });
    const refreshToken = 'refresh-cookie-value';
    const csrfToken = createCsrfToken(refreshToken);

    const [resend, forgot, reset, refreshed] = await Promise.all([
      request(app).post('/api/v1/auth/resend-verification').send({
        email: 'unknown@example.com',
      }),
      request(app).post('/api/v1/auth/forgot-password').send({
        email: 'unknown@example.com',
      }),
      request(app)
        .post('/api/v1/auth/reset-password')
        .send({
          token: 'r'.repeat(32),
          password: 'StrongPassword12',
        }),
      request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', `mawja_csrf=${csrfToken}; mawja_refresh=${refreshToken}`)
        .set('X-CSRF-Token', csrfToken),
    ]);

    expect(resend.status).toBe(202);
    expect(forgot.status).toBe(202);
    expect(forgot.body.message).toEqual({ ar: 'generic', en: 'generic' });
    expect(reset.status).toBe(200);
    expect(refreshed.status).toBe(200);
    expect(authService.rotateRefreshToken).toHaveBeenCalledWith(refreshToken);
  });

  it('preserves public API access and returns 404 for unrelated routes', async () => {
    expect((await request(app).get('/api/v1')).status).toBe(200);
    expect((await request(app).get('/api/v1/not-a-route')).status).toBe(404);
  });
});
