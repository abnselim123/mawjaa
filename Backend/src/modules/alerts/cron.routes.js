import { Router } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { env } from '../../config/env.js';
import { refreshGridAndRiskField } from '../../jobs/refreshGridAndRiskField.js';
import { runRefreshCycle } from './refresh.service.js';

const router = Router();

function requireCronSecret(req, res, next) {
  if (!env.CRON_SECRET) {
    return res.status(503).json({
      error: {
        code: 'CRON_NOT_CONFIGURED',
        message: 'External refresh is not configured',
      },
    });
  }

  const provided = req.get('x-cron-secret') || '';
  const expectedBuffer = Buffer.from(env.CRON_SECRET);
  const providedBuffer = Buffer.from(provided);
  if (
    expectedBuffer.length !== providedBuffer.length ||
    !timingSafeEqual(expectedBuffer, providedBuffer)
  ) {
    return res.status(401).json({
      error: {
        code: 'INVALID_CRON_SECRET',
        message: 'A valid cron secret is required',
      },
    });
  }
  return next();
}

router.post('/cron/refresh', requireCronSecret, async (req, res, next) => {
  try {
    const [refreshResult, gridResult] = await Promise.allSettled([
      Promise.resolve().then(runRefreshCycle),
      Promise.resolve().then(refreshGridAndRiskField),
    ]);
    if (refreshResult.status === 'rejected') throw refreshResult.reason;
    if (gridResult.status === 'rejected') throw gridResult.reason;
    return res.status(202).json({
      accepted: true,
      result: refreshResult.value,
      gridResult: gridResult.value,
    });
  } catch (error) {
    return next(error);
  }
});

export default router;
