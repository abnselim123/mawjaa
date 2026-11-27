import { randomBytes } from 'node:crypto';
import { db } from '../../db/connection.js';
import { ApiError } from '../../middleware/errors.js';

export class SubscriptionService {
  constructor({ database = db } = {}) {
    this.database = database;
  }

  async subscribe(input) {
    const channel = input.channel;
    const email = channel === 'email' ? input.email.trim().toLowerCase() : null;
    const pushSubscription = channel === 'webpush' ? input.push_subscription : null;
    const pushEndpoint = pushSubscription?.endpoint || null;
    const matchField = channel === 'email' ? 'email' : 'push_endpoint';
    const matchValue = channel === 'email' ? email : pushEndpoint;
    const [existingRows] = await this.database.execute(
      `SELECT id, is_active FROM alert_subscriptions
       WHERE beach_id = ? AND channel = ? AND ${matchField} = ?
       LIMIT 1`,
      [input.beach_id, channel, matchValue],
    );
    const unsubscribeToken = randomBytes(32).toString('hex');
    const fields = {
      beach_id: input.beach_id,
      channel,
      email,
      push_subscription: pushSubscription ? JSON.stringify(pushSubscription) : null,
      push_endpoint: pushEndpoint,
      language: input.language,
      min_level: input.min_level,
      user_type: input.user_type,
      user_id: input.user_id ?? null,
      is_active: true,
      unsubscribe_token: unsubscribeToken,
    };

    try {
      if (existingRows[0]) {
        if (existingRows[0].is_active) {
          throw new ApiError(
            409,
            'DUPLICATE_SUBSCRIPTION',
            'An active subscription already exists',
          );
        }
        await this.database.execute(
          `UPDATE alert_subscriptions
           SET language = ?, min_level = ?, user_type = ?, is_active = 1,
               unsubscribe_token = ?, push_subscription = ?, user_id = ?,
               updated_at = UTC_TIMESTAMP()
           WHERE id = ?`,
          [
            fields.language,
            fields.min_level,
            fields.user_type,
            fields.unsubscribe_token,
            fields.push_subscription,
            fields.user_id,
            existingRows[0].id,
          ],
        );
        return { id: existingRows[0].id, unsubscribeToken, reactivated: true };
      }

      const [result] = await this.database.execute(
        `INSERT INTO alert_subscriptions
         (beach_id, channel, email, push_subscription, push_endpoint, language,
          min_level, user_type, user_id, is_active, unsubscribe_token)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
        [
          fields.beach_id,
          fields.channel,
          fields.email,
          fields.push_subscription,
          fields.push_endpoint,
          fields.language,
          fields.min_level,
          fields.user_type,
          fields.user_id,
          fields.unsubscribe_token,
        ],
      );
      return { id: result.insertId, unsubscribeToken, reactivated: false };
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') {
        throw new ApiError(409, 'DUPLICATE_SUBSCRIPTION', 'An active subscription already exists');
      }
      throw error;
    }
  }

  async unsubscribe(token) {
    const [result] = await this.database.execute(
      'UPDATE alert_subscriptions SET is_active = 0, updated_at = UTC_TIMESTAMP() WHERE unsubscribe_token = ? AND is_active = 1',
      [token],
    );
    if (result.affectedRows === 0) {
      throw new ApiError(
        404,
        'SUBSCRIPTION_NOT_FOUND',
        'Subscription not found or already inactive',
      );
    }
    return { status: 'unsubscribed' };
  }

  async deleteSubscriptionsForUser(userId) {
    const [result] = await this.database.execute(
      'DELETE FROM alert_subscriptions WHERE user_id = ?',
      [userId],
    );
    return result.affectedRows;
  }
}

export const subscriptionService = new SubscriptionService();
