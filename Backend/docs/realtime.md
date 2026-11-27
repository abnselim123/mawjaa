# Realtime risk updates

Socket.io connects on the same origin as the REST API.

- Every connected client joins the `risk:global` room.
- Emit `join:beach` with `{ "slug": "agami" }` to join a validated public beach room.
- Emit `join:lifeguard` with `{ "slug": "agami" }` to request that beach's
  lifeguard room. A lifeguard must have a matching `lifeguard_assignments` row.
- Emit `join:admin` to request the admin-only room.
- Risk changes emit `risk:update` to the global, beach-specific, assigned
  lifeguard, and admin rooms.

Room authorization is centralized in `canJoinRoom(user, room)`. Anonymous
clients can join only `risk:global` (automatically) and `beach:<slug>`. Citizens
and lifeguards may join public beach rooms; only admins may join `risk:admin`.
An assigned lifeguard may join `lifeguard:<slug>` for their assigned beach.
The Socket.IO handshake accepts the short-lived JWT in `auth.token`; room
assignment is checked against MySQL at join time. Admins receive updates in
`risk:admin`; they do not join lifeguard rooms through the lifeguard event.

Event payload:

```json
{
  "beachSlug": "agami",
  "oldLevel": "green",
  "newLevel": "orange",
  "score": 62,
  "time": "2026-11-21T14:00:00.000Z"
}
```

Clients without a socket connection can poll
`GET /api/v1/alerts/feed?since=<UTC ISO timestamp>` for changes after their last
successful poll.

Risk changes are logged and emitted as soon as the current level changes.
Notifications are sent only for worsening transitions that remain stable for
the configured hysteresis cycles and after the cooldown. Defaults are two
cycles and 60 minutes; both are editable in the active risk configuration.

The REST counterpart and access matrix are in [`api.md`](./api.md).
