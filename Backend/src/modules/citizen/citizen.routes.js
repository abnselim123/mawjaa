import { Router } from 'express';
import { z } from 'zod';
import { loadRiskConfig } from '../../config/riskWeights.js';
import { authenticate } from '../../middleware/auth.js';
import { ApiError } from '../../middleware/errors.js';
import { requireRole } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { db } from '../../db/connection.js';
import { computeSeries } from '../risk/riskEngine.js';
import { getBeachForecast } from '../ingestion/ingestion.service.js';
import { subscriptionService } from '../alerts/subscriptions.service.js';

const router = Router();
const slugSchema = z.object({ slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/) });
const idParams = z.object({ id: z.coerce.number().int().positive() });
const favoriteBody = z.object({ beach: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/) }).strict();
const subscriptionBody = z
  .object({
    beach: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    channel: z.enum(['email', 'webpush']),
    push_subscription: z
      .object({
        endpoint: z.string().url().max(512),
        keys: z.object({ p256dh: z.string().min(1), auth: z.string().min(1) }).strict(),
      })
      .optional(),
    min_level: z.enum(['green', 'yellow', 'orange', 'red']),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.channel === 'webpush' && !value.push_subscription) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'A push subscription is required for web-push',
        path: ['push_subscription'],
      });
    }
    if (value.channel === 'email' && value.push_subscription) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Email subscriptions must not include a push subscription',
        path: ['push_subscription'],
      });
    }
  });

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function requireVerifiedCitizen(req, _res, next) {
  if (!req.user.email_verified_at) {
    return next(
      new ApiError(403, 'EMAIL_NOT_VERIFIED', 'Verify your email before saving favorites'),
    );
  }
  return next();
}

router.use('/me', authenticate, requireRole('citizen'));

router.get(
  '/me/favorites',
  asyncRoute(async (req, res) => {
    const [rows] = await db.execute(
      `SELECT b.id, b.slug, b.name_ar, b.name_en, b.sea, fb.created_at
       FROM favorite_beaches fb
       JOIN beaches b ON b.id = fb.beach_id
       WHERE fb.user_id = ? AND b.is_active = 1
       ORDER BY fb.created_at DESC`,
      [req.user.id],
    );
    res.json({
      data: rows.map((row) => ({
        id: row.id,
        slug: row.slug,
        name: { ar: row.name_ar, en: row.name_en },
        sea: row.sea,
        createdAt: row.created_at,
      })),
    });
  }),
);

router.post(
  '/me/favorites',
  requireVerifiedCitizen,
  validate(favoriteBody),
  asyncRoute(async (req, res) => {
    const [beaches] = await db.execute(
      'SELECT id, slug FROM beaches WHERE slug = ? AND is_active = 1 LIMIT 1',
      [req.body.beach],
    );
    if (!beaches.length) throw new ApiError(404, 'BEACH_NOT_FOUND', 'Beach not found');
    try {
      await db.execute('INSERT INTO favorite_beaches (user_id, beach_id) VALUES (?, ?)', [
        req.user.id,
        beaches[0].id,
      ]);
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') {
        throw new ApiError(409, 'FAVORITE_EXISTS', 'Beach is already a favorite');
      }
      throw error;
    }
    res.status(201).json({ beach: beaches[0].slug, status: 'saved' });
  }),
);

router.delete(
  '/me/favorites/:slug',
  validate(slugSchema, 'params'),
  asyncRoute(async (req, res) => {
    const [result] = await db.execute(
      `DELETE fb FROM favorite_beaches fb
       JOIN beaches b ON b.id = fb.beach_id
       WHERE fb.user_id = ? AND b.slug = ?`,
      [req.user.id, req.validated.params.slug],
    );
    if (!result.affectedRows) throw new ApiError(404, 'FAVORITE_NOT_FOUND', 'Favorite not found');
    res.status(204).end();
  }),
);

router.get(
  '/me/favorites/forecast',
  asyncRoute(async (req, res) => {
    const [beaches] = await db.execute(
      `SELECT b.* FROM favorite_beaches fb
       JOIN beaches b ON b.id = fb.beach_id
       WHERE fb.user_id = ? AND b.is_active = 1
       ORDER BY b.name_en`,
      [req.user.id],
    );
    const config = await loadRiskConfig();
    const data = await Promise.all(
      beaches.map(async (beach) => {
        const stored = await getBeachForecast(beach.id);
        const risk = computeSeries(
          {
            ...beach,
            has_lifeguard: Boolean(beach.has_lifeguard),
            facing_direction_deg: Number(beach.facing_direction_deg),
          },
          stored.hourly || [],
          config,
        )[0];
        return {
          beach: { slug: beach.slug, name: { ar: beach.name_ar, en: beach.name_en } },
          score: risk?.score ?? null,
          level: risk?.level ?? 'unknown',
          reasons_ar: risk?.reasons_ar ?? [],
          reasons_en: risk?.reasons_en ?? [],
          stale: Boolean(stored.stale),
          snapshotAgeSeconds: stored.snapshotAgeSeconds ?? null,
        };
      }),
    );
    res.json({ data });
  }),
);

router.get(
  '/me/subscriptions',
  asyncRoute(async (req, res) => {
    const [rows] = await db.execute(
      `SELECT s.id, s.channel, s.language, s.min_level, s.user_type, s.is_active,
              s.created_at, b.slug, b.name_ar, b.name_en
       FROM alert_subscriptions s JOIN beaches b ON b.id = s.beach_id
       WHERE s.user_id = ? ORDER BY s.created_at DESC`,
      [req.user.id],
    );
    res.json({
      data: rows.map((row) => ({
        id: row.id,
        channel: row.channel,
        language: row.language,
        min_level: row.min_level,
        user_type: row.user_type,
        is_active: Boolean(row.is_active),
        created_at: row.created_at,
        beach: { slug: row.slug, name: { ar: row.name_ar, en: row.name_en } },
      })),
    });
  }),
);

router.post(
  '/me/subscriptions',
  requireVerifiedCitizen,
  validate(subscriptionBody),
  asyncRoute(async (req, res) => {
    const [beaches] = await db.execute(
      'SELECT id FROM beaches WHERE slug = ? AND is_active = 1 LIMIT 1',
      [req.body.beach],
    );
    if (!beaches.length) throw new ApiError(404, 'BEACH_NOT_FOUND', 'Beach not found');
    const result = await subscriptionService.subscribe({
      beach_id: beaches[0].id,
      channel: req.body.channel,
      email: req.body.channel === 'email' ? req.user.email : undefined,
      push_subscription: req.body.push_subscription,
      language: req.user.preferred_lang,
      min_level: req.body.min_level,
      user_type: req.user.default_user_type,
      user_id: req.user.id,
    });
    res.status(201).json({ id: result.id, status: 'subscribed' });
  }),
);

router.delete(
  '/me/subscriptions/:id',
  validate(idParams, 'params'),
  asyncRoute(async (req, res) => {
    const [result] = await db.execute(
      'DELETE FROM alert_subscriptions WHERE id = ? AND user_id = ?',
      [req.validated.params.id, req.user.id],
    );
    if (!result.affectedRows) {
      throw new ApiError(404, 'SUBSCRIPTION_NOT_FOUND', 'Subscription not found');
    }
    res.status(204).end();
  }),
);

export default router;
