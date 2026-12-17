import { describe, expect, it, vi } from 'vitest';
import jwt from 'jsonwebtoken';
import { env } from '../../src/config/env.js';
import {
  AuthService,
  createCsrfToken,
  equalCsrfTokens,
  GENERIC_AUTH_MESSAGE,
  GENERIC_RESET_MESSAGE,
  hashToken,
} from '../../src/modules/auth/auth.service.js';

function fakeDatabase({ directExecute, transactionExecute } = {}) {
  const connection = {
    beginTransaction: vi.fn(async () => undefined),
    commit: vi.fn(async () => undefined),
    rollback: vi.fn(async () => undefined),
    release: vi.fn(),
    execute: vi.fn(transactionExecute || (async () => [{ affectedRows: 1, insertId: 7 }, []])),
  };
  return {
    execute: vi.fn(directExecute || (async () => [[], []])),
    getConnection: vi.fn(async () => connection),
    connection,
  };
}

const fastHasher = {
  hash: vi.fn(async (value) => `bcrypt:${value}`),
  compare: vi.fn(async (value, hash) => hash === `bcrypt:${value}`),
};

const verifiedUser = {
  id: 21,
  email: 'person@example.com',
  password_hash: 'bcrypt:CorrectHorse12',
  role: 'citizen',
  display_name: 'Person',
  preferred_lang: 'en',
  default_user_type: 'swimmer',
  email_verified_at: new Date(),
  is_active: 1,
  failed_login_count: 0,
  locked_until: null,
};

describe('AuthService privacy and account lifecycle', () => {
  it('creates citizen accounts and stores only a hash of the verification token', async () => {
    const calls = [];
    const database = fakeDatabase({
      transactionExecute: async (sql, values) => {
        calls.push({ sql, values });
        if (sql.includes('INSERT INTO users')) return [{ insertId: 21 }, []];
        return [{ affectedRows: 1 }, []];
      },
    });
    const service = new AuthService({ database, passwordHasher: fastHasher });

    expect(
      await service.register({
        email: ' Person@Example.com ',
        password: 'StrongPassword12',
        display_name: ' Person ',
        lang: 'en',
      }),
    ).toEqual({ accepted: true });

    const userInsert = calls.find((call) => call.sql.includes('INSERT INTO users'));
    const tokenInsert = calls.find((call) =>
      call.sql.includes('INSERT INTO email_verification_tokens'),
    );
    expect(userInsert.sql).toContain("'citizen'");
    expect(userInsert.sql).toContain('NULL, 1, 0');
    expect(userInsert.values).toEqual([
      'person@example.com',
      'bcrypt:StrongPassword12',
      'Person',
      null,
      null,
      'en',
    ]);
    expect(tokenInsert.values[1]).toMatch(/^[a-f0-9]{64}$/);
    expect(tokenInsert.values[1]).not.toMatch(/^[A-Za-z0-9_-]{43}$/);
    const email = calls.find((call) => call.sql.includes('INSERT INTO email_queue'));
    expect(email.values[2]).toContain('dir="rtl"');
    expect(email.values[2]).toContain('dir="ltr"');
    expect(database.connection.commit).toHaveBeenCalledOnce();
  });

  it('returns the same registration result for duplicate addresses', async () => {
    const database = fakeDatabase({
      transactionExecute: async (sql) => {
        if (sql.includes('SELECT id FROM users')) return [[{ id: 21 }], []];
        return [{ affectedRows: 1 }, []];
      },
    });
    const service = new AuthService({ database, passwordHasher: fastHasher });

    await expect(
      service.register({
        email: 'person@example.com',
        password: 'StrongPassword12',
        display_name: 'Person',
        lang: 'en',
      }),
    ).resolves.toEqual({ accepted: true });
    expect(database.connection.commit).toHaveBeenCalledOnce();
    expect(database.connection.execute).not.toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO users'),
      expect.anything(),
    );
  });

  it('uses the same login error for unknown, invalid, locked, and unverified accounts', async () => {
    const outcomes = [];
    for (const row of [
      undefined,
      { ...verifiedUser, password_hash: 'bcrypt:other' },
      { ...verifiedUser, locked_until: new Date(Date.now() + 60000) },
      { ...verifiedUser, email_verified_at: null },
    ]) {
      const database = fakeDatabase({
        directExecute: vi
          .fn()
          .mockResolvedValueOnce([row ? [row] : [], []])
          .mockResolvedValue([[], []]),
      });
      const service = new AuthService({ database, passwordHasher: fastHasher });
      try {
        await service.login({ email: 'person@example.com', password: 'WrongPassword12' });
      } catch (error) {
        outcomes.push({ status: error.status, code: error.code, message: error.message });
      }
    }

    expect(outcomes).toEqual(
      Array(4).fill({ status: 401, code: 'INVALID_CREDENTIALS', message: GENERIC_AUTH_MESSAGE }),
    );
  });

  it('locks repeated failed login attempts in the database without exposing the count', async () => {
    const database = fakeDatabase({
      directExecute: vi
        .fn()
        .mockResolvedValueOnce([[verifiedUser], []])
        .mockResolvedValueOnce([{ affectedRows: 1 }, []]),
    });
    const service = new AuthService({ database, passwordHasher: fastHasher });

    await expect(
      service.login({ email: verifiedUser.email, password: 'WrongPassword12' }),
    ).rejects.toMatchObject({ status: 401, code: 'INVALID_CREDENTIALS' });
    expect(database.execute.mock.calls[1][0]).toContain(
      'failed_login_count = failed_login_count + 1',
    );
    expect(database.execute.mock.calls[1][1]).toEqual([
      env.AUTH_LOCKOUT_THRESHOLD,
      env.AUTH_LOCKOUT_MINUTES,
      21,
    ]);
  });

  it('issues a short-lived access JWT and a raw refresh token only for the cookie', async () => {
    const database = fakeDatabase({
      directExecute: vi.fn().mockResolvedValueOnce([[verifiedUser], []]),
      transactionExecute: async () => [{ insertId: 91 }, []],
    });
    const service = new AuthService({ database, passwordHasher: fastHasher });

    const session = await service.login({
      email: verifiedUser.email,
      password: 'CorrectHorse12',
    });

    expect(session.refreshToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(session.user).not.toHaveProperty('password_hash');
    expect(jwt.verify(session.accessToken, env.JWT_SECRET)).toMatchObject({ sub: '21' });
    const refreshInsert = database.connection.execute.mock.calls.find(([sql]) =>
      sql.includes('INSERT INTO refresh_tokens'),
    );
    expect(refreshInsert[1][1]).toBe(hashToken(session.refreshToken));
    expect(refreshInsert[1][1]).not.toBe(session.refreshToken);
  });

  it('revokes an entire refresh family when a consumed token is reused', async () => {
    const database = fakeDatabase({
      transactionExecute: async (sql) => {
        if (sql.includes('SELECT rt.*')) {
          return [[{ id: 1, family_id: 'family', used_at: new Date(), is_active: 1 }], []];
        }
        return [{ affectedRows: 1 }, []];
      },
    });
    const service = new AuthService({ database, passwordHasher: fastHasher });

    await expect(service.rotateRefreshToken('replayed-token')).rejects.toMatchObject({
      status: 401,
      code: 'REFRESH_TOKEN_REUSE',
    });
    expect(
      database.connection.execute.mock.calls.some(([sql]) => sql.includes('family_id = ?')),
    ).toBe(true);
    expect(database.connection.commit).toHaveBeenCalledOnce();
  });

  it('rotates a valid refresh token and uses the same reset response for existing and absent emails', async () => {
    const expiringUser = {
      ...verifiedUser,
      id: 1,
      user_id: 21,
      account_id: 21,
      family_id: 'family',
      used_at: null,
      revoked_at: null,
      expires_at: new Date(Date.now() + 60000),
    };
    const rotationDb = fakeDatabase({
      transactionExecute: async (sql) => {
        if (sql.includes('SELECT rt.*')) return [[expiringUser], []];
        return [{ affectedRows: 1, insertId: 99 }, []];
      },
    });
    const rotation = await new AuthService({
      database: rotationDb,
      passwordHasher: fastHasher,
    }).rotateRefreshToken('valid-refresh-token');
    expect(rotation.refreshToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(rotation.user.id).toBe(21);

    const existing = fakeDatabase({
      transactionExecute: async (sql) =>
        sql.includes('SELECT id, email')
          ? [[{ id: 21, email: verifiedUser.email, display_name: 'Person' }], []]
          : [{ affectedRows: 1 }, []],
    });
    const absent = fakeDatabase({
      transactionExecute: async (sql) =>
        sql.includes('SELECT id, email') ? [[], []] : [{ affectedRows: 1 }, []],
    });
    const existingResponse = await new AuthService({
      database: existing,
      passwordHasher: fastHasher,
    }).forgotPassword(verifiedUser.email);
    const absentResponse = await new AuthService({
      database: absent,
      passwordHasher: fastHasher,
    }).forgotPassword('absent@example.com');

    expect(existingResponse).toEqual(absentResponse);
    expect(absentResponse).toEqual({ message: GENERIC_RESET_MESSAGE });
    expect(GENERIC_RESET_MESSAGE).toMatchObject({
      ar: expect.any(String),
      en: 'If the account can receive a password reset, instructions will be sent shortly.',
    });
  });

  it('rejects expired verification tokens and makes reset tokens single-use', async () => {
    let verificationUsed = false;
    const verificationDatabase = fakeDatabase({
      transactionExecute: async (sql) => {
        if (sql.includes('SELECT id, user_id FROM email_verification_tokens')) {
          return verificationUsed ? [[], []] : [[{ id: 2, user_id: 21 }], []];
        }
        if (sql.includes('UPDATE email_verification_tokens')) verificationUsed = true;
        return [{ affectedRows: 1 }, []];
      },
    });
    const verificationService = new AuthService({
      database: verificationDatabase,
      passwordHasher: fastHasher,
    });
    await expect(verificationService.verifyEmail('one-use-token')).resolves.toEqual({
      status: 'verified',
    });
    await expect(verificationService.verifyEmail('one-use-token')).rejects.toMatchObject({
      status: 400,
      code: 'INVALID_OR_EXPIRED_TOKEN',
    });

    const expiredVerification = new AuthService({
      database: fakeDatabase({ transactionExecute: async () => [[], []] }),
      passwordHasher: fastHasher,
    });
    await expect(expiredVerification.verifyEmail('expired-token')).rejects.toMatchObject({
      status: 400,
      code: 'INVALID_OR_EXPIRED_TOKEN',
    });

    let tokenUsed = false;
    const resetDatabase = fakeDatabase({
      transactionExecute: async (sql) => {
        if (sql.includes('SELECT id, user_id FROM password_reset_tokens')) {
          if (tokenUsed) return [[], []];
          return [[{ id: 4, user_id: 21 }], []];
        }
        if (sql.includes('UPDATE password_reset_tokens')) tokenUsed = true;
        return [{ affectedRows: 1 }, []];
      },
    });
    const service = new AuthService({ database: resetDatabase, passwordHasher: fastHasher });
    await expect(
      service.resetPassword({ token: 'single-use-token', password: 'NewStrongPassword12' }),
    ).resolves.toEqual({ status: 'password_reset' });
    await expect(
      service.resetPassword({ token: 'single-use-token', password: 'NewStrongPassword12' }),
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_OR_EXPIRED_TOKEN' });
    expect(
      resetDatabase.connection.execute.mock.calls.filter(([sql]) => sql.includes('UPDATE users')),
    ).toHaveLength(1);
  });

  it('removes linked personal records and leaves an anonymized audit record on deletion', async () => {
    const calls = [];
    const database = fakeDatabase({
      transactionExecute: async (sql, values) => {
        calls.push({ sql, values });
        if (sql.includes('SELECT id, role')) return [[{ id: 21, role: 'citizen' }], []];
        return [{ affectedRows: 1 }, []];
      },
    });
    const service = new AuthService({ database, passwordHasher: fastHasher });

    await service.deleteAccount(21);

    expect(calls.map((call) => call.sql)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('DELETE FROM alert_subscriptions'),
        expect.stringContaining('DELETE FROM favorite_beaches'),
        expect.stringContaining('DELETE FROM email_verification_tokens'),
        expect.stringContaining('DELETE FROM password_reset_tokens'),
        expect.stringContaining('DELETE FROM refresh_tokens'),
        expect.stringContaining('INSERT INTO audit_log'),
        expect.stringContaining('DELETE FROM users'),
      ]),
    );
    const audit = calls.find((call) => call.sql.includes('INSERT INTO audit_log'));
    expect(audit.values).toEqual([21, '21']);
  });

  it('requires an exact double-submit CSRF token match', () => {
    const refresh = 'refresh-cookie-token';
    const csrf = createCsrfToken(refresh);
    expect(equalCsrfTokens(csrf, csrf, refresh)).toBe(true);
    expect(equalCsrfTokens(csrf, 'different', refresh)).toBe(false);
    expect(equalCsrfTokens(csrf, csrf, 'another-refresh-token')).toBe(false);
    expect(equalCsrfTokens(undefined, 'same', refresh)).toBe(false);
  });
});
