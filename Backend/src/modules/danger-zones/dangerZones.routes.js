import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../db/connection.js';
import { authenticate } from '../../middleware/auth.js';
import { cache } from '../../middleware/cache.js';
import { ApiError } from '../../middleware/errors.js';
import { requireAssignedBeach, requireRole } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { emitDangerZoneEvent } from '../../realtime/socket.js';
import {
  DEFAULT_RADIUS_M,
  MAX_ACTIVE_ZONES_PER_BEACH,
  MAX_RADIUS_M,
  MIN_RADIUS_M,
  ZONE_LEVELS,
  ZONE_SELECT,
  isWithinBeachArea,
  serializeZone,
} from './dangerZones.service.js';

const router = Router();
const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const idParams = z.object({ id: z.coerce.number().int().positive() });
const listQuery = z.object({ beach: slug.optional() });
const coordinates = {
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
};
const createSchema = z
  .object({
    beach_slug: slug,
    ...coordinates,
    radius_m: z.number().int().min(MIN_RADIUS_M).max(MAX_RADIUS_M).default(DEFAULT_RADIUS_M),
    level: z.enum(ZONE_LEVELS),
    note: z.string().trim().max(300).optional(),
  })
  .strict();
const updateSchema = z
  .object({
    lat: coordinates.lat.optional(),
    lng: coordinates.lng.optional(),
    radius_m: z.number().int().min(MIN_RADIUS_M).max(MAX_RADIUS_M).optional(),
    level: z.enum(ZONE_LEVELS).optional(),
    note: z.string().trim().max(300).nullable().optional(),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, { message: 'Nothing to update' })
  .refine((body) => (body.lat === undefined) === (body.lng === undefined), {
    message: 'lat and lng must be provided together',
    path: ['lat'],
  });

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

async function loadZone(id) {
  const [rows] = await db.execute(`${ZONE_SELECT} WHERE z.id = ? AND z.is_active = 1 LIMIT 1`, [
    id,
  ]);
  return rows[0] || null;
}

// The zone must belong to a beach the lifeguard is assigned to.
async function requireOwnZone(req, res, next) {
  try {
    const [rows] = await db.execute(
      `SELECT z.id, z.beach_id, b.slug AS beach_slug, b.lat AS beach_lat, b.lng AS beach_lng
       FROM danger_zones z
       JOIN beaches b ON b.id = z.beach_id
       JOIN lifeguard_assignments la ON la.beach_id = z.beach_id
       WHERE z.id = ? AND z.is_active = 1 AND la.user_id = ?
       LIMIT 1`,
      [req.params.id, req.user.id],
    );
    if (!rows.length) return next(new ApiError(404, 'ZONE_NOT_FOUND', 'Zone not found'));
    req.zone = rows[0];
    return next();
  } catch (error) {
    return next(error);
  }
}

// Public: zones are short-cached so lifeguard changes show up quickly.
router.get(
  '/danger-zones',
  validate(listQuery, 'query'),
  cache(15),
  asyncRoute(async (req, res) => {
    const { beach } = req.validated.query;
    const [rows] = await db.execute(
      `${ZONE_SELECT} WHERE z.is_active = 1 AND b.is_active = 1
       ${beach ? 'AND b.slug = ?' : ''} ORDER BY z.updated_at DESC LIMIT 1000`,
      beach ? [beach] : [],
    );
    res.json({ data: rows.map(serializeZone) });
  }),
);

router.post(
  '/lifeguard/danger-zones',
  authenticate,
  requireRole('lifeguard'),
  validate(createSchema),
  requireAssignedBeach(),
  asyncRoute(async (req, res) => {
    const body = req.body;
    const [beaches] = await db.execute('SELECT lat, lng FROM beaches WHERE id = ?', [
      req.assignedBeach.id,
    ]);
    if (!isWithinBeachArea(beaches[0], body.lat, body.lng)) {
      throw new ApiError(
        422,
        'ZONE_OUT_OF_AREA',
        'The zone must be placed near your assigned beach',
      );
    }
    const [[{ total }]] = await db.execute(
      'SELECT COUNT(*) AS total FROM danger_zones WHERE beach_id = ? AND is_active = 1',
      [req.assignedBeach.id],
    );
    if (Number(total) >= MAX_ACTIVE_ZONES_PER_BEACH) {
      throw new ApiError(409, 'ZONE_LIMIT_REACHED', 'Too many active zones for this beach');
    }
    const [result] = await db.execute(
      `INSERT INTO danger_zones (beach_id, lat, lng, radius_m, level, note, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        req.assignedBeach.id,
        body.lat,
        body.lng,
        body.radius_m,
        body.level,
        body.note || null,
        req.user.id,
      ],
    );
    const zone = serializeZone(await loadZone(result.insertId));
    emitDangerZoneEvent('danger-zone:created', zone);
    res.status(201).json({ data: zone });
  }),
);

router.patch(
  '/lifeguard/danger-zones/:id',
  authenticate,
  requireRole('lifeguard'),
  validate(idParams, 'params'),
  validate(updateSchema),
  requireOwnZone,
  asyncRoute(async (req, res) => {
    const body = req.body;
    if (body.lat !== undefined) {
      const beach = { lat: req.zone.beach_lat, lng: req.zone.beach_lng };
      if (!isWithinBeachArea(beach, body.lat, body.lng)) {
        throw new ApiError(
          422,
          'ZONE_OUT_OF_AREA',
          'The zone must be placed near your assigned beach',
        );
      }
    }
    const columns = [];
    const values = [];
    for (const [key, column] of [
      ['lat', 'lat'],
      ['lng', 'lng'],
      ['radius_m', 'radius_m'],
      ['level', 'level'],
      ['note', 'note'],
    ]) {
      if (body[key] !== undefined) {
        columns.push(`${column} = ?`);
        values.push(body[key] === '' ? null : body[key]);
      }
    }
    await db.execute(
      `UPDATE danger_zones SET ${columns.join(', ')}, updated_at = UTC_TIMESTAMP() WHERE id = ?`,
      [...values, req.zone.id],
    );
    const zone = serializeZone(await loadZone(req.zone.id));
    emitDangerZoneEvent('danger-zone:updated', zone);
    res.json({ data: zone });
  }),
);

router.delete(
  '/lifeguard/danger-zones/:id',
  authenticate,
  requireRole('lifeguard'),
  validate(idParams, 'params'),
  requireOwnZone,
  asyncRoute(async (req, res) => {
    await db.execute(
      'UPDATE danger_zones SET is_active = 0, updated_at = UTC_TIMESTAMP() WHERE id = ?',
      [req.zone.id],
    );
    emitDangerZoneEvent('danger-zone:deleted', {
      id: req.zone.id,
      beach: { slug: req.zone.beach_slug },
    });
    res.status(204).end();
  }),
);

export default router;
