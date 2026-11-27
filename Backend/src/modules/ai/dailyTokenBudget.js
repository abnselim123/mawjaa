import { redis, connectRedis } from '../../services/cache/redisClient.js';

const RESERVE_SCRIPT = `
local current = tonumber(redis.call('GET', KEYS[1]) or '0')
local requested = tonumber(ARGV[1])
local limit = tonumber(ARGV[2])
if current + requested > limit then return 0 end
local total = redis.call('INCRBY', KEYS[1], requested)
if total == requested then redis.call('EXPIREAT', KEYS[1], ARGV[3]) end
return total
`;

function utcDay() {
  return new Date().toISOString().slice(0, 10);
}

function expiresAtUtcMidnight() {
  const next = new Date();
  next.setUTCHours(24, 0, 0, 0);
  return Math.floor(next.getTime() / 1000);
}

export class DailyTokenBudget {
  constructor({ limit, client = redis, connect = connectRedis } = {}) {
    this.limit = limit;
    this.client = client;
    this.connect = connect;
    this.localUsage = new Map();
  }

  async reserve(tokens) {
    const requested = Math.max(1, Math.ceil(tokens));
    const day = utcDay();
    try {
      await this.connect();
      if (this.client.isReady) {
        const total = await this.client.eval(RESERVE_SCRIPT, {
          keys: [`ai:token-budget:${day}`],
          arguments: [String(requested), String(this.limit), String(expiresAtUtcMidnight())],
        });
        if (total === 0) return null;
        this.localUsage.set(day, (this.localUsage.get(day) || 0) + requested);
        return { day, reserved: requested, distributed: true };
      }
    } catch {
      // The local counter still enforces a per-process limit during Redis outages.
    }

    const used = this.localUsage.get(day) || 0;
    if (used + requested > this.limit) return null;
    this.localUsage.set(day, used + requested);
    return { day, reserved: requested, distributed: false };
  }

  async settle(reservation, actualTokens) {
    if (!reservation) return;
    const adjustment = Math.ceil(actualTokens) - reservation.reserved;
    if (!adjustment) return;
    if (reservation.distributed && this.client.isReady) {
      try {
        await this.client.incrBy(`ai:token-budget:${reservation.day}`, adjustment);
      } catch {
        // Keep local accounting available if Redis becomes unavailable.
      }
    }
    this.localUsage.set(
      reservation.day,
      Math.max(0, (this.localUsage.get(reservation.day) || 0) + adjustment),
    );
  }

  async release(reservation) {
    return this.settle(reservation, 0);
  }
}
