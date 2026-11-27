# Transparent risk engine

The risk engine is pure: it accepts the beach metadata, one normalized forecast
hour, the local Cairo hour, and a risk configuration. It performs no database,
network, cache, or clock I/O. Load the active editable configuration with
`loadRiskConfig()` and pass it to `calculateRisk`, `computeSeries`, or
`bestSwimmingWindow`.

Defaults are in `config/risk-weights.json`; the active DB row in
`risk_config` overrides these defaults. Values are points, not probability
estimates. Weights total 100 before modifiers; safety floors can raise the
categorical level without changing the deterministic score. The initial weights
emphasize wave height (25/100), with separate contributions for steepness,
wind, current, swell, visibility, storms and heat/UV. These are starting
operational assumptions and should be calibrated with local observations.

Wind direction uses Open-Meteo's direction-from convention. Angles within the
configured onshore sector of the beach-facing bearing are onshore; winds in the
opposite sector are offshore. Strong offshore winds produce an explicit
`DANGEROUS_OFFSHORE_WIND` flag and an additional configured multiplier.
Modifiers add risk for absent lifeguards, closed lifeguard hours and darkness.

Missing inputs do not score as safe: the corresponding factor is omitted,
listed in `missing`, and reduces `confidence`. If at least the configured
`unknownAt` missing-factor count is reached, the level is `unknown`, unless a
safety floor applies. Rip-current output is an estimated heuristic signal, not
measured data.

## Public functions

- `calculateRisk(beach, hourly, localHour, config)`
- `computeSeries(beach, hourlyArray, config)`
- `bestSwimmingWindow(series, config)`
- `trendWarnings(series, now)`
- `estimateRipCurrent(beach, hourly, config)`
