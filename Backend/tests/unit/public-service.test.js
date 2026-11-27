import { describe, expect, it } from 'vitest';
import { createPublicService } from '../../src/modules/public/public.service.js';
import { DEFAULT_RISK_CONFIG } from '../../src/modules/risk/riskEngine.js';

const beach = {
  id: 1,
  slug: 'agami',
  name_ar: 'أجامي',
  name_en: 'Agami',
  sea: 'mediterranean',
  governorate_ar: 'الإسكندرية',
  governorate_en: 'Alexandria',
  lat: '31.0936',
  lng: '29.7681',
  facing_direction_deg: 0,
  has_lifeguard: 0,
  lifeguard_hours_open: null,
  lifeguard_hours_close: null,
  is_active: 1,
};

describe('public service', () => {
  it('serializes MySQL boolean and decimal values into stable beach metadata', () => {
    const service = createPublicService({
      database: { execute: async () => [[beach]] },
      forecastLoader: async () => ({ hourly: [], stale: true }),
      riskConfigLoader: async () => DEFAULT_RISK_CONFIG,
    });

    expect(service.serializeBeach(beach)).toMatchObject({
      id: 1,
      slug: 'agami',
      name: { ar: 'أجامي', en: 'Agami' },
      location: { lat: 31.0936, lng: 29.7681 },
      lifeguard: { available: false },
    });
  });

  it('ranks nearby assistance types by distance and includes emergency calls', async () => {
    const database = {
      execute: async (sql) => {
        if (sql.includes('FROM beaches')) return [[beach]];
        if (sql.includes('FROM lifeguard_stations')) {
          return [
            [
              {
                id: 1,
                name_ar: 'منقذ',
                name_en: 'Lifeguard',
                lat: 31.1,
                lng: 29.92,
                phone: '+20 111',
              },
            ],
          ];
        }
        if (sql.includes('FROM ambulance_points')) {
          return [
            [
              {
                id: 2,
                name_ar: 'إسعاف',
                name_en: 'Ambulance',
                lat: 31.094,
                lng: 29.919,
                phone: null,
              },
            ],
          ];
        }
        return [
          [
            {
              id: 3,
              name_ar: 'مستشفى',
              name_en: 'Hospital',
              lat: 31.12,
              lng: 29.95,
              phone: '12345',
            },
          ],
        ];
      },
    };
    const service = createPublicService({
      database,
      riskConfigLoader: async () => DEFAULT_RISK_CONFIG,
    });

    const result = await service.getNearbyHelp({ beachSlug: beach.slug });

    expect(result.services[0].type).toBe('ambulance_point');
    expect(result.services[0].distance_km).toBeLessThan(result.services[1].distance_km);
    expect(result.services[2].tel).toBe('tel:12345');
    expect(result.emergencyNumbers).toMatchObject({
      ambulance: { number: '123' },
      police: { number: '122' },
      tourismPolice: { number: '126' },
    });
  });

  it('includes deterministic risk breakdown and stale metadata in beach forecasts', async () => {
    const service = createPublicService({
      database: {},
      forecastLoader: async () => ({
        stale: true,
        snapshotAgeSeconds: 1800,
        hourly: [
          {
            time: '2026-11-21T10:00:00.000Z',
            waveHeight: 2.1,
            wavePeriod: 8,
            waveDir: 0,
            swellHeight: 1.2,
            swellPeriod: 9,
            currentVelocity: 0.3,
            windSpeed: 30,
            windGust: 42,
            windDir: 180,
            weatherCode: 1,
            visibility: 8000,
            uv: 4,
            airTemperature: 32,
          },
        ],
      }),
      riskConfigLoader: async () => DEFAULT_RISK_CONFIG,
      now: () => new Date('2026-11-21T10:00:00.000Z'),
    });

    const result = await service.getBeachForecast(beach);

    expect(result.stale).toBe(true);
    expect(result.snapshotAgeSeconds).toBe(1800);
    expect(result.currentRisk.level).toBe('orange');
    expect(
      result.currentRisk.factors.find((factor) => factor.key === 'wind').points,
    ).toBeGreaterThan(0);
    expect(result.currentRisk.flags).toContain('NO_LIFEGUARD');
  });
});
