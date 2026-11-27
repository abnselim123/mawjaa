import { afterEach, describe, expect, it, vi } from 'vitest';
import { env } from '../../src/config/env.js';
import {
  EmailQueueChannel,
  WebPushChannel,
  createEmailNotification,
  createSmtpTransport,
} from '../../src/modules/alerts/notificationChannels.js';

const event = {
  beachName: { ar: 'شاطئ', en: 'Beach' },
  beachSlug: 'beach',
  oldLevel: 'green',
  newLevel: 'red',
  score: 90,
  time: '2026-11-21T12:00:00.000Z',
  titleAr: 'تنبيه',
  titleEn: 'Alert',
  bodyAr: 'مخاطر مرتفعة',
  bodyEn: 'High risk',
};

const environmentKeys = [
  'VAPID_PUBLIC_KEY',
  'VAPID_PRIVATE_KEY',
  'VAPID_SUBJECT',
  'SMTP_HOST',
  'SMTP_PORT',
  'SMTP_SECURE',
  'SMTP_USER',
  'SMTP_PASSWORD',
  'SMTP_FROM',
];
const originalEnvironment = Object.fromEntries(environmentKeys.map((key) => [key, env[key]]));

afterEach(() => {
  for (const key of environmentKeys) env[key] = originalEnvironment[key];
});

describe('alert delivery channels', () => {
  it('queues a bilingual HTML email with a tokenized unsubscribe link', async () => {
    const database = { execute: vi.fn().mockResolvedValue([{ insertId: 1 }, []]) };
    const channel = new EmailQueueChannel({
      database,
      apiBaseUrl: 'https://api.example.test/',
    });

    await expect(
      channel.send({ email: 'person@example.test', unsubscribe_token: 'a/b' }, event),
    ).resolves.toEqual({ queued: true });

    const [sql, parameters] = database.execute.mock.calls[0];
    expect(sql).toContain("VALUES (?, ?, ?, 'pending', 0, UTC_TIMESTAMP())");
    expect(parameters[0]).toBe('person@example.test');
    expect(parameters[2]).toContain('dir="rtl"');
    expect(parameters[2]).toContain('/alerts/unsubscribe/a%2Fb');
  });

  it('sends web push and removes subscriptions that have expired', async () => {
    Object.assign(env, {
      VAPID_PUBLIC_KEY: 'public',
      VAPID_PRIVATE_KEY: 'private',
      VAPID_SUBJECT: 'mailto:security@example.test',
    });
    const push = {
      setVapidDetails: vi.fn(),
      sendNotification: vi.fn().mockResolvedValue(undefined),
    };
    const database = { execute: vi.fn().mockResolvedValue([{ affectedRows: 1 }, []]) };
    const channel = new WebPushChannel({ database, push });
    const subscription = {
      id: 8,
      push_subscription: {
        endpoint: 'https://push.example.test',
        keys: { p256dh: 'p', auth: 'a' },
      },
    };

    await expect(channel.send(subscription, event)).resolves.toEqual({ sent: true });
    expect(push.setVapidDetails).toHaveBeenCalledWith(
      'mailto:security@example.test',
      'public',
      'private',
    );
    expect(push.sendNotification.mock.calls[0][1]).toContain('"newLevel":"red"');

    push.sendNotification.mockRejectedValueOnce(
      Object.assign(new Error('gone'), { statusCode: 410 }),
    );
    await expect(channel.send(subscription, event)).resolves.toEqual({
      sent: false,
      removed: true,
    });
    expect(database.execute).toHaveBeenCalledWith(
      'DELETE FROM alert_subscriptions WHERE id = ?',
      [8],
    );
  });

  it('surfaces transient push errors and rejects incomplete VAPID configuration', async () => {
    Object.assign(env, {
      VAPID_PUBLIC_KEY: 'public',
      VAPID_PRIVATE_KEY: 'private',
      VAPID_SUBJECT: 'mailto:security@example.test',
    });
    const transient = new Error('push service unavailable');
    const channel = new WebPushChannel({
      database: { execute: vi.fn() },
      push: { setVapidDetails: vi.fn(), sendNotification: vi.fn().mockRejectedValue(transient) },
    });
    await expect(
      channel.send({ push_subscription: { endpoint: 'https://push.example.test' } }, event),
    ).rejects.toBe(transient);

    env.VAPID_PUBLIC_KEY = undefined;
    const notConfigured = new WebPushChannel({
      database: { execute: vi.fn() },
      push: { setVapidDetails: vi.fn(), sendNotification: vi.fn() },
    });
    await expect(notConfigured.send({}, event)).rejects.toThrow(
      'Web Push requires VAPID_PUBLIC_KEY',
    );
  });

  it('creates a configured SMTP transport and rejects missing SMTP settings', () => {
    expect(() => createSmtpTransport()).toThrow('SMTP_HOST and SMTP_FROM');
    Object.assign(env, {
      SMTP_HOST: 'smtp.example.test',
      SMTP_PORT: 465,
      SMTP_SECURE: 'true',
      SMTP_USER: 'mailer',
      SMTP_PASSWORD: 'secret',
      SMTP_FROM: 'Mawja <no-reply@example.test>',
    });

    expect(createSmtpTransport()).toHaveProperty('sendMail');
  });

  it('escapes untrusted beach names before including them in notification HTML', () => {
    const email = createEmailNotification(
      { ...event, beachName: { ar: '<script>', en: 'Beach & Pier' } },
      'https://api.example.test/unsubscribe/token',
    );
    expect(email.body).not.toContain('<script>');
    expect(email.body).toContain('&lt;script&gt;');
    expect(email.body).toContain('Beach &amp; Pier');
  });
});
