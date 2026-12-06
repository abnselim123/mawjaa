import { Router } from 'express';
import adminRoutes from './admin/admin.routes.js';
import aiRoutes from './ai/ai.routes.js';
import authRoutes from './auth/auth.routes.js';
import alertsRoutes from './alerts/alerts.routes.js';
import cronRoutes from './alerts/cron.routes.js';
import citizenRoutes from './citizen/citizen.routes.js';
import dangerZonesRoutes from './danger-zones/dangerZones.routes.js';
import incidentsRoutes from './incidents/incidents.routes.js';
import lifeguardRoutes from './lifeguard/lifeguard.routes.js';
import publicRoutes from './public/public.routes.js';

const router = Router();

router.get('/', (_req, res) => {
  res.json({
    name: 'Mawja API',
    version: 'v1',
  });
});

router.use(publicRoutes);
router.use(authRoutes);
router.use(aiRoutes);
router.use(alertsRoutes);
router.use(cronRoutes);
router.use(citizenRoutes);
router.use(incidentsRoutes);
router.use(lifeguardRoutes);
router.use(dangerZonesRoutes);
router.use(adminRoutes);

export default router;
