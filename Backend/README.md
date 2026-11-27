# Mawja Backend (موجة)

Mawja is a backend-only sea-safety forecasting API for Egypt's Mediterranean
and Red Sea coastlines, including the Gulfs of Suez and Aqaba. It combines
weather and marine forecasts with a transparent, deterministic risk model.
The API is bilingual (Arabic and English); the React frontend is maintained
separately.

> **Safety and data note:** risk results are forecasts, not measurements or
> guarantees of safety. Open-Meteo model data is not a local buoy network.
> Rip-current output is an explicitly labelled heuristic estimate.

## Architecture

```mermaid
flowchart LR
  Client[Web / mobile clients] -->|HTTPS REST /api/v1| API[Express API]
  Client <-->|Socket.IO risk:update| Socket[Realtime gateway]
  API --> Public[Public API services]
  API --> Roles[Auth, citizen, lifeguard and admin modules]
  Public --> Risk[Deterministic risk engine]
  Risk --> Config[Risk config: MySQL with JSON fallback]
  API --> Cache[Redis cache, locks and rate limits]
  API --> DB[(MySQL 8)]
  Scheduler[node-cron: refresh, mail and retention] --> Ingest[Open-Meteo ingestion]
  Ingest --> Marine[Open-Meteo Marine API]
  Ingest --> Weather[Open-Meteo Forecast API]
  Ingest --> DB
  Ingest --> Cache
  Scheduler --> Risk
  Risk --> DB
  Risk --> Socket
  Risk --> Alerts[Alert service]
  Alerts --> Queue[MySQL email_queue]
  Queue --> SMTP[SMTP]
  Alerts --> Push[Web Push / VAPID]
  API --> Claude[Anthropic Claude, optional]
  Claude --> API
  API --> Help[Nearest listed safety services]
  Help --> DB
```

The Node.js service uses Express, Knex/mysql2, MySQL 8, Redis, Socket.io,
node-cron, Zod, Pino, Vitest/Supertest, and the official Anthropic SDK. AI
advice can fall back to deterministic text when no API key is configured.

## Run locally

Requirements: Node.js 20+, npm, Docker, and Docker Compose.

```powershell
Copy-Item .env.example .env
# Set unique local DB/JWT passwords in .env; optionally set admin seed values.
npm ci
# The sample .env is Compose-oriented; the Node process runs on your host.
# Set DB_HOST=localhost and REDIS_URL=redis://localhost:6379 in .env.
docker compose up -d mysql redis
npm run migrate
npm run seed
npm run dev
```

For running the entire stack in containers instead:

```powershell
Copy-Item .env.example .env
# Set DB_PASSWORD, DB_ROOT_PASSWORD, and JWT_SECRET in .env.
docker compose up --build
# In a second terminal, load reference beaches and optional development users:
docker compose exec api npm run seed
```

Compose starts MySQL and Redis with health checks, applies migrations before
starting the API, and exposes the API at `http://localhost:3000`. Compose does
not automatically seed beach data. The seed is idempotent. It creates an admin
only when both `ADMIN_EMAIL` and `ADMIN_PASSWORD` are set; sample accounts are
created only outside production when `DEV_SEED_PASSWORD` is set. The sample
lifeguard is assigned to Agami. See [seed coordinates](./docs/seed-verification.md).

Health check: `GET /health`. Interactive REST docs: `/docs`; the OpenAPI file is
also available at `/docs/openapi.yaml`.

## Environment variables

Copy `.env.example` to `.env`. Never commit the populated file or put server
credentials in frontend code. Defaults below describe development/Compose
defaults; configure secrets and public URLs for deployment.

| Variable                                                              | Purpose                                       | Default / notes                                                        |
| --------------------------------------------------------------------- | --------------------------------------------- | ---------------------------------------------------------------------- |
| `NODE_ENV`                                                            | Runtime environment                           | `development`; `test` and `production` supported                       |
| `PORT`                                                                | HTTP port                                     | `3000`                                                                 |
| `API_BASE_URL`                                                        | Public API URL used in email links            | `http://localhost:3000`; HTTPS required in production                  |
| `CORS_ORIGINS`                                                        | Comma-separated browser origin allowlist      | `http://localhost:5173`                                                |
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`             | MySQL connection                              | Compose uses host `mysql`, port `3306`, database/user `mawja`          |
| `DB_ROOT_PASSWORD`                                                    | Compose MySQL root password                   | Compose-only; change the example value                                 |
| `REDIS_URL`                                                           | Redis connection                              | `redis://redis:6379` in Compose                                        |
| `CACHE_TTL_SECONDS`                                                   | General cache TTL                             | `900`; weather series is clamped to 900–1800 seconds                   |
| `SNAPSHOT_RETENTION_DAYS`                                             | Forecast snapshot retention                   | `90`; accepted range 1–3650 days                                       |
| `RISK_REFRESH_SCHEDULE_ENABLED`                                       | Run built-in 30-minute risk refresh           | `true`; set `false` when an external scheduler triggers refreshes      |
| `RATE_LIMIT_WINDOW_MS`                                                | Default rate-limit window                     | `900000` (15 minutes)                                                  |
| `RATE_LIMIT_MAX`                                                      | Default requests per window                   | `100`; expensive routes have stricter limits                           |
| `JWT_SECRET`                                                          | Signs access tokens and CSRF signatures       | Set a unique secret of at least 32 characters; mandatory in production |
| `JWT_EXPIRES_IN`                                                      | Access-token TTL                              | `15m` (`5m`, `10m`, `15m` supported)                                   |
| `JWT_REFRESH_TOKEN_TTL_DAYS`                                          | Rotating refresh-cookie lifetime              | `30`; maximum 90                                                       |
| `AUTH_LOCKOUT_THRESHOLD`                                              | Failed logins before lockout                  | `5`; accepted range 3–20                                               |
| `AUTH_LOCKOUT_MINUTES`                                                | Login lockout duration                        | `15`                                                                   |
| `EMAIL_VERIFICATION_TTL_HOURS`                                        | Verification token lifetime                   | `24`                                                                   |
| `PASSWORD_RESET_TTL_MINUTES`                                          | Password reset token lifetime                 | `30`                                                                   |
| `CRON_SECRET`                                                         | External refresh header secret                | Optional; if set, at least 32 characters                               |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`                                       | Initial admin seed                            | Optional, but set together; never hard-code credentials                |
| `DEV_SEED_PASSWORD`                                                   | Shared sample citizen/lifeguard seed password | Optional; development/test only, minimum 12 characters                 |
| `ANTHROPIC_API_KEY`                                                   | Server-side Claude API key                    | Optional; AI endpoint uses fallback when absent                        |
| `CLAUDE_MODEL`                                                        | Claude model name                             | `claude-sonnet-5-5`                                                    |
| `AI_REQUEST_TIMEOUT_MS`                                               | Claude request timeout                        | `10000`                                                                |
| `AI_DAILY_TOKEN_BUDGET`                                               | AI daily token budget                         | `100000`                                                               |
| `OPEN_METEO_API_KEY`                                                  | Optional commercial Open-Meteo key            | Optional                                                               |
| `OPEN_METEO_MARINE_URL`                                               | Marine API endpoint                           | Official Marine API URL                                                |
| `OPEN_METEO_FORECAST_URL`                                             | Forecast API endpoint                         | Official Forecast API URL                                              |
| `OPEN_METEO_TIMEZONE`                                                 | Forecast request timezone                     | `Africa/Cairo`                                                         |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`                               | Web Push key pair                             | Optional; keep private key secret                                      |
| `VAPID_SUBJECT`                                                       | VAPID contact URI                             | Example `mailto:admin@example.com`                                     |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD` | Outbound SMTP transport                       | Optional; required for email delivery                                  |
| `SMTP_FROM`                                                           | Display sender for queued emails              | `Mawja <no-reply@example.com>`                                         |
| `RISK_WEIGHTS_PATH`                                                   | Checked-in default risk configuration         | `./config/risk-weights.json`                                           |

All stored timestamps and API timestamps use UTC. Weather requests use the
configured `Africa/Cairo` timezone and are normalized to UTC.

## npm scripts

| Command                                         | Purpose                                                         |
| ----------------------------------------------- | --------------------------------------------------------------- |
| `npm run dev`                                   | Start local API with Node watch mode                            |
| `npm start`                                     | Start production API                                            |
| `npm test`                                      | Run the Vitest suite                                            |
| `npm run test:coverage`                         | Run tests and per-module line-coverage gates                    |
| `npm run lint`                                  | ESLint on `src` and `tests`                                     |
| `npm run format`                                | Prettier-write JavaScript/JSON under `src` and `tests`          |
| `npm run migrate`                               | Apply pending Knex migrations                                   |
| `npm run seed`                                  | Run idempotent reference and configured user seeds              |
| `npm run import:public-safety -- <table> <csv>` | Import stations, ambulances, or hospitals from CSV              |
| `npm run demo:data`                             | Generate synthetic storm demonstration data; refuses production |

## Refresh and alerts

The built-in scheduler uses UTC and runs at startup:

1. Every 30 minutes it acquires a Redis lock, ingests Marine and Forecast
   hourly data for all active beaches in coordinate batches, stores snapshots,
   computes deterministic risk series, and persists hourly/current risk.
2. Current levels are compared with the previous state. Changes are written to
   `alert_log` and published as `risk:update`. Notifications are for worsening
   levels after the configured hysteresis and cooldown; email is queued and
   web push is sent via VAPID. Failures for individual beaches are logged and
   summarized; stale stored snapshots are served when new weather data fails.
3. The email queue is processed once a minute. Snapshot archive/pruning runs
   daily at 04:15 UTC.

For a platform scheduler, set `RISK_REFRESH_SCHEDULE_ENABLED=false` and call
`POST /api/v1/cron/refresh` with `X-Cron-Secret: <CRON_SECRET>`. Email queue and
retention jobs remain enabled inside the API. Do not schedule external refresh
alongside the built-in refresh.

## Roles

- **Admin:** coastline deployment view and brief; user/role/assignment
  management; incident analysis; announcements; risk configuration history and
  rollback; beach/help-resource CRUD; and audit log. Cannot deactivate or
  demote the last active admin.
- **Citizen:** manages their own profile, favorites and linked alert
  subscriptions. Email must be verified before favorites/subscriptions are
  saved. Registration always creates a citizen.
- **Lifeguard:** submits density reports and incidents and views their own
  incidents and assigned beaches. Reporting and beach-level operational briefs
  are restricted to assigned beaches.

Public visitors can read forecasts/beach safety information, request AI advice,
and subscribe anonymously to alerts. There is no supervisor role.

## More documentation

- [API guide and realtime reference](./docs/api.md)
- [Risk model explained](./docs/risk-model.md)
- [Authentication and role matrix](./docs/auth-and-roles.md)
- [Deployment guide](./docs/deployment.md)
- [Limitations and future work](./docs/limitations.md)
- [Proposal compliance table](./docs/proposal-compliance.md)
- [Socket.IO rooms and events](./docs/realtime.md)
- [Postman collection](./postman/Mawja.postman_collection.json)
- [Security review](./docs/security.md)
