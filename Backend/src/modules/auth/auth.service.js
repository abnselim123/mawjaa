import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env.js';
import { db } from '../../db/connection.js';
import { ApiError } from '../../middleware/errors.js';

const BCRYPT_COST = 12;
const GENERIC_AUTH_MESSAGE = 'Unable to authenticate with the provided credentials';
const GENERIC_RESET_MESSAGE = Object.freeze({
  ar: 'إذا كان الحساب يستقبل إعادة تعيين كلمة المرور، فستُرسل التعليمات قريباً.',
  en: 'If the account can receive a password reset, instructions will be sent shortly.',
});

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

function createRawToken() {
  return randomBytes(32).toString('base64url');
}

function addMinutes(date, minutes) {
  return new Date(date.getTime() + minutes * 60 * 1000);
}

function addDays(date, days) {
  return new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
}

function escapeHtml(value) {
  return String(value || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function profile(user, assignedBeaches = undefined) {
  return {
    id: user.id,
    email: user.email,
    role: user.role,
    display_name: user.display_name,
    first_name: user.first_name || null,
    last_name: user.last_name || null,
    national_id: user.national_id || null,
    phone: user.phone || null,
    preferred_lang: user.preferred_lang,
    default_user_type: user.default_user_type,
    email_verified: Boolean(user.email_verified_at),
    is_active: Boolean(user.is_active),
    assigned_beaches: assignedBeaches ?? user.assigned_beaches ?? [],
  };
}

async function loadAssignedBeaches(database, userId, role) {
  if (role !== 'lifeguard' || !userId) return [];
  const [rows] = await database.execute(
    `SELECT b.id, b.slug, b.name_ar, b.name_en, b.governorate_ar, b.governorate_en
     FROM lifeguard_assignments la
     JOIN beaches b ON b.id = la.beach_id
     WHERE la.user_id = ? AND b.is_active = 1
     ORDER BY b.name_en ASC`,
    [userId],
  );
  return rows;
}

function makeAccessToken(user) {
  return jwt.sign({ sub: String(user.id) }, env.JWT_SECRET, {
    expiresIn: env.JWT_EXPIRES_IN,
  });
}

async function transaction(database, operation) {
  const connection = await database.getConnection();
  try {
    await connection.beginTransaction();
    const result = await operation(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

function emailMarkup({ name, token, endpoint, purpose }) {
  const safeName = escapeHtml(name);
  const safeToken = escapeHtml(token);
  const safeEndpoint = escapeHtml(endpoint);
  const copy =
    purpose === 'verify'
      ? {
          subject: 'تأكيد البريد الإلكتروني / Verify your email',
          ar: `استخدم الرمز التالي لتأكيد بريدك الإلكتروني. تنتهي صلاحيته خلال ${env.EMAIL_VERIFICATION_TTL_HOURS} ساعة.`,
          en: `Use the following code to verify your email. It expires in ${env.EMAIL_VERIFICATION_TTL_HOURS} hours.`,
        }
      : {
          subject: 'إعادة تعيين كلمة المرور / Reset your password',
          ar: `استخدم الرمز التالي لإعادة تعيين كلمة المرور. تنتهي صلاحيته خلال ${env.PASSWORD_RESET_TTL_MINUTES} دقيقة.`,
          en: `Use the following code to reset your password. It expires in ${env.PASSWORD_RESET_TTL_MINUTES} minutes.`,
        };
  const body = `
    <div lang="ar" dir="rtl" style="font-family:Arial,sans-serif">
      <p>مرحباً ${safeName}،</p><p>${copy.ar}</p>
      <p><strong>الرمز:</strong> <code>${safeToken}</code></p>
      <p>أرسل الرمز إلى ${safeEndpoint}.</p>
    </div>
    <hr>
    <div lang="en" dir="ltr" style="font-family:Arial,sans-serif">
      <p>Hello ${safeName},</p><p>${copy.en}</p>
      <p><strong>Token:</strong> <code>${safeToken}</code></p>
      <p>Submit it to ${safeEndpoint}.</p>
    </div>`;
  return { subject: copy.subject, body };
}

export class AuthService {
  constructor({ database = db, now = () => new Date(), passwordHasher = bcrypt } = {}) {
    this.database = database;
    this.now = now;
    this.passwordHasher = passwordHasher;
  }

  async queueToken(connection, { user, table, purpose }) {
    const token = createRawToken();
    const tokenHash = hashToken(token);
    const expiresAt =
      purpose === 'verify'
        ? addMinutes(this.now(), env.EMAIL_VERIFICATION_TTL_HOURS * 60)
        : addMinutes(this.now(), env.PASSWORD_RESET_TTL_MINUTES);
    await connection.execute(
      `UPDATE ${table} SET used_at = UTC_TIMESTAMP()
       WHERE user_id = ? AND used_at IS NULL`,
      [user.id],
    );
    await connection.execute(
      `INSERT INTO ${table} (user_id, token_hash, expires_at)
       VALUES (?, ?, ?)`,
      [user.id, tokenHash, expiresAt],
    );
    const { subject, body } = emailMarkup({
      name: user.display_name || user.email,
      token,
      endpoint: `${env.API_BASE_URL.replace(/\/$/, '')}/api/v1/auth/${purpose === 'verify' ? 'verify-email' : 'reset-password'}`,
      purpose,
    });
    await connection.execute(
      `INSERT INTO email_queue (\`to\`, subject, body, status, attempts, send_after)
       VALUES (?, ?, ?, 'pending', 0, UTC_TIMESTAMP())`,
      [user.email, subject, body],
    );
  }

  async register({
    email,
    password,
    first_name = '',
    last_name = '',
    national_id = null,
    phone = null,
    display_name,
    lang,
    role = 'citizen',
    beach_slug = null,
  }) {
    const normalizedEmail = email.trim().toLowerCase();
    const allowedRoles = ['citizen', 'lifeguard', 'admin'];
    const assignedRole = allowedRoles.includes(role) ? role : 'citizen';
    const cleanFirst = first_name.trim();
    const cleanLast = last_name.trim();
    const fullName = (display_name && display_name.trim()) || `${cleanFirst} ${cleanLast}`.trim();
    const cleanNationalId = national_id ? national_id.trim() : null;
    const cleanPhone = phone ? phone.trim() : null;
    const cleanBeachSlug = beach_slug ? beach_slug.trim().toLowerCase() : null;
    if (assignedRole === 'lifeguard' && !cleanBeachSlug) {
      throw new ApiError(400, 'BEACH_REQUIRED', 'Please select an assigned coastal zone for the lifeguard');
    }
    const passwordHash = await this.passwordHasher.hash(password, BCRYPT_COST);
    const autoVerify = env.NODE_ENV !== 'production' && !env.SMTP_HOST;
    try {
      await transaction(this.database, async (connection) => {
        let assignedBeachId = null;
        if (assignedRole === 'lifeguard') {
          const [beaches] = await connection.execute(
            'SELECT id FROM beaches WHERE slug = ? AND is_active = 1 LIMIT 1',
            [cleanBeachSlug],
          );
          if (!beaches.length) {
            throw new ApiError(400, 'INVALID_BEACH', 'Selected coastal zone is not available');
          }
          assignedBeachId = beaches[0].id;
        }

        const [existing] = await connection.execute(
          `SELECT email, national_id, phone FROM users
           WHERE email = ? OR (? IS NOT NULL AND national_id = ?) OR (? IS NOT NULL AND phone = ?)
           LIMIT 1`,
          [normalizedEmail, cleanNationalId, cleanNationalId, cleanPhone, cleanPhone],
        );
        if (existing.length) {
          const row = existing[0];
          if (row.email === normalizedEmail) {
            throw new ApiError(409, 'DUPLICATE_EMAIL', 'This email is already registered');
          }
          if (cleanNationalId && row.national_id === cleanNationalId) {
            throw new ApiError(409, 'DUPLICATE_NATIONAL_ID', 'This National ID is already registered');
          }
          if (cleanPhone && row.phone === cleanPhone) {
            throw new ApiError(409, 'DUPLICATE_PHONE', 'This phone number is already registered');
          }
        }

        const [result] = await connection.execute(
          `INSERT INTO users
           (email, password_hash, role, display_name, first_name, last_name, national_id, phone,
            preferred_lang, default_user_type, email_verified_at, is_active, failed_login_count)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'swimmer', ${autoVerify ? 'UTC_TIMESTAMP()' : 'NULL'}, 1, 0)`,
          [
            normalizedEmail,
            passwordHash,
            assignedRole,
            fullName,
            cleanFirst || null,
            cleanLast || null,
            cleanNationalId,
            cleanPhone,
            lang,
          ],
        );
        if (assignedRole === 'lifeguard' && assignedBeachId) {
          await connection.execute(
            'INSERT INTO lifeguard_assignments (user_id, beach_id) VALUES (?, ?)',
            [result.insertId, assignedBeachId],
          );
        }
        if (!autoVerify) {
          await this.queueToken(connection, {
            user: {
              id: result.insertId,
              email: normalizedEmail,
              display_name: fullName,
            },
            table: 'email_verification_tokens',
            purpose: 'verify',
          });
        }
      });
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') {
        throw new ApiError(409, 'DUPLICATE_ACCOUNT', 'Email, National ID, or phone is already registered');
      }
      throw error;
    }
    return { accepted: true };
  }

  async verifyEmail(token) {
    const tokenHash = hashToken(token);
    const result = await transaction(this.database, async (connection) => {
      const [rows] = await connection.execute(
        `SELECT id, user_id FROM email_verification_tokens
         WHERE token_hash = ? AND used_at IS NULL AND expires_at > UTC_TIMESTAMP()
         LIMIT 1 FOR UPDATE`,
        [tokenHash],
      );
      if (!rows.length) return false;
      await connection.execute(
        'UPDATE email_verification_tokens SET used_at = UTC_TIMESTAMP() WHERE id = ?',
        [rows[0].id],
      );
      await connection.execute(
        'UPDATE users SET email_verified_at = UTC_TIMESTAMP() WHERE id = ? AND is_active = 1',
        [rows[0].user_id],
      );
      return true;
    });
    if (!result)
      throw new ApiError(400, 'INVALID_OR_EXPIRED_TOKEN', 'The token is invalid or expired');
    return { status: 'verified' };
  }

  async resendVerification(email) {
    const normalizedEmail = email.trim().toLowerCase();
    await transaction(this.database, async (connection) => {
      const [rows] = await connection.execute(
        `SELECT id, email, display_name FROM users
         WHERE email = ? AND role = 'citizen' AND email_verified_at IS NULL AND is_active = 1
         LIMIT 1 FOR UPDATE`,
        [normalizedEmail],
      );
      if (!rows.length) return;
      await this.queueToken(connection, {
        user: rows[0],
        table: 'email_verification_tokens',
        purpose: 'verify',
      });
    });
    return { accepted: true };
  }

  async createRefreshToken(connection, user, familyId = randomUUID()) {
    const token = createRawToken();
    const tokenHash = hashToken(token);
    await connection.execute(
      `INSERT INTO refresh_tokens (user_id, token_hash, family_id, expires_at)
       VALUES (?, ?, ?, ?)`,
      [user.id, tokenHash, familyId, addDays(this.now(), env.JWT_REFRESH_TOKEN_TTL_DAYS)],
    );
    return { token, tokenHash, familyId };
  }

  async login({ email, password }) {
    const normalizedEmail = email.trim().toLowerCase();
    const [rows] = await this.database.execute(
      `SELECT id, email, password_hash, role, display_name, first_name, last_name,
              national_id, phone, preferred_lang,
              default_user_type, email_verified_at, is_active, failed_login_count, locked_until
       FROM users WHERE email = ? LIMIT 1`,
      [normalizedEmail],
    );
    const user = rows[0];
    const candidateHash =
      user?.password_hash || (await this.passwordHasher.hash(password, BCRYPT_COST));
    const passwordMatches = await this.passwordHasher.compare(password, candidateHash);
    const locked =
      user?.locked_until && new Date(user.locked_until).getTime() > this.now().getTime();
    if (!user || !passwordMatches || !user.is_active || !user.email_verified_at || locked) {
      if (user && user.is_active && !locked) {
        await this.database.execute(
          `UPDATE users
           SET locked_until = CASE
                 WHEN failed_login_count + 1 >= ?
                 THEN DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? MINUTE)
                 ELSE locked_until
               END,
               failed_login_count = failed_login_count + 1
           WHERE id = ?`,
          [env.AUTH_LOCKOUT_THRESHOLD, env.AUTH_LOCKOUT_MINUTES, user.id],
        );
      }
      throw new ApiError(401, 'INVALID_CREDENTIALS', GENERIC_AUTH_MESSAGE);
    }

    const loginSession = await transaction(this.database, async (connection) => {
      await connection.execute(
        `UPDATE users
         SET failed_login_count = 0, locked_until = NULL, last_login_at = UTC_TIMESTAMP()
         WHERE id = ?`,
        [user.id],
      );
      const refresh = await this.createRefreshToken(connection, user);
      return { user, refresh };
    });
    const accessToken = makeAccessToken(loginSession.user);
    const assignedBeaches = await loadAssignedBeaches(
      this.database,
      loginSession.user.id,
      loginSession.user.role,
    );
    return {
      accessToken,
      refreshToken: loginSession.refresh.token,
      user: profile(loginSession.user, assignedBeaches),
    };
  }

  async rotateRefreshToken(rawToken) {
    const tokenHash = hashToken(rawToken);
    const result = await transaction(this.database, async (connection) => {
      const [rows] = await connection.execute(
        `SELECT rt.*, u.id AS account_id, u.email, u.role, u.display_name, u.preferred_lang,
                u.default_user_type, u.email_verified_at, u.is_active
         FROM refresh_tokens rt
         JOIN users u ON u.id = rt.user_id
         WHERE rt.token_hash = ? LIMIT 1 FOR UPDATE`,
        [tokenHash],
      );
      const row = rows[0];
      if (!row) return { invalid: true };
      if (row.used_at) {
        await connection.execute(
          `UPDATE refresh_tokens SET revoked_at = UTC_TIMESTAMP()
           WHERE family_id = ? AND revoked_at IS NULL`,
          [row.family_id],
        );
        return { reused: true };
      }
      if (
        row.revoked_at ||
        new Date(row.expires_at).getTime() <= this.now().getTime() ||
        !row.is_active ||
        !row.email_verified_at
      ) {
        return { invalid: true };
      }

      const next = await this.createRefreshToken(connection, { id: row.user_id }, row.family_id);
      await connection.execute(
        `UPDATE refresh_tokens
         SET used_at = UTC_TIMESTAMP(), replaced_by_hash = ?
         WHERE id = ?`,
        [next.tokenHash, row.id],
      );
      return {
        user: { ...row, id: row.account_id },
        refreshToken: next.token,
      };
    });
    if (result.reused) {
      throw new ApiError(401, 'REFRESH_TOKEN_REUSE', 'The refresh token family was revoked');
    }
    if (!result.user) throw new ApiError(401, 'INVALID_REFRESH_TOKEN', 'Refresh token is invalid');
    const assignedBeaches = await loadAssignedBeaches(
      this.database,
      result.user.id,
      result.user.role,
    );
    return {
      accessToken: makeAccessToken(result.user),
      refreshToken: result.refreshToken,
      user: profile(result.user, assignedBeaches),
    };
  }

  async revokeRefreshToken(rawToken) {
    if (!rawToken) return;
    await this.database.execute(
      `UPDATE refresh_tokens SET revoked_at = UTC_TIMESTAMP()
       WHERE token_hash = ? AND revoked_at IS NULL`,
      [hashToken(rawToken)],
    );
  }

  async forgotPassword(email) {
    const normalizedEmail = email.trim().toLowerCase();
    await transaction(this.database, async (connection) => {
      const [rows] = await connection.execute(
        `SELECT id, email, display_name FROM users
         WHERE email = ? AND is_active = 1 LIMIT 1 FOR UPDATE`,
        [normalizedEmail],
      );
      if (!rows.length) return;
      await this.queueToken(connection, {
        user: rows[0],
        table: 'password_reset_tokens',
        purpose: 'reset',
      });
    });
    return { message: GENERIC_RESET_MESSAGE };
  }

  async resetPassword({ token, password }) {
    const tokenHash = hashToken(token);
    const newHash = await this.passwordHasher.hash(password, BCRYPT_COST);
    const reset = await transaction(this.database, async (connection) => {
      const [rows] = await connection.execute(
        `SELECT id, user_id FROM password_reset_tokens
         WHERE token_hash = ? AND used_at IS NULL AND expires_at > UTC_TIMESTAMP()
         LIMIT 1 FOR UPDATE`,
        [tokenHash],
      );
      if (!rows.length) return false;
      const row = rows[0];
      await connection.execute(
        'UPDATE password_reset_tokens SET used_at = UTC_TIMESTAMP() WHERE id = ?',
        [row.id],
      );
      await connection.execute(
        `UPDATE users
         SET password_hash = ?, failed_login_count = 0, locked_until = NULL
         WHERE id = ? AND is_active = 1`,
        [newHash, row.user_id],
      );
      await connection.execute(
        `UPDATE refresh_tokens SET revoked_at = UTC_TIMESTAMP()
         WHERE user_id = ? AND revoked_at IS NULL`,
        [row.user_id],
      );
      return true;
    });
    if (!reset)
      throw new ApiError(400, 'INVALID_OR_EXPIRED_TOKEN', 'The token is invalid or expired');
    return { status: 'password_reset' };
  }

  async updateProfile(userId, changes, actorRole = null) {
    const fields = [];
    const values = [];
    for (const [key, value] of Object.entries(changes)) {
      fields.push(`${key} = ?`);
      values.push(key === 'display_name' ? value.trim() : value);
    }
    if (!fields.length)
      throw new ApiError(400, 'EMPTY_UPDATE', 'Provide at least one profile field');
    return transaction(this.database, async (connection) => {
      const [beforeRows] = await connection.execute(
        `SELECT id, email, role, display_name, preferred_lang, default_user_type,
                email_verified_at, is_active
         FROM users WHERE id = ? AND is_active = 1 LIMIT 1 FOR UPDATE`,
        [userId],
      );
      if (!beforeRows.length) throw new ApiError(404, 'USER_NOT_FOUND', 'User not found');
      await connection.execute(
        `UPDATE users SET ${fields.join(', ')}, updated_at = UTC_TIMESTAMP() WHERE id = ?`,
        [...values, userId],
      );
      const [rows] = await connection.execute(
        `SELECT id, email, role, display_name, preferred_lang, default_user_type,
                email_verified_at, is_active
         FROM users WHERE id = ? LIMIT 1`,
        [userId],
      );
      if (actorRole === 'admin') {
        await connection.execute(
          `INSERT INTO audit_log (actor_user_id, action, entity, entity_id, diff)
           VALUES (?, 'user.profile_updated', 'user', ?, ?)`,
          [
            userId,
            String(userId),
            JSON.stringify({
              before: {
                display_name: beforeRows[0].display_name,
                preferred_lang: beforeRows[0].preferred_lang,
                default_user_type: beforeRows[0].default_user_type,
              },
              after: changes,
            }),
          ],
        );
      }
      return profile(rows[0]);
    });
  }

  async deleteAccount(userId) {
    await transaction(this.database, async (connection) => {
      const [rows] = await connection.execute(
        'SELECT id, role FROM users WHERE id = ? AND is_active = 1 LIMIT 1 FOR UPDATE',
        [userId],
      );
      if (!rows.length || rows[0].role !== 'citizen') {
        throw new ApiError(404, 'USER_NOT_FOUND', 'Account not found');
      }
      await connection.execute('DELETE FROM favorite_beaches WHERE user_id = ?', [userId]);
      await connection.execute('DELETE FROM alert_subscriptions WHERE user_id = ?', [userId]);
      await connection.execute(
        `DELETE FROM email_queue WHERE \`to\` = (
           SELECT email FROM users WHERE id = ?
         )`,
        [userId],
      );
      await connection.execute('DELETE FROM email_verification_tokens WHERE user_id = ?', [userId]);
      await connection.execute('DELETE FROM password_reset_tokens WHERE user_id = ?', [userId]);
      await connection.execute('DELETE FROM refresh_tokens WHERE user_id = ?', [userId]);
      await connection.execute(
        `INSERT INTO audit_log (actor_user_id, action, entity, entity_id, diff)
         VALUES (?, 'account.deleted', 'user', ?, JSON_OBJECT('personalDataRemoved', true))`,
        [userId, String(userId)],
      );
      await connection.execute('DELETE FROM users WHERE id = ?', [userId]);
    });
    return { status: 'deleted' };
  }
}

export function createCsrfToken(refreshToken) {
  const nonce = randomBytes(32).toString('base64url');
  const signature = createHmac('sha256', env.JWT_SECRET)
    .update(`${refreshToken}.${nonce}`)
    .digest('base64url');
  return `${nonce}.${signature}`;
}

export function equalCsrfTokens(cookieToken, headerToken, refreshToken) {
  if (
    typeof cookieToken !== 'string' ||
    typeof headerToken !== 'string' ||
    typeof refreshToken !== 'string' ||
    cookieToken !== headerToken
  ) {
    return false;
  }
  const [nonce, signature, extra] = cookieToken.split('.');
  if (!nonce || !signature || extra) return false;
  const expected = createHmac('sha256', env.JWT_SECRET).update(`${refreshToken}.${nonce}`).digest();
  const cookie = Buffer.from(cookieToken);
  const header = Buffer.from(headerToken);
  const providedSignature = Buffer.from(signature, 'base64url');
  return (
    cookie.length === header.length &&
    timingSafeEqual(cookie, header) &&
    providedSignature.length === expected.length &&
    timingSafeEqual(providedSignature, expected)
  );
}

export const authService = new AuthService();

export {
  GENERIC_AUTH_MESSAGE,
  GENERIC_RESET_MESSAGE,
  hashToken,
  loadAssignedBeaches,
  profile,
  makeAccessToken,
};
