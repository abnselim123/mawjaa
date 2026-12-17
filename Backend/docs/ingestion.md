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

## Sea-Risk Field Grid & API Budget

- **Grid configuration:** [`config/sea-grid-config.json`](../config/sea-grid-config.json)
- **Generated grid:** [`config/sea-risk-grid.json`](../config/sea-risk-grid.json) (built via `npm run grid:build`)
- **Model resolutions:**
  - Marine (`cell_selection=sea`): ~`0.08°` (~8–9 km)
  - Weather Forecast: ~`0.1°` (~11 km)
- **Daily budget:** Open-Meteo's free non-commercial tier allows 10,000 API calls/day, where each coordinate in a batched request counts as 1 call weight per API endpoint. `GridIngestionService` tracks daily usage in Redis (`ingestion:budget:YYYY-MM-DD`, configurable `dailyBudgetLimit`, default 8,000) and automatically drops outermost offshore rings first (`20 km -> 12 km -> 6 km -> 3 km -> 1 km`) if remaining budget is constrained.
- **Schedule:** Hourly (`0 * * * *`), separate from the 30-minute beach refresh (`*/30 * * * *`).
- **Coastline attribution:** Shoreline data © OpenStreetMap contributors (`osmdata.openstreetmap.de` land-polygons), licensed under ODbL-1.0.
- **Open-sea mask:** Map layers are clipped to open water and exclude the Bardawil, Manzala, Burullus, and Mariout lagoons, along with enclosed lagoon water.
