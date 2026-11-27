# Backend proposal-compliance matrix

## Reading this matrix

The original proposal's exact headings for the "five objectives" and the
lettered A–F sections are not present in the repository. This matrix therefore
maps the five objective themes and A–F groupings to the backend requirements
in the project brief and its follow-up phases. If the proposal document has
different literal titles, retain the evidence/status rows and align those
titles against the source before final submission.

**Status:** **done** means the backend contract/code is present; **partial**
means some named requirement, production verification, or source-data
qualification remains; **missing** means no implementation was found.
Documentation alone is not counted as production infrastructure verification.

## Five objective themes

| Objective theme from the supplied brief                                             | Status      | Implementation evidence / caveat                                                                                                                                                                                                                                                                                                                  |
| ----------------------------------------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Collect and serve marine/weather forecasts for Egyptian coastal beaches          | **partial** | Open-Meteo batching, normalization, snapshots, cache and stale fallback: [`src/modules/ingestion/`](../src/modules/ingestion/), [`docs/ingestion.md`](./ingestion.md). Seeded beaches are reference points awaiting map verification; no local buoy network is connected.                                                                         |
| 2. Produce a transparent, deterministic beach risk forecast                         | **partial** | Pure rules, score/factor reasons, levels, safety floors, confidence and estimated rip signal: [`src/modules/risk/riskEngine.js`](../src/modules/risk/riskEngine.js), [`config/risk-weights.json`](../config/risk-weights.json). Code is implemented; defaults are not scientifically validated on representative local incident/exposure data.    |
| 3. Notify the public/officials and support emergency response                       | **partial** | Email queue, Web Push, level-change logs, cooldown/hysteresis, and Socket.IO: [`src/modules/alerts/`](../src/modules/alerts/), [`src/realtime/`](../src/realtime/). SMS is future work; safety-service data requires local verification.                                                                                                          |
| 4. Provide a stable bilingual integration API for the separately built client       | **done**    | Versioned REST, validation, caching, auth, OpenAPI/Swagger and Postman collection: [`src/modules/api.routes.js`](../src/modules/api.routes.js), [`docs/openapi.yaml`](./openapi.yaml), [`postman/Mawja.postman_collection.json`](../postman/Mawja.postman_collection.json). Socket contract is documented in [`docs/realtime.md`](./realtime.md). |
| 5. Operate the service securely and reliably with auditable role-specific workflows | **partial** | Security controls, roles, DB migrations, degraded paths, CI-style tests and retention are implemented. Fresh Docker/MySQL and live cloud operation were not verified in the authoring environment; Redis fallback rate limits are process-local.                                                                                                  |

## Technical Approach A–D

| Section            | Status      | Evidence / qualification                                                                                                                                                                                                                                                               |
| ------------------ | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. Data collection | **partial** | Marine and Forecast APIs, retry/chunk behavior, null preservation, UTC snapshots, stale serving: [`src/modules/ingestion/`](../src/modules/ingestion/). Seven-day model outlook is available; paid/commercial rights and measured buoy truth are not bundled.                          |
| B. Risk model      | **partial** | Configurable deterministic factors, bands, safety floors, bilingual reasons and series/trend helpers: [`src/modules/risk/riskEngine.js`](../src/modules/risk/riskEngine.js), [`docs/risk-model.md`](./risk-model.md). Incident analysis exists; scientific calibration is outstanding. |
| C. Alerts          | **partial** | Email queue and retries, Web Push, subscriptions, worsening-only delivery, cooldown/hysteresis, alert feed and sockets: [`src/modules/alerts/`](../src/modules/alerts/), [`src/realtime/socket.js`](../src/realtime/socket.js). SMS delivery is not implemented.                       |
| D. Integration     | **done**    | REST and Socket.IO are versioned/documented for an external React team; `/docs`, OpenAPI and importable Postman cover the API. No frontend is included by design.                                                                                                                      |

## Architecture sections A–F

The brief lists more than six implementation areas; the matrix groups security
and test evidence alongside the infrastructure section where the original
lettered headings were unavailable.

| Section                            | Status      | Evidence / qualification                                                                                                                                                                                                                                                                                                             |
| ---------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A. Express REST API                | **done**    | Testable app/server split, `/api/v1`, Zod validation, Helmet, CORS allowlist and consistent errors: [`src/app.js`](../src/app.js), [`src/modules/`](../src/modules/).                                                                                                                                                                |
| B. Modular services / gateway      | **done**    | Ingestion, public, risk, auth, alerts, AI, help, admin, citizen and lifeguard modules: [`src/modules/`](../src/modules/). It is an in-process service architecture, not a separately deployed API gateway/microservice mesh.                                                                                                         |
| C. Socket.IO                       | **done**    | Authenticated handshake, public global/beach rooms, assigned-lifeguard/admin room checks, `risk:update`: [`src/realtime/socket.js`](../src/realtime/socket.js), [`src/realtime/roomAuthorization.js`](../src/realtime/roomAuthorization.js).                                                                                         |
| D. Docker                          | **partial** | Multi-stage non-root [`Dockerfile`](../Dockerfile) and [`docker-compose.yml`](../docker-compose.yml) with MySQL/Redis health checks exist. A fresh Compose-up was not executed because Docker was unavailable.                                                                                                                       |
| E. MySQL 8 / migrations            | **partial** | Knex migrations and seeds, InnoDB domain tables, indexes and daily snapshot aggregates exist: [`src/db/migrations/`](../src/db/migrations/), [`src/db/seeds/`](../src/db/seeds/). Live fresh/upgrade migration runs were not possible in the verification environment.                                                               |
| F. Redis, security, and resilience | **partial** | Cache, rate limits, refresh lock and AI budget use Redis with graceful/degraded paths: [`src/services/cache/`](../src/services/cache/), [`src/middleware/rateLimit.js`](../src/middleware/rateLimit.js). Local fallback limits are per-process; high-availability shared limits need Redis. See [`docs/security.md`](./security.md). |
| Automated tests and performance    | **partial** | Vitest/Supertest tests cover risk/auth/alerts/AI, degraded upstreams, cache headers, retention and a complete mocked API workflow. More than 80% line coverage is enforced for risk/alerts/AI/auth. The e2e DB adapter is not real MySQL; Redis-down multi-instance and production latency are not measured.                         |

## Product and proposal deliverables

| Deliverable                                        | Status      | Module / file                                                                                                                                                                                                                                                                                                                                            |
| -------------------------------------------------- | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Beach map metadata and coordinates                 | **partial** | `GET /api/v1/beaches`, seed reference data and admin CRUD: [`src/modules/public/public.routes.js`](../src/modules/public/public.routes.js), [`src/db/seeds/001_mawja_reference_data.js`](../src/db/seeds/001_mawja_reference_data.js). All seed locations/directions need local map verification; no frontend map is included.                           |
| Per-beach risk map feed and factor breakdown       | **done**    | `GET /api/v1/forecast`: [`src/modules/public/public.service.js`](../src/modules/public/public.service.js).                                                                                                                                                                                                                                               |
| Current conditions, hourly forecast, 7-day outlook | **done**    | `GET /api/v1/beaches/:slug/forecast`: [`src/modules/public/public.service.js`](../src/modules/public/public.service.js). Upstream model output, not measured conditions.                                                                                                                                                                                 |
| Trend warnings and best swimming window            | **done**    | [`src/modules/risk/riskEngine.js`](../src/modules/risk/riskEngine.js); surfaced from public beach forecast. Only Green daylight hours qualify for the best window.                                                                                                                                                                                       |
| Safest beaches                                     | **done**    | `GET /api/v1/beaches/safest`, score ordering with optional distance tie-break: [`src/modules/public/public.service.js`](../src/modules/public/public.service.js).                                                                                                                                                                                        |
| Nearest help and emergency numbers                 | **partial** | `GET /api/v1/help/nearest`, haversine ranking and emergency numbers: [`src/modules/public/public.service.js`](../src/modules/public/public.service.js), [`src/utils/haversine.js`](../src/utils/haversine.js). Accuracy depends on locally maintained station/hospital/ambulance records.                                                                |
| Alert subscriptions                                | **done**    | Anonymous and verified-account email/Web Push subscription, unsubscribe, stale push cleanup: [`src/modules/alerts/`](../src/modules/alerts/). SMS is missing/future work.                                                                                                                                                                                |
| Alert feed and socket updates                      | **done**    | `GET /api/v1/alerts/feed`, `alert_log`, and Socket.IO `risk:update`: [`src/modules/public/public.service.js`](../src/modules/public/public.service.js), [`src/modules/alerts/refresh.service.js`](../src/modules/alerts/refresh.service.js), [`src/realtime/socket.js`](../src/realtime/socket.js).                                                      |
| Official/admin dashboard API                       | **done**    | Admin deployment ranking is code-computed and AI only narrates; incidents/analysis, announcements, risk config, users and audit log are available: [`src/modules/admin/admin.routes.js`](../src/modules/admin/admin.routes.js), [`src/modules/ai/brief.service.js`](../src/modules/ai/brief.service.js). Frontend dashboard is not part of this backend. |
| Email alerts and authentication mail               | **partial** | Bilingual templates and retried `email_queue` worker: [`src/modules/alerts/emailQueueWorker.js`](../src/modules/alerts/emailQueueWorker.js), [`src/modules/auth/auth.service.js`](../src/modules/auth/auth.service.js). Delivery requires production SMTP and has not been tested against a live provider.                                               |
| AI advisory                                        | **done**    | Server-side Claude with validation, danger guards, token budget, cache and rule-based fallback: [`src/modules/ai/`](../src/modules/ai/). A missing key intentionally selects fallback.                                                                                                                                                                   |
| Audit/security report and API contract             | **done**    | [`docs/security.md`](./security.md), [`docs/openapi.yaml`](./openapi.yaml), [`docs/api.md`](./api.md), and Postman collection.                                                                                                                                                                                                                           |
| Snapshot retention and daily archive               | **done**    | Configurable archive-before-prune job and migration: [`src/jobs/snapshotRetention.js`](../src/jobs/snapshotRetention.js), [`src/db/migrations/20261121000007_phase9_indexes_and_forecast_archive.js`](../src/db/migrations/20261121000007_phase9_indexes_and_forecast_archive.js). Live MySQL execution remains unverified.                              |

## Deliberate differences from the initial proposal

- **Roles:** the early role list included `supervisor`. It was explicitly
  replaced with the final roles `admin`, `citizen`, and `lifeguard`. Supervisor
  does not exist in current migrations, validation, or role checks. Coastwide
  operational controls are admin-only.
- **Auth:** the implementation uses short-lived bearer access JWTs with
  rotating refresh tokens in HTTP-only cookies, plus a signed CSRF token. It
  does not use a server-side session-cookie-only strategy.
- **AI:** Claude can explain and prioritize but cannot edit numeric risk scores,
  safety levels, or the code-computed deployment order. Without a usable model,
  deterministic fallback text is returned.
- **Optional integrations:** Anthropic and VAPID are optional at runtime;
  deterministic fallback/public API availability remains. Email requires SMTP
  configuration for delivery. SMS is not implemented.
- **Refresh scheduling:** built-in UTC `node-cron` runs by default. An external
  cron may replace just the refresh schedule using
  `RISK_REFRESH_SCHEDULE_ENABLED=false` and the secret endpoint; do not run both
  schedules.
- **Evidence:** full local automated tests passed, but Docker-backed MySQL
  migration/E2E and real external provider delivery were not verified. Do not
  claim those as completed acceptance evidence until run in an environment
  with Docker and provider test accounts.
