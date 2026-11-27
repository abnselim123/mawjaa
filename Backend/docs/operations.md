# Operations and demo data

## Forecast retention

The daily snapshot-retention job runs at 04:15 UTC. It aggregates snapshots by
beach and UTC fetch date into `forecast_daily_aggregates`, then deletes the
archived snapshot rows in transactional batches. Aggregates preserve fetch and
source-status counts plus wave-height and wind-gust summary values; null or
malformed measurements are not converted to zero. Retention is configured by
`SNAPSHOT_RETENTION_DAYS` (default: 90; accepted range: 1–3650). The job is
idempotent with respect to retries of a transaction batch.

## Generating a demo storm

After migrations and beach seeds have run, use:

```powershell
npm run demo:data
```

The script writes 72-hour synthetic forecast snapshots and risk records for
active beaches, with a deterministic storm at Hurghada Marina (or a Red Sea
beach if that slug is unavailable). It updates current risk state, adds an
alert-feed transition when the level changes, adds a high-density report, and
invalidates forecast/advice caches. It deliberately does not send email,
web-push, or socket notifications. The command refuses to run when
`NODE_ENV=production`; the generated records are synthetic and must not be
presented as live observations.

The generator is repeatable for the hourly risk series (upserted by beach and
forecast time). Each run adds a forecast snapshot and a crowd-density report so
the latest dashboard scenario remains visible. On a first run, the storm
beach's alert feed receives a synthetic Green-to-current-level transition so
the public alert feed can be demonstrated immediately.
