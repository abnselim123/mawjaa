function preserve(value) {
  return value === undefined ? null : value;
}

export function cairoTimeToUtcIso(localTime) {
  if (!localTime) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(localTime);
  if (!match) return localTime;

  const [, year, month, day, hour, minute, second = '0'] = match;
  const partsInUtc = Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second),
  );

  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });

  const parts = Object.fromEntries(
    formatter
      .formatToParts(new Date(partsInUtc))
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, part.value]),
  );
  const asCairoUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  const offsetMinutes = (asCairoUtc - partsInUtc) / 60000;
  return new Date(partsInUtc - offsetMinutes * 60000).toISOString();
}

function hourlyForResponse(response, source) {
  if (response === null || response === undefined) return [];
  const locations = Array.isArray(response) ? response : [response];
  if (
    locations.length === 0 ||
    locations.some(
      (location) =>
        !location ||
        typeof location !== 'object' ||
        !location.hourly ||
        typeof location.hourly !== 'object' ||
        !Array.isArray(location.hourly.time),
    )
  ) {
    throw new TypeError(`Open-Meteo ${source} response is malformed`);
  }
  return locations;
}

export function normalizeBeachSeries(beach, chunkIndex, marineResponse, forecastResponse) {
  const marineLocations = hourlyForResponse(marineResponse, 'marine');
  const forecastLocations = hourlyForResponse(forecastResponse, 'forecast');
  if (
    (marineResponse !== null && marineResponse !== undefined && !marineLocations[chunkIndex]) ||
    (forecastResponse !== null && forecastResponse !== undefined && !forecastLocations[chunkIndex])
  ) {
    throw new TypeError('Open-Meteo response did not contain data for the requested beach');
  }
  const marine = marineLocations[chunkIndex]?.hourly || {};
  const forecast = forecastLocations[chunkIndex]?.hourly || {};

  const marineTimes = Array.isArray(marine.time) ? marine.time : [];
  const forecastTimes = Array.isArray(forecast.time) ? forecast.time : [];
  const times = [...new Set([...marineTimes, ...forecastTimes])].sort();

  const marineIndex = new Map(marineTimes.map((time, index) => [time, index]));
  const forecastIndex = new Map(forecastTimes.map((time, index) => [time, index]));

  const series = times.map((localTime) => {
    const mIndex = marineIndex.get(localTime);
    const fIndex = forecastIndex.get(localTime);

    return {
      time: cairoTimeToUtcIso(localTime),
      waveHeight: mIndex === undefined ? null : preserve(marine.wave_height?.[mIndex]),
      wavePeriod: mIndex === undefined ? null : preserve(marine.wave_period?.[mIndex]),
      wavePeakPeriod: mIndex === undefined ? null : preserve(marine.wave_peak_period?.[mIndex]),
      waveDir: mIndex === undefined ? null : preserve(marine.wave_direction?.[mIndex]),
      windWaveHeight: mIndex === undefined ? null : preserve(marine.wind_wave_height?.[mIndex]),
      windWavePeriod: mIndex === undefined ? null : preserve(marine.wind_wave_period?.[mIndex]),
      windWavePeakPeriod:
        mIndex === undefined ? null : preserve(marine.wind_wave_peak_period?.[mIndex]),
      windWaveDir: mIndex === undefined ? null : preserve(marine.wind_wave_direction?.[mIndex]),
      swellHeight: mIndex === undefined ? null : preserve(marine.swell_wave_height?.[mIndex]),
      swellPeriod: mIndex === undefined ? null : preserve(marine.swell_wave_period?.[mIndex]),
      swellPeakPeriod:
        mIndex === undefined ? null : preserve(marine.swell_wave_peak_period?.[mIndex]),
      swellDir: mIndex === undefined ? null : preserve(marine.swell_wave_direction?.[mIndex]),
      currentVelocity:
        mIndex === undefined ? null : preserve(marine.ocean_current_velocity?.[mIndex]),
      currentDir: mIndex === undefined ? null : preserve(marine.ocean_current_direction?.[mIndex]),
      sst: mIndex === undefined ? null : preserve(marine.sea_surface_temperature?.[mIndex]),
      seaLevelHeightMsl:
        mIndex === undefined ? null : preserve(marine.sea_level_height_msl?.[mIndex]),
      windSpeed: fIndex === undefined ? null : preserve(forecast.wind_speed_10m?.[fIndex]),
      windGust: fIndex === undefined ? null : preserve(forecast.wind_gusts_10m?.[fIndex]),
      windDir: fIndex === undefined ? null : preserve(forecast.wind_direction_10m?.[fIndex]),
      precipitation: fIndex === undefined ? null : preserve(forecast.precipitation?.[fIndex]),
      weatherCode: fIndex === undefined ? null : preserve(forecast.weather_code?.[fIndex]),
      visibility: fIndex === undefined ? null : preserve(forecast.visibility?.[fIndex]),
      uv: fIndex === undefined ? null : preserve(forecast.uv_index?.[fIndex]),
      airTemperature: fIndex === undefined ? null : preserve(forecast.temperature_2m?.[fIndex]),
    };
  });

  return { beachId: beach.id, beachSlug: beach.slug, series };
}
