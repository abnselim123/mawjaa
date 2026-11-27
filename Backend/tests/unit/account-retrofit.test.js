import { afterEach, describe, expect, it, vi } from 'vitest';
import { seed as seedDevUsers } from '../../src/db/seeds/002_dev_sample_users.js';
import { canJoinRoom } from '../../src/realtime/roomAuthorization.js';
import {
  down,
  up,
} from '../../src/db/migrations/20261121000005_retrofit_account_roles_and_data.js';

function fakeKnex() {
  const state = {
    tables: new Set(['users', 'beaches', 'alert_subscriptions']),
    columns: new Map([
      [
        'users',
        new Set(['id', 'email', 'password_hash', 'role', 'is_active', 'created_at', 'updated_at']),
      ],
      [
        'alert_subscriptions',
        new Set(['id', 'beach_id', 'channel', 'email', 'push_subscription', 'unsubscribe_token']),
      ],
    ]),
    calls: [],
  };

  function recordTable(tableName, callback) {
    const table = new Proxy(
      {},
      {
        get(_target, method) {
          return (...args) => {
            state.calls.push({ table: tableName, method, args });
            if (
              [
                'increments',
                'bigIncrements',
                'string',
                'enu',
                'boolean',
                'integer',
                'timestamp',
                'time',
                'json',
                'text',
                'decimal',
              ].includes(method)
            ) {
              const columns = state.columns.get(tableName) || new Set();
              columns.add(args[0]);
              state.columns.set(tableName, columns);
            }
            if (method === 'timestamps') {
              const columns = state.columns.get(tableName) || new Set();
              columns.add('created_at');
              columns.add('updated_at');
              state.columns.set(tableName, columns);
            }
            if (method === 'dropColumn') state.columns.get(tableName)?.delete(args[0]);
            return table;
          };
        },
      },
    );
    callback(table);
  }

  const schema = {
    hasTable: async (name) => state.tables.has(name),
    hasColumn: async (table, column) => state.columns.get(table)?.has(column) || false,
    alterTable: async (name, callback) => recordTable(name, callback),
    createTable: async (name, callback) => {
      state.tables.add(name);
      state.columns.set(name, new Set());
      recordTable(name, callback);
    },
    dropTableIfExists: async (name) => {
      state.tables.delete(name);
      state.columns.delete(name);
    },
  };

  const knex = (tableName) => {
    const builder = {
      where(criteria) {
        this.criteria = criteria;
        return this;
      },
      async update(values) {
        state.calls.push({ table: tableName, method: 'update', args: [this.criteria, values] });
        return 1;
      },
    };
    return builder;
  };
  knex.schema = schema;
  knex.fn = { now: () => 'CURRENT_TIMESTAMP' };
  knex.state = state;
  return knex;
}

describe('account-role retrofit migration', () => {
  it('converts legacy rows, creates the new schema, and reverses its schema changes', async () => {
    const knex = fakeKnex();

    await up(knex);

    expect(knex.state.calls).toContainEqual({
      table: 'users',
      method: 'update',
      args: [{ role: 'supervisor' }, { role: 'admin' }],
    });
    expect(
      knex.state.calls.find(
        (call) => call.table === 'users' && call.method === 'enu' && call.args[0] === 'role',
      ).args[1],
    ).toEqual(['admin', 'citizen', 'lifeguard']);
    for (const table of [
      'lifeguard_assignments',
      'favorite_beaches',
      'email_verification_tokens',
      'password_reset_tokens',
      'audit_log',
    ]) {
      expect(knex.state.tables.has(table)).toBe(true);
    }
    expect(knex.state.columns.get('users')).toContain('failed_login_count');
    expect(knex.state.columns.get('alert_subscriptions')).toContain('user_id');

    await down(knex);

    expect(knex.state.calls).toContainEqual({
      table: 'users',
      method: 'update',
      args: [{ role: 'citizen' }, { role: 'admin' }],
    });
    for (const table of [
      'lifeguard_assignments',
      'favorite_beaches',
      'email_verification_tokens',
      'password_reset_tokens',
      'audit_log',
    ]) {
      expect(knex.state.tables.has(table)).toBe(false);
    }
    expect(knex.state.columns.get('users')).not.toContain('preferred_lang');
    expect(knex.state.columns.get('users')).toContain('is_active');
    expect(knex.state.columns.get('alert_subscriptions')).not.toContain('user_id');
    expect(
      knex.state.calls.findLast(
        (call) => call.table === 'users' && call.method === 'enu' && call.args[0] === 'role',
      ).args[1],
    ).toEqual(['admin', 'supervisor', 'lifeguard']);
  });
});

describe('development sample seed', () => {
  const previousNodeEnv = process.env.NODE_ENV;
  const previousSeedPassword = process.env.DEV_SEED_PASSWORD;

  afterEach(() => {
    process.env.NODE_ENV = previousNodeEnv;
    if (previousSeedPassword === undefined) delete process.env.DEV_SEED_PASSWORD;
    else process.env.DEV_SEED_PASSWORD = previousSeedPassword;
  });

  it('does not access the database in production', async () => {
    process.env.NODE_ENV = 'production';
    const knex = vi.fn();

    await seedDevUsers(knex);

    expect(knex).not.toHaveBeenCalled();
  });
});

describe('Socket.io room authorization', () => {
  it('allows anonymous users only public rooms', () => {
    expect(canJoinRoom(null, 'risk:global')).toBe(true);
    expect(canJoinRoom(null, 'beach:agami')).toBe(true);
    expect(canJoinRoom(null, 'risk:admin')).toBe(false);
    expect(canJoinRoom(null, 'lifeguard:agami')).toBe(false);
  });

  it('limits lifeguards to assigned beaches and admins to the admin room', () => {
    const lifeguard = {
      role: 'lifeguard',
      assignedBeachSlugs: ['agami'],
    };

    expect(canJoinRoom(lifeguard, 'lifeguard:agami')).toBe(true);
    expect(canJoinRoom(lifeguard, 'lifeguard:stanley')).toBe(false);
    expect(canJoinRoom(lifeguard, 'risk:admin')).toBe(false);
    expect(canJoinRoom({ role: 'admin' }, 'risk:admin')).toBe(true);
    expect(canJoinRoom({ role: 'citizen' }, 'risk:admin')).toBe(false);
  });
});
