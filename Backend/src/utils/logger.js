import pino from 'pino';
import { env } from '../config/env.js';

export const logger = pino({
  level: env.NODE_ENV === 'test' ? 'silent' : 'info',
  base: {
    service: 'mawja-backend',
  },
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'req.headers["x-csrf-token"]',
      'res.headers["set-cookie"]',
      'err.sql',
      'err.sqlMessage',
      'err.parameters',
    ],
    censor: '[Redacted]',
  },
  timestamp: pino.stdTimeFunctions.isoTime,
});
