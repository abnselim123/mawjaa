# Limitations and future work

## Current limitations

- **Forecasts are not buoy observations.** Sea state and weather come from
  Open-Meteo model products and may differ from actual local conditions. The
  backend does not ingest a deployed Egyptian buoy or lifeguard sensor network.
- **Rip current is an estimate.** Its boolean result is a heuristic from wave,
  current, and wind forecast signals. It is not a direct detection, current
  measurement, or an assurance that a rip current is absent.
- **Nearshore resolution is limited.** Map values come from model cells several
  kilometres wide and describe forecast conditions near each beach, not
  measured surf-zone conditions. Global forecast grid cells can smooth narrow
  bays, reefs, harbors, and surf-zone effects. Users must follow lifeguard
  instructions and local flags.
- **Open-Meteo free access is non-commercial.** Confirm current provider terms
  and eligibility before a commercial deployment. Obtain/use a commercial plan
  or another licensed data source when required; do not assume the optional API
  key makes a free-tier use commercial-compliant.
- **Weights are not scientifically validated.** The current JSON is a
  transparent, configurable starting model. It has not been calibrated on a
  representative, exposure-adjusted local incident dataset.
- **Incident counts are incomplete evidence.** Reporting, attendance, and
  exposure denominators can vary; a higher incident count does not itself prove
  a factor caused the incidents. Automated learning is not implemented.
- **Lifeguard/public-service data needs local verification.** Seed beaches are
  marked for coordinate/direction review; available station, hospital, and
  ambulance listings may be incomplete or out of date.
- **Stale and null forecasts remain possible.** Upstream gaps are preserved as
  null, confidence is lowered, and old snapshots are flagged stale. A stale
  forecast is not current observation.
- **AI is explanatory only.** Claude can be unavailable or return unusable
  output; deterministic fallback text is used. It cannot change risk score or
  level.
- **Redis outage rate limits are per-process.** They do not coordinate
  across multiple application instances until Redis returns.
- **Infrastructure verification:** the quality-pass E2E suite uses a
  SQL-compatible stateful adapter. A Docker-backed MySQL Compose run and live
  cloud-provider deployment were not verified in the authoring environment.
- **No frontend is included.** A separate React team consumes the documented
  REST and Socket.IO contracts.

## Future work

- Add an SMS alert channel behind the alert-delivery interface, with legal
  consent, rate controls, and provider-specific security.
- Add Arabic voice output and accessibility testing.
- Extend verified beach coverage to Nile and lake beaches after adapting
  water-specific factors and data sources; the current model targets coasts.
- Integrate licensed local buoy, tide, current, and lifeguard observations;
  compare forecasts with measurements and show observation provenance.
- Collect structured incident and beach attendance/exposure data, then
  validate/calibrate the risk model with local safety professionals and
  appropriate statistical review.
- Verify beach coordinates/facing directions, lifeguard hours, and emergency
  service records with official local owners.
- Add multi-region/time-zone support only alongside an explicit timezone and
  daylight policy; current weather requests are configured for Africa/Cairo.
- Add production MySQL TLS options and test with the selected managed database
  certificates if the deployment requires database-link encryption.
