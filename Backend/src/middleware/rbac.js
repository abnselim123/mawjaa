import { ApiError } from './errors.js';
import { db } from '../db/connection.js';

function rolesFor(user) {
  return user?.role ? [user.role] : [];
}

export function requireRoles(...allowedRoles) {
  return (req, res, next) => {
    const roles = rolesFor(req.user);
    if (!roles.some((role) => allowedRoles.includes(role))) {
      return res.status(403).json({
        error: { code: 'FORBIDDEN', message: 'You do not have permission to perform this action' },
      });
    }
    return next();
  };
}

export function requireRole(...allowedRoles) {
  return requireRoles(...allowedRoles);
}

export function requireOwnerOrAdmin(paramName = 'userId') {
  return (req, res, next) => {
    if (rolesFor(req.user).includes('admin')) return next();
    const ownerId = Number(req.params[paramName] ?? req.body?.userId);
    if (Number.isSafeInteger(ownerId) && ownerId === Number(req.user?.id)) return next();
    return next(new ApiError(404, 'RESOURCE_NOT_FOUND', 'Resource not found'));
  };
}

export function requireAssignedBeach({ database = db, slug = 'slug' } = {}) {
  return async (req, res, next) => {
    try {
      const beachSlug = req.params[slug] ?? req.body?.beach_slug ?? req.body?.beach;
      if (typeof beachSlug !== 'string') {
        return next(new ApiError(404, 'BEACH_NOT_FOUND', 'Beach not found'));
      }
      const [rows] = await database.execute(
        `SELECT b.id, b.slug
         FROM beaches b
         JOIN lifeguard_assignments la ON la.beach_id = b.id
         WHERE b.slug = ? AND b.is_active = 1 AND la.user_id = ?
         LIMIT 1`,
        [beachSlug, req.user.id],
      );
      if (!rows.length) return next(new ApiError(404, 'BEACH_NOT_FOUND', 'Beach not found'));
      req.assignedBeach = rows[0];
      return next();
    } catch (error) {
      return next(error);
    }
  };
}
