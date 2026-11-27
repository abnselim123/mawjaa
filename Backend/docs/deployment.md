# Deployment guide

## Before deployment

Provision Node.js 20+ (or use the repository Dockerfile), MySQL 8, Redis, SMTP,
and optionally Anthropic and Web Push credentials. Use the private network
between API, database, and cache. Production requirements:

- Set `NODE_ENV=production`, `API_BASE_URL=https://<public-api-host>`, and
  `CORS_ORIGINS` to exact frontend origins (comma-separated).
- Generate a unique `JWT_SECRET` with at least 32 characters. Keep all database,
  SMTP, Anthropic, VAPID-private, and cron secrets in provider secret storage.
- Supply `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` for MySQL 8
  and `REDIS_URL` for Redis.
- Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` only for initial admin seeding.
  Remove/rotate seed credentials after the seed is complete.
- Apply `npm run migrate` as a one-off release/pre-deploy step before serving
  traffic. Do not edit historical migrations that have already run.
- Seed beaches/resources as a controlled one-off operation. `npm run seed` is
  idempotent. `DEV_SEED_PASSWORD` must not be set in production; the dev-user
  seed explicitly skips production.
- Keep one API instance unless the cron/queue topology has been reviewed.
  The risk-refresh job uses a Redis lock, but the per-instance cron scheduler
  also runs the queue and retention jobs.

## Render

1. Create a Docker Web Service from this repository or configure a Node service
   with `npm ci` and `npm start`. The repository Dockerfile runs as a non-root
   user; configure the platform's assigned `$PORT`.
2. Provision managed MySQL 8 and Redis reachable over private networking where
   available. Set all connection variables in the service's environment.
3. Configure a pre-deploy/release command `npm run migrate`. Seed reference
   data once with a controlled one-off job/console (`npm run seed`).
4. Add `API_BASE_URL`, `CORS_ORIGINS`, JWT, mail, VAPID, and optional AI secrets
   through the Render dashboard's secret environment configuration.
5. Add a health check at `/health`; use the platform's HTTPS endpoint for
   browser access and Socket.IO upgrades.
6. By default the API's own UTC scheduler refreshes every 30 minutes. To use
   Render Cron instead, set `RISK_REFRESH_SCHEDULE_ENABLED=false` on the web
   service and configure an HTTP cron call to the external refresh endpoint
   below. The email and snapshot-retention jobs continue in the API.

## Railway

1. Deploy the Dockerfile or use a Node service with Node 20+ and `npm start`.
2. Attach a managed MySQL 8-compatible service and Redis service; set the
   corresponding `DB_*` and `REDIS_URL` values in Railway variables. Confirm
   the selected database supports MySQL 8 features used by the migrations.
3. Configure a pre-deploy command or one-off job for `npm run migrate`, then
   seed only after migration.
4. Set the same production URL, CORS allowlist, secrets, SMTP, and optional
   Anthropic/VAPID variables described above.
5. Enable HTTPS/custom domain and websocket support. Configure an HTTP cron
   service only if the built-in refresh is disabled with
   `RISK_REFRESH_SCHEDULE_ENABLED=false`.

## AWS

1. Build/push the repository Docker image to ECR and run it as an ECS service
   (or another managed container runtime) behind an Application Load Balancer.
   The ALB listener should terminate HTTPS and support websocket connections.
2. Use RDS for MySQL 8 in private subnets and ElastiCache for Redis. Limit
   security-group access to the API's security group. Store credentials in
   Secrets Manager or Parameter Store, not task definitions or source.
3. Run migrations as a one-off ECS task/release step before deploying a
   version that depends on the new schema. Seed reference data via a separately
   authorized one-off task.
4. Store `JWT_SECRET`, DB/Redis credentials, SMTP password, VAPID private key,
   optional Anthropic key, and `CRON_SECRET` in Secrets Manager and inject them
   at runtime. Restrict IAM permissions to the exact secrets required.
5. Set health check path `/health`, public `API_BASE_URL`, CORS origins, and
   ALB idle timeout appropriate for Socket.IO. Keep DB and Redis off public
   subnets.
6. If using EventBridge Scheduler or another managed cron, set
   `RISK_REFRESH_SCHEDULE_ENABLED=false` and call the HTTP endpoint from a
   trusted network/service. Otherwise retain the built-in scheduler.

> **Database TLS note:** `knexfile.js` currently configures MySQL host, port,
> credentials, and UTC timezone, but does not configure a custom RDS CA/TLS
> bundle. Prefer private VPC connectivity and confirm transport requirements
> with the platform/security team; if verified TLS to MySQL is mandatory,
> extend the Knex/mysql2 SSL options and test certificate validation before
> production.

## External refresh cron

The route is `POST /api/v1/cron/refresh`, not `/cron/refresh` at the host root.
Set a long random `CRON_SECRET` (at least 32 characters) in the API secret
store. Configure a trusted scheduler to send:

```http
POST https://<api-host>/api/v1/cron/refresh
X-Cron-Secret: <secret-from-secret-store>
```

Schedule every 30 minutes. Never put the secret in a public URL, query string,
client application, or logged command. A missing server secret returns 503; an
invalid caller secret returns 401. Use exactly one refresh schedule: the
internal `node-cron` schedule or the external HTTP scheduler. The endpoint uses
the same Redis lock as internal refreshes.

## HTTPS and Socket.IO

Serve only HTTPS publicly. The API sets secure refresh cookies in production,
and requires `API_BASE_URL` to use HTTPS so email verification/reset links do
not downgrade to plaintext. Set CORS to explicit browser origins, not `*`.
The app trusts one proxy hop for client IP extraction; ensure the API cannot be
reached directly around that trusted proxy.

Expose Socket.IO on the same host/port and allow websocket upgrades. Browser
clients may use the authenticated socket handshake; public clients can join
only global and beach rooms.

## VAPID and SMTP

Generate a Web Push VAPID pair using the installed `web-push` CLI:

```powershell
npx web-push generate-vapid-keys
```

Store the resulting public key in `VAPID_PUBLIC_KEY`, the private key in
`VAPID_PRIVATE_KEY`, and a monitored contact URI such as
`mailto:ops@example.org` in `VAPID_SUBJECT`. Never publish the private key.
`GET /api/v1/alerts/vapid-public-key` returns only the public key.

Configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`,
`SMTP_PASSWORD`, and `SMTP_FROM`. The API queues mail and a worker attempts
delivery every minute with bounded retries. Monitor queue rows in `pending`
and `failed` states; an absent or unhealthy SMTP server does not turn a queued
email into a successful delivery.

## Operations checks

- Check `/health` after release; both MySQL and Redis must be healthy for an
  `ok` response.
- Monitor refresh logs, `stale` responses, failed beach count, alert queue and
  SMTP retries, database storage, Redis, and `forecast_daily_aggregates`.
- Snapshot archive/pruning runs at 04:15 UTC. Default retention is 90 days;
  set `SNAPSHOT_RETENTION_DAYS` to a policy-approved value.
- Run `npm test`, `npm run lint`, and `npm audit` during release preparation.
- Do not use the synthetic storm data in production; `npm run demo:data`
  refuses when `NODE_ENV=production`.
