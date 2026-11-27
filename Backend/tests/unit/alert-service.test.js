import { describe, expect, it, vi } from 'vitest';
import { AlertService } from '../../src/modules/alerts/alert.service.js';

describe('AlertService', () => {
  it('delivers only worsening notifications at the configured subscription threshold', async () => {
    const database = {
      execute: vi.fn().mockResolvedValue([
        [
          { id: 1, channel: 'email', min_level: 'yellow' },
          { id: 2, channel: 'webpush', min_level: 'orange' },
          { id: 3, channel: 'email', min_level: 'red' },
        ],
        [],
      ]),
    };
    const sendEmail = vi.fn().mockResolvedValue({ queued: true });
    const sendPush = vi.fn().mockRejectedValue(new Error('push outage'));
    const log = { error: vi.fn() };
    const service = new AlertService({
      database,
      channels: {
        email: { send: sendEmail },
        webpush: { send: sendPush },
      },
      log,
    });

    await expect(
      service.notifyWorsening({ beachId: 9, oldLevel: 'green', newLevel: 'orange' }),
    ).resolves.toEqual({ eligible: 2, sent: 1, failed: 1 });
    expect(sendEmail).toHaveBeenCalledOnce();
    expect(sendPush).toHaveBeenCalledOnce();
    expect(log.error).toHaveBeenCalledWith(
      expect.objectContaining({ subscriptionId: 2, channel: 'webpush', err: 'push outage' }),
      'Alert notification failed',
    );
  });

  it('excludes expired subscriptions and counts provider-removal responses as unsent', async () => {
    const service = new AlertService({
      database: {
        execute: vi.fn().mockResolvedValue([
          [
            { id: 1, channel: 'webpush', min_level: 'orange' },
            { id: 2, channel: 'unsupported', min_level: 'orange' },
          ],
          [],
        ]),
      },
      channels: { webpush: { send: vi.fn().mockResolvedValue({ removed: true }) } },
      log: { error: vi.fn() },
    });

    await expect(
      service.notifyWorsening({ beachId: 1, oldLevel: 'green', newLevel: 'orange' }),
    ).resolves.toEqual({ eligible: 2, sent: 0, failed: 1 });
  });
});
