import { describe, expect, it } from 'vitest';
import {
  down,
  up,
} from '../../src/db/migrations/20261121000006_add_phase8_refresh_tokens_and_preferences.js';

function fakeKnex() {
  const state = {
    tables: new Set(['users', 'alert_subscriptions']),
    columns: new Map([
      ['users', new Set(['id', 'default_user_type'])],
      ['alert_subscriptions', new Set(['id', 'user_type'])],
    ]),
    calls: [],
    enums: [],
  };
  const table = new Proxy(
    {},
    {
      get(_target, method) {
        return (...args) => {
          state.calls.push({ method, args });
          if (method === 'enu') state.enums.push(args[1]);
          if (
            ['bigIncrements', 'integer', 'string', 'timestamp'].includes(method) &&
            typeof args[0] === 'string'
          ) {
            const columns = state.columns.get('refresh_tokens') || new Set();
            columns.add(args[0]);
            state.columns.set('refresh_tokens', columns);
          }
          return table;
        };
      },
    },
  );
  const knex = (name) => ({
    update: async (values) => {
      state.calls.push({ table: name, method: 'update', args: [values] });
    },
  });
  knex.schema = {
    hasTable: async (name) => state.tables.has(name),
    hasColumn: async (name, column) => state.columns.get(name)?.has(column) || false,
    alterTable: async (_name, callback) => callback(table),
    createTable: async (name, callback) => {
      state.tables.add(name);
      state.columns.set(name, new Set());
      callback(table);
    },
    dropTableIfExists: async (name) => {
      state.tables.delete(name);
      state.columns.delete(name);
    },
  };
  knex.fn = { now: () => 'CURRENT_TIMESTAMP' };
  knex.state = state;
  return knex;
}

describe('Phase 8 refresh-token migration', () => {
  it('creates hashed refresh-token storage and updates preferences without editing old migrations', async () => {
    const knex = fakeKnex();

    await up(knex);

    expect(knex.state.tables.has('refresh_tokens')).toBe(true);
    expect([...knex.state.columns.get('refresh_tokens')]).toEqual(
      expect.arrayContaining([
        'token_hash',
        'family_id',
        'replaced_by_hash',
        'expires_at',
        'used_at',
      ]),
    );
    expect(knex.state.enums).toContainEqual(
      expect.arrayContaining(['family_with_kids', 'swimmer', 'kitesurfer']),
    );
    expect(knex.state.calls).toContainEqual({
      table: 'users',
      method: 'update',
      args: [{ default_user_type: 'swimmer' }],
    });

    await down(knex);

    expect(knex.state.tables.has('refresh_tokens')).toBe(false);
    expect(knex.state.enums.at(-1)).toEqual(['resident', 'tourist', 'lifeguard', 'admin', 'other']);
  });
});
