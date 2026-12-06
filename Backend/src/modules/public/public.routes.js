import { Router } from 'express';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { cache } from '../../middleware/cache.js';
import { ApiError } from '../../middleware/errors.js';
import { detectLanguage } from '../../middleware/language.js';
import { createRateLimit } from '../../middleware/rateLimit.js';
import { validate } from '../../middleware/validate.js';
import { publicService } from './public.service.js';

const router = Router();
const languageSchema = z.enum(['ar', 'en']).optional();
const seaSchema = z.enum(['mediterranean', 'red_sea', 'gulf_suez', 'gulf_aqaba']).optional();
const paginationSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
  lang: languageSchema,
});
const feedQuerySchema = paginationSchema.extend({
  since: z.string().datetime().optional(),
});
const beachesQuerySchema = paginationSchema.extend({
  sea: seaSchema,
  governorate: z.string().trim().min(1).max(100).optional(),
});
const forecastQuerySchema = z.object({
  sea: seaSchema,
  governorate: z.string().trim().min(1).max(100).optional(),
  hour: z.coerce.number().int().min(0).max(72).default(0),
  lang: languageSchema,
});
const safestQuerySchema = z
  .object({
    lat: z.coerce.number().min(-90).max(90).optional(),
    lng: z.coerce.number().min(-180).max(180).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(10),
    lang: languageSchema,
  })
  .refine(
    ({ lat, lng }) =>
      (lat === undefined && lng === undefined) || (lat !== undefined && lng !== undefined),
    { message: 'lat and lng must be provided together', path: ['lat'] },
  );
const helpQuerySchema = z
  .object({
    beach: z.string().trim().min(1).max(100).optional(),
    lat: z.coerce.number().min(-90).max(90).optional(),
    lng: z.coerce.number().min(-180).max(180).optional(),
    lang: languageSchema,
  })
  .refine(
    ({ beach, lat, lng }) =>
      (Boolean(beach) && lat === undefined && lng === undefined) ||
      (!beach && lat !== undefined && lng !== undefined),
    {
      message: 'provide either beach or both lat and lng',
      path: ['beach'],
    },
  );
const slugSchema = z.object({
  slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
});

const expensiveLimit = createRateLimit({
  max: env.NODE_ENV === 'production' ? 40 : 200,
  windowMs: 15 * 60 * 1000,
  prefix: 'rate-limit:expensive',
});

function asyncRoute(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

router.use(detectLanguage);

router.get(
  '/forecast',
  validate(forecastQuerySchema, 'query'),
  cache(900),
  expensiveLimit,
  asyncRoute(async (req, res) => {
    const data = await publicService.getMapForecast(req.validated.query);
    res.json({ language: req.language, ...data });
  }),
);

router.get(
  '/beaches',
  validate(beachesQuerySchema, 'query'),
  cache(900),
  asyncRoute(async (req, res) => {
    const data = await publicService.getBeachList(req.validated.query);
    res.json({ language: req.language, ...data });
  }),
);

router.get(
  '/beaches/safest',
  validate(safestQuerySchema, 'query'),
  cache(900),
  expensiveLimit,
  asyncRoute(async (req, res) => {
    const { limit, ...coordinates } = req.validated.query;
    const result = await publicService.getSafestBeaches({ ...coordinates, limit });
    res.json({
      language: req.language,
      data: result.data,
      pagination: {
        limit,
        offset: 0,
        total: result.total,
        hasMore: result.total > result.data.length,
      },
    });
  }),
);

router.get(
  '/beaches/:slug/forecast',
  expensiveLimit,
  validate(slugSchema, 'params'),
  cache(900),
  asyncRoute(async (req, res) => {
    const beach = await publicService.getBeachBySlug(req.validated.params.slug);
    if (!beach) throw new ApiError(404, 'BEACH_NOT_FOUND', 'Beach not found');
    const data = await publicService.getBeachForecast(beach);
    res.json({ language: req.language, data });
  }),
);

router.get(
  '/beaches/:slug',
  validate(slugSchema, 'params'),
  cache(900),
  asyncRoute(async (req, res) => {
    const beach = await publicService.getBeachBySlug(req.validated.params.slug);
    if (!beach) throw new ApiError(404, 'BEACH_NOT_FOUND', 'Beach not found');
    res.json({ language: req.language, data: publicService.serializeBeach(beach) });
  }),
);

router.get(
  '/help/nearest',
  expensiveLimit,
  validate(helpQuerySchema, 'query'),
  cache(900),
  asyncRoute(async (req, res) => {
    const result = await publicService.getNearbyHelp(req.validated.query);
    if (!result) throw new ApiError(404, 'BEACH_NOT_FOUND', 'Beach not found');
    res.json({ language: req.language, ...result });
  }),
);

router.get(
  '/alerts/feed',
  validate(feedQuerySchema, 'query'),
  cache(900),
  asyncRoute(async (req, res) => {
    const data = await publicService.getAlertsFeed(req.validated.query);
    res.json({ language: req.language, ...data });
  }),
);

router.get(
  '/meta/risk-model',
  validate(z.object({ lang: languageSchema }), 'query'),
  cache(1800),
  asyncRoute(async (req, res) => {
    res.json({
      language: req.language,
      model: await publicService.getRiskModel(),
    });
  }),
);

export default router;
