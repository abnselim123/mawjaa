import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import * as turf from '@turf/turf';

const DEFAULT_LAND_MASK_PATH = resolve('config/geo/osm-egypt-land.json');
const DEFAULT_OPEN_SEA_PATH = resolve('config/geo/osm-egypt-open-sea.json');
const DEFAULT_COASTLINE_PATH = resolve('config/geo/egypt-coastline.geojson');
const DEFAULT_COASTLINE_OVERRIDES_PATH = resolve('config/geo/egypt-coastline-overrides.geojson');

let cachedLandMask = null;
let cachedOpenSeaMask = null;
let cachedCoastLines = null;

/**
 * Loads the offline OpenStreetMap Egypt land mask (ODbL) as a Turf MultiPolygon feature.
 */
export async function loadEgyptLandMask(filePath = DEFAULT_LAND_MASK_PATH) {
  if (filePath === DEFAULT_LAND_MASK_PATH && cachedLandMask) return cachedLandMask;
  const raw = JSON.parse(await readFile(filePath, 'utf8'));
  const landFeature = turf.multiPolygon(raw.coordinates);
  const landPolys = raw.coordinates.map((coords) => {
    const poly = turf.polygon(coords);
    return { poly, bbox: turf.bbox(poly) };
  });
  const result = { raw, landFeature, landPolys };
  if (filePath === DEFAULT_LAND_MASK_PATH) cachedLandMask = result;
  return result;
}

/**
 * Loads the precomputed open-sea water mask (connected to Mediterranean/Red Sea/Suez/Aqaba,
 * excluding Bardawil, Manzala, Burullus, Mariout and enclosed lagoons).
 */
export async function loadEgyptOpenSeaMask(filePath = DEFAULT_OPEN_SEA_PATH) {
  if (filePath === DEFAULT_OPEN_SEA_PATH && cachedOpenSeaMask) return cachedOpenSeaMask;
  const raw = JSON.parse(await readFile(filePath, 'utf8'));
  const parts = raw.coordinates.map((coords) => {
    const poly = turf.polygon(coords);
    return { poly, bbox: turf.bbox(poly) };
  });
  const feature =
    parts.length === 1
      ? parts[0].poly
      : turf.multiPolygon(parts.map((p) => p.poly.geometry.coordinates));
  const result = { feature, parts };
  if (filePath === DEFAULT_OPEN_SEA_PATH) cachedOpenSeaMask = result;
  return result;
}

/**
 * Loads the precomputed continuous OSM open-sea coastline LineStrings.
 */
export async function loadEgyptCoastLines(
  filePath = DEFAULT_COASTLINE_PATH,
  overridesPath = DEFAULT_COASTLINE_OVERRIDES_PATH,
) {
  if (filePath === DEFAULT_COASTLINE_PATH && cachedCoastLines) return cachedCoastLines;
  const raw = JSON.parse(await readFile(filePath, 'utf8'));
  let features = Array.isArray(raw.features) ? [...raw.features] : [];
  try {
    const overrides = JSON.parse(await readFile(overridesPath, 'utf8'));
    if (Array.isArray(overrides.features) && overrides.features.length > 0) {
      features = features.concat(overrides.features);
    }
  } catch {
    // Optional overrides file
  }
  const lines = features
    .filter((f) => f?.geometry?.type === 'LineString' || f?.geometry?.type === 'MultiLineString')
    .map((f) => ({
      line: f,
      bbox: turf.bbox(f),
    }));
  if (filePath === DEFAULT_COASTLINE_PATH) cachedCoastLines = lines;
  return lines;
}

/**
 * Computes distance from (lat, lng) to the OSM open-sea shoreline in metres,
 * snapping the drawn marker to the shoreline if over thresholdM.
 */
export function snapPointToShoreline(lat, lng, coastLines, thresholdM = 150) {
  const pt = turf.point([lng, lat]);
  let bestDistM = Infinity;
  let bestCoord = [lng, lat];
  for (const item of coastLines) {
    const line = item.line ?? item;
    const d = turf.pointToLineDistance(pt, line, { units: 'meters' });
    if (d < bestDistM) {
      bestDistM = d;
      const snapped = turf.nearestPointOnLine(line, pt, { units: 'meters' });
      bestCoord = snapped.geometry.coordinates;
    }
  }
  const shouldSnap = bestDistM > thresholdM;
  return {
    storedLat: lat,
    storedLng: lng,
    drawnLat: shouldSnap ? Number(bestCoord[1].toFixed(6)) : lat,
    drawnLng: shouldSnap ? Number(bestCoord[0].toFixed(6)) : lng,
    shoreDistanceM: Math.round(bestDistM),
    snappedToShore: shouldSnap,
  };
}

/**
 * Returns true if (lat, lng) is NOT inside any land polygon of the mask.
 */
export function isPointInWater(lat, lng, landData) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  const pt = turf.point([lng, lat]);
  return !turf.booleanPointInPolygon(pt, landData.landFeature);
}

function bboxesOverlap(a, b) {
  return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
}

/**
 * Clips a Turf Polygon or MultiPolygon feature to water only by subtracting the land mask
 * (with a small inward buffer into the sea to avoid shoreline overlap).
 * Returns null if the resulting geometry has no remaining water area.
 */
export function clipPolygonToWater(feature, landData, { bufferKm = 0.3 } = {}) {
  if (!feature || !feature.geometry) return null;
  try {
    const padDeg = bufferKm > 0 ? 0.03 : 0.02;
    const fBox = turf.bbox(feature);
    const searchBox = [fBox[0] - padDeg, fBox[1] - padDeg, fBox[2] + padDeg, fBox[3] + padDeg];
    const overlapping = (landData.landPolys ?? []).filter((lp) => bboxesOverlap(searchBox, lp.bbox));
    if (overlapping.length === 0) return feature;

    const clippedMasks = [];
    for (const lp of overlapping) {
      const cropped = turf.bboxClip(lp.poly, searchBox);
      if (cropped?.geometry?.coordinates?.length > 0) {
        if (cropped.geometry.type === 'Polygon') clippedMasks.push(cropped.geometry.coordinates);
        else if (cropped.geometry.type === 'MultiPolygon') {
          clippedMasks.push(...cropped.geometry.coordinates);
        }
      }
    }
    if (clippedMasks.length === 0) return feature;

    const rawMask =
      clippedMasks.length === 1 ? turf.polygon(clippedMasks[0]) : turf.multiPolygon(clippedMasks);
    const mask =
      bufferKm > 0 ? (turf.buffer(rawMask, bufferKm, { units: 'kilometers' }) || rawMask) : rawMask;
    const clipped = turf.difference(turf.featureCollection([feature, mask]));
    if (!clipped || !clipped.geometry) return null;
    if (clipped.geometry.type === 'Polygon' && clipped.geometry.coordinates.length === 0) return null;
    if (clipped.geometry.type === 'MultiPolygon' && clipped.geometry.coordinates.length === 0) {
      return null;
    }
    return clipped;
  } catch {
    return null;
  }
}

const openSeaCache = new WeakMap();

/**
 * Builds an open-sea water mask by subtracting buffered land from Egypt's coastal bounds
 * and keeping only water bodies connected to the open sea above minOpenSeaAreaKm2
 * (excluding inland lagoons/lakes such as Bardawil, Manzala, and Burullus).
 */
export function buildOpenSeaWaterMask(
  landData,
  { inwardBufferKm = 0.01, minOpenSeaAreaKm2 = 5000 } = {},
) {
  if (landData === cachedLandMask && cachedOpenSeaMask) {
    return cachedOpenSeaMask;
  }
  const cacheKey = `${inwardBufferKm}:${minOpenSeaAreaKm2}`;
  const cachedByLand = openSeaCache.get(landData);
  if (cachedByLand?.has(cacheKey)) return cachedByLand.get(cacheKey);

  const seaBox = turf.bboxPolygon([24.5, 21.8, 37.2, 32.5]);
  const bufferedLand =
    inwardBufferKm > 0
      ? (turf.buffer(landData.landFeature, inwardBufferKm, { units: 'kilometers' }) ||
        landData.landFeature)
      : landData.landFeature;
  const diff = turf.difference(turf.featureCollection([seaBox, bufferedLand]));

  const minAreaM2 = minOpenSeaAreaKm2 * 1e6;
  const parts = [];
  const addPart = (rawPoly) => {
    if (turf.area(rawPoly) < minAreaM2) return;
    const poly = turf.simplify(rawPoly, { tolerance: 0.005, mutate: false }) || rawPoly;
    parts.push({ poly, bbox: turf.bbox(poly) });
  };
  if (diff?.geometry?.type === 'Polygon') {
    addPart(diff);
  } else if (diff?.geometry?.type === 'MultiPolygon') {
    for (const coords of diff.geometry.coordinates) {
      addPart(turf.polygon(coords));
    }
  }

  const maskFeature =
    parts.length === 0
      ? null
      : parts.length === 1
        ? parts[0].poly
        : turf.multiPolygon(parts.map((p) => p.poly.geometry.coordinates));
  const result = { feature: maskFeature, parts };
  const map = cachedByLand ?? new Map();
  map.set(cacheKey, result);
  openSeaCache.set(landData, map);
  return result;
}

/**
 * Clips a polygon/multipolygon to the open-sea water mask (excluding land and inland lagoons).
 */
export function clipPolygonToOpenSea(feature, openSeaMask) {
  if (!feature?.geometry || !openSeaMask?.feature || openSeaMask.parts.length === 0) return null;
  try {
    const subPolys =
      feature.geometry.type === 'Polygon'
        ? [feature]
        : feature.geometry.type === 'MultiPolygon'
          ? feature.geometry.coordinates.map((c) => turf.polygon(c))
          : [];
    if (subPolys.length === 0) return null;

    const coords = [];
    for (const sub of subPolys) {
      const fBox = turf.bbox(sub);
      const hitParts = openSeaMask.parts.filter((p) => bboxesOverlap(fBox, p.bbox));
      if (hitParts.length === 0) continue;

      const searchBox = [fBox[0] - 0.02, fBox[1] - 0.02, fBox[2] + 0.02, fBox[3] + 0.02];
      for (const part of hitParts) {
        const croppedPart = turf.bboxClip(part.poly, searchBox);
        if (!croppedPart?.geometry?.coordinates?.length) continue;
        const clipped = turf.intersect(turf.featureCollection([sub, croppedPart]));
        if (!clipped?.geometry) continue;
        if (clipped.geometry.type === 'Polygon' && clipped.geometry.coordinates.length > 0) {
          coords.push(clipped.geometry.coordinates);
        } else if (
          clipped.geometry.type === 'MultiPolygon' &&
          clipped.geometry.coordinates.length > 0
        ) {
          coords.push(...clipped.geometry.coordinates);
        }
      }
    }
    if (coords.length === 0) return null;
    return coords.length === 1 ? turf.polygon(coords[0]) : turf.multiPolygon(coords);
  } catch {
    return null;
  }
}

/**
 * Computes the seaward normal bearing (0..360 deg clockwise from North) at a distance
 * along a coastline LineString by probing the land/water mask on both sides.
 */
export function seawardNormalAtPoint(coastLine, distanceKm, landData) {
  const totalKm = turf.length(coastLine, { units: 'kilometers' });
  const d = Math.max(0, Math.min(totalKm, distanceKm));
  const delta = Math.min(0.6, totalKm * 0.1);
  const pPrev = turf.along(coastLine, Math.max(0, d - delta), { units: 'kilometers' });
  const pNext = turf.along(coastLine, Math.min(totalKm, d + delta), { units: 'kilometers' });
  const pCenter = turf.along(coastLine, d, { units: 'kilometers' });

  const tangent = turf.bearing(pPrev, pNext);
  const candidateA = (tangent + 90 + 360) % 360;
  const candidateB = (tangent + 270 + 360) % 360;

  for (const probeKm of [0.8, 2.0, 4.0]) {
    const ptA = turf.destination(pCenter, probeKm, candidateA, { units: 'kilometers' });
    const ptB = turf.destination(pCenter, probeKm, candidateB, { units: 'kilometers' });
    const aInWater = isPointInWater(
      ptA.geometry.coordinates[1],
      ptA.geometry.coordinates[0],
      landData,
    );
    const bInWater = isPointInWater(
      ptB.geometry.coordinates[1],
      ptB.geometry.coordinates[0],
      landData,
    );

    if (aInWater && !bInWater) {
      return {
        lat: pCenter.geometry.coordinates[1],
        lng: pCenter.geometry.coordinates[0],
        bearingDeg: Math.round(candidateA) % 360,
      };
    }
    if (bInWater && !aInWater) {
      return {
        lat: pCenter.geometry.coordinates[1],
        lng: pCenter.geometry.coordinates[0],
        bearingDeg: Math.round(candidateB) % 360,
      };
    }
  }

  // Fallback if both sides are water (e.g., narrow peninsula tip) or land
  return {
    lat: pCenter.geometry.coordinates[1],
    lng: pCenter.geometry.coordinates[0],
    bearingDeg: Math.round(candidateA) % 360,
  };
}

/**
 * Extracts coastline LineString segments from the Egypt land mask that fall inside
 * Egypt's coastal corridors (excluding non-Egyptian Mediterranean/Red Sea shores).
 */
export function extractEgyptCoastSegments(landData) {
  const segments = [];
  for (const polyCoords of landData.raw.coordinates) {
    const outerRing = polyCoords[0];
    if (!outerRing || outerRing.length < 4) continue;

    // Split the ring into contiguous runs that lie within Egypt's coastal bounding boxes:
    // 1. Mediterranean: lat 30.7..32.0, lng 25.05..34.25
    // 2. Gulf of Suez + Red Sea + Sinai/Gulf of Aqaba: lat 22.0..30.1, lng 32.25..36.95
    let current = [];
    for (const [lng, lat] of outerRing) {
      const inMed = lat >= 30.75 && lat <= 32.0 && lng >= 25.05 && lng <= 34.25;
      const inRed =
        lat >= 22.0 &&
        lat <= 30.05 &&
        lng >= 32.25 &&
        lng <= 36.9 &&
        // Exclude Saudi/Jordanian eastern shore of Gulf of Aqaba & Red Sea
        !(lng > 34.96 && lat > 27.5) &&
        !(lng > 35.1 && lat > 25.0 && lat <= 27.5) &&
        !(lng > 36.9);

      if (inMed || inRed) {
        current.push([lng, lat]);
      } else if (current.length >= 2) {
        segments.push(turf.lineString(current));
        current = [];
      } else {
        current = [];
      }
    }
    if (current.length >= 2) {
      segments.push(turf.lineString(current));
    }
  }
  return segments;
}
