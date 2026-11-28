import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../db/connection.js';
import { authenticate } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';

const router = Router();

const createIncidentSchema = z
  .object({
    beach_slug: z.string().trim().max(100).optional(),
    location_label: z.string().trim().min(1).max(255),
    type: z.string().trim().min(1).max(80),
    severity: z.enum(['low', 'medium', 'high', 'critical']).default('high'),
    description: z.string().trim().max(2000).optional(),
    people_count: z.coerce.number().int().min(1).max(500).default(1),
    reporter_name: z.string().trim().max(150).optional(),
    reporter_phone: z.string().trim().max(30).optional(),
  })
  .strict();

function asyncRoute(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

router.post(
  '/incidents',
  authenticate,
  validate(createIncidentSchema),
  asyncRoute(async (req, res) => {
    const body = req.body;
    let beachId = null;

    if (body.beach_slug) {
      const [found] = await db.execute(
        'SELECT id FROM beaches WHERE slug = ? AND is_active = 1 LIMIT 1',
        [body.beach_slug],
      );
      if (found.length) beachId = found[0].id;
    }

    if (!beachId) {
      const [fallback] = await db.execute(
        'SELECT id FROM beaches WHERE is_active = 1 ORDER BY id ASC LIMIT 1',
      );
      beachId = fallback[0]?.id || 1;
    }

    const reporterName = body.reporter_name || req.user.display_name || req.user.email;
    const reporterPhone = body.reporter_phone || req.user.phone || null;

    const [result] = await db.execute(
      `INSERT INTO incidents
       (beach_id, occurred_at, type, severity, status, description,
        reporter_name, reporter_phone, location_label, people_count, reported_by)
       VALUES (?, UTC_TIMESTAMP(), ?, ?, 'active', ?, ?, ?, ?, ?, ?)`,
      [
        beachId,
        body.type,
        body.severity,
        body.description || null,
        reporterName,
        reporterPhone,
        body.location_label,
        body.people_count,
        req.user.id,
      ],
    );

    res.status(201).json({
      id: result.insertId,
      status: 'active',
      type: body.type,
      severity: body.severity,
      location_label: body.location_label,
      people_count: body.people_count,
      occurred_at: new Date().toISOString(),
    });
  }),
);

router.get(
  '/incidents/my',
  authenticate,
  asyncRoute(async (req, res) => {
    const [rows] = await db.execute(
      `SELECT i.id, i.occurred_at, i.type, i.severity, i.status, i.description,
              i.location_label, i.people_count, b.name_ar, b.name_en, b.slug
       FROM incidents i
       JOIN beaches b ON b.id = i.beach_id
       WHERE i.reported_by = ?
       ORDER BY i.occurred_at DESC
       LIMIT 50`,
      [req.user.id],
    );
    res.json({ data: rows });
  }),
);

export default router;
