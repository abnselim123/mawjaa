import { Router } from 'express';
import { z } from 'zod';
import { loadRiskConfig } from '../../config/riskWeights.js';
import { db } from '../../db/connection.js';
import { authenticate } from '../../middleware/auth.js';
import { requireAssignedBeach, requireRole } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { getBeachForecast } from '../ingestion/ingestion.service.js';
import { publicService } from '../public/public.service.js';
import { computeSeries, trendWarnings } from '../risk/riskEngine.js';

const router = Router();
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

router.use((error, _req, _res, next) => next(error));

export default router;
