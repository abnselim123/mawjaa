import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const defaultConfig = require('../../../config/risk-weights.json');
const cairoHourFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Cairo',
  hour: '2-digit',
  hourCycle: 'h23',
});

function isNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function valueOf(record, ...keys) {
  for (const key of keys) {
    if (record[key] !== undefined) return record[key];
  }
  return null;
}

function addFactor(factors, missing, key, value, settings, points, reasonAr, reasonEn) {
  if (value === null || value === undefined || !settings) {
    missing.push(key);
    return null;
  }

  const clampedPoints = Math.max(0, Math.min(settings.max, points));
  factors.push({
    key,
    value,
    points: clampedPoints,
    max: settings.max,
    reason_ar: reasonAr,
    reason_en: reasonEn,
  });
  return clampedPoints;
}

function bandPoints(value, bands) {
  for (const band of bands) {
    if (band.below !== undefined && value < band.below) return band.points;
    if (band.atLeast !== undefined && value >= band.atLeast) return band.points;
  }
  return bands.at(-1)?.points ?? 0;
}

function angleDifference(first, second) {
  const difference = Math.abs((((first - second) % 360) + 360) % 360);
  return Math.min(difference, 360 - difference);
}

function localHourNumber(localHour) {
  if (typeof localHour === 'number' && Number.isFinite(localHour)) {
    return ((Math.floor(localHour) % 24) + 24) % 24;
  }
  if (typeof localHour === 'string') {
    const clock = /^(\d{1,2})(?::\d{2})?$/.exec(localHour);
    if (clock) return Number(clock[1]) % 24;
  }
  const date = localHour instanceof Date ? localHour : new Date(localHour);
  if (Number.isNaN(date.getTime()))
    throw new TypeError('localHour must be a local hour or valid date');
  const hour = cairoHourFormatter.format(date);
  return Number(hour);
}

function parseClock(value) {
  if (typeof value === 'number') return value;
  if (typeof value !== 'string') return null;
  const match = /^(\d{1,2}):(\d{2})/.exec(value);
  return match ? Number(match[1]) + Number(match[2]) / 60 : null;
}

function outsideHours(hour, openValue, closeValue) {
  const open = parseClock(openValue);
  const close = parseClock(closeValue);
  if (open === null || close === null) return false;
  if (open === close) return false;
  const current = hour;
  return close < open ? current < open && current >= close : current < open || current >= close;
}

function levelForScore(score, levels) {
  return levels.find((item) => score >= item.min && score <= item.max)?.level ?? 'unknown';
}

function floorLevel(current, proposed, levels) {
  if (!proposed) return current;
  const rank = new Map(levels.map(({ level }, index) => [level, index]));
  return (rank.get(proposed) ?? -1) > (rank.get(current) ?? -1) ? proposed : current;
}

function reasonTemplates(key, value, points) {
  const rounded = isNumber(value) ? Number(value.toFixed(1)) : value;
  const templates = {
    waveHeight: [
      `ارتفاع الموج ${rounded} م يضيف ${points} نقطة خطر.`,
      `Wave height ${rounded} m adds ${points} risk points.`,
    ],
    waveSteepness: [
      `مؤشر حدة الموج ${rounded} يضيف ${points} نقطة خطر.`,
      `Wave steepness index ${rounded} adds ${points} risk points.`,
    ],
    wind: [
      `الرياح ${rounded?.speed ?? 'غير متاحة'} كم/س، والهبات ${rounded?.gust ?? 'غير متاحة'} كم/س (${rounded?.directionLabelAr ?? 'الاتجاه غير معروف'})؛ ${points} نقطة خطر.`,
      `Wind ${rounded?.speed ?? 'unavailable'} km/h, gusts ${rounded?.gust ?? 'unavailable'} km/h (${rounded?.directionLabelEn ?? 'direction unknown'}); ${points} risk points.`,
    ],
    current: [
      `سرعة التيار ${rounded} م/ث تضيف ${points} نقطة خطر.`,
      `Current speed ${rounded} m/s adds ${points} risk points.`,
    ],
    swell: [
      `ارتفاع السويل ${rounded?.height ?? 'غير متاح'} م وفترته ${rounded?.period ?? 'غير متاحة'} ث؛ ${points} نقطة خطر.`,
      `Swell height ${rounded?.height ?? 'unavailable'} m and period ${rounded?.period ?? 'unavailable'} s; ${points} risk points.`,
    ],
    visibility: [
      `مدى الرؤية ${rounded} م يضيف ${points} نقطة خطر.`,
      `Visibility ${rounded} m adds ${points} risk points.`,
    ],
    storm:
      points > 0
        ? [
            `رمز الطقس ${rounded} يشير إلى طقس عاصف؛ ${points} نقطة خطر.`,
            `Weather code ${rounded} indicates storm conditions; ${points} risk points.`,
          ]
        : [
            `رمز الطقس ${rounded} لا يشير إلى عاصفة رعدية أو عاصفة شديدة.`,
            `Weather code ${rounded} does not indicate a thunderstorm or severe storm.`,
          ],
    heatUv: [
      `مؤشر الأشعة فوق البنفسجية ${rounded?.uv ?? 'غير متاح'} ودرجة الحرارة ${rounded?.temperature ?? 'غير متاحة'}°م؛ ${points} نقطة خطر.`,
      `UV index ${rounded?.uv ?? 'unavailable'} and air temperature ${rounded?.temperature ?? 'unavailable'}°C; ${points} risk points.`,
    ],
  };
  return templates[key] || [`عامل ${key}: ${points} نقطة خطر.`, `${key}: ${points} risk points.`];
}

export function calculateRisk(beach, hourly, localHour, config = defaultConfig) {
  if (!beach || !hourly || !config?.factors || !Array.isArray(config.levels)) {
    throw new TypeError('beach, hourly record, and a valid risk config are required');
  }

  const hour = localHourNumber(localHour);
  const factors = [];
  const missing = [];
  const flags = [];
  const safetyFloors = [];
  const settings = config.factors;

  const waveHeight = valueOf(hourly, 'waveHeight', 'wave_height');
  const wavePeriod = valueOf(hourly, 'wavePeriod', 'wave_period');
  const waveDirection = valueOf(hourly, 'waveDir', 'wave_direction');
  const windSpeed = valueOf(hourly, 'windSpeed', 'wind_speed_10m');
  const windGust = valueOf(hourly, 'windGust', 'wind_gusts_10m');
  const windDirection = valueOf(hourly, 'windDir', 'wind_direction_10m');
  const currentVelocity = valueOf(hourly, 'currentVelocity', 'ocean_current_velocity');
  const swellHeight = valueOf(hourly, 'swellHeight', 'swell_wave_height');
  const swellPeriod = valueOf(hourly, 'swellPeriod', 'swell_wave_period');
  const visibility = valueOf(hourly, 'visibility');
  const weatherCode = valueOf(hourly, 'weatherCode', 'weather_code');
  const uv = valueOf(hourly, 'uv', 'uv_index');
  const airTemperature = valueOf(hourly, 'airTemperature', 'temperature_2m');

  let total = 0;
  const add = (key, value, points, ar, en) => {
    const added = addFactor(factors, missing, key, value, settings[key], points, ar, en);
    if (added !== null) total += added;
    return added;
  };

  const wavePoints = waveHeight === null ? 0 : bandPoints(waveHeight, settings.waveHeight.bands);
  add(
    'waveHeight',
    waveHeight,
    wavePoints,
    ...reasonTemplates('waveHeight', waveHeight, wavePoints),
  );
  if (isNumber(waveHeight) && waveHeight >= settings.waveHeight.criticalAt) {
    safetyFloors.push(settings.waveHeight.criticalFloor);
    flags.push('EXTREME_WAVES');
  }

  if (isNumber(waveHeight) && isNumber(wavePeriod) && wavePeriod > 0) {
    const steepness = waveHeight / wavePeriod ** 2;
    const steepnessPoints = bandPoints(steepness, settings.waveSteepness.bands);
    add(
      'waveSteepness',
      Number(steepness.toFixed(4)),
      steepnessPoints,
      ...reasonTemplates('waveSteepness', steepness, steepnessPoints),
    );
  } else {
    missing.push('waveSteepness');
  }
  if (isNumber(waveHeight) && !isNumber(waveDirection)) missing.push('waveDirection');

  const windMagnitude = Math.max(
    isNumber(windSpeed) ? windSpeed : 0,
    isNumber(windGust) ? windGust : 0,
  );
  if (isNumber(windSpeed) || isNumber(windGust)) {
    const baseWindPoints = bandPoints(windMagnitude, settings.wind.bands);
    const facing = valueOf(beach, 'facing_direction_deg', 'facing_direction', 'facingDirection');
    let directionLabelAr = 'الاتجاه غير معروف';
    let directionLabelEn = 'direction unknown';
    let windPoints = baseWindPoints;

    if (isNumber(windDirection) && isNumber(facing)) {
      const difference = angleDifference(windDirection, facing);
      if (difference <= settings.wind.onshoreAngleDeg) {
        directionLabelAr = 'قادمة من البحر';
        directionLabelEn = 'onshore';
        flags.push('ONSHORE_WIND');
      } else if (difference >= 180 - settings.wind.offshoreAngleDeg) {
        directionLabelAr = 'متجهة إلى البحر';
        directionLabelEn = 'offshore';
        if (windMagnitude >= settings.wind.offshoreFlagAt) {
          flags.push('DANGEROUS_OFFSHORE_WIND');
        } else {
          flags.push('OFFSHORE_WIND');
        }
        windPoints = Math.min(settings.wind.max, windPoints * settings.wind.offshoreFactor);
      } else {
        directionLabelAr = 'جانبية';
        directionLabelEn = 'cross-shore';
      }
    } else {
      missing.push('windDirection');
    }

    const windValue = {
      speed: isNumber(windSpeed) ? windSpeed : null,
      gust: isNumber(windGust) ? windGust : null,
      magnitude: windMagnitude,
      direction: isNumber(windDirection) ? windDirection : null,
      directionLabelAr,
      directionLabelEn,
    };
    add('wind', windValue, windPoints, ...reasonTemplates('wind', windValue, windPoints));
  } else {
    missing.push('wind');
  }

  const currentPoints =
    currentVelocity === null ? 0 : bandPoints(currentVelocity, settings.current.bands);
  add(
    'current',
    currentVelocity,
    currentPoints,
    ...reasonTemplates('current', currentVelocity, currentPoints),
  );

  if (isNumber(swellHeight)) {
    let swellPoints = bandPoints(swellHeight, settings.swell.bands);
    if (isNumber(swellPeriod) && swellPeriod >= settings.swell.periodLongSeconds) {
      swellPoints = Math.min(settings.swell.max, swellPoints * settings.swell.longPeriodMultiplier);
    }
    const swellValue = {
      height: swellHeight,
      period: isNumber(swellPeriod) ? swellPeriod : null,
      direction: valueOf(hourly, 'swellDir', 'swell_wave_direction'),
    };
    add('swell', swellValue, swellPoints, ...reasonTemplates('swell', swellValue, swellPoints));
    if (!isNumber(swellPeriod)) missing.push('swellPeriod');
  } else {
    missing.push('swell');
  }

  const visibilityPoints =
    visibility === null ? 0 : bandPoints(visibility, settings.visibility.bands);
  add(
    'visibility',
    visibility,
    visibilityPoints,
    ...reasonTemplates('visibility', visibility, visibilityPoints),
  );

  if (weatherCode === null) {
    missing.push('storm');
  } else {
    const thunderstorm = settings.storm.thunderstormCodes.includes(weatherCode);
    const storm = settings.storm.stormCodes.includes(weatherCode);
    const stormPoints = thunderstorm || storm ? settings.storm.max : 0;
    add('storm', weatherCode, stormPoints, ...reasonTemplates('storm', weatherCode, stormPoints));
    if (thunderstorm) {
      safetyFloors.push(settings.storm.thunderstormFloor);
      flags.push('THUNDERSTORM');
    } else if (storm) {
      safetyFloors.push(settings.storm.stormFloor);
      flags.push('STORM');
    }
  }

  if (uv === null && airTemperature === null) {
    missing.push('heatUv');
  } else {
    const uvPoints = isNumber(uv) ? bandPoints(uv, settings.heatUv.uvBands) : 0;
    const temperaturePoints = isNumber(airTemperature)
      ? bandPoints(airTemperature, settings.heatUv.heatBands)
      : 0;
    const heatUvPoints = Math.min(settings.heatUv.max, uvPoints + temperaturePoints);
    const heatUvValue = {
      uv: isNumber(uv) ? uv : null,
      temperature: isNumber(airTemperature) ? airTemperature : null,
    };
    add(
      'heatUv',
      heatUvValue,
      heatUvPoints,
      ...reasonTemplates('heatUv', heatUvValue, heatUvPoints),
    );
  }

  const modifiers = config.modifiers;
  if (beach.has_lifeguard === false || beach.hasLifeguard === false) {
    total += modifiers.noLifeguard;
    factors.push({
      key: 'noLifeguard',
      value: false,
      points: modifiers.noLifeguard,
      max: modifiers.noLifeguard,
      reason_ar: `لا يوجد منقذ شاطئي؛ تضاف ${modifiers.noLifeguard} نقاط احترازية.`,
      reason_en: `No lifeguard is available; ${modifiers.noLifeguard} precautionary points added.`,
    });
    flags.push('NO_LIFEGUARD');
  } else if (beach.has_lifeguard !== true && beach.hasLifeguard !== true) {
    missing.push('lifeguardAvailability');
  }

  const lifeguardHours = beach.lifeguard_hours || {};
  const opening = beach.lifeguard_hours_open ?? beach.lifeguardHoursOpen ?? lifeguardHours.open;
  const closing = beach.lifeguard_hours_close ?? beach.lifeguardHoursClose ?? lifeguardHours.close;
  if (
    (beach.has_lifeguard === true || beach.hasLifeguard === true) &&
    outsideHours(hour, opening, closing)
  ) {
    total += modifiers.afterLifeguardHours;
    factors.push({
      key: 'afterLifeguardHours',
      value: hour,
      points: modifiers.afterLifeguardHours,
      max: modifiers.afterLifeguardHours,
      reason_ar: `التوقيت خارج ساعات المنقذين؛ تضاف ${modifiers.afterLifeguardHours} نقاط احترازية.`,
      reason_en: `Outside lifeguard hours; ${modifiers.afterLifeguardHours} precautionary points added.`,
    });
    flags.push('AFTER_LIFEGUARD_HOURS');
  } else if (
    (beach.has_lifeguard === true || beach.hasLifeguard === true) &&
    (opening === null || opening === undefined || closing === null || closing === undefined)
  ) {
    missing.push('lifeguardHours');
  }

  if (hour < config.daylight.startHour || hour >= config.daylight.endHour) {
    total += modifiers.afterDark;
    factors.push({
      key: 'afterDark',
      value: hour,
      points: modifiers.afterDark,
      max: modifiers.afterDark,
      reason_ar: `الوقت بعد حلول الظلام؛ تضاف ${modifiers.afterDark} نقاط احترازية.`,
      reason_en: `After dark; ${modifiers.afterDark} precautionary points added.`,
    });
    flags.push('AFTER_DARK');
  }

  const score = Math.max(0, Math.min(100, Math.round(total)));
  let level = levelForScore(score, config.levels);
  for (const safetyFloor of safetyFloors) {
    level = floorLevel(level, safetyFloor, config.levels);
  }
  const missingCount = missing.length;
  const confidence = Math.max(
    config.missing.confidenceFloor,
    Number((1 - missingCount / config.missing.confidenceFactorCount).toFixed(2)),
  );
  if (missingCount >= config.missing.unknownAt && safetyFloors.length === 0) {
    level = 'unknown';
    flags.push('INSUFFICIENT_DATA');
  }

  const reasonsAr = factors.map((factor) => factor.reason_ar);
  const reasonsEn = factors.map((factor) => factor.reason_en);
  if (missing.length) {
    reasonsAr.push(`بيانات غير متاحة لعوامل: ${missing.join('، ')}؛ خُفّضت درجة الثقة.`);
    reasonsEn.push(`Data is missing for: ${missing.join(', ')}; confidence was reduced.`);
  }
  for (const safetyFloor of safetyFloors) {
    if (safetyFloor === 'red') {
      reasonsAr.push('عامل حرج يفرض مستوى أحمر بغض النظر عن المتوسط.');
      reasonsEn.push('A critical factor enforces Red regardless of the average score.');
      flags.push('SAFETY_FLOOR_RED');
    } else if (safetyFloor === 'orange') {
      reasonsAr.push('عامل حرج يفرض مستوى برتقالي على الأقل.');
      reasonsEn.push('A critical factor enforces at least Orange.');
      flags.push('SAFETY_FLOOR_ORANGE');
    }
  }

  const ripCurrent = estimateRipCurrent(beach, hourly, config);
  reasonsAr.push(ripCurrent.reason_ar);
  reasonsEn.push(ripCurrent.reason_en);

  return {
    score,
    level,
    factors,
    flags: [...new Set(flags)],
    reasons_ar: reasonsAr,
    reasons_en: reasonsEn,
    missing: [...new Set(missing)],
    confidence,
    ripCurrent,
  };
}

export function estimateRipCurrent(beach, hourly, config = defaultConfig) {
  const settings = config.ripCurrent;
  const waveHeight = valueOf(hourly, 'waveHeight', 'wave_height');
  const wavePeriod = valueOf(hourly, 'wavePeriod', 'wave_period');
  const waveDirection = valueOf(hourly, 'waveDir', 'wave_direction');
  const currentVelocity = valueOf(hourly, 'currentVelocity', 'ocean_current_velocity');
  const windSpeed = valueOf(hourly, 'windSpeed', 'wind_speed_10m');
  const windDirection = valueOf(hourly, 'windDir', 'wind_direction_10m');
  const facing = valueOf(beach, 'facing_direction_deg', 'facing_direction', 'facingDirection');
  const onshore =
    isNumber(waveDirection) &&
    isNumber(facing) &&
    angleDifference(waveDirection, facing) <= settings.onshoreAngleDeg;

  const signals = [
    onshore && isNumber(waveHeight) && waveHeight >= settings.minimumWaveHeight,
    isNumber(wavePeriod) && wavePeriod >= settings.minimumWavePeriod,
    isNumber(currentVelocity) && currentVelocity >= settings.minimumCurrentVelocity,
    isNumber(windSpeed) &&
      windSpeed >= settings.minimumWindSpeed &&
      isNumber(windDirection) &&
      isNumber(facing) &&
      angleDifference(windDirection, facing) <= settings.onshoreAngleDeg,
  ].filter(Boolean).length;
  const possible = signals >= settings.minimumSignals;
  const reasonEn = possible
    ? 'Estimated possible drift/rip-current risk from wave energy, period, current and wind; this is a heuristic estimate, not measured data.'
    : 'Estimated rip-current risk is not indicated by the available signals; this heuristic is not measured data.';
  const reasonAr = possible
    ? 'تقدير لاحتمال الانجراف أو التيار الساحِب اعتماداً على طاقة الموج وفترته والتيار والرياح؛ هذا تقدير استدلالي وليس قياساً مباشراً.'
    : 'لا تشير المؤشرات المتاحة إلى خطر واضح لتيار ساحِب؛ هذا تقدير استدلالي وليس قياساً مباشراً.';

  return { possible, estimated: true, reason_ar: reasonAr, reason_en: reasonEn };
}

function localHourFromTime(time) {
  const date = new Date(time);
  if (Number.isNaN(date.getTime())) return null;
  return Number(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Cairo',
      hour: '2-digit',
      hourCycle: 'h23',
    }).format(date),
  );
}

export function computeSeries(beach, hourlyArray, config = defaultConfig) {
  return hourlyArray.map((hourly) => {
    const time = hourly.time ?? hourly.forecast_time ?? null;
    const hour = localHourFromTime(time);
    return {
      time,
      waveHeight: valueOf(hourly, 'waveHeight', 'wave_height'),
      ...calculateRisk(beach, hourly, hour ?? 12, config),
    };
  });
}

export function bestSwimmingWindow(series, config = defaultConfig) {
  const candidates = series.filter((item) => {
    const hour = localHourFromTime(item.time);
    return (
      hour !== null &&
      hour >= config.daylight.startHour &&
      hour < config.daylight.endHour &&
      item.level === 'green'
    );
  });

  let best = [];
  let current = [];
  for (const item of candidates) {
    const previous = current.at(-1);
    const gap = previous
      ? new Date(item.time).getTime() - new Date(previous.time).getTime()
      : 3600000;
    if (current.length === 0 || gap === 3600000) {
      current.push(item);
    } else {
      if (current.length > best.length) best = current;
      current = [item];
    }
  }
  if (current.length > best.length) best = current;

  if (!best.length) return null;
  return {
    start: best[0].time,
    end: best.at(-1).time,
    hours: best.length,
    averageScore: Math.round(best.reduce((sum, item) => sum + item.score, 0) / best.length),
  };
}

export function trendWarnings(series, now = new Date()) {
  const ordered = [...series].sort((a, b) => new Date(a.time) - new Date(b.time));
  const warnings = [];
  const start = now.getTime();
  for (let index = 1; index < ordered.length; index += 1) {
    const item = ordered[index];
    const hoursAhead = (new Date(item.time).getTime() - start) / 3600000;
    if (hoursAhead < 24 || hoursAhead > 72 || !['orange', 'red'].includes(item.level)) continue;
    const previous = ordered
      .slice(0, index)
      .reverse()
      .find((candidate) => ['green', 'yellow'].includes(candidate.level));
    if (!previous) continue;

    const previousWave = previous.waveHeight;
    const nextWave = item.waveHeight;
    const waveText =
      isNumber(previousWave) && isNumber(nextWave) && nextWave > previousWave
        ? `; waves rising ${previousWave.toFixed(1)} m -> ${nextWave.toFixed(1)} m`
        : '';
    const timeLabel = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Cairo',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(item.time));
    const waveAr =
      isNumber(previousWave) && isNumber(nextWave) && nextWave > previousWave
        ? `؛ ارتفاع الموج يرتفع من ${previousWave.toFixed(1)} م إلى ${nextWave.toFixed(1)} م`
        : '';

    warnings.push({
      time: item.time,
      level: item.level,
      message_en: `Risk is forecast to turn ${item.level} around ${timeLabel}${waveText}.`,
      message_ar: `من المتوقع أن يصبح الخطر ${item.level === 'red' ? 'أحمر' : 'برتقالي'} نحو ${timeLabel}${waveAr}.`,
    });
  }
  return warnings;
}

export { defaultConfig as DEFAULT_RISK_CONFIG };
