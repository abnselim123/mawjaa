# Geographical Data & Licenses

## Coastline and Land Mask

- **File:** `Backend/config/geo/egypt-land-mask.json`
- **Source:** Natural Earth 10m Physical Vectors (`ne_10m_land.geojson`, 1:10,000,000 scale)
- **Coverage:** Cropped to Egypt and neighbouring Red Sea / Gulf of Suez / Gulf of Aqaba / Mediterranean shores (`20.5°–33.5° N`, `23.0°–38.5° E`).
- **License:** Public Domain (CC0 / Natural Earth Terms of Use: free for commercial and non-commercial use without restriction).

## Open-Meteo Model Resolutions & Grid Snapping

To avoid redundant API requests for sampling points that fall inside the same numerical weather/wave model cell, `npm run grid:build` snaps and deduplicates sampling coordinates to the coarser Open-Meteo grid resolution:

- **Open-Meteo Marine API** (`wave_height`, `wave_period`, `wave_direction`, `swell_wave_*`, `ocean_current_*`, `sea_surface_temperature`):
  - Uses `cell_selection=sea`.
  - Underlying global/regional wave & ocean models operate at approximately `0.08°` (~8–9 km) to `0.0833°` (~9 km) grid spacing.
- **Open-Meteo Weather Forecast API** (`wind_speed_10m`, `wind_gusts_10m`, `wind_direction_10m`, `precipitation`, `weather_code`, `visibility`, `uv_index`, `temperature_2m`):
  - Seamless global/regional blend operates at approximately `0.1°` (~11 km) grid spacing.

Grid snapping resolution is configurable in `Backend/config/sea-grid-config.json` (`snapResolutionDeg`, default `0.08`).
