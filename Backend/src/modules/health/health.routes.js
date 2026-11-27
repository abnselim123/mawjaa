import { Router } from 'express';
import { checkDatabase } from '../../db/connection.js';
import { checkRedis } from '../../services/cache/redisClient.js';

const router = Router();

router.get('/', async (_req, res) => {
  const checks = {};

  try {
    await checkDatabase();
    checks.database = 'ok';
  } catch {
    checks.database = 'error';
  }

  try {
    await checkRedis();
    checks.redis = 'ok';
  } catch {
    checks.redis = 'error';
  }

  const healthy = checks.database === 'ok' && checks.redis === 'ok';
  res.status(healthy ? 200 : 503).json({
    status: healthy ? 'ok' : 'degraded',
    timestamp: new Date().toISOString(),
    checks,
  });
});

export default router;
