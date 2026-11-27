import { Router } from 'express';
import { z } from 'zod';
import { authenticate, optionalAuthenticate } from '../../middleware/auth.js';
import { ApiError } from '../../middleware/errors.js';
import { requireRoles } from '../../middleware/rbac.js';
import { createRateLimit } from '../../middleware/rateLimit.js';
import { validate } from '../../middleware/validate.js';
import { db } from '../../db/connection.js';
import { canJoinRoom } from '../../realtime/roomAuthorization.js';
import { aiAdvisoryService, resolveAdviceUserType } from './ai.service.js';
import { languageSchema, userTypeSchema } from './schemas.js';

const router = Router();
const adviceSchema = z
  .object({
    beach: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    userType: userTypeSchema.optional(),
    lang: languageSchema,
  })
  .strict();
const briefQuerySchema = z.object({
  hours: z.coerce.number().int().min(6).max(48).default(24),
});
const slugParamsSchema = z.object({
  slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
});
const adviceRateLimit = createRateLimit({
  max: 8,
  windowMs: 15 * 60 * 1000,
  prefix: 'rate-limit:ai-advice',
});
const briefRateLimit = createRateLimit({
  max: 20,
  windowMs: 15 * 60 * 1000,
  prefix: 'rate-limit:ai-brief',
});

function asyncRoute(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

function authenticatedUserId(user) {
  const userId = Number(user?.id ?? user?.userId ?? user?.sub);
  return Number.isSafeInteger(userId) && userId > 0 ? userId : null;
}

export function canAccessBriefBeach(user, slug, assignedBeachSlugs = []) {
  if (canJoinRoom(user, 'risk:admin')) return true;
  return canJoinRoom({ ...user, assignedBeachSlugs }, `lifeguard:${slug}`);
}

router.post(
  '/ai/advice',
  adviceRateLimit,
  optionalAuthenticate,
  validate(adviceSchema),
  asyncRoute(async (req, res) => {
    const result = await aiAdvisoryService.getAdvice({
      beachSlug: req.body.beach,
      userType: resolveAdviceUserType(req),
      lang: req.body.lang,
    });
    if (!result) throw new ApiError(404, 'BEACH_NOT_FOUND', 'Beach not found');
    res.json(result);
  }),
);

router.get(
  '/ai/brief',
  briefRateLimit,
  authenticate,
  requireRoles('admin'),
  validate(briefQuerySchema, 'query'),
  asyncRoute(async (req, res) => {
    res.json(await aiAdvisoryService.getBrief({ hours: req.validated.query.hours }));
  }),
);

router.get(
  '/ai/brief/beach/:slug',
  briefRateLimit,
  authenticate,
  validate(slugParamsSchema, 'params'),
  validate(briefQuerySchema, 'query'),
  asyncRoute(async (req, res) => {
    const { slug } = req.validated.params;
    const [beachRows] = await db.execute(
      'SELECT id, slug FROM beaches WHERE slug = ? AND is_active = 1 LIMIT 1',
      [slug],
    );
    if (!beachRows.length) throw new ApiError(404, 'BEACH_NOT_FOUND', 'Beach not found');

    let assignedBeachSlugs = [];
    if (!canJoinRoom(req.user, 'risk:admin')) {
      const userId = authenticatedUserId(req.user);
      if (userId) {
        const [assignments] = await db.execute(
          `SELECT b.slug
           FROM lifeguard_assignments la
           JOIN beaches b ON b.id = la.beach_id
           WHERE la.user_id = ? AND b.slug = ? AND b.is_active = 1
           LIMIT 1`,
          [userId, slug],
        );
        assignedBeachSlugs = assignments.map((assignment) => assignment.slug);
      }
    }
    if (!canAccessBriefBeach(req.user, slug, assignedBeachSlugs)) {
      throw new ApiError(403, 'FORBIDDEN', 'You do not have access to this beach brief');
    }

    const result = await aiAdvisoryService.getBrief({
      hours: req.validated.query.hours,
      beachSlug: slug,
    });
    if (!result) throw new ApiError(404, 'BEACH_NOT_FOUND', 'Beach not found');
    res.json(result);
  }),
);

export default router;
