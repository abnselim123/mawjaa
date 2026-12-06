# REST and realtime API

## Base URL, language, and errors

Versioned routes use `/api/v1`; local base URL is `http://localhost:3000`.
`GET /health` and `GET /docs` are outside the versioned API. Swagger UI is at
`/docs`, and its source is [`openapi.yaml`](./openapi.yaml).

Send `Accept-Language: ar` / `en` or `?lang=ar|en` to select the preferred
language. Responses still include Arabic and English for user-facing text.
Timestamps are ISO-8601 UTC. Weather source requests use `Africa/Cairo` and
normalized values are converted to UTC.

Errors use this shape:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "A human-readable error",
    "details": {}
  }
}
```

Public cached GET endpoints return `Cache-Control` and `ETag` where applicable;
Redis TTLs are generally 15 minutes (risk model metadata: 30 minutes).
Forecast, safest beach, nearest-help, AI, and subscription endpoints apply
stricter limits than the general API limit. When Redis is down, rate limits
fall back to bounded per-process counters, so multi-instance enforcement is
not shared until Redis recovers.

## Endpoint catalog

All paths below are relative to `/api/v1`.

### Public

| Method and path                                 | Purpose                                                                                                                    |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `GET /`                                         | API name and version                                                                                                       |
| `GET /forecast?sea=&governorate=&hour=`         | Map risk per active beach; hour offset 0–72                                                                                |
| `GET /beaches?sea=&governorate=&limit=&offset=` | Active beach metadata                                                                                                      |
| `GET /beaches/:slug`                            | One beach's bilingual metadata                                                                                             |
| `GET /beaches/:slug/forecast`                   | Conditions, hourly risks (up to 72 h), outlook (up to 7 days), factors, best window, trends, lifeguard status, stale state |
| `GET /beaches/safest?lat=&lng=&limit=`          | Lowest risk beaches; distance breaks risk ties when coordinates are supplied                                               |
| `GET /help/nearest?beach=:slug` or `?lat=&lng=` | Listed lifeguard stations, ambulance points and hospitals, plus Egypt emergency numbers                                    |
| `GET /alerts/feed?since=&limit=&offset=`        | Risk-level changes and unexpired announcements                                                                             |
| `GET /danger-zones?beach=`                      | Active lifeguard-marked zones (green/yellow/red) for all beaches or one beach; cached for 15 seconds                       |
| `GET /meta/risk-model`                          | Active risk weights, thresholds, missing-data policy and floors                                                            |
| `POST /ai/advice`                               | Public, rate-limited personalized explanation; Claude or deterministic fallback                                            |
| `POST /alerts/subscribe`                        | Anonymous email or web-push subscription; optional bearer identity                                                         |
| `DELETE /alerts/unsubscribe/:token`             | Unsubscribe with the unguessable token                                                                                     |
| `POST /alerts/unsubscribe/:token`               | One-click email unsubscribe                                                                                                |
| `GET /alerts/unsubscribe/:token`                | Email-client one-click unsubscribe compatibility                                                                           |
| `GET /alerts/vapid-public-key`                  | Web Push public key, or `null` when not configured                                                                         |
| `POST /cron/refresh`                            | External refresh; requires `X-Cron-Secret`                                                                                 |

Nearest-help reports distances for resources recorded in the database; it
cannot guarantee a service is open or that its contact data is current.

### Authentication

| Method and path                  | Purpose                                                              |
| -------------------------------- | -------------------------------------------------------------------- |
| `POST /auth/register`            | Register a citizen; rejects role fields                              |
| `POST /auth/verify-email`        | Consume a verification token                                         |
| `POST /auth/resend-verification` | Queue another verification email; generic response                   |
| `POST /auth/login`               | Verify credentials; returns access JWT and sets refresh/CSRF cookies |
| `POST /auth/refresh`             | Rotate refresh token; requires refresh cookie and CSRF cookie/header |
| `POST /auth/logout`              | Revoke refresh token; requires refresh cookie and CSRF cookie/header |
| `GET /auth/me`                   | Authenticated account profile                                        |
| `PATCH /auth/me`                 | Change own display name, language, or default user type              |
| `DELETE /auth/me`                | Citizen self-deletion and personal-data cleanup                      |
| `POST /auth/forgot-password`     | Queue reset instructions with generic response                       |
| `POST /auth/reset-password`      | Consume single-use reset token and revoke refresh tokens             |

Protected REST requests use `Authorization: Bearer <accessToken>`. Login and
refresh responses set `mawja_refresh` (`HttpOnly`) and `mawja_csrf` (readable,
signed and bound to the refresh token) cookies. For refresh/logout, pass the
CSRF cookie value in `X-CSRF-Token`.

### Citizen

| Method and path                | Purpose                                          |
| ------------------------------ | ------------------------------------------------ |
| `GET /me/favorites`            | List own saved beaches                           |
| `POST /me/favorites`           | Save favorite; requires verified email           |
| `DELETE /me/favorites/:slug`   | Remove own favorite                              |
| `GET /me/favorites/forecast`   | Current risk for own favorites                   |
| `GET /me/subscriptions`        | List own linked subscriptions                    |
| `POST /me/subscriptions`       | Add linked subscription; requires verified email |
| `DELETE /me/subscriptions/:id` | Remove own subscription                          |

### Lifeguard

| Method and path                      | Purpose                                                                                      |
| ------------------------------------ | -------------------------------------------------------------------------------------------- |
| `POST /density-reports`              | Submit a density report for an assigned beach                                                |
| `POST /incidents`                    | Record an incident for an assigned beach and link its closest available forecast snapshot    |
| `GET /incidents`                     | List the signed-in lifeguard's own submitted incidents                                       |
| `POST /lifeguard/danger-zones`       | Mark a green/yellow/red zone (centre, radius 20-500 m, optional note) near an assigned beach |
| `PATCH /lifeguard/danger-zones/:id`  | Change the level, note, radius or position of a zone on an assigned beach                    |
| `DELETE /lifeguard/danger-zones/:id` | Remove a zone (soft delete)                                                                  |
| `GET /lifeguard/my-beaches`          | Assigned beach risk/trends/help and recent crowd reports                                     |
| `GET /ai/brief/beach/:slug`          | Beach-level brief for an assigned beach                                                      |

### Admin

| Method and path                                  | Purpose                                                                    |
| ------------------------------------------------ | -------------------------------------------------------------------------- |
| `GET /ai/brief?hours=`                           | Admin-only coastwide operational brief                                     |
| `GET /admin/deployment?hours=`                   | Code-ranked rescue-team deployment priorities plus AI narrative            |
| `GET, POST /admin/users`                         | List users; create citizen/lifeguard (lifeguard requires beach assignment) |
| `GET, DELETE /admin/users/:userId`               | Inspect or deactivate account (DELETE deactivates)                         |
| `PATCH /admin/users/:userId/profile`             | Update profile fields                                                      |
| `PATCH /admin/users/:userId/role`                | Set admin/citizen/lifeguard role and assignments                           |
| `POST /admin/users/:userId/force-reset`          | Queue reset email and revoke refresh tokens                                |
| `GET /admin/incidents`                           | Paginated incident list                                                    |
| `GET /admin/incidents/analysis`                  | Incidents grouped by severity and linked risk level                        |
| `GET, POST /admin/announcements`                 | List or create announcements                                               |
| `PUT, DELETE /admin/announcements/:id`           | Update or remove announcement                                              |
| `GET, PUT /admin/risk-config`                    | Read or publish a validated versioned model                                |
| `GET /admin/risk-config/history`                 | Paginated version history                                                  |
| `POST /admin/risk-config/rollback`               | Create a new active version from a prior version                           |
| `GET /admin/audit-log`                           | Paginated audit history                                                    |
| `GET, POST /admin/beaches`                       | List/create beaches                                                        |
| `GET, PUT, DELETE /admin/beaches/:id`            | Read/update/deactivate beach                                               |
| `GET, POST /admin/lifeguard-stations`            | List/create listed lifeguard stations                                      |
| `GET, PUT, DELETE /admin/lifeguard-stations/:id` | Read/update/deactivate station                                             |
| `GET, POST /admin/ambulance-points`              | List/create ambulance points                                               |
| `GET, PUT, DELETE /admin/ambulance-points/:id`   | Read/update/deactivate ambulance point                                     |
| `GET, POST /admin/hospitals`                     | List/create hospitals                                                      |
| `GET, PUT, DELETE /admin/hospitals/:id`          | Read/update/deactivate hospital                                            |

Admin writes are audited. Admin changes cannot demote or deactivate the last
active administrator. Lifeguards receive 404 for attempts to use assigned-beach
routes on an unassigned beach where revealing the beach would be inappropriate.

## Socket.IO

Connect Socket.IO to the same origin as the API. A client may supply the
short-lived JWT in `auth.token` during the handshake. Anonymous clients are
allowed only the global public stream and public beach rooms.

| Room               | Who may join                                                               | Join event                                   |
| ------------------ | -------------------------------------------------------------------------- | -------------------------------------------- |
| `risk:global`      | All connected clients (automatically joined)                               | Automatic                                    |
| `beach:<slug>`     | Public clients, citizens, lifeguards and admins                            | `join:beach` with `{ "slug": "<slug>" }`     |
| `lifeguard:<slug>` | Lifeguard assigned to that active beach; admins do not join via this event | `join:lifeguard` with `{ "slug": "<slug>" }` |
| `risk:admin`       | Admin only                                                                 | `join:admin`                                 |

Successful joins acknowledge `{ "ok": true, "room": "..." }`; invalid,
unauthorized, missing, or unavailable rooms acknowledge an error code. Beach
rooms validate an active beach. Lifeguard assignment is looked up from MySQL
at join time. Admins receive risk events in their admin room and public beach
rooms; the lifeguard room is assignment-scoped.

### `risk:update`

Emitted when the current risk level changes:

```json
{
  "beachSlug": "agami",
  "oldLevel": "green",
  "newLevel": "orange",
  "score": 62,
  "time": "2026-11-21T14:00:00.000Z"
}
```

Clients without sockets can poll `/alerts/feed?since=<UTC ISO timestamp>`.
See [Socket.IO implementation reference](./realtime.md) and
[OpenAPI 3 spec](./openapi.yaml).

## Postman

Import [`Mawja.postman_collection.json`](../postman/Mawja.postman_collection.json).
Set `baseUrl`, then supply `adminToken`, `citizenToken`, and `lifeguardToken`
after authenticating accounts with their respective roles. Requests are grouped
by public/auth/citizen/lifeguard/admin/cron access. For refresh/logout, the
Postman cookie jar stores cookies from login; set `csrfToken` to the readable
`mawja_csrf` cookie value for the `X-CSRF-Token` header.
