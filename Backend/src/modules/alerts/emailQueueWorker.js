import { db } from '../../db/connection.js';
import { env } from '../../config/env.js';
import { logger } from '../../utils/logger.js';
import { createSmtpTransport } from './notificationChannels.js';

function retryDelaySeconds(attempt) {
  return Math.min(60 * 2 ** Math.max(0, attempt - 1), 3600);
}

function unsubscribeHeaders(body) {
  const match = /href="([^"]*\/api\/v1\/alerts\/unsubscribe\/[^"]+)"/i.exec(body);
  if (!match) return {};
  return {
    'List-Unsubscribe': `<${match[1]}>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  };
}

export async function processEmailQueue({
  database = db,
  transportFactory = createSmtpTransport,
  logger: log = logger,
  now = () => new Date(),
  maxAttempts = 5,
  batchSize = 25,
} = {}) {
  const [rows] = await database.execute(
    `SELECT id, \`to\`, subject, body, attempts
     FROM email_queue
     WHERE status = 'pending' AND send_after <= UTC_TIMESTAMP()
     ORDER BY id ASC LIMIT ?`,
    [batchSize],
  );
  if (rows.length === 0) return { sent: 0, failed: 0, retried: 0 };

  const transport = transportFactory();
  const summary = { sent: 0, failed: 0, retried: 0 };

  for (const row of rows) {
    const attempt = Number(row.attempts) + 1;
    const [claimResult] = await database.execute(
      `UPDATE email_queue SET status = 'sending', attempts = ?
       WHERE id = ? AND status = 'pending'`,
      [attempt, row.id],
    );
    if (claimResult.affectedRows === 0) continue;

    try {
      await transport.sendMail({
        from: env.SMTP_FROM,
        to: row.to,
        subject: row.subject,
        html: row.body,
        headers: unsubscribeHeaders(row.body),
      });
      await database.execute(
        `UPDATE email_queue SET status = 'sent', last_error = NULL
         WHERE id = ?`,
        [row.id],
      );
      summary.sent += 1;
    } catch (error) {
      const terminal = attempt >= maxAttempts;
      const sendAfter = new Date(now().getTime() + retryDelaySeconds(attempt) * 1000);
      await database.execute(
        `UPDATE email_queue
         SET status = ?, last_error = ?, send_after = ?
         WHERE id = ?`,
        [terminal ? 'failed' : 'pending', error.message, sendAfter, row.id],
      );
      if (terminal) summary.failed += 1;
      else summary.retried += 1;
      log.error(
        { emailQueueId: row.id, attempt, terminal, err: error.message },
        'Email delivery failed',
      );
    }
  }

  return summary;
}
