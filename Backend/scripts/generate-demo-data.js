import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import knexFactory from 'knex';
import knexConfig from '../knexfile.js';
import { computeSeries } from '../src/modules/risk/riskEngine.js';
import { del } from '../src/services/cache/cache.js';
import { invalidateAdviceCache } from '../src/modules/ai/adviceCache.js';

const require = createRequire(import.meta.url);
const defaultRiskConfig = require('../config/risk-weights.json');
const levels = new Set(['green', 'yellow', 'orange', 'red']);

export function assertDemoDataAllowed(nodeEnv = process.env.NODE_ENV) {
  if (nodeEnv === 'production') {
    throw new Error('Demo data generation is disabled when NODE_ENV=production');
  }
}

export function generateSyntheticHourly(beach, startTime, { storm = false, hours = 72 } = {}) {
  const facing = Number(beach.facing_direction_deg) || 0;
  const start = new Date(startTime);
  if (!Number.isFinite(start.getTime())) throw new TypeError('startTime must be a valid date');
  if (!Number.isInteger(hours) || hours < 1 || hours > 168) {
    throw new RangeError('hours must be an integer between 1 and 168');
  }

  return Array.from({ length: hours }, (_unused, offset) => {
    const intensity = storm
      ? offset <= 18
        ? 0.3 + (offset / 18) * 0.7
        : Math.max(0.25, 1 - ((offset - 18) / 54) * 0.75)
      : 0;
    return {
      time: new Date(start.getTime() + offset * 60 * 60 * 1000).toISOString(),
      waveHeight: Number((storm ? 1.5 + intensity * 2.2 : 0.35).toFixed(2)),
      wavePeriod: storm ? 7.5 : 8,
      waveDir: facing,
      swellHeight: Number((storm ? 0.7 + intensity * 1.6 : 0.3).toFixed(2)),
      swellPeriod: storm ? 11 : 8,
      swellDir: facing,
      currentVelocity: Number((storm ? 0.25 + intensity * 0.65 : 0.12).toFixed(2)),
      currentDir: facing,
      sst: storm ? 22 : 24,
      windSpeed: Number((storm ? 18 + intensity * 20 : 8).toFixed(1)),
      windGust: Number((storm ? 28 + intensity * 25 : 12).toFixed(1)),
      windDir: facing,
      precipitation: storm && offset < 24 ? Number((intensity * 4).toFixed(1)) : 0,
      weatherCode: storm ? (offset < 12 ? 95 : offset < 30 ? 82 : 3) : 0,
      visibility: storm ? Math.round(12000 - intensity * 9000) : 20000,
      uv: storm ? 1 : 5,
      airTemperature: storm ? 25 : 29,
    };
  });
}

function parseRiskConfig(value) {
  if (!value) return defaultRiskConfig;
  return typeof value === 'string' ? JSON.parse(value) : value;
}

async function activeRiskConfig(database) {
  const row = await database('risk_config')
    .select('config')
    .where({ is_active: true })
    .orderBy('version', 'desc')
    .first();
  return parseRiskConfig(row?.config);
}

async function saveBeachScenario(database, beach, hourly, config, generatedAt) {
  const riskSeries = computeSeries(beach, hourly, config);
  const current = riskSeries[0];
  const [snapshotId] = await database('forecast_snapshots').insert({
    beach_id: beach.id,
    fetched_at: generatedAt,
    payload: JSON.stringify({
      hourly,
      demo: { generated: true, scenario: beach.demo_storm ? 'storm' : 'calm' },
    }),
    source_status: 'ok',
    created_at: generatedAt,
    updated_at: generatedAt,
  });

  const computedRows = riskSeries.map((item) => ({
    beach_id: beach.id,
    forecast_time: new Date(item.time),
    score: item.score,
    level: item.level,
    factors: JSON.stringify(item.factors),
    reasons_ar: JSON.stringify(item.reasons_ar),
    reasons_en: JSON.stringify(item.reasons_en),
    computed_at: generatedAt,
    created_at: generatedAt,
    updated_at: generatedAt,
  }));
  await database('risk_hourly')
    .insert(computedRows)
    .onConflict(['beach_id', 'forecast_time'])
    .merge();

  const existing = await database('risk_current_state')
    .select('level', 'changed_at')
    .where({ beach_id: beach.id })
    .first();
  const state = {
    beach_id: beach.id,
    level: current.level,
    score: current.score,
    forecast_time: new Date(current.time),
    computed_at: generatedAt,
    changed_at: existing?.level === current.level ? existing.changed_at : generatedAt,
    pending_level: null,
    pending_from_level: null,
    pending_cycles: 0,
    created_at: generatedAt,
    updated_at: generatedAt,
  };
  await database('risk_current_state').insert(state).onConflict('beach_id').merge({
    level: state.level,
    score: state.score,
    forecast_time: state.forecast_time,
    computed_at: state.computed_at,
    changed_at: state.changed_at,
    pending_level: null,
    pending_from_level: null,
    pending_cycles: 0,
    updated_at: generatedAt,
  });

  const previousLevel = existing?.level ?? (beach.demo_storm ? 'green' : null);
  if (previousLevel && previousLevel !== current.level && levels.has(previousLevel)) {
    await database('alert_log').insert({
      beach_id: beach.id,
      from_level: previousLevel,
      to_level: current.level,
      score: current.score,
      created_at: generatedAt,
    });
  }

  return { snapshotId, level: current.level, score: current.score };
}

export async function generateDemoData({ database, now = new Date(), hours = 72 } = {}) {
  if (!database) throw new TypeError('A Knex database instance is required');
  assertDemoDataAllowed();

  const beaches = await database('beaches')
    .select('*')
    .where({ is_active: true })
    .orderBy('id', 'asc');
  if (!beaches.length) throw new Error('No active beaches are available for demo data');

  const stormBeach =
    beaches.find((beach) => beach.slug === 'hurghada-marina') ||
    beaches.find((beach) => beach.sea === 'red_sea') ||
    beaches[0];
  const config = await activeRiskConfig(database);
  const generatedAt = new Date(now);
  if (!Number.isFinite(generatedAt.getTime())) throw new TypeError('now must be a valid date');
  const start = new Date(generatedAt);
  start.setUTCMinutes(0, 0, 0);

  let stormSummary;
  for (const beach of beaches) {
    const isStormBeach = beach.id === stormBeach.id;
    const scenarioBeach = { ...beach, demo_storm: isStormBeach };
    const hourly = generateSyntheticHourly(scenarioBeach, start, { storm: isStormBeach, hours });
    const saved = await database.transaction(async (transaction) =>
      saveBeachScenario(transaction, scenarioBeach, hourly, config, generatedAt),
    );
    await del(`forecast:beach:${beach.id}:normalized`);
    await invalidateAdviceCache(beach.id);
    if (isStormBeach) stormSummary = { slug: beach.slug, ...saved };
  }

  await database('density_reports').insert({
    beach_id: stormBeach.id,
    reported_by: null,
    crowd_level: 'high',
    created_at: generatedAt,
  });

  return {
    beaches: beaches.length,
    hours,
    storm: stormSummary,
    generatedAt: generatedAt.toISOString(),
    notificationsSent: false,
  };
}

async function main() {
  assertDemoDataAllowed();
  const database = knexFactory(knexConfig);
  try {
    const summary = await generateDemoData({ database });
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  } finally {
    await database.destroy();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`Demo data generation failed: ${error.message}`);
    process.exitCode = 1;
  });
}
