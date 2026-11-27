import crypto from 'node:crypto';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import pinoHttp from 'pino-http';
import swaggerUi from 'swagger-ui-express';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { env } from './config/env.js';
import { logger } from './utils/logger.js';
import apiRoutes from './modules/api.routes.js';
import healthRoutes from './modules/health/health.routes.js';
import { errorHandler, notFoundHandler } from './middleware/errors.js';
import { rateLimit } from './middleware/rateLimit.js';

export function sanitizeRequestUrl(url) {
  return String(url || '')
    .replace(/\/alerts\/unsubscribe\/[^/?]+/gi, '/alerts/unsubscribe/[redacted]')
    .replace(/([?&](?:token|access_token|refresh_token|password)=)[^&]*/gi, '$1[redacted]');
}

export function createApp() {
  const app = express();
  const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(
    pinoHttp({
      logger,
      serializers: {
        req(req) {
          return {
            id: req.id,
            method: req.method,
            url: sanitizeRequestUrl(req.url),
            remoteAddress: req.remoteAddress,
          };
        },
        res(res) {
          return { statusCode: res.statusCode };
        },
      },
      genReqId(req, res) {
        const requestId = req.headers['x-request-id'] || crypto.randomUUID();
        res.setHeader('x-request-id', requestId);
        return requestId;
      },
      customSuccessMessage(req, _res) {
        return `${req.method} ${sanitizeRequestUrl(req.url)} completed`;
      },
      customErrorMessage(req, _res) {
        return `${req.method} ${sanitizeRequestUrl(req.url)} failed`;
      },
    }),
  );

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || env.corsOrigins.includes(origin)) return callback(null, true);
        return callback(new Error('Origin is not allowed by CORS'));
      },
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));
  app.use(rateLimit);

  app.use('/health', healthRoutes);
  app.get('/docs/openapi.yaml', (_req, res) => {
    res.sendFile(resolve(projectRoot, 'docs', 'openapi.yaml'));
  });
  app.use('/docs', swaggerUi.serve, swaggerUi.setup(null, { swaggerUrl: '/docs/openapi.yaml' }));
  app.use('/api/v1', apiRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
