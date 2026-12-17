import cron from 'node-cron';
import { logger } from '../utils/logger.js';
import { processEmailQueue } from '../modules/alerts/emailQueueWorker.js';
import { runRefreshCycle } from '../modules/alerts/refresh.service.js';
import { refreshGridAndRiskField } from './refreshGridAndRiskField.js';
import { runSnapshotRetention } from './snapshotRetention.js';
import { env } from '../config/env.js';

const scheduledJobs = [];
let schedulerStarted = false;

function schedule(expression, task, name, log = logger) {
  const scheduled = cron.schedule(
    expression,
    () => {
      Promise.resolve()
        .then(task)
        .catch((error) => log.error({ job: name, err: error.message }, 'Scheduled job failed'));
    },
    { timezone: 'UTC' },
  );
  scheduledJobs.push(scheduled);
  return scheduled;
}

export function startScheduler({
  refresh = runRefreshCycle,
  gridRefresh = refreshGridAndRiskField,
  emailWorker = processEmailQueue,
  refreshScheduleEnabled = env.RISK_REFRESH_SCHEDULE_ENABLED,
  log = logger,
} = {}) {
  if (schedulerStarted) return scheduledJobs;
  schedulerStarted = true;
  if (refreshScheduleEnabled) {
    schedule('*/30 * * * *', refresh, 'risk-refresh', log);
    schedule('0 * * * *', gridRefresh, 'grid-risk-refresh', log);
  }
  schedule('* * * * *', emailWorker, 'email-queue', log);
  schedule('15 4 * * *', runSnapshotRetention, 'snapshot-retention', log);
  log.info(
    `Scheduled ${refreshScheduleEnabled ? 'risk refresh every 30 minutes, sea-grid refresh hourly, ' : ''}email queue every minute, and snapshot retention daily at 04:15 UTC`,
  );
  return scheduledJobs;
}

export function stopScheduler() {
  for (const task of scheduledJobs) task.stop();
  scheduledJobs.length = 0;
  schedulerStarted = false;
}

export { cron };
