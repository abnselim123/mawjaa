# Security review

This is the Phase 9 source and test review of the Mawja backend, not an
independent penetration test. The review covers API validation, database access,
authentication and authorization, logging, rate limits, deployment headers,
account lifecycle, AI data handling, and dependency advisories.

## Authentication and session protection

Mawja uses strategy (b): short-lived JWT access tokens (15 minutes by default)
and rotating refresh tokens. Access tokens are returned in the login response;
the random refresh token is only in an `HttpOnly`, `SameSite=Strict` cookie
scoped to `/api/v1/auth`, and is `Secure` in production. Refresh token hashes,
families, expirations, and use/revocation timestamps are stored in MySQL; raw
refresh tokens are not persisted. Reuse of a consumed token revokes its family.
Protected requests reload the user from the database so deactivation and role
changes take effect immediately.

Refresh and logout require a CSRF header. Its readable CSRF cookie contains a
nonce and HMAC bound to the HTTP-only refresh cookie; the values are compared
with timing-safe checks. This is not an unsigned double-submit token.

Passwords use bcrypt cost 12 and must be at least 12 characters with letters
and digits. Verification and password-reset tokens are random, single-use,
expiring values; only SHA-256 hashes are stored. New registrations remain
unverified until the emailed verification token is redeemed; its default
expiry is 24 hours. Failed-login counts and lockout timestamps are persisted.
Production rejects the development JWT secret and now requires `API_BASE_URL`
to use HTTPS, protecting verification and reset links.

## Authorization, privacy, and auditability

The only roles are `admin`, `citizen`, and `lifeguard`. Registration requires
`email`, `password`, `display_name`, and `lang`; `first_name` and `last_name`
are optional. Its strict schema rejects extra fields, including a supplied
role, and the service hard-codes new accounts to `citizen`; client-supplied
role and user IDs are never trusted. Existing email addresses and concurrent
duplicate inserts receive the same generic `202` response as new registrations;
duplicates do not enqueue another verification email. Email verification is
required before favorites or account-linked subscriptions can be saved.

Lifeguard API access and Socket.io room joins check current
`lifeguard_assignments`; an unassigned beach is not accessible. Public beach
rooms are available without authentication, while lifeguard and admin rooms
are restricted by role and assignment. Admin endpoints prevent demotion or
deactivation of the last active admin. Admin writes create audit records.

Citizen account deletion removes favorites, linked subscriptions, queued
personal email, refresh tokens, and verification/reset tokens. Incident and
density records remain for operational history with user references set to
`NULL`; the audit actor reference also becomes `NULL`.

## Input validation and database access

Client-provided body, query, and path data on API operations is validated with
Zod before service use. Schemas constrain roles, enums, identifiers, lengths,
pagination, and resource-specific fields; registration and profile schemas are
strict. The response error shape is centralized and hides internal exception
messages for server errors. Sensitive resource lookups use 404 where revealing
resource existence is unnecessary.

Raw SQL values use placeholders, and inserts/updates use Knex query-builder
bindings. Dynamic SQL identifiers are restricted to internal constants or
schema-validated profile fields; snapshot-retention IDs are still bound as
placeholders. No client-supplied SQL fragment is interpolated.

## HTTP, rate limits, and logging

Helmet is enabled, `X-Powered-By` is disabled, JSON and form bodies are limited
to 1 MiB, and credentialed CORS accepts only configured origins. Production
cookies are secure. Rate limits use Redis when available and bounded
process-local counters during outages. Local fallback is per-process, so
multi-instance deployments must keep Redis healthy for shared enforcement.
Express trusts one reverse proxy; deployment must ensure the API is reachable
only through that expected proxy so client IP-based limits cannot be spoofed.

Pino request logs omit bodies and headers. URL query values named `token`,
`access_token`, `refresh_token`, or `password`, and path-based unsubscribe
tokens, are redacted in both serialized request fields and success/error log
messages. Error logs include status/code/request ID, not submitted credentials.
Anthropic keys and prompts are never logged; AI receives weather/risk context,
not user email or other personal data.

## Findings and remediation

- **Resolved — dependency advisories:** the initial `npm audit` identified
  vulnerable dependency versions. Nodemailer, node-cron, Zod, and the
  Node-20-compatible Vitest toolchain were upgraded. The final full and
  production-only audits both reported zero vulnerabilities.
- **Resolved — stale CSRF documentation:** the earlier description called the
  CSRF token plain double-submit. The implementation and this document now
  describe the signed, refresh-cookie-bound token accurately.
- **Resolved — secret-bearing request log messages:** although the Pino request
  serializer redacted sensitive URL values, custom success/error messages used
  the unredacted URL. Both now share the redaction helper, with regression tests
  for query tokens, passwords, and unsubscribe tokens.
- **Resolved — HTTPS reset/verification links:** production configuration now
  fails fast if `API_BASE_URL` is not HTTPS.
- **Resolved — AI budget degraded-mode accounting:** local accounting now
  retains reservations made before Redis becomes unavailable, so settlement
  does not undercount usage during the fallback.
- **Residual deployment consideration — Redis outage:** per-process fallback
  limits do not coordinate across multiple API instances. Alert on Redis
  availability and restore it promptly.
- **Residual deployment consideration — proxy trust:** `trust proxy` is set to
  one hop. Keep the application behind exactly the expected trusted proxy.

## Verification

The automated suite covers the auth and role flows, registration role
injection, account deletion, refresh rotation/CSRF, last-admin protection,
lifeguard beach isolation, Socket.io access, AI PII exclusion and fallback,
rate-limited cron refresh authorization, and secret URL redaction. Coverage is
enforced at 80% line coverage separately for risk, alerts, AI, and auth modules.
Latest line coverage: risk 93.33%, alerts 89.96%, AI 94.05%, auth 87.12%
(91.23% overall; branch coverage 78.21%). Remaining unverified critical paths:

- Real MySQL migration/transaction/upsert behavior and the Compose-backed
  end-to-end loop; the integration workflow uses a stateful SQL-compatible
  adapter.
- Live network behavior against Open-Meteo, Anthropic, SMTP, and a Web Push
  provider; their success/failure paths are tested with mocks and fixtures.
- Shared rate-limit and AI-budget behavior across multiple API instances during
  a Redis outage; fallback counters are intentionally process-local.

`npm audit` and `npm audit --omit=dev` were clean at the Phase 9 verification.

The Supertest end-to-end workflow uses a stateful SQL-compatible test adapter;
it does not replace a real MySQL run. Docker was unavailable in the
verification environment, so fresh Compose startup and live migration checks
remain unverified.
