import { db } from '../../db/connection.js';
import { logger } from '../../utils/logger.js';
import { isSubscriptionEligible } from './transition.js';
import { EmailQueueChannel, WebPushChannel } from './notificationChannels.js';

export class AlertService {
  constructor({ database = db, channels, log = logger } = {}) {
    this.database = database;
    this.channels = channels || {
      email: new EmailQueueChannel({ database }),
      webpush: new WebPushChannel({ database }),
    };
    this.logger = log;
  }

  async notifyWorsening(event) {
    const [rows] = await this.database.execute(
      `SELECT id, beach_id, channel, email, push_subscription, language,
              min_level, unsubscribe_token
       FROM alert_subscriptions
       WHERE beach_id = ? AND is_active = 1`,
      [event.beachId],
    );
    const eligible = rows.filter((subscription) =>
      isSubscriptionEligible(subscription.min_level, event.newLevel, event.oldLevel),
    );
    const results = await Promise.allSettled(
      eligible.map(async (subscription) => {
        const channel = this.channels[subscription.channel];
        if (!channel) throw new Error(`Unsupported notification channel: ${subscription.channel}`);
        return channel.send(subscription, event);
      }),
    );

    let sent = 0;
    let failed = 0;
    results.forEach((result, index) => {
      if (result.status === 'fulfilled') {
        if (!result.value?.removed) sent += 1;
      } else {
        failed += 1;
        this.logger.error(
          {
            subscriptionId: eligible[index].id,
            channel: eligible[index].channel,
            err: result.reason?.message,
          },
          'Alert notification failed',
        );
      }
    });

    return { eligible: eligible.length, sent, failed };
  }
}

export const alertService = new AlertService();
