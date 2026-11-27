# Open-Meteo ingestion

The ingestion service requests seven days of hourly data using
`timezone=Africa/Cairo`. Beach coordinates are grouped into batches of 50.
It calls the Marine and Forecast APIs in parallel for each batch.

## Marine variables

- `wave_height`
- `wave_period`
- `wave_direction`
- `swell_wave_height`
- `swell_wave_period`
- `swell_wave_direction`
- `ocean_current_velocity`
- `ocean_current_direction`
- `sea_surface_temperature`

## Forecast variables

- `wind_speed_10m`
- `wind_gusts_10m`
- `wind_direction_10m`
- `precipitation`
- `weather_code`
- `visibility`
- `uv_index`
- `temperature_2m`

Null hourly values are preserved. API timestamps are converted to UTC ISO
timestamps before the normalized series is cached or stored. Raw merged data
is retained in `forecast_snapshots.payload`.

Each normalized beach series is cached for 900 to 1800 seconds. If Redis or an
external source is unavailable, `getBeachForecast()` returns the newest stored
snapshot with `stale: true` and `snapshotAgeSeconds`.
