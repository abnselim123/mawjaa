import { env } from '../../config/env.js';

const MARINE_VARIABLES = [
  'wave_height',
  'wave_period',
  'wave_peak_period',
  'wave_direction',
  'wind_wave_height',
  'wind_wave_period',
  'wind_wave_peak_period',
  'wind_wave_direction',
  'swell_wave_height',
  'swell_wave_period',
  'swell_wave_peak_period',
  'swell_wave_direction',
  'ocean_current_velocity',
  'ocean_current_direction',
  'sea_surface_temperature',
  'sea_level_height_msl',
];

const FORECAST_VARIABLES = [
  'wind_speed_10m',
  'wind_gusts_10m',
  'wind_direction_10m',
  'precipitation',
  'weather_code',
  'visibility',
  'uv_index',
  'temperature_2m',
];

export class OpenMeteoClient {
  constructor({
    fetchImpl = globalThis.fetch,
    timeoutMs = 15000,
    retries = 3,
    baseDelayMs = 500,
  } = {}) {
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
    this.retries = retries;
    this.baseDelayMs = baseDelayMs;
  }

  async requestMarine(coordinates) {
    return this.request(env.OPEN_METEO_MARINE_URL, coordinates, MARINE_VARIABLES, {
      cell_selection: 'sea',
    });
  }

  async requestForecast(coordinates) {
    return this.request(env.OPEN_METEO_FORECAST_URL, coordinates, FORECAST_VARIABLES);
  }

  async request(baseUrl, coordinates, variables, extraParams = {}) {
    const params = new URLSearchParams({
      latitude: coordinates.map((item) => item.lat).join(','),
      longitude: coordinates.map((item) => item.lng).join(','),
      hourly: variables.join(','),
      timezone: env.OPEN_METEO_TIMEZONE,
      forecast_days: '7',
      ...extraParams,
    });
    if (env.OPEN_METEO_API_KEY) params.set('apikey', env.OPEN_METEO_API_KEY);

    const url = `${baseUrl}?${params.toString()}`;

    for (let attempt = 0; attempt <= this.retries; attempt += 1) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), this.timeoutMs);

      try {
        const response = await this.fetchImpl(url, { signal: controller.signal });

        if (response.ok) {
          return await response.json();
        }

        if (response.status === 429) {
          if (attempt === this.retries) {
            throw new Error(`Open-Meteo rate limit exceeded (429) for ${baseUrl}`);
          }
          const retryAfter = Number(response.headers?.get?.('retry-after'));
          const delay =
            Number.isFinite(retryAfter) && retryAfter > 0
              ? retryAfter * 1000
              : this.baseDelayMs * 2 ** attempt;
          await this.sleep(delay);
          continue;
        }

        if (response.status >= 500 && attempt < this.retries) {
          await this.sleep(this.baseDelayMs * 2 ** attempt);
          continue;
        }

        const body = await response.text().catch(() => '');
        throw new Error(`Open-Meteo request failed (${response.status}): ${body.slice(0, 500)}`);
      } catch (error) {
        if (error.name === 'AbortError' && attempt < this.retries) {
          await this.sleep(this.baseDelayMs * 2 ** attempt);
          continue;
        }
        if (attempt < this.retries && /fetch failed|network/i.test(error.message)) {
          await this.sleep(this.baseDelayMs * 2 ** attempt);
          continue;
        }
        throw error;
      } finally {
        clearTimeout(timeout);
      }
    }

    throw new Error(`Open-Meteo request exhausted retries for ${baseUrl}`);
  }

  sleep(milliseconds) {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
  }
}
