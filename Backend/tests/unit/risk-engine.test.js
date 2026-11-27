import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import {
  bestSwimmingWindow,
  calculateRisk,
  computeSeries,
  trendWarnings,
} from '../../src/modules/risk/riskEngine.js';

const require = createRequire(import.meta.url);
const config = require('../../config/risk-weights.json');

const beach = {
  facing_direction_deg: 0,
  has_lifeguard: true,
  lifeguard_hours_open: '08:00:00',
  lifeguard_hours_close: '18:00:00',
};

const calmHour = {
  waveHeight: 0.3,
  wavePeriod: 8,
  waveDir: 0,
  swellHeight: 0.3,
  swellPeriod: 8,
  currentVelocity: 0.1,
  currentDir: 0,
  sst: 24,
  windSpeed: 10,
  windGust: 12,
  windDir: 0,
  precipitation: 0,
  weatherCode: 1,
  visibility: 20000,
  uv: 2,
  airTemperature: 25,
};

describe('calculateRisk', () => {
  it('returns score-band levels and bilingual numeric reasons', () => {
    const result = calculateRisk(beach, calmHour, 12);

    expect(result.score).toBeGreaterThanOrEqual(0);
    expect(result.score).toBeLessThanOrEqual(29);
    expect(result.level).toBe('green');
    expect(result.reasons_ar.join(' ')).toContain('0.3');
    expect(result.reasons_en.join(' ')).toContain('0.3');
    expect(result.factors.every((factor) => factor.reason_ar && factor.reason_en)).toBe(true);
  });

  it('uses the configurable score thresholds and factor weights', () => {
    const changed = structuredClone(config);
    changed.factors.waveHeight.bands = [{ points: 25 }];
    changed.levels = [
      { level: 'green', min: 0, max: 10 },
      { level: 'yellow', min: 11, max: 30 },
      { level: 'orange', min: 31, max: 60 },
      { level: 'red', min: 61, max: 100 },
    ];

    const result = calculateRisk(beach, calmHour, 12, changed);

    expect(result.factors.find((factor) => factor.key === 'waveHeight').points).toBe(25);
    expect(result.level).not.toBe('green');
  });

  it('flags offshore winds and applies the configured offshore multiplier', () => {
    const offshore = calculateRisk(
      beach,
      { ...calmHour, windSpeed: 30, windGust: 40, windDir: 180 },
      12,
    );
    const onshore = calculateRisk(
      beach,
      { ...calmHour, windSpeed: 30, windGust: 40, windDir: 0 },
      12,
    );

    expect(offshore.flags).toContain('DANGEROUS_OFFSHORE_WIND');
    expect(offshore.factors.find((factor) => factor.key === 'wind').points).toBeGreaterThan(
      onshore.factors.find((factor) => factor.key === 'wind').points,
    );
    expect(onshore.flags).toContain('ONSHORE_WIND');
  });

  it('adds night and lifeguard-hours modifiers', () => {
    const unavailableGuard = { ...beach, has_lifeguard: false };
    const daytime = calculateRisk(unavailableGuard, calmHour, 12);
    const nighttime = calculateRisk(unavailableGuard, calmHour, 21);
    const outsideHours = calculateRisk(beach, calmHour, 7);

    expect(nighttime.score - daytime.score).toBe(config.modifiers.afterDark);
    expect(nighttime.flags).toContain('AFTER_DARK');
    expect(outsideHours.flags).toContain('AFTER_LIFEGUARD_HOURS');
  });

  it('skips null measurements and reports missing data with lower confidence', () => {
    const result = calculateRisk(
      beach,
      {
        ...calmHour,
        waveHeight: null,
        visibility: null,
        uv: null,
        airTemperature: null,
      },
      12,
    );

    expect(result.missing).toContain('waveHeight');
    expect(result.missing).toContain('visibility');
    expect(result.missing).toContain('heatUv');
    expect(result.confidence).toBeLessThan(1);
    expect(result.factors.find((factor) => factor.key === 'waveHeight')).toBeUndefined();
  });

  it('applies safety floors that cannot be diluted by low scores', () => {
    const result = calculateRisk(beach, { ...calmHour, weatherCode: 95 }, 12);

    expect(result.score).toBeLessThan(75);
    expect(result.level).toBe('red');
    expect(result.flags).toContain('SAFETY_FLOOR_RED');
  });

  it('makes exact configured level boundaries inclusive', () => {
    for (const [points, expectedLevel] of [
      [0, 'green'],
      [30, 'yellow'],
      [55, 'orange'],
      [75, 'red'],
    ]) {
      const boundaryConfig = structuredClone(config);
      boundaryConfig.modifiers.noLifeguard = points;
      const result = calculateRisk(
        { ...beach, has_lifeguard: false },
        calmHour,
        12,
        boundaryConfig,
      );
      expect(result.score).toBe(points);
      expect(result.level).toBe(expectedLevel);
    }
  });

  it('returns unknown when the configured missing-data limit is reached', () => {
    const sparse = calculateRisk(beach, { waveHeight: null }, 12);
    expect(sparse.level).toBe('unknown');
    expect(sparse.flags).toContain('INSUFFICIENT_DATA');
  });
});

describe('risk series helpers', () => {
  it('computes a risk result for each hourly record', () => {
    const series = computeSeries(beach, [
      { ...calmHour, time: '2026-11-21T10:00:00.000Z' },
      { ...calmHour, waveHeight: 2.2, time: '2026-11-21T11:00:00.000Z' },
    ]);

    expect(series).toHaveLength(2);
    expect(series[0].time).toBe('2026-11-21T10:00:00.000Z');
    expect(series[1].score).toBeGreaterThan(series[0].score);
  });

  it('selects contiguous green daylight hours and warns of later rising risk', () => {
    const now = new Date('2026-11-21T00:00:00.000Z');
    const series = [
      {
        time: '2026-11-21T08:00:00.000Z',
        level: 'green',
        score: 10,
        waveHeight: 0.8,
      },
      {
        time: '2026-11-21T09:00:00.000Z',
        level: 'green',
        score: 12,
        waveHeight: 1.1,
      },
      {
        time: '2026-11-22T18:00:00.000Z',
        level: 'yellow',
        score: 40,
        waveHeight: 1.2,
      },
      {
        time: '2026-11-22T19:00:00.000Z',
        level: 'orange',
        score: 60,
        waveHeight: 2.3,
      },
    ];

    expect(bestSwimmingWindow(series)).toMatchObject({ hours: 2, averageScore: 11 });
    const warnings = trendWarnings(series, now);
    expect(warnings).toHaveLength(1);
    expect(warnings[0].message_en).toContain('1.2 m -> 2.3 m');
    expect(warnings[0].message_ar).toContain('يرتفع');
  });
});
