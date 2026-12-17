import * as turf from '@turf/turf';
import { calculateRisk } from '../risk/riskEngine.js';
import {
  buildOpenSeaWaterMask,
  clipPolygonToOpenSea,
  isPointInWater,
} from '../../utils/geoMask.js';
import { haversineMeters } from '../../utils/haversine.js';

export const LEVEL_RANK = {
  unknown: -1,
  green: 0,
  yellow: 1,
  orange: 2,
  red: 3,
};

const LABEL_PRIORITY = {
  red: 100,
  orange: 80,
  yellow: 50,
  green: 20,
  unknown: 10,
};

export function higherLevel(a, b) {
  return (LEVEL_RANK[a] ?? -1) >= (LEVEL_RANK[b] ?? -1) ? a : b;
}

/**
 * Conservative IDW interpolation across valid neighboring sample points.
 * A Red or Orange neighbor within maxPreserveKm is never diluted by Green neighbors.
 */
export function conservativeIdw(neighbors, { maxPreserveKm = 14 } = {}) {
  const valid = neighbors.filter((n) => n.level !== 'unknown' && Number.isFinite(n.score));
  if (valid.length === 0) {
    return { level: 'unknown', score: null, dominant: null, estimated: true };
  }

  let weightSum = 0;
  let weightedScore = 0;
  let dominant = valid[0];
  let bestLevelRank = -1;
  let maxScore = -1;
  let anyEstimated = false;

  for (const n of valid) {
    if (n.estimated) anyEstimated = true;
    const w = 1 / Math.max(0.25, n.distKm ** 2);
    weightSum += w;
    weightedScore += w * n.score;

    if (n.distKm <= maxPreserveKm) {
      const rank = LEVEL_RANK[n.level] ?? -1;
      if (rank > bestLevelRank || (rank === bestLevelRank && n.score > maxScore)) {
        bestLevelRank = rank;
        maxScore = n.score;
        dominant = n;
      }
    }
  }

  const idwScore = Math.round(weightedScore / weightSum);
  if (bestLevelRank >= LEVEL_RANK.orange) {
    return {
      level: dominant.level,
      score: Math.max(idwScore, dominant.score),
      dominant,
      estimated: anyEstimated || Boolean(dominant.estimated),
    };
  }

  const derivedLevel =
    idwScore >= 75 ? 'red' : idwScore >= 55 ? 'orange' : idwScore >= 30 ? 'yellow' : 'green';
  return {
    level: higherLevel(derivedLevel, dominant.level),
    score: idwScore,
    dominant,
    estimated: anyEstimated || Boolean(dominant.estimated),
  };
}

function findNearestFetchCells(lat, lng, fetchPoints, limit = 3) {
  const list = [];
  for (const fp of fetchPoints) {
    const dKm =
      haversineMeters({ latitude: lat, longitude: lng }, { latitude: fp.lat, longitude: fp.lng }) /
      1000;
    list.push({ fetchPointId: fp.id, distKm: Number(dKm.toFixed(2)) });
  }
  list.sort((a, b) => a.distKm - b.distKm);
  return list.slice(0, limit);
}

function findNearestSampleNeighbors(lat, lng, samplePoints, maxKm = 30, limit = 6) {
  const neighbors = [];
  const degPad = maxKm / 111 + 0.05;
  for (const sp of samplePoints) {
    if (Math.abs(sp.lat - lat) > degPad || Math.abs(sp.lng - lng) > degPad) continue;
    const dKm =
      haversineMeters({ latitude: lat, longitude: lng }, { latitude: sp.lat, longitude: sp.lng }) /
      1000;
    if (dKm <= maxKm) {
      neighbors.push({ sample: sp, distKm: dKm });
    }
  }
  neighbors.sort((x, y) => x.distKm - y.distKm);
  return neighbors.slice(0, limit);
}

function findNearestBeachSlug(lat, lng, coastalPoints) {
  let bestSlug = null;
  let bestDist = Infinity;
  for (const cp of coastalPoints) {
    if (!cp.nearest_beach_slug) continue;
    if (Math.abs(cp.lat - lat) > 0.35 || Math.abs(cp.lng - lng) > 0.35) continue;
    const d = (cp.lat - lat) ** 2 + (cp.lng - lng) ** 2;
    if (d < bestDist) {
      bestDist = d;
      bestSlug = cp.nearest_beach_slug;
    }
  }
  return bestSlug;
}

/**
 * Precomputes the open-sea water mask, metre-buffered OSM shore_strip (0..300 m) & sea_halo (300 m..2 km)
 * coastal chunks, and the regular surface grid for sea_field.
 */
const evalIndexCache = new Map();

export function buildEvaluationIndex(
  grid,
  landData,
  config,
  { openSeaMask: providedOpenSea = null, coastLines: providedCoastLines = null } = {},
) {
  const cacheKey = grid?.generatedAt ?? 'default';
  if (evalIndexCache.has(cacheKey)) return evalIndexCache.get(cacheKey);
  const stepDeg = config.surfaceGrid?.offshoreStepDeg ?? 0.12;
  const maxOffshoreKm = config.maxOffshoreDistanceKm ?? 25;
  const shoreStripWidthM = config.shoreStripWidthM ?? 300;
  const seaHaloWidthM = config.seaHaloWidthM ?? 2000;
  const openSeaMask =
    providedOpenSea ??
    buildOpenSeaWaterMask(landData, {
      inwardBufferKm: config.inwardLandBufferKm ?? 0.01,
      minOpenSeaAreaKm2: config.minOpenSeaAreaKm2 ?? 5000,
    });

  const coastChunks = [];
  const lines = providedCoastLines ?? [];
  for (let lIdx = 0; lIdx < lines.length; lIdx += 1) {
    const line = lines[lIdx].line ?? lines[lIdx];
    const chunks = turf.lineChunk(line, 25, { units: 'kilometers' });
    let runningKm = 0;
    for (let cIdx = 0; cIdx < chunks.features.length; cIdx += 1) {
      const rawChunk = chunks.features[cIdx];
      const chunkLenKm = turf.length(rawChunk, { units: 'kilometers' });
      const chunk = turf.simplify(rawChunk, { tolerance: 0.0002, mutate: false }) || rawChunk;
      const stripBuf = turf.buffer(chunk, shoreStripWidthM, { units: 'meters' });
      const stripGeom = clipPolygonToOpenSea(stripBuf, openSeaMask);
      if (!stripGeom) {
        runningKm += chunkLenKm;
        continue;
      }

      const haloBuf = turf.buffer(chunk, seaHaloWidthM, { units: 'meters' });
      const haloGeom = clipPolygonToOpenSea(haloBuf, openSeaMask);

      const fieldBuf = turf.buffer(chunk, 5000, { units: 'meters' });
      const fieldGeom = clipPolygonToOpenSea(fieldBuf, openSeaMask);

      let labelCoord;
      try {
        labelCoord = turf.pointOnFeature(stripGeom).geometry.coordinates;
      } catch {
        const coords = chunk.geometry.coordinates;
        labelCoord = coords[Math.floor(coords.length / 2)];
      }

      const nearestModelCells = findNearestFetchCells(
        labelCoord[1],
        labelCoord[0],
        grid.fetchPoints,
        3,
      );
      const nearestBeachSlug = findNearestBeachSlug(
        labelCoord[1],
        labelCoord[0],
        grid.coastalPoints ?? [],
      );

      coastChunks.push({
        lineIndex: lIdx,
        distanceKm: Number(runningKm.toFixed(2)),
        stripGeom,
        haloGeom,
        fieldGeom,
        labelCoord,
        nearestModelCells,
        nearestBeachSlug,
      });
      runningKm += chunkLenKm;
    }
  }

  const pointGrid = turf.pointGrid([25, 22, 37, 32], stepDeg, { units: 'degrees' });
  const maxDeg = maxOffshoreKm / 111 + 0.15;
  const pointMeta = new Array(pointGrid.features.length).fill(null);

  for (let i = 0; i < pointGrid.features.length; i += 1) {
    const pt = pointGrid.features[i];
    const [lng, lat] = pt.geometry.coordinates;
    pt.properties = { score: -1 };

    let nearAnyCoast = false;
    for (const cp of grid.coastalPoints) {
      if (Math.abs(cp.lat - lat) <= maxDeg && Math.abs(cp.lng - lng) <= maxDeg) {
        nearAnyCoast = true;
        break;
      }
    }
    if (!nearAnyCoast) continue;

    let minCoastKm = Infinity;
    for (const cp of grid.coastalPoints) {
      if (Math.abs(cp.lat - lat) > maxDeg || Math.abs(cp.lng - lng) > maxDeg) continue;
      const dKm =
        haversineMeters({ latitude: lat, longitude: lng }, { latitude: cp.lat, longitude: cp.lng }) /
        1000;
      if (dKm < minCoastKm) minCoastKm = dKm;
    }
    if (minCoastKm > maxOffshoreKm + 5) continue;

    const neighbors = findNearestSampleNeighbors(lat, lng, grid.samplePoints, 30, 6);
    if (neighbors.length === 0) continue;

    const inOpenSea = openSeaMask.feature
      ? turf.booleanPointInPolygon(pt, openSeaMask.feature)
      : isPointInWater(lat, lng, landData);

    pointMeta[i] = {
      lat,
      lng,
      minCoastKm: Number(minCoastKm.toFixed(1)),
      inOpenSea,
      neighbors,
    };
  }

  const seaFieldParts = (openSeaMask.parts ?? []).map((p) => {
    const poly = turf.simplify(p.poly, { tolerance: 0.004, mutate: false }) || p.poly;
    return { poly, bbox: turf.bbox(poly) };
  });
  const seaFieldMask = {
    feature:
      seaFieldParts.length === 1
        ? seaFieldParts[0].poly
        : turf.multiPolygon(seaFieldParts.map((p) => p.poly.geometry.coordinates)),
    parts: seaFieldParts,
  };

  const result = {
    openSeaMask,
    seaFieldMask,
    coastChunks,
    pointGrid,
    pointMeta,
    stepDeg,
    shoreStripWidthM,
    seaHaloWidthM,
  };
  evalIndexCache.set(cacheKey, result);
  return result;
}

function toMultiPolygonCoords(feature) {
  if (!feature || !feature.geometry) return [];
  if (feature.geometry.type === 'Polygon') return [feature.geometry.coordinates];
  if (feature.geometry.type === 'MultiPolygon') return feature.geometry.coordinates;
  return [];
}

function combineIntoMultiPolygon(features) {
  const coords = [];
  for (const f of features) {
    coords.push(...toMultiPolygonCoords(f));
  }
  if (coords.length === 0) return null;
  return coords.length === 1 ? turf.polygon(coords[0]) : turf.multiPolygon(coords);
}

function simplifySafely(feature, tolerance, level) {
  if (!tolerance || tolerance <= 0) return feature;
  try {
    const simplified = turf.simplify(feature, { tolerance, mutate: false });
    if (simplified && simplified.geometry && simplified.geometry.coordinates.length > 0) {
      return simplified;
    }
  } catch {
    // Fall through
  }
  if (level === 'red' || level === 'orange') return feature;
  return feature;
}

function buildLabelPayload(sample, beachNameMap, fallbackSlug = null) {
  const slug = sample?.nearest_beach_slug ?? fallbackSlug ?? null;
  const names = slug ? beachNameMap.get(slug) : null;
  return {
    nearest_beach_slug: slug,
    beach_name_ar: names?.ar ?? null,
    beach_name_en: names?.en ?? null,
    wave_height_m: sample?.wave_height_m ?? null,
    wave_period_s: sample?.wave_period_s ?? null,
    wave_dir_deg: sample?.wave_dir_deg ?? null,
    swell_wave_height_m: sample?.swell_wave_height_m ?? null,
    swell_wave_period_s: sample?.swell_wave_period_s ?? null,
    wind_speed_kmh: sample?.wind_speed_kmh ?? null,
    wind_gust_kmh: sample?.wind_gust_kmh ?? null,
    wind_dir_deg: sample?.wind_dir_deg ?? null,
    current_speed_ms: sample?.current_speed_ms ?? null,
    current_dir_deg: sample?.current_dir_deg ?? null,
    sea_surface_temp_c: sample?.sea_surface_temp_c ?? null,
    sea_level_height_msl: sample?.sea_level_height_msl ?? null,
    reasons_ar: (sample?.reasons_ar ?? []).slice(0, 2),
    reasons_en: (sample?.reasons_en ?? []).slice(0, 2),
  };
}

function opacityForDistance(distanceKm, offshoreFade) {
  const steps = offshoreFade?.opacitySteps ?? [];
  for (const step of steps) {
    if (distanceKm <= step.maxKm) return step.opacity;
  }
  return steps.length > 0 ? steps[steps.length - 1].opacity : 0.2;
}

/**
 * Builds ONE continuous risk surface per hour:
 * - shore_strip (0..300 m seaward of OSM shoreline)
 * - sea_halo (300 m..2 km with distance_from_coast fade)
 * - sea_field (faint regional tint)
 * - labels (in-water coastal label anchors with priority)
 * Never emits a no_data layer.
 */
export function buildHourRiskField({
  hour,
  grid,
  evalIndex,
  telemetryByFetchId,
  beachesWithRisk = [],
  riskConfig,
  simplifyTolerance = 0.002,
  maxGapFillDistanceKm = 150,
  shoreBlendKm = 2,
  seaFieldOpacity = 0.12,
  offshoreFade = {
    fadeDistanceKm: 25,
    opacitySteps: [
      { maxKm: 5, opacity: 0.45 },
      { maxKm: 15, opacity: 0.28 },
      { maxKm: 25, opacity: 0.14 },
    ],
  },
}) {
  const beachMap = new Map(beachesWithRisk.map((b) => [b.beach.slug, b]));
  const beachNameMap = new Map();
  for (const b of beachesWithRisk) {
    if (b.beach?.slug && b.beach?.name) {
      beachNameMap.set(b.beach.slug, { ar: b.beach.name.ar ?? null, en: b.beach.name.en ?? null });
    }
  }

  // 1. Score every unique fetchPoint once for this hour
  const scoredByFetchId = new Map();
  for (const fp of grid.fetchPoints) {
    const series = telemetryByFetchId[fp.id];
    const record = Array.isArray(series)
      ? series[Math.min(hour, Math.max(series.length - 1, 0))]
      : null;

    if (!record) {
      scoredByFetchId.set(fp.id, {
        level: 'unknown',
        score: null,
        reasons_ar: [],
        reasons_en: [],
        wave_height_m: null,
        wind_speed_kmh: null,
        wind_gust_kmh: null,
        wind_dir_deg: null,
        current_speed_ms: null,
        nearest_beach_slug: fp.nearest_beach_slug ?? null,
        data_time: null,
        estimated: true,
      });
      continue;
    }

    const risk = calculateRisk(
      {
        id: fp.id,
        slug: fp.id,
        facing_direction_deg: fp.facing_direction_deg,
        has_lifeguard: false,
      },
      record,
      record.time,
      riskConfig,
    );

    scoredByFetchId.set(fp.id, {
      level: risk.level,
      score: risk.level === 'unknown' ? null : risk.score,
      reasons_ar: risk.reasons_ar.slice(0, 2),
      reasons_en: risk.reasons_en.slice(0, 2),
      wave_height_m: record.waveHeight ?? null,
      wave_period_s: record.wavePeriod ?? null,
      wave_dir_deg: record.waveDir ?? null,
      swell_wave_height_m: record.swellHeight ?? null,
      swell_wave_period_s: record.swellPeriod ?? null,
      wind_speed_kmh: record.windSpeed ?? null,
      wind_gust_kmh: record.windGust ?? null,
      wind_dir_deg: record.windDir ?? null,
      current_speed_ms: record.currentVelocity ?? null,
      current_dir_deg: record.currentDir ?? null,
      sea_surface_temp_c: record.sst ?? null,
      sea_level_height_msl: record.seaLevelHeightMsl ?? null,
      nearest_beach_slug: fp.nearest_beach_slug ?? null,
      data_time: record.time ?? null,
      estimated: false,
    });
  }

  // 2. NO HOLES: fill missing cells from the HIGHER level of the nearest 3 valid points
  if (maxGapFillDistanceKm > 0) {
    const validPoints = [];
    for (const fp of grid.fetchPoints) {
      const s = scoredByFetchId.get(fp.id);
      if (s && s.level !== 'unknown') validPoints.push({ fp, s });
    }
    if (validPoints.length > 0) {
      for (const fp of grid.fetchPoints) {
        const cur = scoredByFetchId.get(fp.id);
        if (cur && cur.level !== 'unknown') continue;
        const nearest = [];
        for (const v of validPoints) {
          const dKm =
            haversineMeters(
              { latitude: fp.lat, longitude: fp.lng },
              { latitude: v.fp.lat, longitude: v.fp.lng },
            ) / 1000;
          if (dKm <= maxGapFillDistanceKm) nearest.push({ dKm, s: v.s });
        }
        if (nearest.length > 0) {
          nearest.sort((a, b) => a.dKm - b.dKm);
          const top3 = nearest.slice(0, 3);
          let best = top3[0].s;
          for (const item of top3) {
            const rank = LEVEL_RANK[item.s.level] ?? -1;
            const bestRank = LEVEL_RANK[best.level] ?? -1;
            if (rank > bestRank || (rank === bestRank && (item.s.score ?? 0) > (best.score ?? 0))) {
              best = item.s;
            }
          }
          scoredByFetchId.set(fp.id, {
            ...best,
            nearest_beach_slug: fp.nearest_beach_slug ?? best.nearest_beach_slug,
            estimated: true,
          });
        }
      }
    }
  }

  // Apply beach marker consistency to the surface points
  const resolvedByFetchId = new Map();
  const resolvePointRisk = (pt) => {
    const id = pt.fetchPointId ?? pt.id;
    if (resolvedByFetchId.has(id)) return resolvedByFetchId.get(id);

    const base = scoredByFetchId.get(id) ?? {
      level: 'unknown',
      score: null,
      reasons_ar: [],
      reasons_en: [],
      wave_height_m: null,
      wind_speed_kmh: null,
      wind_gust_kmh: null,
      wind_dir_deg: null,
      current_speed_ms: null,
      nearest_beach_slug: pt.nearest_beach_slug ?? null,
      data_time: null,
      estimated: true,
    };

    const beachItem = pt.nearest_beach_slug ? beachMap.get(pt.nearest_beach_slug) : null;
    if (
      beachItem &&
      beachItem.level !== 'unknown' &&
      (pt.nearest_beach_km === undefined || pt.nearest_beach_km <= 5) &&
      (LEVEL_RANK[beachItem.level] ?? -1) > (LEVEL_RANK[base.level] ?? -1)
    ) {
      const resolved = {
        ...base,
        level: beachItem.level,
        score: Math.max(base.score ?? 0, beachItem.score ?? 0),
        reasons_ar: beachItem.reasons_ar?.slice(0, 2) ?? base.reasons_ar,
        reasons_en: beachItem.reasons_en?.slice(0, 2) ?? base.reasons_en,
        nearest_beach_slug: pt.nearest_beach_slug,
        data_time: beachItem.forecastTime ?? base.data_time,
      };
      resolvedByFetchId.set(id, resolved);
      return resolved;
    }

    resolvedByFetchId.set(id, base);
    return base;
  };

  const features = [];

  // 3a. Group coastChunks into sea_field (2..5 km smooth coastal corridor)
  const fieldGroups = new Map();
  // 3b. Evaluate OSM coastChunks: each chunk takes the HIGHER level of the nearest 2-3 model cells
  const evaluatedChunks = [];
  for (const chunk of evalIndex.coastChunks) {
    let best = null;
    let minCellDistKm = Infinity;
    let anyEstimated = false;

    for (const cell of chunk.nearestModelCells) {
      if (cell.distKm < minCellDistKm) minCellDistKm = cell.distKm;
      const r = resolvePointRisk({
        fetchPointId: cell.fetchPointId,
        nearest_beach_slug: chunk.nearestBeachSlug,
      });
      if (r.estimated) anyEstimated = true;
      if (!best) {
        best = r;
      } else {
        const rank = LEVEL_RANK[r.level] ?? -1;
        const bestRank = LEVEL_RANK[best.level] ?? -1;
        if (rank > bestRank || (rank === bestRank && (r.score ?? 0) > (best.score ?? 0))) {
          best = r;
        }
      }
    }

    const level = best?.level ?? 'unknown';
    const score = best?.score ?? null;
    evaluatedChunks.push({
      chunk,
      level,
      score,
      blendScore: score,
      blended: false,
      estimated: anyEstimated || Boolean(best?.estimated),
      cellDistanceKm: Number.isFinite(minCellDistKm) ? minCellDistKm : null,
      sample: best,
      beachSlug: chunk.nearestBeachSlug,
    });
  }

  // Smooth transitions across ~shoreBlendKm without ever lowering a segment's level
  for (let i = 0; i < evaluatedChunks.length - 1; i += 1) {
    const curr = evaluatedChunks[i];
    const next = evaluatedChunks[i + 1];
    if (curr.chunk.lineIndex !== next.chunk.lineIndex) continue;
    if (curr.level === next.level) continue;
    if (curr.score === null || next.score === null) continue;

    const spanKm = Math.abs(next.chunk.distanceKm - curr.chunk.distanceKm);
    if (spanKm <= shoreBlendKm * 10) {
      const blendedScore = Math.round((curr.score + next.score) / 2);
      if ((LEVEL_RANK[curr.level] ?? -1) > (LEVEL_RANK[next.level] ?? -1)) {
        next.blendScore = Math.max(next.score, blendedScore);
        next.blended = true;
      } else {
        curr.blendScore = Math.max(curr.score, blendedScore);
        curr.blended = true;
      }
    }
  }

  // Group shore_strip and sea_halo by (level, beachSlug)
  const stripGroups = new Map();
  const haloGroups = new Map();
  const labelByKey = new Map();
  const haloDistKm = Number(
    ((evalIndex.shoreStripWidthM + evalIndex.seaHaloWidthM) / 2000).toFixed(2),
  );
  const haloOpacity = opacityForDistance(haloDistKm, offshoreFade);

  for (const item of evaluatedChunks) {
    const { chunk, level, score, blendScore, blended, estimated, cellDistanceKm, sample, beachSlug } =
      item;
    const key = `${level}:${beachSlug ?? 'none'}`;

    const initGroup = () => ({
      level,
      score,
      blendScore,
      blended,
      estimated,
      cellDistanceKm,
      sample,
      beachSlug,
      polys: [],
    });

    if (!stripGroups.has(key)) stripGroups.set(key, initGroup());
    const sg = stripGroups.get(key);
    if (score !== null && (sg.score === null || score > sg.score)) sg.score = score;
    if (blendScore !== null && (sg.blendScore === null || blendScore > sg.blendScore)) {
      sg.blendScore = blendScore;
    }
    if (cellDistanceKm !== null && (sg.cellDistanceKm === null || cellDistanceKm < sg.cellDistanceKm)) {
      sg.cellDistanceKm = cellDistanceKm;
    }
    if (blended) sg.blended = true;
    if (estimated) sg.estimated = true;
    sg.polys.push(chunk.stripGeom);

    if (chunk.fieldGeom) {
      if (!fieldGroups.has(key)) fieldGroups.set(key, initGroup());
      const fg = fieldGroups.get(key);
      if (score !== null && (fg.score === null || score > fg.score)) fg.score = score;
      if (cellDistanceKm !== null && (fg.cellDistanceKm === null || cellDistanceKm < fg.cellDistanceKm)) {
        fg.cellDistanceKm = cellDistanceKm;
      }
      if (estimated) fg.estimated = true;
      fg.polys.push(chunk.fieldGeom);
    }

    if (chunk.haloGeom) {
      if (!haloGroups.has(key)) haloGroups.set(key, initGroup());
      const hg = haloGroups.get(key);
      if (score !== null && (hg.score === null || score > hg.score)) hg.score = score;
      if (cellDistanceKm !== null && (hg.cellDistanceKm === null || cellDistanceKm < hg.cellDistanceKm)) {
        hg.cellDistanceKm = cellDistanceKm;
      }
      if (estimated) hg.estimated = true;
      hg.polys.push(chunk.haloGeom);
    }

    const labelKey = beachSlug ?? `line-${chunk.lineIndex}-${Math.round(chunk.distanceKm / 20)}`;
    const prevLabel = labelByKey.get(labelKey);
    if (!prevLabel || (LEVEL_RANK[level] ?? -1) > (LEVEL_RANK[prevLabel.level] ?? -1)) {
      const payload = buildLabelPayload(sample, beachNameMap, beachSlug);
      labelByKey.set(labelKey, {
        id: labelKey,
        lat: Number(chunk.labelCoord[1].toFixed(5)),
        lng: Number(chunk.labelCoord[0].toFixed(5)),
        priority: (LABEL_PRIORITY[level] ?? 10) + (beachSlug ? 10 : 0),
        level,
        score,
        estimated,
        source: 'model_cell',
        cell_distance_km: cellDistanceKm,
        ...payload,
      });
    }
  }

  for (const fg of fieldGroups.values()) {
    const combined = combineIntoMultiPolygon(fg.polys);
    if (!combined) continue;
    const simplified = simplifySafely(combined, Math.min(simplifyTolerance, 0.006), fg.level);
    features.push({
      type: 'Feature',
      properties: {
        layer: 'sea_field',
        level: fg.level,
        score: fg.score,
        estimated: fg.estimated,
        source: 'model_cell',
        cell_distance_km: fg.cellDistanceKm,
        distance_from_coast: 3.5,
        fade_distance_km: offshoreFade.fadeDistanceKm,
        fill_opacity: seaFieldOpacity,
        ...buildLabelPayload(fg.sample, beachNameMap, fg.beachSlug),
        data_time: fg.sample?.data_time ?? null,
      },
      geometry: simplified.geometry,
    });
  }

  for (const hg of haloGroups.values()) {
    const combined = combineIntoMultiPolygon(hg.polys);
    if (!combined) continue;
    let smoothed = combined;
    try {
      const smoothFc = turf.polygonSmooth(combined, { iterations: 1 });
      smoothed = combineIntoMultiPolygon(smoothFc.features) || combined;
    } catch {
      smoothed = combined;
    }
    const simplified = simplifySafely(smoothed, Math.min(simplifyTolerance, 0.005), hg.level);
    features.push({
      type: 'Feature',
      properties: {
        layer: 'sea_halo',
        level: hg.level,
        score: hg.score,
        estimated: hg.estimated,
        source: 'model_cell',
        cell_distance_km: hg.cellDistanceKm,
        distance_from_coast: haloDistKm,
        fade_distance_km: offshoreFade.fadeDistanceKm,
        fill_opacity: haloOpacity,
        ...buildLabelPayload(hg.sample, beachNameMap, hg.beachSlug),
        data_time: hg.sample?.data_time ?? null,
      },
      geometry: simplified.geometry,
    });
  }

  for (const sg of stripGroups.values()) {
    const combined = combineIntoMultiPolygon(sg.polys);
    if (!combined) continue;
    const simplified = simplifySafely(combined, Math.min(simplifyTolerance, 0.003), sg.level);
    features.push({
      type: 'Feature',
      properties: {
        layer: 'shore_strip',
        level: sg.level,
        score: sg.score,
        blend_score: sg.blendScore,
        blended: sg.blended,
        blend_km: shoreBlendKm,
        estimated: sg.estimated,
        source: 'model_cell',
        cell_distance_km: sg.cellDistanceKm,
        distance_from_coast: 0,
        ...buildLabelPayload(sg.sample, beachNameMap, sg.beachSlug),
        data_time: sg.sample?.data_time ?? null,
      },
      geometry: simplified.geometry,
    });
  }

  return {
    type: 'FeatureCollection',
    features,
    labels: Array.from(labelByKey.values()),
  };
}
