import { describe, expect, it, vi } from 'vitest';
import { DailyTokenBudget } from '../../src/modules/ai/dailyTokenBudget.js';

describe('DailyTokenBudget', () => {
  it('uses the atomic Redis reservation and reconciles actual token usage', async () => {
    const client = {
      isReady: true,
      eval: vi.fn().mockResolvedValue(3),
      incrBy: vi.fn().mockResolvedValue(5),
    };
    const budget = new DailyTokenBudget({
      limit: 10,
      client,
      connect: vi.fn(),
    });

    const reservation = await budget.reserve(2.2);
    await budget.settle(reservation, 5);

    expect(reservation).toMatchObject({ reserved: 3, distributed: true });
    expect(client.eval.mock.calls[0][1].arguments[0]).toBe('3');
    expect(client.eval.mock.calls[0][1].arguments[1]).toBe('10');
    expect(client.incrBy).toHaveBeenCalledWith(`ai:token-budget:${reservation.day}`, 2);
    expect(budget.localUsage.get(reservation.day)).toBe(5);
  });

  it('denies reservations at the Redis limit and uses a bounded local counter when Redis is down', async () => {
    const client = {
      isReady: true,
      eval: vi.fn().mockResolvedValue(0),
      incrBy: vi.fn(),
    };
    const budget = new DailyTokenBudget({ limit: 5, client, connect: vi.fn() });

    await expect(budget.reserve(5)).resolves.toBeNull();
    client.isReady = false;
    const reservation = await budget.reserve(3.2);
    expect(reservation).toMatchObject({ reserved: 4, distributed: false });
    await expect(budget.reserve(2)).resolves.toBeNull();
    await budget.release(reservation);
    await expect(budget.reserve(5)).resolves.toMatchObject({ reserved: 5, distributed: false });
  });

  it('retains the per-process reservation if Redis becomes unavailable before settlement', async () => {
    const client = {
      isReady: true,
      eval: vi.fn().mockResolvedValue(4),
      incrBy: vi.fn().mockRejectedValue(new Error('Redis unavailable')),
    };
    const budget = new DailyTokenBudget({ limit: 5, client, connect: vi.fn() });

    const reservation = await budget.reserve(4);
    client.isReady = false;
    await budget.settle(reservation, 1);

    expect(budget.localUsage.get(reservation.day)).toBe(1);
    await expect(budget.reserve(5)).resolves.toBeNull();
  });

  it('ignores empty settlements and never allows an empty reservation', async () => {
    const client = { isReady: false };
    const budget = new DailyTokenBudget({ limit: 1, client, connect: vi.fn() });

    const reservation = await budget.reserve(0);
    expect(reservation.reserved).toBe(1);
    await budget.settle(null, 10);
    expect(budget.localUsage.get(reservation.day)).toBe(1);
  });
});
