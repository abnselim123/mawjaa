import { describe, expect, it, vi } from 'vitest';
import { aggregateSnapshots, SnapshotRetentionJob } from '../../src/jobs/snapshotRetention.js';
import {
  down,
  up,
} from '../../src/db/migrations/20261121000007_phase9_indexes_and_forecast_archive.js';

function fakeKnex() {
  const state = { tables: new Set(['forecast_snapshots', 'incidents']), calls: [] };
  const table = new Proxy(
    {},
    {
      get(_target, method) {
        return (...args) => {
          state.calls.push({ method, args });
          return table;
        };
      },
    },
  );
  const knex = () => ({});
  knex.schema = {
    hasTable: async (name) => state.tables.has(name),
    alterTable: async (_name, callback) => {
      callback(table);
    },
    createTable: async (name, callback) => {
      state.tables.add(name);
      callback(table);
    },
    dropTableIfExists: async (name) => state.tables.delete(name),
  };
  knex.state = state;
  return knex;
}

describe('forecast snapshot retention and daily archive', () => {
  it('archives UTC daily aggregates before pruning and preserves null measurements', async () => {
    const snapshotRows = [
      {
        id: 1,
        beach_id: 7,
        fetched_at: new Date('2026-08-20T01:00:00.000Z'),
        source_status: 'ok',
        payload: { hourly: [{ waveHeight: 1, windGust: null }, { waveHeight: null }] },
      },
      {
        id: 2,
        beach_id: 7,
        fetched_at: new Date('2026-08-20T21:00:00.000Z'),
        source_status: 'partial',
        payload: { hourly: [{ waveHeight: null, windGust: 4 }] },
      },
      {
        id: 3,
        beach_id: 7,
        fetched_at: new Date('2026-08-21T00:00:00.000Z'),
        source_status: 'error',
        payload: '{malformed',
      },
    ];
    const calls = [];
    let selected = false;
    const connection = {
      beginTransaction: vi.fn(),
      commit: vi.fn(),
      rollback: vi.fn(),
      release: vi.fn(),
      execute: vi.fn(async (sql, params) => {
        calls.push({ sql, params });
        if (sql.includes('SELECT id, beach_id')) {
          if (selected) return [[], []];
          selected = true;
          return [snapshotRows, []];
        }
        return [{ affectedRows: params.length }, []];
      }),
    };
    const now = new Date('2026-11-21T12:00:00.000Z');
    const job = new SnapshotRetentionJob({
      database: { getConnection: async () => connection },
      retentionDays: 90,
      now: () => now,
      log: { info: vi.fn(), error: vi.fn() },
    });

    const result = await job.run();

    expect(result).toMatchObject({
      skipped: false,
      prunedSnapshots: 3,
      retentionDays: 90,
      cutoff: new Date(now.getTime() - 90 * 86400000).toISOString(),
    });
    const archiveCall = calls.find(({ sql }) =>
      sql.includes('INSERT INTO forecast_daily_aggregates'),
    );
    expect(archiveCall.params.slice(0, 11)).toEqual([7, '2026-08-20', 2, 1, 0, 0, 0, 1, 1, 1, 4]);
    expect(archiveCall.params.slice(11)).toEqual([
      7,
      '2026-08-21',
      1,
      0,
      0,
      1,
      1,
      0,
      0,
      null,
      null,
    ]);
    expect(
      calls.findIndex(({ sql }) => sql.includes('INSERT INTO forecast_daily_aggregates')),
    ).toBeLessThan(calls.findIndex(({ sql }) => sql.includes('DELETE FROM forecast_snapshots')));
    expect(connection.commit).toHaveBeenCalledTimes(2);
    expect(connection.release).toHaveBeenCalledTimes(2);
  });

  it('aggregates only finite numeric wave values and groups snapshots by UTC day', () => {
    expect(
      aggregateSnapshots([
        {
          id: 1,
          beach_id: 3,
          fetched_at: '2026-08-20T23:30:00-02:00',
          source_status: 'stale',
          payload: { hourly: [{ waveHeight: 2 }, { waveHeight: '3' }] },
        },
      ]),
    ).toMatchObject([
      {
        date: '2026-08-21',
        snapshots: 1,
        stale: 1,
        waveSum: 2,
        waveSamples: 1,
        maxWave: 2,
      },
    ]);
  });

  it('does not delete snapshots when archiving fails and always rolls back', async () => {
    const connection = {
      beginTransaction: vi.fn(),
      commit: vi.fn(),
      rollback: vi.fn(),
      release: vi.fn(),
      execute: vi
        .fn()
        .mockResolvedValueOnce([
          [
            {
              id: 10,
              beach_id: 1,
              fetched_at: new Date('2026-01-01T00:00:00.000Z'),
              source_status: 'ok',
              payload: { hourly: [] },
            },
          ],
          [],
        ])
        .mockRejectedValueOnce(new Error('archive write failed')),
    };
    const job = new SnapshotRetentionJob({
      database: { getConnection: async () => connection },
      now: () => new Date('2026-11-21T12:00:00.000Z'),
      log: { info: vi.fn(), error: vi.fn() },
    });

    await expect(job.run()).rejects.toThrow('archive write failed');
    expect(connection.rollback).toHaveBeenCalledOnce();
    expect(connection.commit).not.toHaveBeenCalled();
    expect(connection.execute).not.toHaveBeenCalledWith(
      expect.stringContaining('DELETE FROM forecast_snapshots'),
      expect.anything(),
    );
  });

  it('skips overlapping executions', async () => {
    const job = new SnapshotRetentionJob({ database: {}, log: { info: vi.fn(), error: vi.fn() } });
    job.running = true;

    await expect(job.run()).resolves.toEqual({ skipped: true, reason: 'already_running' });
  });

  it('adds query indexes and daily archive storage with a reversible migration', async () => {
    const knex = fakeKnex();

    await up(knex);
    expect(knex.state.tables.has('forecast_daily_aggregates')).toBe(true);
    expect(knex.state.calls).toContainEqual({
      method: 'index',
      args: [['reported_by', 'occurred_at'], 'incidents_reporter_occurred_idx'],
    });
    expect(knex.state.calls).toContainEqual({
      method: 'unique',
      args: [['beach_id', 'forecast_date'], 'forecast_daily_beach_date_uq'],
    });

    await down(knex);
    expect(knex.state.tables.has('forecast_daily_aggregates')).toBe(false);
    expect(knex.state.calls).toContainEqual({
      method: 'dropIndex',
      args: [['reported_by', 'occurred_at'], 'incidents_reporter_occurred_idx'],
    });
  });
});
