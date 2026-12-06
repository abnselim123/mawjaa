import { Server } from 'socket.io';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { db } from '../db/connection.js';
import { logger } from '../utils/logger.js';
import { canJoinRoom } from './roomAuthorization.js';

let socketServer;

function acknowledge(callback, response) {
  if (typeof callback === 'function') callback(response);
}

export function createSocketServer(httpServer, { database = db, log = logger } = {}) {
  const io = new Server(httpServer, {
    cors: {
      origin: env.corsOrigins,
      methods: ['GET', 'POST'],
      credentials: true,
    },
  });
  socketServer = io;

  io.use(async (socket, next) => {
    const token = socket.handshake.auth?.token;
    if (typeof token !== 'string') return next();
    let claims;
    try {
      claims = jwt.verify(token, env.JWT_SECRET);
    } catch {
      return next(new Error('Unauthorized'));
    }
    const userId = Number(claims.sub ?? claims.id ?? claims.userId);
    if (!Number.isSafeInteger(userId) || userId < 1) return next(new Error('Unauthorized'));
    try {
      const [users] = await database.execute(
        `SELECT id, email, role, display_name, preferred_lang, default_user_type,
                email_verified_at, is_active
         FROM users WHERE id = ? AND is_active = 1 LIMIT 1`,
        [userId],
      );
      if (!users.length) return next(new Error('Unauthorized'));
      socket.data.user = users[0];
      return next();
    } catch (error) {
      log.error({ socketId: socket.id, err: error.message }, 'Socket authentication lookup failed');
      return next(new Error('Authentication unavailable'));
    }
  });

  io.on('connection', (socket) => {
    if (canJoinRoom(null, 'risk:global')) socket.join('risk:global');
    log.info({ socketId: socket.id }, 'Socket client connected');

    socket.on('join:beach', async (payload, acknowledgeCallback) => {
      const slug = typeof payload?.slug === 'string' ? payload.slug : '';
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
        acknowledge(acknowledgeCallback, { ok: false, code: 'INVALID_BEACH' });
        return;
      }
      const room = `beach:${slug}`;
      if (!canJoinRoom(socket.data.user, room)) {
        acknowledge(acknowledgeCallback, { ok: false, code: 'UNAUTHORIZED' });
        return;
      }
      try {
        const [rows] = await database.execute(
          'SELECT id FROM beaches WHERE slug = ? AND is_active = 1 LIMIT 1',
          [slug],
        );
        if (!rows.length) {
          acknowledge(acknowledgeCallback, { ok: false, code: 'BEACH_NOT_FOUND' });
          return;
        }
        await socket.join(room);
        acknowledge(acknowledgeCallback, { ok: true, room });
      } catch (error) {
        log.error({ socketId: socket.id, slug, err: error.message }, 'Unable to join beach room');
        acknowledge(acknowledgeCallback, { ok: false, code: 'ROOM_UNAVAILABLE' });
      }
    });

    socket.on('join:admin', (acknowledgeCallback) => {
      if (!canJoinRoom(socket.data.user, 'risk:admin')) {
        acknowledge(acknowledgeCallback, { ok: false, code: 'UNAUTHORIZED' });
        return;
      }
      socket.join('risk:admin');
      acknowledge(acknowledgeCallback, { ok: true, room: 'risk:admin' });
    });

    socket.on('join:lifeguard', async (payload, acknowledgeCallback) => {
      const slug = typeof payload?.slug === 'string' ? payload.slug : '';
      const user = socket.data.user;
      const userId = Number(user?.id ?? user?.userId ?? user?.sub);
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || !Number.isSafeInteger(userId) || userId < 1) {
        acknowledge(acknowledgeCallback, { ok: false, code: 'UNAUTHORIZED' });
        return;
      }

      try {
        const [assignments] = await database.execute(
          `SELECT b.slug
           FROM lifeguard_assignments la
           JOIN beaches b ON b.id = la.beach_id
           WHERE la.user_id = ? AND b.slug = ? AND b.is_active = 1
           LIMIT 1`,
          [userId, slug],
        );
        const assignedUser = {
          ...user,
          assignedBeachSlugs: assignments.map((assignment) => assignment.slug),
        };
        const room = `lifeguard:${slug}`;
        if (!canJoinRoom(assignedUser, room)) {
          acknowledge(acknowledgeCallback, { ok: false, code: 'UNAUTHORIZED' });
          return;
        }
        await socket.join(room);
        acknowledge(acknowledgeCallback, { ok: true, room });
      } catch (error) {
        log.error(
          { socketId: socket.id, slug, err: error.message },
          'Unable to join lifeguard room',
        );
        acknowledge(acknowledgeCallback, { ok: false, code: 'ROOM_UNAVAILABLE' });
      }
    });

    socket.on('disconnect', (reason) => {
      log.info({ socketId: socket.id, reason }, 'Socket client disconnected');
    });
  });

  return io;
}

export function emitRiskUpdate(event) {
  if (!socketServer) {
    logger.warn(
      { beachSlug: event.beachSlug },
      'Risk update skipped: Socket.io is not initialized',
    );
    return false;
  }
  const payload = {
    beachSlug: event.beachSlug,
    oldLevel: event.oldLevel,
    newLevel: event.newLevel,
    score: event.score,
    time: event.time,
  };
  socketServer.to('risk:global').emit('risk:update', payload);
  socketServer.to(`beach:${event.beachSlug}`).emit('risk:update', payload);
  socketServer.to('risk:admin').emit('risk:update', payload);
  socketServer.to(`lifeguard:${event.beachSlug}`).emit('risk:update', payload);
  return true;
}

export function emitIncidentEvent(eventName, payload) {
  if (!socketServer || !payload?.beachSlug) return false;
  socketServer.to(`lifeguard:${payload.beachSlug}`).emit(eventName, payload);
  socketServer.to('risk:admin').emit(eventName, payload);
  return true;
}

export function emitDangerZoneEvent(eventName, payload) {
  const beachSlug = payload?.beach?.slug;
  if (!socketServer || !beachSlug) return false;
  socketServer.to('risk:global').emit(eventName, payload);
  socketServer.to(`beach:${beachSlug}`).emit(eventName, payload);
  socketServer.to(`lifeguard:${beachSlug}`).emit(eventName, payload);
  return true;
}
