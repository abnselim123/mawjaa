import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { db } from '../db/connection.js';

function unauthorized(res, code, message) {
  return res.status(401).json({ error: { code, message } });
}

function verifyAccessToken(token) {
  try {
    return jwt.verify(token, env.JWT_SECRET);
  } catch (error) {
    if (error instanceof jwt.JsonWebTokenError || error instanceof jwt.TokenExpiredError)
      return null;
    throw error;
  }
}

async function loadAuthenticatedUser(claims, database) {
  const userId = Number(claims.sub ?? claims.id ?? claims.userId);
  if (!Number.isSafeInteger(userId) || userId < 1) return null;
  const [rows] = await database.execute(
    `SELECT id, email, role, display_name, first_name, last_name, national_id, phone,
            preferred_lang, default_user_type, email_verified_at, is_active
     FROM users WHERE id = ? AND is_active = 1 LIMIT 1`,
    [userId],
  );
  return rows[0] || null;
}

function tokenFromRequest(req) {
  const authorization = req.get('authorization');
  if (!authorization) return { token: null, error: null };
  if (!authorization.startsWith('Bearer ')) {
    return { token: null, error: ['UNAUTHORIZED', 'Bearer authentication is required'] };
  }
  return { token: authorization.slice(7), error: null };
}

export function authenticate(req, res, next) {
  const { token, error } = tokenFromRequest(req);
  if (error) return unauthorized(res, ...error);
  if (!token) return unauthorized(res, 'UNAUTHORIZED', 'Bearer authentication is required');

  const claims = verifyAccessToken(token);
  if (!claims) return unauthorized(res, 'INVALID_TOKEN', 'The access token is invalid or expired');
  Promise.resolve()
    .then(() => loadAuthenticatedUser(claims, db))
    .then((user) => {
      if (!user) {
        unauthorized(
          res,
          'INVALID_TOKEN',
          'The access token is invalid or the account is unavailable',
        );
        return;
      }
      req.user = user;
      next();
    })
    .catch(next);
}

export function optionalAuthenticate(req, res, next) {
  const { token, error } = tokenFromRequest(req);
  if (error) return unauthorized(res, ...error);
  if (!token) return next();

  const claims = verifyAccessToken(token);
  if (!claims) return unauthorized(res, 'INVALID_TOKEN', 'The access token is invalid or expired');
  Promise.resolve()
    .then(() => loadAuthenticatedUser(claims, db))
    .then((user) => {
      if (!user) {
        unauthorized(
          res,
          'INVALID_TOKEN',
          'The access token is invalid or the account is unavailable',
        );
        return;
      }
      req.user = user;
      next();
    })
    .catch(next);
}
