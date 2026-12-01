import { Router } from 'express';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { authenticate } from '../../middleware/auth.js';
import { ApiError } from '../../middleware/errors.js';
import { requireRole } from '../../middleware/rbac.js';
import { createRateLimit } from '../../middleware/rateLimit.js';
import { validate } from '../../middleware/validate.js';
import {
  authService,
  createCsrfToken,
  equalCsrfTokens,
  loadAssignedBeaches,
  profile,
} from './auth.service.js';
import { db } from '../../db/connection.js';

const router = Router();
const emailSchema = z
  .string()
  .trim()
  .email()
  .max(254)
  .transform((value) => value.toLowerCase());
const passwordSchema = z
  .string()
  .min(12)
  .max(128)
  .regex(/[A-Za-z]/, 'Password must contain a letter')
  .regex(/[0-9]/, 'Password must contain a number');
const registerSchema = z
  .object({
    email: emailSchema,
    password: passwordSchema,
    first_name: z.string().trim().min(1).max(80),
    last_name: z.string().trim().min(1).max(80),
    national_id: z.string().trim().regex(/^\d{14}$/, 'National ID must be 14 digits'),
    phone: z.string().trim().regex(/^\+?[0-9]{10,15}$/, 'Valid phone number is required'),
    display_name: z.string().trim().min(1).max(150).optional(),
    lang: z.enum(['ar', 'en']),
    role: z.enum(['citizen', 'lifeguard', 'admin']).default('citizen'),
    beach_slug: z.string().trim().min(1).max(100).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.role === 'lifeguard' && !value.beach_slug) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'A lifeguard must select an assigned coastal zone',
        path: ['beach_slug'],
      });
    }
  });
const loginSchema = z
  .object({
    email: emailSchema,
    password: z.string().min(1).max(128),
  })
  .strict();
const emailBodySchema = z.object({ email: emailSchema }).strict();
const tokenSchema = z.object({ token: z.string().min(32).max(128) }).strict();
const resetSchema = z
  .object({ token: z.string().min(32).max(128), password: passwordSchema })
  .strict();
const profileSchema = z
  .object({
    display_name: z.string().trim().min(1).max(150).optional(),
    preferred_lang: z.enum(['ar', 'en']).optional(),
    default_user_type: z
      .enum(['family_with_kids', 'swimmer', 'diver_snorkeler', 'fisherman', 'kitesurfer'])
      .optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, 'At least one profile field is required');

const registerLimit = createRateLimit({
  max: 5,
  windowMs: 15 * 60 * 1000,
  prefix: 'rate-limit:auth-register',
});
const loginLimit = createRateLimit({
  max: 8,
  windowMs: 15 * 60 * 1000,
  prefix: 'rate-limit:auth-login',
});
const resetLimit = createRateLimit({
  max: 5,
  windowMs: 15 * 60 * 1000,
  prefix: 'rate-limit:auth-reset',
});
const verificationLimit = createRateLimit({
  max: 5,
  windowMs: 15 * 60 * 1000,
  prefix: 'rate-limit:auth-verify',
});

const refreshCookie = 'mawja_refresh';
const csrfCookie = 'mawja_csrf';
const cookiePath = '/api/v1/auth';

function cookieOptions(httpOnly, maxAge) {
  return {
    httpOnly,
    secure: env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: cookiePath,
    maxAge,
  };
}

function parseCookies(header = '') {
  return Object.fromEntries(
    header
      .split(';')
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const index = part.indexOf('=');
        if (index < 0) return [part, ''];
        return [part.slice(0, index), part.slice(index + 1)];
      }),
  );
}

function setSessionCookies(res, refreshToken) {
  const csrfToken = createCsrfToken(refreshToken);
  const maxAge = env.JWT_REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000;
  res.cookie(refreshCookie, refreshToken, cookieOptions(true, maxAge));
  res.cookie(csrfCookie, csrfToken, { ...cookieOptions(false, maxAge), path: '/' });
}

function clearSessionCookies(res) {
  res.clearCookie(refreshCookie, cookieOptions(true));
  res.clearCookie(csrfCookie, { ...cookieOptions(false), path: '/' });
}

function csrfProtection(req, _res, next) {
  const cookies = parseCookies(req.headers.cookie);
  if (!equalCsrfTokens(cookies[csrfCookie], req.get('x-csrf-token'), cookies[refreshCookie])) {
    return next(new ApiError(403, 'CSRF_INVALID', 'A valid CSRF token is required'));
  }
  return next();
}

function noStore(_req, res, next) {
  res.set('Cache-Control', 'no-store');
  next();
}

function authResponse(res, result) {
  setSessionCookies(res, result.refreshToken);
  res.json({
    accessToken: result.accessToken,
    tokenType: 'Bearer',
    expiresIn: Number.parseInt(env.JWT_EXPIRES_IN, 10) * 60,
    user: result.user,
  });
}

function asyncRoute(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

router.post(
  '/auth/register',
  registerLimit,
  noStore,
  validate(registerSchema),
  asyncRoute(async (req, res) => {
    await authService.register({
      email: req.body.email,
      password: req.body.password,
      first_name: req.body.first_name,
      last_name: req.body.last_name,
      national_id: req.body.national_id,
      phone: req.body.phone,
      display_name: req.body.display_name,
      lang: req.body.lang,
      role: req.body.role,
      beach_slug: req.body.beach_slug,
    });
    res.status(202).json({
      message: {
        ar: 'إذا أمكن تسجيل البريد الإلكتروني، فستُرسل تعليمات التحقق.',
        en: 'If the email can be registered, verification instructions will be sent.',
      },
    });
  }),
);

router.post(
  '/auth/verify-email',
  verificationLimit,
  noStore,
  validate(tokenSchema),
  asyncRoute(async (req, res) => {
    res.json(await authService.verifyEmail(req.body.token));
  }),
);

router.post(
  '/auth/resend-verification',
  verificationLimit,
  noStore,
  validate(emailBodySchema),
  asyncRoute(async (req, res) => {
    await authService.resendVerification(req.body.email);
    res.status(202).json({
      message: {
        ar: 'إذا كان الحساب يحتاج إلى التحقق، فستُرسل التعليمات قريباً.',
        en: 'If the account requires verification, instructions will be sent shortly.',
      },
    });
  }),
);

router.post(
  '/auth/login',
  loginLimit,
  noStore,
  validate(loginSchema),
  asyncRoute(async (req, res) => {
    authResponse(res, await authService.login(req.body));
  }),
);

router.post(
  '/auth/refresh',
  resetLimit,
  noStore,
  csrfProtection,
  asyncRoute(async (req, res) => {
    const rawRefresh = parseCookies(req.headers.cookie)[refreshCookie];
    if (!rawRefresh) throw new ApiError(401, 'INVALID_REFRESH_TOKEN', 'Refresh token is required');
    const result = await authService.rotateRefreshToken(rawRefresh);
    setSessionCookies(res, result.refreshToken);
    res.json({
      accessToken: result.accessToken,
      tokenType: 'Bearer',
      expiresIn: Number.parseInt(env.JWT_EXPIRES_IN, 10) * 60,
      user: result.user,
    });
  }),
);

router.post(
  '/auth/logout',
  noStore,
  csrfProtection,
  asyncRoute(async (req, res) => {
    await authService.revokeRefreshToken(parseCookies(req.headers.cookie)[refreshCookie]);
    clearSessionCookies(res);
    res.status(204).end();
  }),
);

router.get(
  '/auth/me',
  noStore,
  authenticate,
  asyncRoute(async (req, res) => {
    const assignedBeaches = await loadAssignedBeaches(db, req.user.id, req.user.role);
    res.json({ user: profile(req.user, assignedBeaches) });
  }),
);

router.patch(
  '/auth/me',
  noStore,
  authenticate,
  validate(profileSchema),
  asyncRoute(async (req, res) => {
    res.json({
      user: await authService.updateProfile(req.user.id, req.body, req.user.role),
    });
  }),
);

router.delete(
  '/auth/me',
  noStore,
  authenticate,
  requireRole('citizen'),
  asyncRoute(async (req, res) => {
    await authService.deleteAccount(req.user.id);
    clearSessionCookies(res);
    res.status(204).end();
  }),
);

router.post(
  '/auth/forgot-password',
  resetLimit,
  noStore,
  validate(emailBodySchema),
  asyncRoute(async (req, res) => {
    const result = await authService.forgotPassword(req.body.email);
    res.status(202).json(result);
  }),
);

router.post(
  '/auth/reset-password',
  resetLimit,
  noStore,
  validate(resetSchema),
  asyncRoute(async (req, res) => {
    res.json(await authService.resetPassword(req.body));
  }),
);

export default router;
