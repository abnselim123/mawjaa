# Database decisions

## Risk hourly upsert strategy

`risk_hourly` has a unique key on `(beach_id, forecast_time)`. Recomputations
replace the latest score and metadata for that beach and forecast hour instead
of retaining multiple nearly identical rows. `computed_at` records the latest
calculation time. Use Knex upsert/merge for updates.

## AI advice cache

AI advice is cached in both Redis and the optional `ai_advice_cache` table.
Redis provides a short-lived fast cache; MySQL provides a durable fallback and
avoids losing generated advice when Redis is unavailable. The `request_hash`
key is a SHA-256 hash of the prompt inputs and language.

## Public-safety CSV import

Use `npm run import:public-safety -- <lifeguard_stations|ambulance_points|hospitals> <file.csv>`.

CSV columns:

- `name_ar` and `name_en` (required)
- `lat` and `lng` (required)
- `phone` (optional)
- `beach_id` (optional numeric ID)
- `beach_slug` (optional; resolved when `beach_id` is absent)
- `is_active` (optional, defaults to `true`)
