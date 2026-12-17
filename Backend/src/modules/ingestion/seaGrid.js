import { env } from '../../config/env.js';
import { loadRiskConfig } from '../../config/riskWeights.js';
import { get, set } from '../../services/cache/cache.js';
import { computeSeries } from '../risk/riskEngine.js';
import { normalizeBeachSeries } from './normalizer.js';
import { OpenMeteoClient } from './openMeteoClient.js';

const SEA_GRID_CACHE_KEY = 'forecast:sea-grid:v2';

function clampCacheTtl(value) {
  return Math.min(1800, Math.max(900, value));
}

/**
 * Curated offshore sampling coordinates across Egypt's four sea basins
 * (Mediterranean, Gulf of Suez, Gulf of Aqaba, and Red Sea).
 * Kept <= 50 points so the entire grid is fetched in a single batched
 * Open-Meteo Marine (cell_selection=sea) + Forecast request.
 */
export const EGYPT_OFFSHORE_POINTS = [
  // Mediterranean Sea (West -> East)
  { id: 'med-sallum', name_en: 'Sallum Offshore', name_ar: 'بحر السلوم', sea: 'mediterranean', lat: 31.68, lng: 25.25, facingDirectionDeg: 0 },
  { id: 'med-sidi-barrani', name_en: 'Sidi Barrani Offshore', name_ar: 'بحر سيدي براني', sea: 'mediterranean', lat: 31.72, lng: 25.95, facingDirectionDeg: 0 },
  { id: 'med-marsa-matrouh', name_en: 'Marsa Matrouh Offshore', name_ar: 'بحر مرسى مطروح', sea: 'mediterranean', lat: 31.48, lng: 27.25, facingDirectionDeg: 15 },
  { id: 'med-ras-el-hekma', name_en: 'Ras El Hekma Offshore', name_ar: 'بحر رأس الحكمة', sea: 'mediterranean', lat: 31.35, lng: 27.85, facingDirectionDeg: 0 },
  { id: 'med-sidi-abdel-rahman', name_en: 'Sidi Abdel Rahman Offshore', name_ar: 'بحر سيدي عبد الرحمن', sea: 'mediterranean', lat: 31.12, lng: 28.75, facingDirectionDeg: 15 },
  { id: 'med-el-alamein', name_en: 'El Alamein Offshore', name_ar: 'بحر العلمين', sea: 'mediterranean', lat: 31.02, lng: 29.02, facingDirectionDeg: 0 },
  { id: 'med-sidi-kerir', name_en: 'Sidi Kerir Offshore', name_ar: 'بحر سيدي كرير', sea: 'mediterranean', lat: 31.22, lng: 29.68, facingDirectionDeg: 0 },
  { id: 'med-alexandria', name_en: 'Alexandria Offshore', name_ar: 'بحر الإسكندرية', sea: 'mediterranean', lat: 31.34, lng: 29.96, facingDirectionDeg: 0 },
  { id: 'med-abu-qir', name_en: 'Abu Qir Bay Offshore', name_ar: 'بحر خليج أبو قير', sea: 'mediterranean', lat: 31.42, lng: 30.18, facingDirectionDeg: 15 },
  { id: 'med-rashid', name_en: 'Rashid Offshore', name_ar: 'بحر رشيد', sea: 'mediterranean', lat: 31.58, lng: 30.38, facingDirectionDeg: 0 },
  { id: 'med-baltim', name_en: 'Baltim Offshore', name_ar: 'بحر بلطيم', sea: 'mediterranean', lat: 31.70, lng: 31.10, facingDirectionDeg: 0 },
  { id: 'med-gamasa', name_en: 'Gamasa Offshore', name_ar: 'بحر جمصة', sea: 'mediterranean', lat: 31.58, lng: 31.55, facingDirectionDeg: 15 },
  { id: 'med-damietta', name_en: 'Damietta Offshore', name_ar: 'بحر دمياط', sea: 'mediterranean', lat: 31.64, lng: 31.85, facingDirectionDeg: 15 },
  { id: 'med-port-said', name_en: 'Port Said Offshore', name_ar: 'بحر بورسعيد', sea: 'mediterranean', lat: 31.42, lng: 32.35, facingDirectionDeg: 10 },
  { id: 'med-bardawil', name_en: 'Bardawil Offshore', name_ar: 'بحر البردويل', sea: 'mediterranean', lat: 31.32, lng: 33.15, facingDirectionDeg: 15 },
  { id: 'med-arish', name_en: 'El Arish Offshore', name_ar: 'بحر العريش', sea: 'mediterranean', lat: 31.24, lng: 33.78, facingDirectionDeg: 25 },
  { id: 'med-rafah', name_en: 'Rafah Offshore', name_ar: 'بحر رفح', sea: 'mediterranean', lat: 31.38, lng: 34.15, facingDirectionDeg: 25 },

  // Gulf of Suez (North -> South)
  { id: 'suez-bay', name_en: 'Suez Bay Offshore', name_ar: 'خليج السويس الشمالي', sea: 'gulf_suez', lat: 29.88, lng: 32.53, facingDirectionDeg: 180 },
  { id: 'suez-ain-sokhna', name_en: 'Ain Sokhna Offshore', name_ar: 'بحر العين السخنة', sea: 'gulf_suez', lat: 29.58, lng: 32.48, facingDirectionDeg: 90 },
  { id: 'suez-ras-sedr', name_en: 'Ras Sedr Offshore', name_ar: 'بحر رأس سدر', sea: 'gulf_suez', lat: 29.55, lng: 32.58, facingDirectionDeg: 270 },
  { id: 'suez-zafarana', name_en: 'Zafarana Offshore', name_ar: 'بحر الزعفرانة', sea: 'gulf_suez', lat: 29.10, lng: 32.82, facingDirectionDeg: 90 },
  { id: 'suez-abu-zenima', name_en: 'Abu Zenima Offshore', name_ar: 'بحر أبو زنيمة', sea: 'gulf_suez', lat: 28.98, lng: 32.98, facingDirectionDeg: 270 },
  { id: 'suez-ras-gharib', name_en: 'Ras Gharib Offshore', name_ar: 'بحر رأس غارب', sea: 'gulf_suez', lat: 28.38, lng: 33.22, facingDirectionDeg: 70 },
  { id: 'suez-el-tor', name_en: 'El Tor Offshore', name_ar: 'بحر الطور', sea: 'gulf_suez', lat: 28.18, lng: 33.48, facingDirectionDeg: 270 },

  // Gulf of Aqaba (North -> South)
  { id: 'aqaba-taba', name_en: 'Taba Offshore', name_ar: 'بحر طابا', sea: 'gulf_aqaba', lat: 29.45, lng: 34.93, facingDirectionDeg: 120 },
  { id: 'aqaba-nuweiba', name_en: 'Nuweiba Offshore', name_ar: 'بحر نويبع', sea: 'gulf_aqaba', lat: 29.02, lng: 34.72, facingDirectionDeg: 120 },
  { id: 'aqaba-dahab', name_en: 'Dahab Offshore', name_ar: 'بحر دهب', sea: 'gulf_aqaba', lat: 28.50, lng: 34.56, facingDirectionDeg: 120 },
  { id: 'aqaba-nabq', name_en: 'Nabq Offshore', name_ar: 'بحر نبق', sea: 'gulf_aqaba', lat: 28.08, lng: 34.48, facingDirectionDeg: 90 },

  // Red Sea (North -> South)
  { id: 'red-sharm', name_en: 'Sharm El-Sheikh Offshore', name_ar: 'بحر شرم الشيخ', sea: 'red_sea', lat: 27.88, lng: 34.39, facingDirectionDeg: 60 },
  { id: 'red-ras-mohamed', name_en: 'Ras Mohamed Offshore', name_ar: 'بحر رأس محمد', sea: 'red_sea', lat: 27.68, lng: 34.28, facingDirectionDeg: 180 },
  { id: 'red-el-gouna', name_en: 'El Gouna Offshore', name_ar: 'بحر الجونة', sea: 'red_sea', lat: 27.42, lng: 33.78, facingDirectionDeg: 90 },
  { id: 'red-hurghada', name_en: 'Hurghada Offshore', name_ar: 'بحر الغردقة', sea: 'red_sea', lat: 27.24, lng: 33.92, facingDirectionDeg: 90 },
  { id: 'red-sahl-hasheesh', name_en: 'Sahl Hasheesh Offshore', name_ar: 'بحر سهل حشيش', sea: 'red_sea', lat: 27.00, lng: 33.98, facingDirectionDeg: 90 },
  { id: 'red-safaga', name_en: 'Safaga Offshore', name_ar: 'بحر سفاجا', sea: 'red_sea', lat: 26.74, lng: 34.05, facingDirectionDeg: 90 },
  { id: 'red-el-quseir', name_en: 'El Quseir Offshore', name_ar: 'بحر القصير', sea: 'red_sea', lat: 26.10, lng: 34.38, facingDirectionDeg: 90 },
  { id: 'red-port-ghalib', name_en: 'Port Ghalib Offshore', name_ar: 'بحر بورت غالب', sea: 'red_sea', lat: 25.55, lng: 34.74, facingDirectionDeg: 90 },
  { id: 'red-marsa-alam', name_en: 'Marsa Alam Offshore', name_ar: 'بحر مرسى علم', sea: 'red_sea', lat: 25.07, lng: 34.99, facingDirectionDeg: 90 },
  { id: 'red-berenice', name_en: 'Berenice Offshore', name_ar: 'بحر برنيس', sea: 'red_sea', lat: 23.90, lng: 35.60, facingDirectionDeg: 90 },
  { id: 'red-shalateen', name_en: 'Shalateen Offshore', name_ar: 'بحر شلاتين', sea: 'red_sea', lat: 23.15, lng: 35.75, facingDirectionDeg: 90 },
  { id: 'red-halayeb', name_en: 'Halayeb Offshore', name_ar: 'بحر حلايب', sea: 'red_sea', lat: 22.25, lng: 36.75, facingDirectionDeg: 90 },
];

function extractLocations(response) {
  if (!response) return [];
  return Array.isArray(response) ? response : [response];
}

function hasValidMarineTelemetry(entry) {
  if (!entry) return false;
  return (
    entry.waveHeight !== null ||
    entry.swellHeight !== null ||
    entry.currentVelocity !== null ||
    entry.sst !== null
  );
}

function nearestHourIndex(hourlySeries, targetTimeIso) {
  if (!Array.isArray(hourlySeries) || hourlySeries.length === 0) return 0;
  const targetMs = new Date(targetTimeIso).getTime();
  let bestIndex = 0;
  let bestDiff = Infinity;
  for (let i = 0; i < hourlySeries.length; i += 1) {
    const t = new Date(hourlySeries[i].time).getTime();
    const diff = Math.abs(t - targetMs);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestIndex = i;
    }
  }
  return bestIndex;
}

export async function getSeaGridForecast({
  hour = 0,
  sea = undefined,
  openMeteo = new OpenMeteoClient(),
  cacheGet = get,
  cacheSet = set,
  riskConfigLoader = loadRiskConfig,
  now = () => new Date(),
} = {}) {
  let cachedGrid = await cacheGet(SEA_GRID_CACHE_KEY);
  let fromCache = true;

  if (!cachedGrid) {
    fromCache = false;
    const [marineResponse, forecastResponse, riskConfig] = await Promise.all([
      openMeteo.requestMarine(EGYPT_OFFSHORE_POINTS),
      openMeteo.requestForecast(EGYPT_OFFSHORE_POINTS),
      riskConfigLoader(),
    ]);

    const marineLocations = extractLocations(marineResponse);
    const fetchedAt = now().toISOString();
    const points = [];

    for (let i = 0; i < EGYPT_OFFSHORE_POINTS.length; i += 1) {
      const point = EGYPT_OFFSHORE_POINTS[i];
      const marineLocation = marineLocations[i];
      const gridLat = Number(marineLocation?.latitude);
      const gridLng = Number(marineLocation?.longitude);

      // Validate that Open-Meteo returned valid coordinates for the marine cell.
      if (!Number.isFinite(gridLat) || !Number.isFinite(gridLng)) {
        continue;
      }

      const normalized = normalizeBeachSeries(
        { id: point.id, slug: point.id },
        i,
        marineResponse,
        forecastResponse,
      );

      if (normalized.series.length === 0 || !normalized.series.some(hasValidMarineTelemetry)) {
        continue;
      }

      const riskSeries = computeSeries(
        {
          id: point.id,
          slug: point.id,
          facing_direction_deg: point.facingDirectionDeg,
          has_lifeguard: false,
        },
        normalized.series,
        riskConfig,
      );

      points.push({
        id: point.id,
        name: { en: point.name_en, ar: point.name_ar },
        sea: point.sea,
        requestedLocation: { lat: point.lat, lng: point.lng },
        gridLocation: { lat: gridLat, lng: gridLng },
        hourly: normalized.series.map((entry, idx) => ({
          time: entry.time,
          waveHeight: entry.waveHeight,
          wavePeriod: entry.wavePeriod,
          windSpeed: entry.windSpeed,
          currentVelocity: entry.currentVelocity,
          sst: entry.sst,
          risk: riskSeries[idx],
        })),
      });
    }

    cachedGrid = {
      source: 'open-meteo-marine-grid',
      cellSelection: 'sea',
      fetchedAt,
      points,
    };

    await cacheSet(SEA_GRID_CACHE_KEY, cachedGrid, clampCacheTtl(env.CACHE_TTL_SECONDS));
  }

  const targetTimeIso = new Date(now().getTime() + hour * 60 * 60 * 1000).toISOString();
  const filteredPoints = sea
    ? cachedGrid.points.filter((pt) => pt.sea === sea)
    : cachedGrid.points;

  const points = filteredPoints.map((pt) => {
    const idx = nearestHourIndex(pt.hourly, targetTimeIso);
    const slot = pt.hourly[idx];
    const risk = slot?.risk ?? {
      score: null,
      level: 'unknown',
      reasons_ar: [],
      reasons_en: [],
      confidence: 0,
    };

    return {
      id: pt.id,
      name: pt.name,
      sea: pt.sea,
      requestedLocation: pt.requestedLocation,
      gridLocation: pt.gridLocation,
      forecastTime: slot?.time ?? null,
      score: risk.score,
      level: risk.level,
      confidence: risk.confidence,
      waveHeight: slot?.waveHeight ?? null,
      wavePeriod: slot?.wavePeriod ?? null,
      windSpeed: slot?.windSpeed ?? null,
      currentVelocity: slot?.currentVelocity ?? null,
      sst: slot?.sst ?? null,
      reasons_ar: risk.reasons_ar,
      reasons_en: risk.reasons_en,
    };
  });

  return {
    source: cachedGrid.source,
    cellSelection: cachedGrid.cellSelection,
    fetchedAt: cachedGrid.fetchedAt,
    cached: fromCache,
    hour,
    points,
  };
}
