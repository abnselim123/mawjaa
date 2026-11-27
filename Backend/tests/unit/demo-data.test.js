import { describe, expect, it } from 'vitest';
import riskConfig from '../../config/risk-weights.json';
import { calculateRisk } from '../../src/modules/risk/riskEngine.js';
import {
  assertDemoDataAllowed,
  generateSyntheticHourly,
} from '../../scripts/generate-demo-data.js';

const beach = {
  id: 8,
  slug: 'hurghada-marina',
  sea: 'red_sea',
  facing_direction_deg: 180,
  has_lifeguard: true,
  lifeguard_hours_open: '08:00',
  lifeguard_hours_close: '18:00',
};

describe('demo data generator', () => {
  it('refuses production and permits development/test modes', () => {
    expect(() => assertDemoDataAllowed('production')).toThrow(/disabled/);
    expect(() => assertDemoDataAllowed('development')).not.toThrow();
    expect(() => assertDemoDataAllowed('test')).not.toThrow();
  });

  it('creates a 72-hour storm series with a red current-hour risk estimate', () => {
    const series = generateSyntheticHourly(beach, '2026-01-01T10:00:00.000Z', {
      storm: true,
    });
    const risk = calculateRisk(beach, series[0], '12:00', riskConfig);

    expect(series).toHaveLength(72);
    expect(series[0].weatherCode).toBe(95);
    expect(series[0].windGust).toBeGreaterThan(30);
    expect(series.at(-1).waveHeight).toBeGreaterThan(2);
    expect(risk.level).toBe('red');
    expect(risk.flags).toContain('SAFETY_FLOOR_RED');
  });

  it('creates calmer baseline records and rejects invalid generation ranges', () => {
    const series = generateSyntheticHourly(beach, '2026-01-01T10:00:00.000Z', {
      storm: false,
      hours: 2,
    });
    expect(series).toHaveLength(2);
    expect(series[0].weatherCode).toBe(0);
    expect(series[0].waveHeight).toBeLessThan(0.5);
    expect(() => generateSyntheticHourly(beach, 'invalid', { storm: true })).toThrow(/valid date/);
    expect(() =>
      generateSyntheticHourly(beach, '2026-01-01T00:00:00.000Z', { hours: 169 }),
    ).toThrow(/between 1 and 168/);
  });
});
