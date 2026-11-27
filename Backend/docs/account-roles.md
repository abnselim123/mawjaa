# Account roles and retrofit

The active roles are `admin`, `citizen`, and `lifeguard`; there is no
supervisor role. The retrofit migration converted legacy supervisor accounts
to admin before narrowing the enum. It added profile, verification, lockout,
assignment, favorites, one-time token, and audit-log data. Historical
migrations remain unchanged.

Phase 8 subsequently added JWT access tokens with rotating refresh tokens in
HTTP-only cookies. The current strategy and route matrix are maintained in
[`auth-and-roles.md`](./auth-and-roles.md); the prior retrofit no longer
describes the complete authentication strategy.

The development sample citizen and lifeguard are skipped in production. Set
`DEV_SEED_PASSWORD` (minimum 12 characters) outside production to create them;
the sample lifeguard is assigned to Agami. The admin seed reads
`ADMIN_EMAIL` and `ADMIN_PASSWORD` from the environment.
