import { db } from '../../db/connection.js';
import { loadRiskConfig } from '../../config/riskWeights.js';
import { getBeachForecast } from '../ingestion/ingestion.service.js';
import {
  bestSwimmingWindow,
  calculateRisk,
  computeSeries,
  trendWarnings,
} from '../risk/riskEngine.js';
import { haversineMeters } from '../../utils/haversine.js';

const LEVEL_RANK = {
  green: 0,
  yellow: 1,
  orange: 2,
  red: 3,
  unknown: 4,
};

function numberOrNull(value) {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function riskBeach(row) {
  return {
    ...row,
    has_lifeguard: Boolean(row.has_lifeguard),
    facing_direction_deg: numberOrNull(row.facing_direction_deg),
  };
}

function localCairoMinutes(date) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Cairo',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const values = Object.fromEntries(
    parts.filter((part) => part.type !== 'literal').map((part) => [part.type, Number(part.value)]),
  );
  return values.hour * 60 + values.minute;
}

function clockMinutes(value) {
  const match = /^(\d{1,2}):(\d{2})/.exec(String(value || ''));
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

export function serializeBeach(row) {
  return {
    id: row.id,
    slug: row.slug,
    name: { ar: row.name_ar, en: row.name_en },
    sea: row.sea,
    governorate: { ar: row.governorate_ar, en: row.governorate_en },
    location: {
      lat: numberOrNull(row.lat),
      lng: numberOrNull(row.lng),
    },
    facingDirectionDeg: numberOrNull(row.facing_direction_deg),
    lifeguard: {
      available: Boolean(row.has_lifeguard),
      hours: {
        open: row.lifeguard_hours_open || null,
        close: row.lifeguard_hours_close || null,
      },
    },
  };
}

export function createPublicService({
  database = db,
  forecastLoader = getBeachForecast,
  riskConfigLoader = loadRiskConfig,
  now = () => new Date(),
} = {}) {
  async function getActiveBeaches({ sea, governorate } = {}) {
    const conditions = ['is_active = 1'];
    const params = [];
    if (sea) {
      conditions.push('sea = ?');
      params.push(sea);
    }
    if (governorate) {
      conditions.push('(governorate_en = ? OR governorate_ar = ?)');
      params.push(governorate, governorate);
    }

    const [rows] = await database.execute(
      `SELECT * FROM beaches WHERE ${conditions.join(' AND ')} ORDER BY name_en ASC`,
      params,
    );
    return rows;
  }

  async function getBeachBySlug(slug) {
    const [rows] = await database.execute(
      'SELECT * FROM beaches WHERE slug = ? AND is_active = 1 LIMIT 1',
      [slug],
    );
    return rows[0] || null;
  }

  async function getForecast(beach) {
    const stored = await forecastLoader(beach.id);
    const config = await riskConfigLoader();
    const hourly = Array.isArray(stored.hourly) ? stored.hourly : [];
    const riskTarget = riskBeach(beach);
    const riskSeries = computeSeries(riskTarget, hourly, config);
    const current = riskSeries[0] || null;
    const currentConditions = hourly[0] || null;
    const currentTime = localCairoMinutes(now());
    const hasLifeguard = Boolean(beach.has_lifeguard);
    const opening = beach.lifeguard_hours_open;
    const closing = beach.lifeguard_hours_close;
    let lifeguardStatus = 'not_available';

    if (hasLifeguard) {
      if (!opening || !closing) {
        lifeguardStatus = 'unknown';
      } else {
        const open = clockMinutes(opening);
        const close = clockMinutes(closing);
        const onDuty =
          open !== null &&
          close !== null &&
          (close === open ||
            (close < open
              ? currentTime >= open || currentTime < close
              : currentTime >= open && currentTime < close));
        lifeguardStatus =
          open === null || close === null ? 'unknown' : onDuty ? 'on_duty' : 'off_duty';
      }
    }

    return {
      beach: serializeBeach(beach),
      currentConditions,
      currentRisk: current,
      hourly: riskSeries.slice(0, 72),
      outlook: riskSeries.slice(0, 168),
      bestSwimmingWindow: bestSwimmingWindow(riskSeries, config),
      trendWarnings: trendWarnings(riskSeries, now()),
      lifeguardStatus,
      stale: Boolean(stored.stale),
      snapshotAgeSeconds: stored.snapshotAgeSeconds ?? null,
    };
  }

  async function getMapForecast({ sea, governorate, hour = 0 }) {
    const [beaches, config] = await Promise.all([
      getActiveBeaches({ sea, governorate }),
      riskConfigLoader(),
    ]);

    const results = await Promise.all(
      beaches.map(async (beach) => {
        const stored = await forecastLoader(beach.id);
        const hourly = Array.isArray(stored.hourly) ? stored.hourly : [];
        const record = hourly[Math.min(hour, Math.max(hourly.length - 1, 0))] || null;
        const risk = record
          ? calculateRisk(riskBeach(beach), record, record.time || now(), config)
          : null;
        return {
          beach: serializeBeach(beach),
          forecastTime: record?.time ?? null,
          score: risk?.score ?? null,
          level: risk?.level ?? 'unknown',
          factors: risk?.factors ?? [],
          reasons_ar: risk?.reasons_ar ?? [],
          reasons_en: risk?.reasons_en ?? [],
          missing: risk?.missing ?? [],
          confidence: risk?.confidence ?? 0,
          stale: Boolean(stored.stale),
          snapshotAgeSeconds: stored.snapshotAgeSeconds ?? null,
        };
      }),
    );

    return { hour, beaches: results };
  }

  async function getBeachList({ sea, governorate, limit, offset }) {
    const beaches = await getActiveBeaches({ sea, governorate });
    const data = beaches.slice(offset, offset + limit).map(serializeBeach);
    return {
      data,
      pagination: {
        limit,
        offset,
        total: beaches.length,
        hasMore: offset + data.length < beaches.length,
      },
    };
  }

  async function getSafestBeaches({ lat, lng, limit }) {
    const [beaches, config] = await Promise.all([getActiveBeaches(), riskConfigLoader()]);
    const results = await Promise.all(
      beaches.map(async (beach) => {
        const stored = await forecastLoader(beach.id);
        const record = stored.hourly?.[0] || null;
        const risk = record
          ? calculateRisk(riskBeach(beach), record, record.time || now(), config)
          : null;
        const distanceMeters =
          lat === undefined
            ? null
            : haversineMeters(
                { latitude: lat, longitude: lng },
                {
                  latitude: numberOrNull(beach.lat),
                  longitude: numberOrNull(beach.lng),
                },
              );
        return {
          beach: serializeBeach(beach),
          score: risk?.score ?? null,
          level: risk?.level ?? 'unknown',
          reasons_ar: risk?.reasons_ar ?? [],
          reasons_en: risk?.reasons_en ?? [],
          stale: Boolean(stored.stale),
          distanceKm: distanceMeters === null ? null : Number((distanceMeters / 1000).toFixed(2)),
          sortDistance: distanceMeters,
        };
      }),
    );

    results.sort((first, second) => {
      const riskDifference =
        (LEVEL_RANK[first.level] ?? LEVEL_RANK.unknown) -
        (LEVEL_RANK[second.level] ?? LEVEL_RANK.unknown);
      if (riskDifference !== 0) return riskDifference;
      const firstScore = first.score ?? Infinity;
      const secondScore = second.score ?? Infinity;
      if (firstScore !== secondScore) return firstScore - secondScore;
      return (first.sortDistance ?? Infinity) - (second.sortDistance ?? Infinity);
    });

    return {
      total: results.length,
      data: results.slice(0, limit).map(({ sortDistance: _sortDistance, ...result }) => result),
    };
  }

  async function getNearbyHelp({ beachSlug, lat, lng }) {
    let coordinates;
    if (beachSlug) {
      const beach = await getBeachBySlug(beachSlug);
      if (!beach) return null;
      coordinates = { latitude: Number(beach.lat), longitude: Number(beach.lng) };
    } else {
      coordinates = { latitude: lat, longitude: lng };
    }

    const [stations, ambulances, hospitals] = await Promise.all([
      database.execute(
        'SELECT id, name_ar, name_en, lat, lng, phone FROM lifeguard_stations WHERE is_active = 1',
      ),
      database.execute(
        'SELECT id, name_ar, name_en, lat, lng, phone FROM ambulance_points WHERE is_active = 1',
      ),
      database.execute(
        'SELECT id, name_ar, name_en, lat, lng, phone FROM hospitals WHERE is_active = 1',
      ),
    ]);

    const points = [
      ...stations[0].map((item) => ({ ...item, type: 'lifeguard_station' })),
      ...ambulances[0].map((item) => ({ ...item, type: 'ambulance_point' })),
      ...hospitals[0].map((item) => ({ ...item, type: 'hospital' })),
    ]
      .map((item) => {
        const distanceMeters = haversineMeters(coordinates, {
          latitude: Number(item.lat),
          longitude: Number(item.lng),
        });
        return {
          id: item.id,
          type: item.type,
          name: { ar: item.name_ar, en: item.name_en },
          location: { lat: Number(item.lat), lng: Number(item.lng) },
          phone: item.phone || null,
          tel: item.phone ? `tel:${String(item.phone).replace(/[^\d+]/g, '')}` : null,
          distance_km: Number((distanceMeters / 1000).toFixed(2)),
          distanceMeters,
        };
      })
      .sort((first, second) => first.distanceMeters - second.distanceMeters)
      .map(({ distanceMeters: _distanceMeters, ...item }) => item);

    return {
      services: points,
      emergencyNumbers: {
        ambulance: { number: '123', label: { ar: 'الإسعاف', en: 'Ambulance' } },
        police: { number: '122', label: { ar: 'الشرطة', en: 'Police' } },
        tourismPolice: { number: '126', label: { ar: 'شرطة السياحة', en: 'Tourism Police' } },
      },
    };
  }

  async function getAlertsFeed({ limit, offset, since }) {
    const alertSince = since ? 'WHERE al.created_at > ?' : '';
    const announcementSince = since ? ' AND a.created_at > ?' : '';
    const alertCountSince = since ? 'WHERE created_at > ?' : '';
    const announcementCountSince = since ? ' AND created_at > ?' : '';
    const [alertsResult, announcementsResult, alertCountResult, announcementCountResult] =
      await Promise.all([
        database.execute(
          `SELECT al.id, al.from_level, al.to_level, al.score, al.created_at,
                b.slug, b.name_ar, b.name_en
         FROM alert_log al JOIN beaches b ON b.id = al.beach_id
         ${alertSince}
         ORDER BY al.created_at DESC LIMIT ? OFFSET ?`,
          since ? [since, limit, offset] : [limit, offset],
        ),
        database.execute(
          `SELECT a.id, a.title_ar, a.title_en, a.body_ar, a.body_en, a.severity,
                a.expires_at, a.created_at, b.slug, b.name_ar, b.name_en
         FROM announcements a LEFT JOIN beaches b ON b.id = a.beach_id
         WHERE (a.expires_at IS NULL OR a.expires_at > UTC_TIMESTAMP())${announcementSince}
         ORDER BY a.created_at DESC LIMIT ? OFFSET ?`,
          since ? [since, limit, offset] : [limit, offset],
        ),
        database.execute(
          `SELECT COUNT(*) AS total FROM alert_log ${alertCountSince}`,
          since ? [since] : [],
        ),
        database.execute(
          `SELECT COUNT(*) AS total FROM announcements
         WHERE (expires_at IS NULL OR expires_at > UTC_TIMESTAMP())${announcementCountSince}`,
          since ? [since] : [],
        ),
      ]);
    return {
      alerts: alertsResult[0].map((row) => ({
        id: row.id,
        beach: { slug: row.slug, name: { ar: row.name_ar, en: row.name_en } },
        fromLevel: row.from_level,
        toLevel: row.to_level,
        score: row.score,
        createdAt: row.created_at,
      })),
      announcements: announcementsResult[0].map((row) => ({
        id: row.id,
        title: { ar: row.title_ar, en: row.title_en },
        body: { ar: row.body_ar, en: row.body_en },
        severity: row.severity,
        beach: row.slug ? { slug: row.slug, name: { ar: row.name_ar, en: row.name_en } } : null,
        expiresAt: row.expires_at,
        createdAt: row.created_at,
      })),
      pagination: {
        limit,
        offset,
        alertsTotal: Number(alertCountResult[0][0]?.total || 0),
        announcementsTotal: Number(announcementCountResult[0][0]?.total || 0),
      },
    };
  }

  async function getRiskModel() {
    return riskConfigLoader();
  }

  return {
    serializeBeach,
    getActiveBeaches,
    getBeachBySlug,
    getBeachForecast: getForecast,
    getMapForecast,
    getBeachList,
    getSafestBeaches,
    getNearbyHelp,
    getAlertsFeed,
    getRiskModel,
  };
}

export const publicService = createPublicService();
