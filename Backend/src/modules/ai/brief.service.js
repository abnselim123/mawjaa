import { db } from '../../db/connection.js';
import { loadRiskConfig } from '../../config/riskWeights.js';
import { getBeachForecast } from '../ingestion/ingestion.service.js';
import { computeSeries } from '../risk/riskEngine.js';

const CROWD_POINTS = { low: 0, moderate: 4, high: 8, very_high: 12 };

function isNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isOnDuty(beach, now) {
  if (!beach.has_lifeguard) return false;
  const open = /^(\d{1,2}):(\d{2})/.exec(String(beach.lifeguard_hours_open || ''));
  const close = /^(\d{1,2}):(\d{2})/.exec(String(beach.lifeguard_hours_close || ''));
  if (!open || !close) return false;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Cairo',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const values = Object.fromEntries(
    parts.filter((part) => part.type !== 'literal').map((part) => [part.type, Number(part.value)]),
  );
  const minute = values.hour * 60 + values.minute;
  const opening = Number(open[1]) * 60 + Number(open[2]);
  const closing = Number(close[1]) * 60 + Number(close[2]);
  if (opening === closing) return true;
  return closing < opening
    ? minute >= opening || minute < closing
    : minute >= opening && minute < closing;
}

function priorityRiskScore(item) {
  if (!item || item.level === 'unknown') return 75;
  return isNumber(item.score) ? item.score : 75;
}

export function rankBeachPriorities({ beaches, forecasts, crowdByBeach, hours, now, config }) {
  const endTime = now.getTime() + hours * 60 * 60 * 1000;
  const results = beaches.map((beach) => {
    const stored = forecasts.get(beach.id) || { hourly: [], stale: true };
    const series = computeSeries(
      { ...beach, has_lifeguard: Boolean(beach.has_lifeguard) },
      Array.isArray(stored.hourly) ? stored.hourly : [],
      config,
    );
    const future = series.filter((item) => {
      const time = new Date(item.time).getTime();
      return Number.isFinite(time) && time >= now.getTime() && time <= endTime;
    });
    const current =
      series.find((item) => new Date(item.time).getTime() >= now.getTime()) || series[0];
    const highRisk = future.reduce(
      (highest, item) => (priorityRiskScore(item) > priorityRiskScore(highest) ? item : highest),
      null,
    );
    const selected = highRisk || current || null;
    const riskScore = priorityRiskScore(selected);
    const currentScore = priorityRiskScore(current || selected);
    const scoreChange = Math.max(0, riskScore - currentScore);
    const trendPoints = Math.min(20, scoreChange);
    const crowdLevel = crowdByBeach.get(beach.id) ?? null;
    const crowdPoints = CROWD_POINTS[crowdLevel] ?? 0;
    const lifeguard = {
      available: Boolean(beach.has_lifeguard),
      onDuty: isOnDuty(beach, now),
    };
    const coveragePoints = !lifeguard.available ? 8 : !lifeguard.onDuty ? 4 : 0;

    return {
      beach: { slug: beach.slug, name: { ar: beach.name_ar, en: beach.name_en } },
      score: selected?.score ?? null,
      level: selected?.level ?? 'unknown',
      forecastTime: selected?.time ?? null,
      priorityScore: Math.min(100, riskScore + trendPoints + crowdPoints + coveragePoints),
      trend: {
        rising: scoreChange > 0,
        scoreChange,
        currentScore: current?.score ?? null,
        outlookScore: selected?.score ?? null,
      },
      crowdLevel,
      lifeguard,
      stale: Boolean(stored.stale),
      reasons_ar: selected?.reasons_ar ?? [],
      reasons_en: selected?.reasons_en ?? [],
    };
  });

  results.sort(
    (first, second) =>
      second.priorityScore - first.priorityScore ||
      (second.score ?? -1) - (first.score ?? -1) ||
      first.beach.slug.localeCompare(second.beach.slug),
  );
  return results.map((item, index) => ({ rank: index + 1, ...item }));
}

export function createBriefService({
  database = db,
  forecastLoader = getBeachForecast,
  riskConfigLoader = loadRiskConfig,
  now = () => new Date(),
} = {}) {
  async function getRanking(hours = 24) {
    const [beachesResult, densityResult, config] = await Promise.all([
      database.execute('SELECT * FROM beaches WHERE is_active = 1 ORDER BY id ASC'),
      database.execute(
        `SELECT beach_id, crowd_level, created_at
         FROM density_reports
         WHERE created_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 6 HOUR)
         ORDER BY created_at DESC`,
      ),
      riskConfigLoader(),
    ]);
    const beaches = beachesResult[0];
    const crowdByBeach = new Map();
    for (const report of densityResult[0]) {
      if (!crowdByBeach.has(report.beach_id)) {
        crowdByBeach.set(report.beach_id, report.crowd_level);
      }
    }

    const forecastEntries = await Promise.all(
      beaches.map(async (beach) => [beach.id, await forecastLoader(beach.id)]),
    );
    const ranking = rankBeachPriorities({
      beaches,
      forecasts: new Map(forecastEntries),
      crowdByBeach,
      hours,
      now: now(),
      config,
    });
    return {
      ranking,
      stale: ranking.some((item) => item.stale),
    };
  }

  return { getRanking };
}

export const briefService = createBriefService();
