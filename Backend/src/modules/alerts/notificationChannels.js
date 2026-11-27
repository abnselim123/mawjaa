import nodemailer from 'nodemailer';
import webpush from 'web-push';
import { env } from '../../config/env.js';
import { logger } from '../../utils/logger.js';

export class NotificationChannel {
  async send(_subscription, _event) {
    throw new Error('NotificationChannel.send must be implemented');
  }
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const levelNames = {
  green: { ar: 'أخضر', en: 'Green' },
  yellow: { ar: 'أصفر', en: 'Yellow' },
  orange: { ar: 'برتقالي', en: 'Orange' },
  red: { ar: 'أحمر', en: 'Red' },
};

export function createEmailNotification(event, unsubscribeUrl) {
  const beachAr = escapeHtml(event.beachName.ar);
  const beachEn = escapeHtml(event.beachName.en);
  const oldAr = escapeHtml(levelNames[event.oldLevel]?.ar || event.oldLevel);
  const newAr = escapeHtml(levelNames[event.newLevel]?.ar || event.newLevel);
  const oldEn = escapeHtml(levelNames[event.oldLevel]?.en || event.oldLevel);
  const newEn = escapeHtml(levelNames[event.newLevel]?.en || event.newLevel);
  const url = escapeHtml(unsubscribeUrl);
  const subject = `تنبيه موجة Mawja: ${beachAr} / ${beachEn} - ${newEn.toUpperCase()}`;
  const body = `
    <div lang="ar" dir="rtl" style="font-family:Arial,sans-serif">
      <h2>تنبيه سلامة بحرية - ${beachAr}</h2>
      <p>تغير مستوى الخطر من ${oldAr} إلى ${newAr}.</p>
      <p>درجة الخطر: ${event.score}/100</p>
      <p>الوقت: ${escapeHtml(event.time)}</p>
    </div>
    <hr>
    <div lang="en" dir="ltr" style="font-family:Arial,sans-serif">
      <h2>Sea safety alert - ${beachEn}</h2>
      <p>Risk level changed from ${oldEn} to ${newEn}.</p>
      <p>Risk score: ${event.score}/100</p>
      <p>Time: ${escapeHtml(event.time)}</p>
    </div>
    <p><a href="${url}">إلغاء الاشتراك / Unsubscribe</a></p>`;

  return { subject, body };
}

export class EmailQueueChannel extends NotificationChannel {
  constructor({ database, apiBaseUrl = env.API_BASE_URL }) {
    super();
    this.database = database;
    this.apiBaseUrl = apiBaseUrl.replace(/\/$/, '');
  }

  async send(subscription, event) {
    const unsubscribeUrl = `${this.apiBaseUrl}/api/v1/alerts/unsubscribe/${encodeURIComponent(subscription.unsubscribe_token)}`;
    const { subject, body } = createEmailNotification(event, unsubscribeUrl);
    await this.database.execute(
      `INSERT INTO email_queue
       (\`to\`, subject, body, status, attempts, send_after)
       VALUES (?, ?, ?, 'pending', 0, UTC_TIMESTAMP())`,
      [subscription.email, subject, body],
    );
    return { queued: true };
  }
}

export class WebPushChannel extends NotificationChannel {
  constructor({ database, push = webpush }) {
    super();
    this.database = database;
    this.push = push;
    this.configured = false;
  }

  configure() {
    if (this.configured) return;
    if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY || !env.VAPID_SUBJECT) {
      throw new Error('Web Push requires VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT');
    }
    this.push.setVapidDetails(env.VAPID_SUBJECT, env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
    this.configured = true;
  }

  async send(subscription, event) {
    this.configure();
    try {
      await this.push.sendNotification(
        typeof subscription.push_subscription === 'string'
          ? JSON.parse(subscription.push_subscription)
          : subscription.push_subscription,
        JSON.stringify({
          type: 'risk:update',
          beachSlug: event.beachSlug,
          oldLevel: event.oldLevel,
          newLevel: event.newLevel,
          score: event.score,
          time: event.time,
          title: { ar: event.titleAr, en: event.titleEn },
          body: { ar: event.bodyAr, en: event.bodyEn },
        }),
      );
      return { sent: true };
    } catch (error) {
      if (error.statusCode === 404 || error.statusCode === 410) {
        await this.database.execute('DELETE FROM alert_subscriptions WHERE id = ?', [
          subscription.id,
        ]);
        logger.info(
          { subscriptionId: subscription.id, statusCode: error.statusCode },
          'Removed expired web-push subscription',
        );
        return { sent: false, removed: true };
      }
      throw error;
    }
  }
}

export function createSmtpTransport() {
  if (!env.SMTP_HOST || !env.SMTP_FROM) {
    throw new Error('SMTP_HOST and SMTP_FROM must be configured to send email');
  }
  const options = {
    host: env.SMTP_HOST,
    port: env.SMTP_PORT || 587,
    secure: env.SMTP_SECURE === 'true',
  };
  if (env.SMTP_USER || env.SMTP_PASSWORD) {
    options.auth = { user: env.SMTP_USER, pass: env.SMTP_PASSWORD };
  }
  return nodemailer.createTransport(options);
}
