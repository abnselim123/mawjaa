import type * as L from 'leaflet';
import { Delaunay } from 'd3-delaunay';
import polygonClipping, { Geom, MultiPolygon, Pair, Ring } from 'polygon-clipping';
import type { SeaGridPoint } from '../../core/services/beach.service';

export type RiskTier = 'low' | 'moderate' | 'elevated' | 'high' | 'critical' | 'unknown';

export interface RiskTierStyle {
  tier: RiskTier;
  color: string;
  fillColor: string;
  labelKey: string;
  rangeLabel: string;
}

/**
 * Default viewport bounds covering Egypt, the Mediterranean coastline,
 * the Suez/Aqaba gulfs, and the Red Sea coastline.
 */
export const EGYPT_DEFAULT_BOUNDS: L.LatLngBoundsExpression = [
  [21.8, 24.7],
  [32.1, 36.9],
];

/**
 * Maximum navigable map bounds so users cannot pan into unrelated countries or continents.
 */
export const EGYPT_MAX_BOUNDS: L.LatLngBoundsExpression = [
  [20.5, 23.5],
  [33.2, 38.2],
];

export const EGYPT_CENTER: [number, number] = [27.2, 31.2];
export const EGYPT_MIN_ZOOM = 5;
export const EGYPT_MAX_ZOOM = 18;

export const RISK_TIER_STYLES: Record<RiskTier, RiskTierStyle> = {
  low: {
    tier: 'low',
    color: '#10b981',
    fillColor: '#10b981',
    labelKey: 'map.riskLow',
    rangeLabel: '0–20%',
  },
  moderate: {
    tier: 'moderate',
    color: '#eab308',
    fillColor: '#facc15',
    labelKey: 'map.riskModerate',
    rangeLabel: '21–40%',
  },
  elevated: {
    tier: 'elevated',
    color: '#f97316',
    fillColor: '#fb923c',
    labelKey: 'map.riskElevated',
    rangeLabel: '41–60%',
  },
  high: {
    tier: 'high',
    color: '#e63900',
    fillColor: '#ff4d1a',
    labelKey: 'map.riskHigh',
    rangeLabel: '61–80%',
  },
  critical: {
    tier: 'critical',
    color: '#dc2626',
    fillColor: '#ef4444',
    labelKey: 'map.riskCritical',
    rangeLabel: '81–100%',
  },
  unknown: {
    tier: 'unknown',
    color: '#64748b',
    fillColor: '#94a3b8',
    labelKey: 'home.levelUnknown',
    rangeLabel: '—',
  },
};

export const LEGEND_RISK_TIERS: RiskTierStyle[] = [
  RISK_TIER_STYLES.low,
  RISK_TIER_STYLES.moderate,
  RISK_TIER_STYLES.elevated,
  RISK_TIER_STYLES.high,
  RISK_TIER_STYLES.critical,
];

/**
 * Maps a numeric risk score (0–100) to the 5-tier maritime risk scale,
 * falling back to the backend's categorical level when score is unavailable.
 */
export function getRiskTier(score: number | null | undefined, fallbackLevel?: string): RiskTier {
  if (score !== null && score !== undefined && Number.isFinite(score)) {
    if (score <= 20) return 'low';
    if (score <= 40) return 'moderate';
    if (score <= 60) return 'elevated';
    if (score <= 80) return 'high';
    return 'critical';
  }

  switch (fallbackLevel) {
    case 'green':
      return 'low';
    case 'yellow':
      return 'moderate';
    case 'orange':
      return 'elevated';
    case 'red':
      return 'critical';
    default:
      return 'unknown';
  }
}

export function getRiskTierStyle(score: number | null | undefined, fallbackLevel?: string): RiskTierStyle {
  return RISK_TIER_STYLES[getRiskTier(score, fallbackLevel)];
}

export interface SeaRiskCell {
  point: SeaGridPoint;
  style: RiskTierStyle;
  /** Leaflet-ready MultiPolygon rings: [polygon][ring][lat, lng] */
  polygons: L.LatLngExpression[][][];
}

export interface CoastalSectorZone {
  id: string;
  sea: string;
  /** Unified outer perimeter clipped strictly to sea: [polygon][ring][lat, lng] */
  perimeterPolygons: L.LatLngExpression[][][];
  perimeterStyle: RiskTierStyle;
  cells: SeaRiskCell[];
}

const EARTH_RADIUS_M = 6371000;
const DEG_TO_RAD = Math.PI / 180;
const CLUSTER_THRESHOLD_M = 80_000;

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLat = (lat2 - lat1) * DEG_TO_RAD;
  const dLng = (lng2 - lng1) * DEG_TO_RAD;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * DEG_TO_RAD) * Math.cos(lat2 * DEG_TO_RAD) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** Creates a closed [lng, lat] geodesic circle ring around a sea point. */
function circleRingLngLat(lat: number, lng: number, radiusM: number, segments = 24): Ring {
  const ring: Pair[] = [];
  const cosLat = Math.cos(lat * DEG_TO_RAD);
  for (let i = 0; i < segments; i++) {
    const theta = (2 * Math.PI * i) / segments;
    const dLat = (radiusM * Math.cos(theta)) / 111320;
    const dLng = (radiusM * Math.sin(theta)) / (111320 * cosLat);
    ring.push([lng + dLng, lat + dLat]);
  }
  ring.push(ring[0]);
  return ring;
}

function multiPolyToLeaflet(multiPoly: MultiPolygon): L.LatLngExpression[][][] {
  return multiPoly.map((poly) =>
    poly.map((ring) => ring.map(([lng, lat]) => [lat, lng] as L.LatLngExpression))
  );
}

/** Clusters neighboring offshore points within each Egyptian sea basin. */
function clusterCoastalSectors(points: SeaGridPoint[]): SeaGridPoint[][] {
  const bySea = new Map<string, SeaGridPoint[]>();
  for (const pt of points) {
    const list = bySea.get(pt.sea) ?? [];
    list.push(pt);
    bySea.set(pt.sea, list);
  }

  const clusters: SeaGridPoint[][] = [];
  for (const seaPoints of bySea.values()) {
    const visited = new Set<number>();
    for (let i = 0; i < seaPoints.length; i++) {
      if (visited.has(i)) continue;
      visited.add(i);
      const queue = [i];
      const cluster: SeaGridPoint[] = [];

      while (queue.length > 0) {
        const idx = queue.shift()!;
        const current = seaPoints[idx];
        cluster.push(current);

        for (let j = 0; j < seaPoints.length; j++) {
          if (visited.has(j)) continue;
          const dist = haversineMeters(
            current.gridLocation.lat,
            current.gridLocation.lng,
            seaPoints[j].gridLocation.lat,
            seaPoints[j].gridLocation.lng
          );
          if (dist <= CLUSTER_THRESHOLD_M) {
            visited.add(j);
            queue.push(j);
          }
        }
      }
      clusters.push(cluster);
    }
  }
  return clusters;
}

/**
 * Builds sea-only coastal sector perimeters and internal Voronoi risk cells
 * from Open-Meteo offshore sample points, clipped strictly against the
 * Natural Earth 10m Egypt land mask.
 */
export function buildSeaRiskZones(
  points: SeaGridPoint[],
  landMask: MultiPolygon
): CoastalSectorZone[] {
  if (points.length === 0 || landMask.length === 0) return [];

  const clusters = clusterCoastalSectors(points);
  const zones: CoastalSectorZone[] = [];

  for (let cIdx = 0; cIdx < clusters.length; cIdx++) {
    const cluster = clusters[cIdx];
    const sea = cluster[0].sea;
    const isNarrowGulf = sea === 'gulf_suez' || sea === 'gulf_aqaba';
    const radiusM = isNarrowGulf ? 16_000 : 25_000;

    // 1. Union smooth circular buffers around the sector's offshore points
    const buffers: Geom[] = cluster.map((pt) => [
      circleRingLngLat(pt.gridLocation.lat, pt.gridLocation.lng, radiusM),
    ]);
    const sectorEnvelope =
      buffers.length === 1
        ? (buffers[0] as unknown as MultiPolygon)
        : polygonClipping.union(buffers[0], ...buffers.slice(1));

    // 2. Clip strictly to the sea by subtracting the real Egypt land mask
    const seaSector = polygonClipping.difference(sectorEnvelope, landMask);
    if (seaSector.length === 0) continue;

    // Determine bounding box of the sea sector for Voronoi clipping
    let minLng = Infinity;
    let minLat = Infinity;
    let maxLng = -Infinity;
    let maxLat = -Infinity;
    for (const poly of seaSector) {
      for (const ring of poly) {
        for (const [lng, lat] of ring) {
          if (lng < minLng) minLng = lng;
          if (lat < minLat) minLat = lat;
          if (lng > maxLng) maxLng = lng;
          if (lat > maxLat) maxLat = lat;
        }
      }
    }

    // 3. Partition the sea sector into individual Voronoi risk cells
    const cells: SeaRiskCell[] = [];
    if (cluster.length === 1) {
      const pt = cluster[0];
      cells.push({
        point: pt,
        style: getRiskTierStyle(pt.score, pt.level),
        polygons: multiPolyToLeaflet(seaSector),
      });
    } else {
      const delaunay = Delaunay.from(
        cluster,
        (pt) => pt.gridLocation.lng,
        (pt) => pt.gridLocation.lat
      );
      const voronoi = delaunay.voronoi([minLng - 0.1, minLat - 0.1, maxLng + 0.1, maxLat + 0.1]);

      for (let i = 0; i < cluster.length; i++) {
        const pt = cluster[i];
        const cellCoords = voronoi.cellPolygon(i);
        if (!cellCoords || cellCoords.length < 3) continue;

        const cellRing: Ring = cellCoords.map(([lng, lat]) => [lng, lat]);
        const clippedCell = polygonClipping.intersection([cellRing], seaSector);
        if (clippedCell.length === 0) continue;

        cells.push({
          point: pt,
          style: getRiskTierStyle(pt.score, pt.level),
          polygons: multiPolyToLeaflet(clippedCell),
        });
      }
    }

    if (cells.length === 0) continue;

    // Use the highest risk score in the sector to tint the unified outer perimeter
    let maxScorePoint = cluster[0];
    for (const pt of cluster) {
      if ((pt.score ?? -1) > (maxScorePoint.score ?? -1)) {
        maxScorePoint = pt;
      }
    }

    zones.push({
      id: `${sea}-sector-${cIdx}`,
      sea,
      perimeterPolygons: multiPolyToLeaflet(seaSector),
      perimeterStyle: getRiskTierStyle(maxScorePoint.score, maxScorePoint.level),
      cells,
    });
  }

  return zones;
}
