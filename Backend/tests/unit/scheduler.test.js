import { afterEach, describe, expect, it, vi } from 'vitest';
import { cron, startScheduler, stopScheduler } from '../../src/jobs/scheduler.js';

afterEach(() => {
  stopScheduler();
  vi.restoreAllMocks();
});

describe('scheduler refresh configuration', () => {
  it('can disable only the built-in refresh while retaining the email and retention jobs', () => {
    const calls = [];
    const scheduled = vi
      .spyOn(cron, 'schedule')
      .mockImplementation((expression, callback, options) => {
        calls.push({ expression, callback, options });
        return { stop: vi.fn() };
      });
    const log = { info: vi.fn(), error: vi.fn() };

    startScheduler({ refreshScheduleEnabled: false, log });

    expect(scheduled).toHaveBeenCalledTimes(2);
    expect(calls.map(({ expression }) => expression)).toEqual(['* * * * *', '15 4 * * *']);
    expect(calls.every(({ options }) => options.timezone === 'UTC')).toBe(true);
    expect(log.info).toHaveBeenCalledWith(
      'Scheduled email queue every minute, and snapshot retention daily at 04:15 UTC',
    );
  });
});
