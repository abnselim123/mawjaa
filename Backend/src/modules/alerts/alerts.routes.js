import { Router } from 'express';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { ApiError } from '../../middleware/errors.js';
import { createRateLimit } from '../../middleware/rateLimit.js';
import { validate } from '../../middleware/validate.js';
import { db } from '../../db/connection.js';
import { optionalAuthenticate } from '../../middleware/auth.js';
import { subscriptionService } from './subscriptions.service.js';

const router = Router();
const levels = ['green', 'yellow', 'orange', 'red'];
const subscribeSchema = z
  .object({
    beach_id: z.coerce.number().int().positive(),
    channel: z.enum(['email', 'webpush']),
    email: z.string().email().max(254).optional(),
    push_subscription: z
      .object({
        endpoint: z.string().url().max(512),
        keys: z.object({
          p256dh: z.string().min(1),
          auth: z.string().min(1),
        }),
      })
      .optional(),
    language: z.enum(['ar', 'en']),
    min_level: z.enum(levels),
    user_type: z.enum([
      'family_with_kids',
      'swimmer',
      'diver_snorkeler',
      'fisherman',
      'kitesurfer',
    ]),
  })
  .superRefine((value, context) => {
    if (value.channel === 'email' && (!value.email || value.push_subscription)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Email subscriptions require email and must not include push_subscription',
        path: ['email'],
      });
    }
    if (value.channel === 'webpush' && (!value.push_subscription || value.email)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Web-push subscriptions require push_subscription and must not include email',
        path: ['push_subscription'],
      });
    }
  });
const tokenSchema = z.object({
  token: z.string().regex(/^[a-f0-9]{64}$/),
});
const subscribeLimit = createRateLimit({
  max: 10,
  windowMs: 15 * 60 * 1000,
  prefix: 'rate-limit:subscription',
});

function asyncRoute(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

async function unsubscribe(req, res) {
  const result = await subscriptionService.unsubscribe(req.validated.params.token);
  res.json(result);
}

router.post(
  '/alerts/subscribe',
  subscribeLimit,
  optionalAuthenticate,
  validate(subscribeSchema),
  asyncRoute(async (req, res) => {
    const [beaches] = await db.execute('SELECT id FROM beaches WHERE id = ? AND is_active = 1', [
      req.body.beach_id,
    ]);
    if (!beaches.length) throw new ApiError(404, 'BEACH_NOT_FOUND', 'Beach not found');

    const subscription = { ...req.body };
    if (req.user) {
      const userId = Number(req.user.id ?? req.user.userId ?? req.user.sub);
      if (!Number.isSafeInteger(userId) || userId < 1) {
        throw new ApiError(401, 'INVALID_TOKEN', 'The access token has no valid user identifier');
      }
      const [users] = await db.execute(
        `SELECT id, email, role, preferred_lang, default_user_type, email_verified_at
         FROM users
         WHERE id = ? AND is_active = 1
         LIMIT 1`,
        [userId],
      );
      if (!users.length) throw new ApiError(401, 'INVALID_TOKEN', 'The account is unavailable');

      const user = users[0];
      if (user.role === 'citizen') {
        if (!user.email_verified_at) {
          throw new ApiError(403, 'EMAIL_NOT_VERIFIED', 'Verify your email before subscribing');
        }
        subscription.user_id = user.id;
        if (subscription.channel === 'email') subscription.email = user.email;
        subscription.language = user.preferred_lang;
        subscription.user_type = user.default_user_type;
      }
    }

    res.status(201).json(await subscriptionService.subscribe(subscription));
  }),
);

router.delete(
  '/alerts/unsubscribe/:token',
  validate(tokenSchema, 'params'),
  asyncRoute(unsubscribe),
);

router.post('/alerts/unsubscribe/:token', validate(tokenSchema, 'params'), asyncRoute(unsubscribe));

router.get('/alerts/unsubscribe/:token', validate(tokenSchema, 'params'), asyncRoute(unsubscribe));

router.get('/alerts/vapid-public-key', (_req, res) => {
  res.json({ publicKey: env.VAPID_PUBLIC_KEY || null });
});

export default router;
