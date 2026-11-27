# Authentication and roles

## Chosen strategy: short JWT plus rotating refresh cookie

Mawja uses the JWT access-token plus rotating refresh-token strategy. Login
returns a short-lived access JWT in the JSON body. The refresh token is an
opaque random value stored only as a hash in MySQL and sent in the
`mawja_refresh` cookie. When consumed it is marked used and replaced by a new
token in the same family. Reuse of a consumed token revokes that family.
Protected REST requests reload the active user from MySQL; role changes and
deactivation therefore apply without waiting for token expiry.

Cookie behavior:

- Refresh cookie: `HttpOnly`, `SameSite=Strict`, path `/api/v1/auth`; `Secure`
  in production.
- CSRF cookie: readable by the browser, `SameSite=Strict`, path `/`, and signed
  with an HMAC bound to the refresh token.
- `POST /auth/refresh` and `POST /auth/logout` require the CSRF cookie and an
  identical `X-CSRF-Token` header. Access-token API requests use
  `Authorization: Bearer ...`.
- Cookie-backed auth responses use `Cache-Control: no-store`.

Passwords use bcrypt cost 12 and must be at least 12 characters with letters
and digits. Email verification and password-reset tokens are single-use,
expiring random values; only token hashes are persisted. Failed-login counters
and lockout timestamps are stored on the user record. Login, registration,
verification resend, and forgot-password routes are rate-limited. Responses
for duplicate registration/resend/forgot password do not reveal account
existence.

## Role matrix

| Capability                                                     |      Anonymous |          Citizen |             Lifeguard |                      Admin |
| -------------------------------------------------------------- | -------------: | ---------------: | --------------------: | -------------------------: |
| Public forecast, beach, safest, nearest help, feed, risk model |            Yes |              Yes |                   Yes |                        Yes |
| Anonymous email/web-push subscription                          |            Yes |         Optional |              Optional |                   Optional |
| AI advice                                                      | Yes (IP limit) |              Yes |                   Yes |                        Yes |
| Own profile                                                    |             No |              Yes |                   Yes |                        Yes |
| Favorites and favorite forecasts                               |             No | Verified citizen |                    No |                         No |
| Linked alert subscriptions                                     |             No | Verified citizen |                    No |                         No |
| Density report / incident submission                           |             No |               No | Assigned beaches only |                         No |
| Own incident list                                              |             No |               No |                   Yes | No (admin uses admin list) |
| Assigned-beach operational view/brief                          |             No |               No |      Assigned beaches |                All beaches |
| Coastwide deployment and AI brief                              |             No |               No |                    No |                        Yes |
| User/role/assignment management                                |             No |               No |                    No |                        Yes |
| Risk config, announcements, help/beach data, audit log         |             No |               No |                    No |                        Yes |

Admin-only resource and write actions are under `/api/v1/admin/*` (with the
coastwide AI brief at `/api/v1/ai/brief`). The documented endpoint
`GET /api/v1/ai/brief/beach/:slug` requires an admin or a lifeguard assigned
to the requested beach. A citizen is always a citizen role regardless of any
client-provided role field.

## Citizen registration and verification

1. `POST /api/v1/auth/register` accepts email, password, display name, and
   language. The schema is strict; role injection is rejected. The service
   always inserts role `citizen`.
2. Verification instructions are queued as a bilingual email. The verification
   endpoint consumes the raw one-time token; only its hash was stored.
3. Before verification, the citizen can authenticate but cannot save favorites
   or link an alert subscription. After verifying, add/remove favorites and
   add/remove linked subscriptions with `/api/v1/me/*`.
4. Login creates an access token and refresh-cookie family. Refresh rotates
   the cookie; logout revokes the current token. Forgot/reset password uses
   generic responses and revokes refresh-token sessions on reset.

## Lifeguard creation and scope

Only an authenticated admin creates lifeguards. `POST /api/v1/admin/users`
sets role to `lifeguard` and requires at least one active beach slug in
`assigned_beaches`. Passwords meet the same minimum and are bcrypt-hashed;
the account is marked verified by the administrative creation flow. Role
changes can replace assignments. Assignment checks are performed for report
creation, per-beach briefs, and Socket.IO lifeguard room joins. A lifeguard
cannot write reports for a beach outside their assignment.

Admin role changes and deactivation are audited. The last active admin cannot
be demoted or deactivated.

## Account deletion

`DELETE /api/v1/auth/me` is citizen-only. Within a DB transaction it deletes
the citizen's favorites, linked subscriptions, queued email and verification,
reset, and refresh tokens. It also deletes the user record. Incidents and
density records are retained as operational statistics; their reporter
reference becomes null under the database foreign key. Audit history is
retained with its actor reference set to null. The endpoint does not delete an
admin or lifeguard account.

See the [security review](./security.md), [OpenAPI spec](./openapi.yaml), and
[Postman collection](../postman/Mawja.postman_collection.json).
