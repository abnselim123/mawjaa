import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as turf from '@turf/turf';
import { db } from '../src/db/connection.js';
import {
  extractEgyptCoastSegments,
  isPointInWater,
  loadEgyptLandMask,
  seawardNormalAtPoint,
} from '../src/utils/geoMask.js';
import { haversineMeters } from '../src/utils/haversine.js';

export function inferSeaBasin(lat, lng) {
  if (lat >= 30.2) return 'mediterranean';
  if (lng >= 34.4 && lat >= 28.0) return 'gulf_aqaba';
  if (lat >= 27.8 && lng <= 33.8) return 'gulf_suez';
  return 'red_sea';
}

export function snapCoord(value, resolutionDeg) {
  return Number((Math.round(value / resolutionDeg) * resolutionDeg).toFixed(4));
}

export function snapAndDedupePoints(waterPoints, resolutionDeg, landData) {
  const cellMap = new Map();
  for (const pt of waterPoints) {
    const snapLat = snapCoord(pt.lat, resolutionDeg);
    const snapLng = snapCoord(pt.lng, resolutionDeg);
    const key = `${snapLat.toFixed(4)}:${snapLng.toFixed(4)}`;

    if (!cellMap.has(key)) {
      // Prefer the snapped grid center if it is in water; otherwise keep the verified water point.
      const snappedInWater = isPointInWater(snapLat, snapLng, landData);
      cellMap.set(key, {
        id: `cell-${pt.sea}-${snapLat.toFixed(3)}-${snapLng.toFixed(3)}`,
        sea: pt.sea,
        snapLat,
        snapLng,
        lat: snappedInWater ? snapLat : Number(pt.lat.toFixed(5)),
        lng: snappedInWater ? snapLng : Number(pt.lng.toFixed(5)),
        minRingKm: pt.ringKm,
        facing_direction_deg: pt.facing_direction_deg,
        nearest_beach_slug: pt.nearest_beach_slug,
      });
    } else {
      const existing = cellMap.get(key);
      if (pt.ringKm < existing.minRingKm) {
        existing.minRingKm = pt.ringKm;
      }
    }
  }
  return Array.from(cellMap.values());
}

async function loadBeachesForGrid() {
  try {
    const [rows] = await db.query(
      'SELECT slug, lat, lng, sea, facing_direction_deg FROM beaches WHERE is_active = 1',
    );
    if (rows.length > 0) {
      return rows.map((r) => ({
        slug: r.slug,
        lat: Number(r.lat),
        lng: Number(r.lng),
        sea: r.sea,
        facing_direction_deg: Number(r.facing_direction_deg),
      }));
    }
  } catch {
    // Fallback when running offline without DB
  }
  return [
    { slug: 'agami', lat: 31.0936, lng: 29.7681, sea: 'mediterranean', facing_direction_deg: 0 },
    { slug: 'stanley', lat: 31.2363, lng: 29.9437, sea: 'mediterranean', facing_direction_deg: 0 },
    { slug: 'marsa-matrouh', lat: 31.3543, lng: 27.2453, sea: 'mediterranean', facing_direction_deg: 15 },
    { slug: 'port-said', lat: 31.2653, lng: 32.3019, sea: 'mediterranean', facing_direction_deg: 10 },
    { slug: 'arish', lat: 31.1315, lng: 33.7996, sea: 'mediterranean', facing_direction_deg: 25 },
    { slug: 'hurghada-marina', lat: 27.2579, lng: 33.8116, sea: 'red_sea', facing_direction_deg: 90 },
    { slug: 'sharm-el-sheikh', lat: 27.9158, lng: 34.33, sea: 'red_sea', facing_direction_deg: 60 },
    { slug: 'dahab-red-sea', lat: 28.5094, lng: 34.5149, sea: 'gulf_aqaba', facing_direction_deg: 120 },
    { slug: 'ain-sokhna', lat: 29.592, lng: 32.3356, sea: 'gulf_suez', facing_direction_deg: 90 },
    { slug: 'marsa-alam', lat: 25.0712, lng: 34.8947, sea: 'red_sea', facing_direction_deg: 90 },
  ];
}

function findNearestBeach(lat, lng, beaches) {
  let best = null;
  let bestDist = Infinity;
  for (const b of beaches) {
    const d = haversineMeters({ latitude: lat, longitude: lng }, { latitude: b.lat, longitude: b.lng });
    if (d < bestDist) {
      bestDist = d;
      best = b;
    }
  }
  return { beach: best, distanceKm: bestDist / 1000 };
}

export async function buildSeaGrid({
  configPath = resolve('config/sea-grid-config.json'),
  outputPath = resolve('config/sea-risk-grid.json'),
} = {}) {
  const config = JSON.parse(await readFile(configPath, 'utf8'));
  const landData = await loadEgyptLandMask();
  const beaches = await loadBeachesForGrid();
  const segments = extractEgyptCoastSegments(landData);

  const coastalPoints = [];
  const rawOffshorePoints = [];

  for (let sIdx = 0; sIdx < segments.length; sIdx++) {
    const segment = segments[sIdx];
    const totalKm = turf.length(segment, { units: 'kilometers' });
    if (totalKm < 1) continue;

    let d = 0;
    let ptIdx = 0;
    while (d <= totalKm) {
      const normal = seawardNormalAtPoint(segment, d, landData);
      const { beach: nearest, distanceKm } = findNearestBeach(normal.lat, normal.lng, beaches);
      const sea = inferSeaBasin(normal.lat, normal.lng);
      const coastalId = `coast-${sea}-s${sIdx}-p${ptIdx}`;

      coastalPoints.push({
        id: coastalId,
        segmentIndex: sIdx,
        distanceKm: Number(d.toFixed(2)),
        sea,
        lat: Number(normal.lat.toFixed(5)),
        lng: Number(normal.lng.toFixed(5)),
        facing_direction_deg: normal.bearingDeg,
        nearest_beach_slug: nearest?.slug ?? null,
        nearest_beach_km: Number(distanceKm.toFixed(2)),
      });

      for (const ringKm of config.offshoreDistancesKm) {
        const dest = turf.destination(
          turf.point([normal.lng, normal.lat]),
          ringKm,
          normal.bearingDeg,
          { units: 'kilometers' },
        );
        const oLng = dest.geometry.coordinates[0];
        const oLat = dest.geometry.coordinates[1];

        if (isPointInWater(oLat, oLng, landData)) {
          rawOffshorePoints.push({
            coastalId,
            sea,
            ringKm,
            lat: Number(oLat.toFixed(5)),
            lng: Number(oLng.toFixed(5)),
            facing_direction_deg: normal.bearingDeg,
            nearest_beach_slug: nearest?.slug ?? null,
          });
        }
      }

      const stepKm =
        distanceKm <= config.beachDenseRadiusKm
          ? config.beachDenseSpacingKm
          : config.coastalSpacingKm;
      d += stepKm;
      ptIdx += 1;
    }
  }

  const fetchPoints = snapAndDedupePoints(rawOffshorePoints, config.snapResolutionDeg, landData);
  const fetchKeySet = new Map(
    fetchPoints.map((fp) => [`${fp.snapLat.toFixed(4)}:${fp.snapLng.toFixed(4)}`, fp.id]),
  );

  // Link each coastal point and offshore sample point to its deduplicated Open-Meteo fetch cell
  for (const cp of coastalPoints) {
    // Use the closest 1 km or 3 km offshore cell for the coastal point's fetchPointId
    let bestId = null;
    let bestDist = Infinity;
    for (const fp of fetchPoints) {
      const dist = haversineMeters({ latitude: cp.lat, longitude: cp.lng }, { latitude: fp.lat, longitude: fp.lng });
      if (dist < bestDist) {
        bestDist = dist;
        bestId = fp.id;
      }
    }
    cp.fetchPointId = bestId;
  }

  const samplePoints = rawOffshorePoints.map((pt, idx) => {
    const sLat = snapCoord(pt.lat, config.snapResolutionDeg);
    const sLng = snapCoord(pt.lng, config.snapResolutionDeg);
    const fetchPointId = fetchKeySet.get(`${sLat.toFixed(4)}:${sLng.toFixed(4)}`) ?? null;
    return {
      id: `sample-${pt.sea}-${idx}`,
      coastalId: pt.coastalId,
      fetchPointId,
      sea: pt.sea,
      ringKm: pt.ringKm,
      lat: pt.lat,
      lng: pt.lng,
      facing_direction_deg: pt.facing_direction_deg,
      nearest_beach_slug: pt.nearest_beach_slug,
    };
  });

  const grid = {
    version: config.version,
    generatedAt: new Date().toISOString(),
    configSnapshot: {
      coastalSpacingKm: config.coastalSpacingKm,
      beachDenseSpacingKm: config.beachDenseSpacingKm,
      offshoreDistancesKm: config.offshoreDistancesKm,
      snapResolutionDeg: config.snapResolutionDeg,
    },
    stats: {
      coastalPoints: coastalPoints.length,
      rawOffshorePoints: rawOffshorePoints.length,
      uniqueFetchPoints: fetchPoints.length,
    },
    fetchPoints,
    coastalPoints,
    samplePoints,
  };

  await writeFile(outputPath, JSON.stringify(grid));
  return grid;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const grid = await buildSeaGrid();
  console.log(
    `Built sea-risk grid: ${grid.stats.coastalPoints} coastal points, ` +
      `${grid.stats.rawOffshorePoints} raw offshore points -> ` +
      `${grid.stats.uniqueFetchPoints} unique snapped Open-Meteo cells`,
  );
  await db.end().catch(() => {});
}
