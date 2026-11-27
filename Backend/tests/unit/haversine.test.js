import { describe, expect, it } from 'vitest';
import { haversineMeters } from '../../src/utils/haversine.js';

describe('haversineMeters', () => {
  it('returns zero for identical coordinates', () => {
    expect(
      haversineMeters(
        { latitude: 31.2001, longitude: 29.9187 },
        { latitude: 31.2001, longitude: 29.9187 },
      ),
    ).toBe(0);
  });

  it('returns a positive distance for different coordinates', () => {
    const distance = haversineMeters(
      { latitude: 31.2001, longitude: 29.9187 },
      { latitude: 31.2156, longitude: 29.9553 },
    );
    expect(distance).toBeGreaterThan(0);
  });
});
