import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';
import { guardLastActiveAdmin } from '../../src/modules/admin/admin.routes.js';
import { riskConfigSchema } from '../../src/modules/admin/riskConfigSchema.js';

const require = createRequire(import.meta.url);
const riskConfig = require('../../config/risk-weights.json');

describe('admin account protection', () => {
  it('accepts the checked-in risk config and rejects incomplete level coverage', () => {
    expect(riskConfigSchema.safeParse(riskConfig).success).toBe(true);
    expect(
      riskConfigSchema.safeParse({
        ...riskConfig,
        levels: riskConfig.levels.map((level) =>
          level.level === 'yellow' ? { ...level, min: 35 } : level,
        ),
      }).success,
    ).toBe(false);
  });

  it('prevents demoting or deactivating the last active admin', async () => {
    const connection = {
      execute: vi.fn().mockResolvedValueOnce([[{ id: 8 }], []]),
    };

    await expect(
      guardLastActiveAdmin(connection, { id: 8, role: 'admin', is_active: 1 }),
    ).rejects.toMatchObject({ status: 409, code: 'LAST_ACTIVE_ADMIN' });
  });

  it('allows changes when another active admin remains', async () => {
    const connection = {
      execute: vi.fn().mockResolvedValueOnce([[{ id: 8 }, { id: 9 }], []]),
    };

    await expect(
      guardLastActiveAdmin(connection, { id: 8, role: 'admin', is_active: 1 }),
    ).resolves.toBeUndefined();
  });
});
