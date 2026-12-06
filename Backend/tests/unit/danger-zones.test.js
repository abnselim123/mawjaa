import { describe, expect, it } from 'vitest';
import {
  MAX_DISTANCE_FROM_BEACH_M,
  isWithinBeachArea,
  serializeZone,
} from '../../src/modules/danger-zones/dangerZones.service.js';

const stanley = { lat: '31.2363000', lng: '29.9437000' };

describe('danger zone helpers', () => {
  it('accepts a point close to the assigned beach', () => {
    expect(isWithinBeachArea(stanley, 31.2395, 29.9437)).toBe(true);
  });

  it('rejects a point further than the allowed distance', () => {
    expect(MAX_DISTANCE_FROM_BEACH_M).toBe(5000);
    expect(isWithinBeachArea(stanley, 31.4, 29.9437)).toBe(false);
  });

  it('serializes a database row for the public API', () => {
    const zone = serializeZone({
      id: 7,
      lat: '31.2400000',
      lng: '29.9500000',
      radius_m: 120,
      level: 'red',
      note: null,
      created_at: '2026-12-02T10:00:00.000Z',
      updated_at: '2026-12-02T10:00:00.000Z',
      beach_slug: 'stanley',
      name_ar: 'ستانلي',
      name_en: 'Stanley',
    });
    expect(zone).toMatchObject({
      id: 7,
      lat: 31.24,
      lng: 29.95,
      radiusM: 120,
      level: 'red',
      note: null,
      beach: { slug: 'stanley', name: { ar: 'ستانلي', en: 'Stanley' } },
    });
  });
});
