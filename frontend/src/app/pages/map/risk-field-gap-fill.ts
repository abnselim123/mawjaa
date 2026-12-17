import * as turf from '@turf/turf';
import type { Feature, FeatureCollection, MultiPolygon, Polygon, Position } from 'geojson';

export type RiskLevel = 'green' | 'yellow' | 'orange' | 'red' | 'unknown';

export interface RiskFeatureProperties {
  layer: 'shore_strip' | 'sea_halo' | 'sea_field' | string;
  level: RiskLevel;
  score: number | null;
  estimated?: boolean;
  filled?: boolean;
  distance_from_coast?: number;
  fade_distance_km?: number;
  fill_opacity?: number;
  nearest_beach_slug?: string | null;
  beach_name_ar?: string | null;
  beach_name_en?: string | null;
  wave_height_m?: number | null;
  wind_speed_kmh?: number | null;
  wind_gust_kmh?: number | null;
  wind_dir_deg?: number | null;
  current_speed_ms?: number | null;
  reasons_ar?: string[];
  reasons_en?: string[];
  [key: string]: unknown;
}

export type RiskFeature = Feature<Polygon | MultiPolygon, RiskFeatureProperties>;

export interface BeachFacingHint {
  slug: string;
  lat: number;
  lng: number;
  facingDirectionDeg: number | null;
}

export interface GapFillConfig {
  closingDistanceKm: number;
  seawardExtendKm: number;
  maxExtendCapKm: number;
  stripBridgeMaxGapKm: number;
  simplifyToleranceDeg: number;
}

export const DEFAULT_GAP_FILL_CONFIG: GapFillConfig = {
  closingDistanceKm: 1.5,
  seawardExtendKm: 3.0,
  maxExtendCapKm: 5.0,
  stripBridgeMaxGapKm: 5.0,
  simplifyToleranceDeg: 0.001,
};

/** Default lagoon exclusion boxes matching backend sea-grid-config.json */
export const DEFAULT_EXCLUDED_LAGOON_BBOXES: Array<[number, number, number, number]> = [
  [32.65, 31.02, 33.48, 31.23], // Bardawil
  [31.72, 31.04, 32.32, 31.54], // Manzala
  [30.52, 31.36, 31.14, 31.59], // Burullus
  [29.75, 31.08, 29.98, 31.21], // Mariout
];

export const LEVEL_RANK: Record<string, number> = {
  unknown: -1,
  green: 0,
  yellow: 1,
  orange: 2,
  red: 3,
};

export function higherLevelFeature(
  targetCoord: Position,
  knownFeatures: RiskFeature[],
  k = 3,
): RiskFeature | null {
  const valid = knownFeatures.filter((f) => f.properties?.level && f.properties.level !== 'unknown');
  if (valid.length === 0) return null;

  const targetPt = turf.point(targetCoord);
  const withDist = valid.map((f) => {
    const center = turf.centroid(f);
    const distKm = turf.distance(targetPt, center, { units: 'kilometers' });
    return { f, distKm };
  });
  withDist.sort((a, b) => a.distKm - b.distKm);

  const nearest = withDist.slice(0, Math.max(2, Math.min(k, withDist.length)));
  let best = nearest[0].f;
  for (const item of nearest) {
    const r = LEVEL_RANK[item.f.properties.level] ?? -1;
    const br = LEVEL_RANK[best.properties.level] ?? -1;
    if (r > br || (r === br && (item.f.properties.score ?? 0) > (best.properties.score ?? 0))) {
      best = item.f;
    }
  }
  return best;
}

function toPolygons(feature: Feature<Polygon | MultiPolygon>): Feature<Polygon>[] {
  if (!feature?.geometry) return [];
  if (feature.geometry.type === 'Polygon') return [feature as Feature<Polygon>];
  if (feature.geometry.type === 'MultiPolygon') {
    return feature.geometry.coordinates.map((c) => turf.polygon(c, feature.properties));
  }
  return [];
}

function subtractExcluded(
  poly: Feature<Polygon | MultiPolygon>,
  excludedPolys: Feature<Polygon | MultiPolygon>[],
): Feature<Polygon | MultiPolygon> | null {
  let current: Feature<Polygon | MultiPolygon> | null = poly;
  for (const ex of excludedPolys) {
    if (!current) return null;
    try {
      if (!turf.booleanIntersects(current, ex)) continue;
      const diff = turf.difference(turf.featureCollection([current, ex]));
      if (!diff || !diff.geometry) return null;
      if (diff.geometry.type === 'Polygon' && diff.geometry.coordinates.length === 0) return null;
      if (diff.geometry.type === 'MultiPolygon' && diff.geometry.coordinates.length === 0) return null;
      current = diff as Feature<Polygon | MultiPolygon>;
    } catch {
      // keep current if difference fails on degenerate ring
    }
  }
  return current;
}

function simplifyFeature(f: RiskFeature, tolerance: number): RiskFeature {
  if (!tolerance || tolerance <= 0) return f;
  try {
    const s = turf.simplify(f, { tolerance, mutate: false });
    if (s?.geometry?.coordinates?.length) return s as RiskFeature;
  } catch {
    // ignore
  }
  return f;
}

/**
 * 1a. Morphological closing (buffer out then in) on sea_halo / sea_field
 * to close gaps and holes without spilling onto excluded lagoons or land.
 */
export function closeLayerHoles(
  layerFeatures: RiskFeature[],
  allKnownFeatures: RiskFeature[],
  closingDistanceKm: number,
  excludedPolys: Feature<Polygon | MultiPolygon>[],
): RiskFeature[] {
  if (layerFeatures.length === 0 || closingDistanceKm <= 0) return [];
  const added: RiskFeature[] = [];

  try {
    const bufferedOut = layerFeatures
      .map((f) => turf.buffer(f, closingDistanceKm, { units: 'kilometers' }))
      .filter((f): f is Feature<Polygon | MultiPolygon> => Boolean(f?.geometry));
    if (bufferedOut.length === 0) return [];

    const merged =
      bufferedOut.length === 1
        ? bufferedOut[0]
        : (turf.union(turf.featureCollection(bufferedOut)) as Feature<Polygon | MultiPolygon> | null);
    if (!merged) return [];

    const closed = turf.buffer(merged, -closingDistanceKm, { units: 'kilometers' });
    if (!closed || !closed.geometry) return [];

    const onlyNew = subtractExcluded(closed, [...layerFeatures, ...excludedPolys]);
    if (!onlyNew) return [];

    for (const part of toPolygons(onlyNew)) {
      if (turf.area(part) < 10_000) continue; // ignore < 0.01 km^2 slivers
      const center = turf.pointOnFeature(part).geometry.coordinates;
      const donor = higherLevelFeature(center, allKnownFeatures, 3) ?? layerFeatures[0];
      added.push({
        type: 'Feature',
        properties: {
          ...donor.properties,
          filled: true,
        },
        geometry: part.geometry,
      });
    }
  } catch {
    // return whatever was safely constructed
  }
  return added;
}

/**
 * 1b. Extend coverage seaward from shore_strip by seawardExtendKm (capped at maxExtendCapKm),
 * strictly on the seaward side using beach facingDirectionDeg or outward normal, never landward.
 */
export function extendSeawardFromStrip(
  strips: RiskFeature[],
  allKnownFeatures: RiskFeature[],
  beaches: BeachFacingHint[],
  seawardExtendKm: number,
  maxExtendCapKm: number,
  excludedPolys: Feature<Polygon | MultiPolygon>[],
): RiskFeature[] {
  const extendKm = Math.min(Math.max(0, seawardExtendKm), Math.max(0, maxExtendCapKm));
  if (strips.length === 0 || extendKm <= 0) return [];

  const beachBySlug = new Map(beaches.map((b) => [b.slug, b]));
  const extended: RiskFeature[] = [];

  for (const strip of strips) {
    const slug = strip.properties?.nearest_beach_slug;
    const beach = slug ? beachBySlug.get(slug) : undefined;
    const bearing = beach?.facingDirectionDeg;
    if (bearing === null || bearing === undefined || !Number.isFinite(bearing)) continue;

    try {
      const shifted = turf.transformTranslate(strip, extendKm, bearing, { units: 'kilometers' });
      const hull = turf.union(turf.featureCollection([strip, shifted])) as
        | Feature<Polygon | MultiPolygon>
        | null;
      if (!hull) continue;

      const seawardOnly = subtractExcluded(hull, [strip, ...excludedPolys]);
      if (!seawardOnly) continue;

      for (const part of toPolygons(seawardOnly)) {
        if (turf.area(part) < 10_000) continue;
        const center = turf.pointOnFeature(part).geometry.coordinates;
        const donor = higherLevelFeature(center, [strip, ...allKnownFeatures], 3) ?? strip;
        extended.push({
          type: 'Feature',
          properties: {
            ...donor.properties,
            layer: 'sea_halo',
            distance_from_coast: Number((extendKm / 2).toFixed(2)),
            filled: true,
          },
          geometry: part.geometry,
        });
      }
    } catch {
      // skip degenerate strip geometry
    }
  }
  return extended;
}

/**
 * 1c. Bridge gaps in shore_strip shorter than stripBridgeMaxGapKm
 * by joining nearest endpoints and taking the HIGHER level of the two ends.
 */
export function bridgeShoreStripGaps(
  strips: RiskFeature[],
  stripBridgeMaxGapKm: number,
  excludedPolys: Feature<Polygon | MultiPolygon>[],
): RiskFeature[] {
  if (strips.length < 2 || stripBridgeMaxGapKm <= 0) return [];
  const bridges: RiskFeature[] = [];

  const endpoints: Array<{ coord: Position; stripIdx: number }> = [];
  strips.forEach((s, idx) => {
    const coords = turf.coordAll(s);
    if (coords.length >= 2) {
      endpoints.push({ coord: coords[0], stripIdx: idx });
      endpoints.push({ coord: coords[coords.length - 1], stripIdx: idx });
    }
  });

  const bridgedPairs = new Set<string>();
  for (let i = 0; i < endpoints.length; i += 1) {
    const a = endpoints[i];
    let bestJ = -1;
    let bestDistKm = Infinity;
    for (let j = i + 1; j < endpoints.length; j += 1) {
      const b = endpoints[j];
      if (a.stripIdx === b.stripIdx) continue;
      const d = turf.distance(turf.point(a.coord), turf.point(b.coord), { units: 'kilometers' });
      if (d > 0.05 && d <= stripBridgeMaxGapKm && d < bestDistKm) {
        bestDistKm = d;
        bestJ = j;
      }
    }
    if (bestJ < 0) continue;
    const b = endpoints[bestJ];
    const pairKey = [Math.min(a.stripIdx, b.stripIdx), Math.max(a.stripIdx, b.stripIdx)].join(':');
    if (bridgedPairs.has(pairKey)) continue;
    bridgedPairs.add(pairKey);

    try {
      const line = turf.lineString([a.coord, b.coord]);
      const buf = turf.buffer(line, 150, { units: 'meters' });
      if (!buf) continue;
      const clean = subtractExcluded(buf, [...strips, ...excludedPolys]);
      if (!clean) continue;

      const sA = strips[a.stripIdx];
      const sB = strips[b.stripIdx];
      const higher =
        (LEVEL_RANK[sA.properties.level] ?? -1) >= (LEVEL_RANK[sB.properties.level] ?? -1) ? sA : sB;
      bridges.push({
        type: 'Feature',
        properties: {
          ...higher.properties,
          layer: 'shore_strip',
          filled: true,
        },
        geometry: clean.geometry,
      });
    } catch {
      // skip
    }
  }
  return bridges;
}

/**
 * Runs the full client-side gap-filling pipeline on a RiskField FeatureCollection's features.
 */
export function fillRiskFieldGaps(
  rawFeatures: RiskFeature[],
  beaches: BeachFacingHint[] = [],
  config: Partial<GapFillConfig> = {},
  extraExcludedPolys: Feature<Polygon | MultiPolygon>[] = [],
): RiskFeature[] {
  const cfg: GapFillConfig = { ...DEFAULT_GAP_FILL_CONFIG, ...config };
  const lagoonPolys = DEFAULT_EXCLUDED_LAGOON_BBOXES.map((b) => turf.bboxPolygon(b));
  const excludedPolys = [...lagoonPolys, ...extraExcludedPolys];

  const simplified = rawFeatures.map((f) => simplifyFeature(f, cfg.simplifyToleranceDeg));
  const strips = simplified.filter((f) => f.properties?.layer === 'shore_strip');
  const halos = simplified.filter((f) => f.properties?.layer === 'sea_halo');
  const fields = simplified.filter((f) => f.properties?.layer === 'sea_field');

  const closedHalos = closeLayerHoles(halos, [...halos, ...strips], cfg.closingDistanceKm, excludedPolys);
  const closedFields = closeLayerHoles(fields, [...fields, ...halos], cfg.closingDistanceKm, excludedPolys);
  const bridgedStrips = bridgeShoreStripGaps(strips, cfg.stripBridgeMaxGapKm, excludedPolys);
  const seawardExtended = extendSeawardFromStrip(
    strips,
    [...halos, ...fields],
    beaches,
    cfg.seawardExtendKm,
    cfg.maxExtendCapKm,
    [...halos, ...fields, ...excludedPolys],
  );

  return [
    ...fields,
    ...closedFields,
    ...halos,
    ...closedHalos,
    ...seawardExtended,
    ...strips,
    ...bridgedStrips,
  ];
}
