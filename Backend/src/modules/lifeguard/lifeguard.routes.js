import { Router } from 'express';
import { z } from 'zod';
import { loadRiskConfig } from '../../config/riskWeights.js';
import { db } from '../../db/connection.js';
import { authenticate } from '../../middleware/auth.js';
import { ApiError } from '../../middleware/errors.js';
import { requireAssignedBeach, requireRole } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { emitIncidentEvent } from '../../realtime/socket.js';
import { getBeachForecast } from '../ingestion/ingestion.service.js';
import { publicService } from '../public/public.service.js';
import { computeSeries, trendWarnings } from '../risk/riskEngine.js';

const router = Router();
const positiveId = z.object({ id: z.coerce.number().int().positive() });
const lifeguardStatusSchema = z.object({ status: z.enum(['in_progress', 'resolved']) }).strict();
const zoneAssignSchema = z
  .object({ beach_slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/) })
  .strict();
const reportSchema = z
  .object({
    beach_slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    crowd_level: z.enum(['low', 'moderate', 'high', 'very_high']),
  })
  .strict();
const incidentSchema = z
  .object({
    beach_slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    occurred_at: z.string().datetime().optional(),
    type: z.enum(['near_drowning', 'injury', 'missing_person', 'rescue', 'other']),
    severity: z.enum(['low', 'medium', 'high', 'critical']),
    description: z.string().trim().max(2000).optional(),
  })
  .strict();

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

router.post(
  '/density-reports',
  authenticate,
  requireRole('lifeguard'),
  validate(reportSchema),
  requireAssignedBeach(),
  asyncRoute(async (req, res) => {
    const [result] = await db.execute(
      `INSERT INTO density_reports (beach_id, reported_by, crowd_level, created_at)
       VALUES (?, ?, ?, UTC_TIMESTAMP())`,
      [req.assignedBeach.id, req.user.id, req.body.crowd_level],
    );
    res.status(201).json({
      id: result.insertId,
      beach: req.assignedBeach.slug,
      crowd_level: req.body.crowd_level,
      created_at: new Date().toISOString(),
    });
  }),
);

router.post(
  '/incidents',
  authenticate,
  requireRole('lifeguard'),
  validate(incidentSchema),
  requireAssignedBeach(),
  asyncRoute(async (req, res) => {
    const occurredAt = req.body.occurred_at ? new Date(req.body.occurred_at) : new Date();
    const [snapshots] = await db.execute(
      `SELECT id FROM forecast_snapshots
       WHERE beach_id = ? AND source_status IN ('ok', 'partial')
       ORDER BY ABS(TIMESTAMPDIFF(SECOND, fetched_at, ?)) ASC
       LIMIT 1`,
      [req.assignedBeach.id, occurredAt],
    );
    const [result] = await db.execute(
      `INSERT INTO incidents
       (beach_id, occurred_at, type, severity, description, reported_by, nearest_risk_snapshot_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        req.assignedBeach.id,
        occurredAt,
        req.body.type,
        req.body.severity,
        req.body.description || null,
        req.user.id,
        snapshots[0]?.id ?? null,
      ],
    );
    res.status(201).json({
      id: result.insertId,
      beach: req.assignedBeach.slug,
      occurred_at: occurredAt.toISOString(),
      risk_snapshot_id: snapshots[0]?.id ?? null,
    });
  }),
);

router.get(
  '/incidents',
  authenticate,
  requireRole('lifeguard'),
  asyncRoute(async (req, res) => {
    const [rows] = await db.execute(
      `SELECT i.id, i.occurred_at, i.type, i.severity, i.description,
              i.nearest_risk_snapshot_id, b.slug, b.name_ar, b.name_en
       FROM incidents i JOIN beaches b ON b.id = i.beach_id
       WHERE i.reported_by = ? ORDER BY i.occurred_at DESC LIMIT 100`,
      [req.user.id],
    );
    res.json({
      data: rows.map((row) => ({
        id: row.id,
        occurred_at: row.occurred_at,
        type: row.type,
        severity: row.severity,
        description: row.description,
        risk_snapshot_id: row.nearest_risk_snapshot_id,
        beach: { slug: row.slug, name: { ar: row.name_ar, en: row.name_en } },
      })),
    });
  }),
);

router.get(
  '/lifeguard/my-beaches',
  authenticate,
  requireRole('lifeguard'),
  asyncRoute(async (req, res) => {
    const [beaches] = await db.execute(
      `SELECT b.* FROM lifeguard_assignments la
       JOIN beaches b ON b.id = la.beach_id
       WHERE la.user_id = ? AND b.is_active = 1 ORDER BY b.name_en`,
      [req.user.id],
    );
    const config = await loadRiskConfig();
    const data = await Promise.all(
      beaches.map(async (beach) => {
        const [stored, help, density] = await Promise.all([
          getBeachForecast(beach.id),
          publicService.getNearbyHelp({ beachSlug: beach.slug }),
          db.execute(
            `SELECT crowd_level, created_at FROM density_reports
             WHERE beach_id = ? AND created_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 24 HOUR)
             ORDER BY created_at DESC LIMIT 24`,
            [beach.id],
          ),
        ]);
        const series = computeSeries(
          {
            ...beach,
            has_lifeguard: Boolean(beach.has_lifeguard),
            facing_direction_deg: Number(beach.facing_direction_deg),
          },
          stored.hourly || [],
          config,
        );
        return {
          beach: {
            slug: beach.slug,
            name: { ar: beach.name_ar, en: beach.name_en },
          },
          currentRisk: series[0] ?? null,
          trendWarnings: trendWarnings(series),
          stale: Boolean(stored.stale),
          nearestHelp: help.services.slice(0, 10),
          emergencyNumbers: help.emergencyNumbers,
          densityHistory: density[0].map((row) => ({
            crowd_level: row.crowd_level,
            created_at: row.created_at,
          })),
        };
      }),
    );
    res.json({ data });
  }),
);

router.get(
  '/lifeguard/zone-incidents',
  authenticate,
  requireRole('lifeguard'),
  asyncRoute(async (req, res) => {
    const [assignedBeaches] = await db.execute(
      `SELECT b.id, b.slug, b.name_ar, b.name_en, b.governorate_ar, b.governorate_en
       FROM lifeguard_assignments la
       JOIN beaches b ON b.id = la.beach_id
       WHERE la.user_id = ? AND b.is_active = 1
       ORDER BY b.name_en ASC`,
      [req.user.id],
    );

    if (!assignedBeaches.length) {
      res.json({ assignedBeaches: [], data: [] });
      return;
    }

    const beachIds = assignedBeaches.map((b) => b.id);
    const placeholders = beachIds.map(() => '?').join(', ');

    const [rows] = await db.execute(
      `SELECT i.id, i.occurred_at, i.type, i.severity, i.status, i.description,
              i.reporter_name, i.reporter_phone, i.location_label, i.people_count,
              i.claimed_at, i.resolved_at, i.assigned_lifeguard_id,
              b.id AS beach_id, b.slug, b.name_ar, b.name_en,
              b.governorate_ar, b.governorate_en,
              lg.display_name AS assigned_lifeguard_name
       FROM incidents i
       JOIN beaches b ON b.id = i.beach_id
       LEFT JOIN users lg ON lg.id = i.assigned_lifeguard_id
       WHERE i.beach_id IN (${placeholders})
       ORDER BY FIELD(i.status, 'active', 'in_progress', 'accepted', 'resolved', 'rejected'),
                i.occurred_at DESC
       LIMIT 100`,
      beachIds,
    );

    res.json({
      assignedBeaches: assignedBeaches.map((b) => ({
        id: b.id,
        slug: b.slug,
        name_ar: b.name_ar,
        name_en: b.name_en,
        governorate_ar: b.governorate_ar,
        governorate_en: b.governorate_en,
      })),
      data: rows.map((row) => ({
        id: row.id,
        occurred_at: row.occurred_at,
        type: row.type,
        severity: row.severity,
        status: row.status || 'active',
        description: row.description,
        reporter_name: row.reporter_name,
        reporter_phone: row.reporter_phone,
        location_label: row.location_label,
        people_count: row.people_count ?? 1,
        claimed_at: row.claimed_at,
        resolved_at: row.resolved_at,
        assigned_lifeguard: row.assigned_lifeguard_id
          ? { id: row.assigned_lifeguard_id, name: row.assigned_lifeguard_name }
          : null,
        beach: {
          id: row.beach_id,
          slug: row.slug,
          name: { ar: row.name_ar, en: row.name_en },
          governorate: { ar: row.governorate_ar, en: row.governorate_en },
        },
      })),
    });
  }),
);

router.patch(
  '/lifeguard/incidents/:id/status',
  authenticate,
  requireRole('lifeguard'),
  validate(positiveId, 'params'),
  validate(lifeguardStatusSchema),
  asyncRoute(async (req, res) => {
    const incidentId = req.validated.params.id;
    const { status } = req.body;

    const [rows] = await db.execute(
      `SELECT i.id, i.beach_id, i.status, i.assigned_lifeguard_id, b.slug AS beach_slug
       FROM incidents i
       JOIN beaches b ON b.id = i.beach_id
       WHERE i.id = ?
       LIMIT 1`,
      [incidentId],
    );
    if (!rows.length) {
      throw new ApiError(404, 'INCIDENT_NOT_FOUND', 'Incident not found');
    }
    const incident = rows[0];

    const [assigned] = await db.execute(
      'SELECT 1 FROM lifeguard_assignments WHERE user_id = ? AND beach_id = ? LIMIT 1',
      [req.user.id, incident.beach_id],
    );
    if (!assigned.length) {
      throw new ApiError(
        403,
        'FORBIDDEN_ZONE',
        'You can only manage incidents within your assigned coastal zone',
      );
    }

    const connection = await db.getConnection();
    let updatedRow;
    try {
      await connection.beginTransaction();
      if (status === 'in_progress') {
        await connection.execute(
          `UPDATE incidents
           SET status = 'in_progress',
               assigned_lifeguard_id = ?,
               claimed_at = COALESCE(claimed_at, UTC_TIMESTAMP())
           WHERE id = ?`,
          [req.user.id, incidentId],
        );
      } else {
        await connection.execute(
          `UPDATE incidents
           SET status = 'resolved',
               assigned_lifeguard_id = COALESCE(assigned_lifeguard_id, ?),
               resolved_at = UTC_TIMESTAMP()
           WHERE id = ?`,
          [req.user.id, incidentId],
        );
      }
      await connection.execute(
        `INSERT INTO audit_log (actor_user_id, action, entity, entity_id, diff)
         VALUES (?, 'incident.lifeguard_status_updated', 'incidents', ?, ?)`,
        [
          req.user.id,
          String(incidentId),
          JSON.stringify({ from: incident.status, to: status, lifeguardId: req.user.id }),
        ],
      );
      const [after] = await connection.execute(
        `SELECT i.id, i.status, i.assigned_lifeguard_id, i.claimed_at, i.resolved_at,
                lg.display_name AS assigned_lifeguard_name
         FROM incidents i
         LEFT JOIN users lg ON lg.id = i.assigned_lifeguard_id
         WHERE i.id = ? LIMIT 1`,
        [incidentId],
      );
      updatedRow = after[0];
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }

    emitIncidentEvent('incident:updated', {
      id: incidentId,
      beachSlug: incident.beach_slug,
      status: updatedRow.status,
      assigned_lifeguard: updatedRow.assigned_lifeguard_id
        ? { id: updatedRow.assigned_lifeguard_id, name: updatedRow.assigned_lifeguard_name }
        : null,
      claimed_at: updatedRow.claimed_at,
      resolved_at: updatedRow.resolved_at,
    });

    res.json({
      id: updatedRow.id,
      status: updatedRow.status,
      assigned_lifeguard: updatedRow.assigned_lifeguard_id
        ? { id: updatedRow.assigned_lifeguard_id, name: updatedRow.assigned_lifeguard_name }
        : null,
      claimed_at: updatedRow.claimed_at,
      resolved_at: updatedRow.resolved_at,
    });
  }),
);

router.put(
  '/lifeguard/my-zone',
  authenticate,
  requireRole('lifeguard'),
  validate(zoneAssignSchema),
  asyncRoute(async (req, res) => {
    const [beaches] = await db.execute(
      `SELECT id, slug, name_ar, name_en, governorate_ar, governorate_en
       FROM beaches WHERE slug = ? AND is_active = 1 LIMIT 1`,
      [req.body.beach_slug],
    );
    if (!beaches.length) {
      throw new ApiError(404, 'BEACH_NOT_FOUND', 'Beach not found');
    }
    const beach = beaches[0];
    const connection = await db.getConnection();
    try {
      await connection.beginTransaction();
      await connection.execute('DELETE FROM lifeguard_assignments WHERE user_id = ?', [req.user.id]);
      await connection.execute(
        'INSERT INTO lifeguard_assignments (user_id, beach_id) VALUES (?, ?)',
        [req.user.id, beach.id],
      );
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    res.json({ assignedBeaches: [beach] });
  }),
);

router.use((error, _req, _res, next) => next(error));

export default router;
