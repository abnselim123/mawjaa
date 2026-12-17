import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { z } from 'zod';
import { loadRiskConfig } from '../../config/riskWeights.js';
import { db } from '../../db/connection.js';
import { authenticate } from '../../middleware/auth.js';
import { ApiError } from '../../middleware/errors.js';
import { requireRole } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { aiAdvisoryService } from '../ai/ai.service.js';
import { briefService } from '../ai/brief.service.js';
import { authService } from '../auth/auth.service.js';
import { gridIngestionService } from '../ingestion/gridIngestion.service.js';
import { calculateRisk } from '../risk/riskEngine.js';
import { riskConfigSchema } from './riskConfigSchema.js';

const router = Router();
const passwordSchema = z
  .string()
  .min(12)
  .max(128)
  .regex(/[A-Za-z]/)
  .regex(/[0-9]/);
const emailSchema = z
  .string()
  .email()
  .max(254)
  .transform((value) => value.trim().toLowerCase());
const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const positiveId = z.coerce.number().int().positive();
const pagination = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});
const idParams = z.object({ id: positiveId });
const userParams = z.object({ userId: positiveId });
const userProfileSchema = z
  .object({
    display_name: z.string().trim().min(1).max(150).optional(),
    preferred_lang: z.enum(['ar', 'en']).optional(),
    default_user_type: z
      .enum(['family_with_kids', 'swimmer', 'diver_snorkeler', 'fisherman', 'kitesurfer'])
      .optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, 'Provide at least one profile field');
const deploymentQuery = z.object({ hours: z.coerce.number().int().min(6).max(48).default(24) });
const rollbackSchema = z.object({ version: z.coerce.number().int().positive() }).strict();
const userCreateSchema = z
  .object({
    email: emailSchema,
    password: passwordSchema,
    display_name: z.string().trim().min(1).max(150),
    role: z.enum(['citizen', 'lifeguard']),
    preferred_lang: z.enum(['ar', 'en']).default('ar'),
    assigned_beaches: z.array(slug).max(100).default([]),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.role === 'lifeguard' && value.assigned_beaches.length === 0) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'A lifeguard must be assigned to at least one beach',
        path: ['assigned_beaches'],
      });
    }
  });
const roleChangeSchema = z
  .object({
    role: z.enum(['admin', 'citizen', 'lifeguard']),
    assigned_beaches: z.array(slug).max(100).default([]),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.role === 'lifeguard' && value.assigned_beaches.length === 0) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'A lifeguard must be assigned to at least one beach',
        path: ['assigned_beaches'],
      });
    }
  });
const announcementSchema = z
  .object({
    title_ar: z.string().trim().min(1).max(200),
    title_en: z.string().trim().min(1).max(200),
    body_ar: z.string().trim().min(1).max(10000),
    body_en: z.string().trim().min(1).max(10000),
    beach_slug: slug.nullable().optional(),
    severity: z.enum(['info', 'warning', 'danger']),
    expires_at: z.string().datetime().nullable().optional(),
  })
  .strict();
const announcementUpdateSchema = announcementSchema
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Provide at least one announcement field');

const optionalTime = z
  .string()
  .regex(/^\d{2}:\d{2}(?::\d{2})?$/)
  .nullable()
  .optional();
const resources = {
  beaches: {
    table: 'beaches',
    fields: {
      slug,
      name_ar: z.string().trim().min(1).max(150),
      name_en: z.string().trim().min(1).max(150),
      sea: z.enum(['mediterranean', 'red_sea', 'gulf_suez', 'gulf_aqaba']),
      governorate_ar: z.string().trim().min(1).max(100),
      governorate_en: z.string().trim().min(1).max(100),
      lat: z.coerce.number().min(-90).max(90),
      lng: z.coerce.number().min(-180).max(180),
      facing_direction_deg: z.coerce.number().int().min(0).max(359),
      has_lifeguard: z.boolean().optional(),
      lifeguard_hours_open: optionalTime,
      lifeguard_hours_close: optionalTime,
      is_active: z.boolean().optional(),
    },
    required: [
      'slug',
      'name_ar',
      'name_en',
      'sea',
      'governorate_ar',
      'governorate_en',
      'lat',
      'lng',
      'facing_direction_deg',
    ],
  },
  'lifeguard-stations': {
    table: 'lifeguard_stations',
    fields: {
      name_ar: z.string().trim().min(1).max(150),
      name_en: z.string().trim().min(1).max(150),
      lat: z.coerce.number().min(-90).max(90),
      lng: z.coerce.number().min(-180).max(180),
      phone: z.string().trim().max(30).nullable().optional(),
      beach_id: positiveId.nullable().optional(),
      is_active: z.boolean().optional(),
    },
    required: ['name_ar', 'name_en', 'lat', 'lng'],
  },
  'ambulance-points': {
    table: 'ambulance_points',
    fields: {
      name_ar: z.string().trim().min(1).max(150),
      name_en: z.string().trim().min(1).max(150),
      lat: z.coerce.number().min(-90).max(90),
      lng: z.coerce.number().min(-180).max(180),
      phone: z.string().trim().max(30).nullable().optional(),
      beach_id: positiveId.nullable().optional(),
      is_active: z.boolean().optional(),
    },
    required: ['name_ar', 'name_en', 'lat', 'lng'],
  },
  hospitals: {
    table: 'hospitals',
    fields: {
      name_ar: z.string().trim().min(1).max(150),
      name_en: z.string().trim().min(1).max(150),
      lat: z.coerce.number().min(-90).max(90),
      lng: z.coerce.number().min(-180).max(180),
      phone: z.string().trim().max(30).nullable().optional(),
      beach_id: positiveId.nullable().optional(),
      is_active: z.boolean().optional(),
    },
    required: ['name_ar', 'name_en', 'lat', 'lng'],
  },
};

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

async function inTransaction(operation) {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const result = await operation(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function auditedWrite(actorId, action, entity, operation) {
  return inTransaction(async (connection) => {
    const outcome = await operation(connection);
    await connection.execute(
      `INSERT INTO audit_log (actor_user_id, action, entity, entity_id, diff)
       VALUES (?, ?, ?, ?, ?)`,
      [
        actorId,
        action,
        entity,
        outcome.entityId === undefined ? null : String(outcome.entityId),
        JSON.stringify(outcome.diff ?? null),
      ],
    );
    return outcome.value;
  });
}

async function assignBeaches(connection, userId, slugs) {
  if (!slugs.length) return;
  const placeholders = slugs.map(() => '?').join(', ');
  const [rows] = await connection.execute(
    `SELECT id, slug FROM beaches WHERE is_active = 1 AND slug IN (${placeholders})`,
    slugs,
  );
  if (rows.length !== new Set(slugs).size) {
    throw new ApiError(400, 'INVALID_ASSIGNMENT', 'One or more assigned beaches are unavailable');
  }
  for (const beach of rows) {
    await connection.execute(
      'INSERT INTO lifeguard_assignments (user_id, beach_id) VALUES (?, ?)',
      [userId, beach.id],
    );
  }
}

export async function guardLastActiveAdmin(connection, target) {
  if (target.role !== 'admin' || !target.is_active) return;
  const [rows] = await connection.execute(
    'SELECT id FROM users WHERE role = ? AND is_active = 1 FOR UPDATE',
    ['admin'],
  );
  if (rows.length <= 1) {
    throw new ApiError(
      409,
      'LAST_ACTIVE_ADMIN',
      'The last active admin cannot be demoted or deactivated',
    );
  }
}

async function saveRiskConfig(actorId, config, action = 'risk_config.updated') {
  return auditedWrite(actorId, action, 'risk_config', async (connection) => {
    const [rows] = await connection.execute(
      'SELECT version FROM risk_config ORDER BY version DESC LIMIT 1 FOR UPDATE',
    );
    const version = Number(rows[0]?.version || 0) + 1;
    const nextConfig = { ...config, version };
    await connection.execute('UPDATE risk_config SET is_active = 0 WHERE is_active = 1');
    const [result] = await connection.execute(
      `INSERT INTO risk_config (version, config, is_active, created_by)
       VALUES (?, ?, 1, ?)`,
      [version, JSON.stringify(nextConfig), actorId],
    );
    return {
      entityId: result.insertId,
      diff: { version, config: nextConfig },
      value: { version, config: nextConfig },
    };
  });
}

function resourceSchemas(resource) {
  const definition = resources[resource];
  if (!definition) return null;
  const createFields = Object.fromEntries(
    Object.entries(definition.fields).map(([field, schema]) => [
      field,
      definition.required.includes(field) ? schema : schema.optional(),
    ]),
  );
  return {
    definition,
    create: z.object(createFields).strict(),
    update: z
      .object(
        Object.fromEntries(
          Object.entries(definition.fields).map(([field, schema]) => [field, schema.optional()]),
        ),
      )
      .strict()
      .refine((value) => Object.keys(value).length > 0, 'Provide at least one field'),
  };
}

function resourceRoutes(resource) {
  const schemas = resourceSchemas(resource);
  if (!schemas) return;
  const { definition, create, update } = schemas;
  const base = `/admin/${resource}`;
  const params = idParams;

  router.get(
    base,
    validate(pagination, 'query'),
    asyncRoute(async (req, res) => {
      const { limit, offset } = req.validated.query;
      const [rows] = await db.execute(
        `SELECT * FROM ${definition.table} ORDER BY id DESC LIMIT ? OFFSET ?`,
        [limit, offset],
      );
      const [count] = await db.execute(`SELECT COUNT(*) AS total FROM ${definition.table}`);
      res.json({
        data: rows,
        pagination: {
          limit,
          offset,
          total: Number(count[0].total),
          hasMore: offset + rows.length < Number(count[0].total),
        },
      });
    }),
  );

  router.post(
    base,
    validate(create),
    asyncRoute(async (req, res) => {
      const value = await auditedWrite(
        req.user.id,
        `${resource}.created`,
        resource,
        async (connection) => {
          const entries = Object.entries(req.body);
          if ('beach_id' in req.body && req.body.beach_id !== null) {
            const [beaches] = await connection.execute(
              'SELECT id FROM beaches WHERE id = ? AND is_active = 1 LIMIT 1',
              [req.body.beach_id],
            );
            if (!beaches.length) throw new ApiError(404, 'BEACH_NOT_FOUND', 'Beach not found');
          }
          const columns = entries.map(([field]) => field);
          const [result] = await connection.execute(
            `INSERT INTO ${definition.table} (${columns.join(', ')})
             VALUES (${columns.map(() => '?').join(', ')})`,
            entries.map(([, fieldValue]) => fieldValue),
          );
          return {
            entityId: result.insertId,
            diff: { after: req.body },
            value: { id: result.insertId, ...req.body },
          };
        },
      );
      res.status(201).json({ data: value });
    }),
  );

  router.get(
    `${base}/:id`,
    validate(params, 'params'),
    asyncRoute(async (req, res) => {
      const [rows] = await db.execute(`SELECT * FROM ${definition.table} WHERE id = ? LIMIT 1`, [
        req.validated.params.id,
      ]);
      if (!rows.length) throw new ApiError(404, 'RESOURCE_NOT_FOUND', 'Resource not found');
      res.json({ data: rows[0] });
    }),
  );

  router.put(
    `${base}/:id`,
    validate(params, 'params'),
    validate(update),
    asyncRoute(async (req, res) => {
      const resourceId = req.validated.params.id;
      const data = req.body;
      const value = await auditedWrite(
        req.user.id,
        `${resource}.updated`,
        resource,
        async (connection) => {
          const [beforeRows] = await connection.execute(
            `SELECT * FROM ${definition.table} WHERE id = ? LIMIT 1 FOR UPDATE`,
            [resourceId],
          );
          if (!beforeRows.length)
            throw new ApiError(404, 'RESOURCE_NOT_FOUND', 'Resource not found');
          if ('beach_id' in data && data.beach_id !== null) {
            const [beaches] = await connection.execute(
              'SELECT id FROM beaches WHERE id = ? AND is_active = 1 LIMIT 1',
              [data.beach_id],
            );
            if (!beaches.length) throw new ApiError(404, 'BEACH_NOT_FOUND', 'Beach not found');
          }
          const entries = Object.entries(data);
          await connection.execute(
            `UPDATE ${definition.table} SET ${entries.map(([field]) => `${field} = ?`).join(', ')},
             updated_at = UTC_TIMESTAMP() WHERE id = ?`,
            [...entries.map(([, fieldValue]) => fieldValue), resourceId],
          );
          return {
            entityId: resourceId,
            diff: { before: beforeRows[0], after: data },
            value: { id: resourceId, ...beforeRows[0], ...data },
          };
        },
      );
      res.json({ data: value });
    }),
  );

  router.delete(
    `${base}/:id`,
    validate(params, 'params'),
    asyncRoute(async (req, res) => {
      const resourceId = req.validated.params.id;
      await auditedWrite(req.user.id, `${resource}.deactivated`, resource, async (connection) => {
        const [rows] = await connection.execute(
          `SELECT * FROM ${definition.table} WHERE id = ? LIMIT 1 FOR UPDATE`,
          [resourceId],
        );
        if (!rows.length) throw new ApiError(404, 'RESOURCE_NOT_FOUND', 'Resource not found');
        await connection.execute(
          `UPDATE ${definition.table} SET is_active = 0, updated_at = UTC_TIMESTAMP() WHERE id = ?`,
          [resourceId],
        );
        return {
          entityId: resourceId,
          diff: { before: rows[0], after: { is_active: false } },
          value: null,
        };
      });
      res.status(204).end();
    }),
  );
}

router.use('/admin', authenticate, requireRole('admin'));

router.get(
  '/admin/deployment',
  validate(deploymentQuery, 'query'),
  asyncRoute(async (req, res) => {
    const hours = req.validated.query.hours;
    const rankingResult = await briefService.getRanking(hours);
    const aiBrief = await aiAdvisoryService.getBrief({
      hours,
      ranking: rankingResult.ranking,
      stale: rankingResult.stale,
    });
    res.json({
      hours,
      ranking: rankingResult.ranking,
      stale: rankingResult.stale,
      aiBrief,
    });
  }),
);

router.get(
  '/admin/users',
  validate(pagination, 'query'),
  asyncRoute(async (req, res) => {
    const { limit, offset } = req.validated.query;
    const [rows] = await db.execute(
      `SELECT id, email, role, display_name, preferred_lang, default_user_type,
              email_verified_at, is_active, failed_login_count, locked_until,
              last_login_at, created_at, updated_at
       FROM users ORDER BY id DESC LIMIT ? OFFSET ?`,
      [limit, offset],
    );
    const [count] = await db.execute('SELECT COUNT(*) AS total FROM users');
    res.json({
      data: rows.map((row) => ({ ...row, is_active: Boolean(row.is_active) })),
      pagination: {
        limit,
        offset,
        total: Number(count[0].total),
        hasMore: offset + rows.length < Number(count[0].total),
      },
    });
  }),
);

router.post(
  '/admin/users',
  validate(userCreateSchema),
  asyncRoute(async (req, res) => {
    const user = req.body;
    const passwordHash = await bcrypt.hash(user.password, 12);
    const result = await auditedWrite(req.user.id, 'user.created', 'user', async (connection) => {
      const [inserted] = await connection.execute(
        `INSERT INTO users
         (email, password_hash, role, display_name, preferred_lang, default_user_type,
          email_verified_at, is_active, failed_login_count)
         VALUES (?, ?, ?, ?, ?, 'swimmer',
                 CASE WHEN ? = 'lifeguard' THEN UTC_TIMESTAMP() ELSE NULL END, 1, 0)`,
        [user.email, passwordHash, user.role, user.display_name, user.preferred_lang, user.role],
      );
      if (user.role === 'lifeguard') {
        await assignBeaches(connection, inserted.insertId, user.assigned_beaches);
      }
      return {
        entityId: inserted.insertId,
        diff: {
          after: {
            email: user.email,
            role: user.role,
            display_name: user.display_name,
            assigned_beaches: user.assigned_beaches,
          },
        },
        value: { id: inserted.insertId, email: user.email, role: user.role },
      };
    });
    res.status(201).json({ user: result });
  }),
);

router.get(
  '/admin/users/:userId',
  validate(userParams, 'params'),
  asyncRoute(async (req, res) => {
    const userId = req.validated.params.userId;
    const [rows] = await db.execute(
      `SELECT id, email, role, display_name, preferred_lang, default_user_type,
              email_verified_at, is_active, failed_login_count, locked_until,
              last_login_at, created_at, updated_at
       FROM users WHERE id = ? LIMIT 1`,
      [userId],
    );
    if (!rows.length) throw new ApiError(404, 'USER_NOT_FOUND', 'User not found');
    const [assignments] = await db.execute(
      `SELECT b.slug, b.name_ar, b.name_en FROM lifeguard_assignments la
       JOIN beaches b ON b.id = la.beach_id WHERE la.user_id = ? ORDER BY b.name_en`,
      [userId],
    );
    res.json({
      user: {
        ...rows[0],
        is_active: Boolean(rows[0].is_active),
        assigned_beaches: assignments.map((beach) => ({
          slug: beach.slug,
          name: { ar: beach.name_ar, en: beach.name_en },
        })),
      },
    });
  }),
);

router.patch(
  '/admin/users/:userId/profile',
  validate(userParams, 'params'),
  validate(userProfileSchema),
  asyncRoute(async (req, res) => {
    const userId = req.validated.params.userId;
    const result = await auditedWrite(
      req.user.id,
      'user.profile_updated',
      'user',
      async (connection) => {
        const [rows] = await connection.execute(
          `SELECT id, display_name, preferred_lang, default_user_type
           FROM users WHERE id = ? LIMIT 1 FOR UPDATE`,
          [userId],
        );
        if (!rows.length) throw new ApiError(404, 'USER_NOT_FOUND', 'User not found');
        const entries = Object.entries(req.body);
        await connection.execute(
          `UPDATE users SET ${entries.map(([key]) => `${key} = ?`).join(', ')},
           updated_at = UTC_TIMESTAMP() WHERE id = ?`,
          [...entries.map(([, value]) => value), userId],
        );
        return {
          entityId: userId,
          diff: { before: rows[0], after: req.body },
          value: { id: userId, ...rows[0], ...req.body },
        };
      },
    );
    res.json({ user: result });
  }),
);

router.patch(
  '/admin/users/:userId/role',
  validate(userParams, 'params'),
  validate(roleChangeSchema),
  asyncRoute(async (req, res) => {
    const { userId } = req.validated.params;
    const { role, assigned_beaches: assignedBeaches } = req.body;
    const result = await auditedWrite(
      req.user.id,
      'user.role_changed',
      'user',
      async (connection) => {
        const [rows] = await connection.execute(
          `SELECT id, role, is_active, email_verified_at FROM users WHERE id = ? LIMIT 1 FOR UPDATE`,
          [userId],
        );
        if (!rows.length) throw new ApiError(404, 'USER_NOT_FOUND', 'User not found');
        if (rows[0].role === 'admin' && role !== 'admin') {
          await guardLastActiveAdmin(connection, rows[0]);
        }
        if (role === 'admin' && !rows[0].email_verified_at) {
          throw new ApiError(
            409,
            'EMAIL_NOT_VERIFIED',
            'Verify the user email before granting admin access',
          );
        }
        await connection.execute('UPDATE users SET role = ? WHERE id = ?', [role, userId]);
        await connection.execute('DELETE FROM lifeguard_assignments WHERE user_id = ?', [userId]);
        if (role === 'lifeguard') await assignBeaches(connection, userId, assignedBeaches);
        return {
          entityId: userId,
          diff: {
            before: { role: rows[0].role },
            after: { role, assigned_beaches: assignedBeaches },
          },
          value: { id: userId, role },
        };
      },
    );
    res.json({ user: result });
  }),
);

router.delete(
  '/admin/users/:userId',
  validate(userParams, 'params'),
  asyncRoute(async (req, res) => {
    const { userId } = req.validated.params;
    await auditedWrite(req.user.id, 'user.deactivated', 'user', async (connection) => {
      const [rows] = await connection.execute(
        `SELECT id, role, is_active FROM users WHERE id = ? LIMIT 1 FOR UPDATE`,
        [userId],
      );
      if (!rows.length) throw new ApiError(404, 'USER_NOT_FOUND', 'User not found');
      await guardLastActiveAdmin(connection, rows[0]);
      await connection.execute('UPDATE users SET is_active = 0 WHERE id = ?', [userId]);
      await connection.execute(
        `UPDATE refresh_tokens SET revoked_at = UTC_TIMESTAMP()
         WHERE user_id = ? AND revoked_at IS NULL`,
        [userId],
      );
      return {
        entityId: userId,
        diff: {
          before: { role: rows[0].role, is_active: Boolean(rows[0].is_active) },
          after: { is_active: false },
        },
        value: null,
      };
    });
    res.status(204).end();
  }),
);

router.post(
  '/admin/users/:userId/force-reset',
  validate(userParams, 'params'),
  asyncRoute(async (req, res) => {
    const { userId } = req.validated.params;
    await auditedWrite(req.user.id, 'user.password_reset_forced', 'user', async (connection) => {
      const [rows] = await connection.execute(
        'SELECT id, email, display_name FROM users WHERE id = ? AND is_active = 1 LIMIT 1 FOR UPDATE',
        [userId],
      );
      if (!rows.length) throw new ApiError(404, 'USER_NOT_FOUND', 'User not found');
      await authService.queueToken(connection, {
        user: rows[0],
        table: 'password_reset_tokens',
        purpose: 'reset',
      });
      await connection.execute(
        `UPDATE refresh_tokens SET revoked_at = UTC_TIMESTAMP()
         WHERE user_id = ? AND revoked_at IS NULL`,
        [userId],
      );
      return {
        entityId: userId,
        diff: { passwordResetEmailQueued: true },
        value: null,
      };
    });
    res.status(202).json({ status: 'reset_email_queued' });
  }),
);

router.get(
  '/admin/incidents',
  validate(pagination, 'query'),
  asyncRoute(async (req, res) => {
    const { limit, offset } = req.validated.query;
    const [rows] = await db.execute(
      `SELECT i.id, i.occurred_at, i.type, i.severity, i.status, i.description,
              i.reporter_name, i.reporter_phone, i.location_label, i.people_count,
              i.claimed_at, i.resolved_at, i.assigned_lifeguard_id,
              i.nearest_risk_snapshot_id, b.id AS beach_id, b.slug,
              b.name_ar, b.name_en, b.governorate_ar, b.governorate_en,
              u.display_name AS reporter, u.national_id AS reporter_national_id,
              u.phone AS user_phone, lg.display_name AS assigned_lifeguard_name
       FROM incidents i
       JOIN beaches b ON b.id = i.beach_id
       LEFT JOIN users u ON u.id = i.reported_by
       LEFT JOIN users lg ON lg.id = i.assigned_lifeguard_id
       ORDER BY i.occurred_at DESC LIMIT ? OFFSET ?`,
      [limit, offset],
    );
    const [count] = await db.execute('SELECT COUNT(*) AS total FROM incidents');
    res.json({
      data: rows.map((row) => ({
        ...row,
        beach: {
          id: row.beach_id,
          slug: row.slug,
          name: { ar: row.name_ar, en: row.name_en },
          governorate: { ar: row.governorate_ar, en: row.governorate_en },
        },
      })),
      pagination: {
        limit,
        offset,
        total: Number(count[0].total),
        hasMore: offset + rows.length < Number(count[0].total),
      },
    });
  }),
);

const incidentStatusSchema = z
  .object({
    status: z.enum(['active', 'in_progress', 'accepted', 'rejected', 'resolved']),
  })
  .strict();

router.patch(
  '/admin/incidents/:id/status',
  validate(idParams, 'params'),
  validate(incidentStatusSchema),
  asyncRoute(async (req, res) => {
    const incidentId = req.validated.params.id;
    const { status } = req.body;
    const [existing] = await db.execute('SELECT id, status FROM incidents WHERE id = ? LIMIT 1', [
      incidentId,
    ]);
    if (!existing.length) {
      throw new ApiError(404, 'INCIDENT_NOT_FOUND', 'Incident not found');
    }
    await auditedWrite(req.user.id, 'incident.status_updated', 'incidents', async (connection) => {
      if (status === 'resolved') {
        await connection.execute(
          'UPDATE incidents SET status = ?, resolved_at = COALESCE(resolved_at, UTC_TIMESTAMP()) WHERE id = ?',
          [status, incidentId],
        );
      } else {
        await connection.execute('UPDATE incidents SET status = ? WHERE id = ?', [
          status,
          incidentId,
        ]);
      }
      return {
        entityId: incidentId,
        diff: { from: existing[0].status, to: status },
        value: { id: incidentId, status },
      };
    });
    res.json({ id: incidentId, status });
  }),
);

router.get(
  '/admin/incidents/analysis',
  asyncRoute(async (_req, res) => {
    const [rows] = await db.execute(
      `SELECT i.id, i.occurred_at, i.type, i.severity, i.beach_id,
              b.slug, b.name_ar, b.name_en, b.facing_direction_deg, b.has_lifeguard,
              b.lifeguard_hours_open, b.lifeguard_hours_close, fs.payload
       FROM incidents i
       JOIN beaches b ON b.id = i.beach_id
       LEFT JOIN forecast_snapshots fs ON fs.id = i.nearest_risk_snapshot_id
       ORDER BY i.occurred_at DESC LIMIT 5000`,
    );
    const config = await loadRiskConfig();
    const counts = new Map();
    const incidents = rows.map((row) => {
      const payload = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload || {};
      const hourly = Array.isArray(payload.hourly) ? payload.hourly : [];
      const record = hourly.reduce((best, item) => {
        if (!item.time) return best;
        const distance = Math.abs(
          new Date(item.time).getTime() - new Date(row.occurred_at).getTime(),
        );
        return !best || distance < best.distance ? { item, distance } : best;
      }, null)?.item;
      const risk = record
        ? calculateRisk(
            {
              facing_direction_deg: Number(row.facing_direction_deg),
              has_lifeguard: Boolean(row.has_lifeguard),
              lifeguard_hours_open: row.lifeguard_hours_open,
              lifeguard_hours_close: row.lifeguard_hours_close,
            },
            record,
            record.time,
            config,
          )
        : null;
      const level = risk?.level ?? 'unknown';
      const key = `${row.severity}:${level}`;
      counts.set(key, (counts.get(key) || 0) + 1);
      return {
        id: row.id,
        occurred_at: row.occurred_at,
        type: row.type,
        severity: row.severity,
        risk_level: level,
        risk_score: risk?.score ?? null,
        beach: { slug: row.slug, name: { ar: row.name_ar, en: row.name_en } },
      };
    });
    res.json({
      total: incidents.length,
      by_severity_and_risk: Array.from(counts, ([key, count]) => {
        const [severity, risk_level] = key.split(':');
        return { severity, risk_level, count };
      }),
      incidents,
    });
  }),
);

router.get(
  '/admin/announcements',
  validate(pagination, 'query'),
  asyncRoute(async (req, res) => {
    const { limit, offset } = req.validated.query;
    const [rows] = await db.execute(
      `SELECT a.*, b.slug AS beach_slug
       FROM announcements a LEFT JOIN beaches b ON b.id = a.beach_id
       ORDER BY a.created_at DESC LIMIT ? OFFSET ?`,
      [limit, offset],
    );
    const [count] = await db.execute('SELECT COUNT(*) AS total FROM announcements');
    res.json({
      data: rows,
      pagination: {
        limit,
        offset,
        total: Number(count[0].total),
        hasMore: offset + rows.length < Number(count[0].total),
      },
    });
  }),
);

router.get(
  '/admin/ingestion/budget',
  asyncRoute(async (_req, res) => {
    const budget = await gridIngestionService.getBudgetStatus();
    res.json({ data: budget });
  }),
);

router.post(
  '/admin/announcements',
  validate(announcementSchema),
  asyncRoute(async (req, res) => {
    const data = req.body;
    const result = await auditedWrite(
      req.user.id,
      'announcement.created',
      'announcement',
      async (connection) => {
        let beachId = null;
        if (data.beach_slug) {
          const [beaches] = await connection.execute(
            'SELECT id FROM beaches WHERE slug = ? AND is_active = 1 LIMIT 1',
            [data.beach_slug],
          );
          if (!beaches.length) throw new ApiError(404, 'BEACH_NOT_FOUND', 'Beach not found');
          beachId = beaches[0].id;
        }
        const [inserted] = await connection.execute(
          `INSERT INTO announcements
           (title_ar, title_en, body_ar, body_en, beach_id, severity, created_by, expires_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            data.title_ar,
            data.title_en,
            data.body_ar,
            data.body_en,
            beachId,
            data.severity,
            req.user.id,
            data.expires_at ? new Date(data.expires_at) : null,
          ],
        );
        return {
          entityId: inserted.insertId,
          diff: { after: { ...data, beach_id: beachId } },
          value: { id: inserted.insertId },
        };
      },
    );
    res.status(201).json({ announcement: result });
  }),
);

router.put(
  '/admin/announcements/:id',
  validate(idParams, 'params'),
  validate(announcementUpdateSchema),
  asyncRoute(async (req, res) => {
    const announcementId = req.validated.params.id;
    const data = req.body;
    const result = await auditedWrite(
      req.user.id,
      'announcement.updated',
      'announcement',
      async (connection) => {
        const [rows] = await connection.execute(
          'SELECT * FROM announcements WHERE id = ? LIMIT 1 FOR UPDATE',
          [announcementId],
        );
        if (!rows.length)
          throw new ApiError(404, 'ANNOUNCEMENT_NOT_FOUND', 'Announcement not found');
        const fields = [];
        const values = [];
        for (const key of [
          'title_ar',
          'title_en',
          'body_ar',
          'body_en',
          'severity',
          'expires_at',
        ]) {
          if (key in data) {
            fields.push(`${key} = ?`);
            values.push(key === 'expires_at' && data[key] ? new Date(data[key]) : data[key]);
          }
        }
        if ('beach_slug' in data) {
          let beachId = null;
          if (data.beach_slug) {
            const [beaches] = await connection.execute(
              'SELECT id FROM beaches WHERE slug = ? AND is_active = 1 LIMIT 1',
              [data.beach_slug],
            );
            if (!beaches.length) throw new ApiError(404, 'BEACH_NOT_FOUND', 'Beach not found');
            beachId = beaches[0].id;
          }
          fields.push('beach_id = ?');
          values.push(beachId);
        }
        await connection.execute(
          `UPDATE announcements SET ${fields.join(', ')}, updated_at = UTC_TIMESTAMP() WHERE id = ?`,
          [...values, announcementId],
        );
        return {
          entityId: announcementId,
          diff: { before: rows[0], after: data },
          value: { id: announcementId },
        };
      },
    );
    res.json({ announcement: result });
  }),
);

router.delete(
  '/admin/announcements/:id',
  validate(idParams, 'params'),
  asyncRoute(async (req, res) => {
    const announcementId = req.validated.params.id;
    await auditedWrite(req.user.id, 'announcement.deleted', 'announcement', async (connection) => {
      const [rows] = await connection.execute(
        'SELECT * FROM announcements WHERE id = ? LIMIT 1 FOR UPDATE',
        [announcementId],
      );
      if (!rows.length) throw new ApiError(404, 'ANNOUNCEMENT_NOT_FOUND', 'Announcement not found');
      await connection.execute('DELETE FROM announcements WHERE id = ?', [announcementId]);
      return {
        entityId: announcementId,
        diff: { before: rows[0], deleted: true },
        value: null,
      };
    });
    res.status(204).end();
  }),
);

router.get(
  '/admin/risk-config',
  asyncRoute(async (_req, res) => {
    const config = await loadRiskConfig();
    const [rows] = await db.execute(
      `SELECT version, created_at FROM risk_config WHERE is_active = 1
       ORDER BY version DESC LIMIT 1`,
    );
    res.json({ version: rows[0]?.version ?? config.version, config });
  }),
);

router.get(
  '/admin/risk-config/history',
  validate(pagination, 'query'),
  asyncRoute(async (req, res) => {
    const { limit, offset } = req.validated.query;
    const [rows] = await db.execute(
      `SELECT id, version, is_active, created_by, created_at, updated_at
       FROM risk_config ORDER BY version DESC LIMIT ? OFFSET ?`,
      [limit, offset],
    );
    const [count] = await db.execute('SELECT COUNT(*) AS total FROM risk_config');
    res.json({
      data: rows,
      pagination: {
        limit,
        offset,
        total: Number(count[0].total),
        hasMore: offset + rows.length < Number(count[0].total),
      },
    });
  }),
);

router.get(
  '/admin/ingestion/budget',
  asyncRoute(async (_req, res) => {
    const budget = await gridIngestionService.getBudgetStatus();
    res.json({ data: budget });
  }),
);

router.put(
  '/admin/risk-config',
  validate(riskConfigSchema),
  asyncRoute(async (req, res) => {
    const config = { ...req.body };
    delete config.version;
    res.json({ data: await saveRiskConfig(req.user.id, config) });
  }),
);

router.post(
  '/admin/risk-config/rollback',
  validate(rollbackSchema),
  asyncRoute(async (req, res) => {
    const [rows] = await db.execute('SELECT config FROM risk_config WHERE version = ? LIMIT 1', [
      req.body.version,
    ]);
    if (!rows.length)
      throw new ApiError(404, 'RISK_CONFIG_NOT_FOUND', 'Risk config version not found');
    const source = typeof rows[0].config === 'string' ? JSON.parse(rows[0].config) : rows[0].config;
    const config = { ...riskConfigSchema.parse(source) };
    delete config.version;
    res.json({
      data: await saveRiskConfig(req.user.id, config, 'risk_config.rolled_back'),
    });
  }),
);

router.get(
  '/admin/audit-log',
  validate(pagination, 'query'),
  asyncRoute(async (req, res) => {
    const { limit, offset } = req.validated.query;
    const [rows] = await db.execute(
      `SELECT id, actor_user_id, action, entity, entity_id, diff, created_at
       FROM audit_log ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
      [limit, offset],
    );
    const [count] = await db.execute('SELECT COUNT(*) AS total FROM audit_log');
    res.json({
      data: rows,
      pagination: {
        limit,
        offset,
        total: Number(count[0].total),
        hasMore: offset + rows.length < Number(count[0].total),
      },
    });
  }),
);

router.get(
  '/admin/ingestion/budget',
  asyncRoute(async (_req, res) => {
    const budget = await gridIngestionService.getBudgetStatus();
    res.json({ data: budget });
  }),
);

for (const resource of Object.keys(resources)) resourceRoutes(resource);

export default router;
