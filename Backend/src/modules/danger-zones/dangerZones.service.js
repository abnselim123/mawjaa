import { haversineMeters } from '../../utils/haversine.js';

export const ZONE_LEVELS = ['green', 'yellow', 'red'];
export const MIN_RADIUS_M = 20;
export const MAX_RADIUS_M = 500;
export const DEFAULT_RADIUS_M = 100;
// A lifeguard can only mark zones near the beach they are assigned to.
export const MAX_DISTANCE_FROM_BEACH_M = 5000;
export const MAX_ACTIVE_ZONES_PER_BEACH = 50;

export function isWithinBeachArea(beach, lat, lng) {
  const distance = haversineMeters(
    { latitude: Number(beach.lat), longitude: Number(beach.lng) },
    { latitude: lat, longitude: lng },
  );
  return distance <= MAX_DISTANCE_FROM_BEACH_M;
}

export function serializeZone(row) {
  return {
    id: row.id,
    beach: {
      slug: row.beach_slug,
      name: { ar: row.name_ar, en: row.name_en },
    },
    lat: Number(row.lat),
    lng: Number(row.lng),
    radiusM: Number(row.radius_m),
    level: row.level,
    note: row.note || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export const ZONE_SELECT = `
  SELECT z.id, z.lat, z.lng, z.radius_m, z.level, z.note, z.created_at, z.updated_at,
         b.slug AS beach_slug, b.name_ar, b.name_en
  FROM danger_zones z
  JOIN beaches b ON b.id = z.beach_id
`;
