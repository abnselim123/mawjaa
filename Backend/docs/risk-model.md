# Mawja's beach-risk model

## In plain language

Mawja assigns each forecast hour a score from 0 to 100. Higher numbers mean
more hazardous conditions are forecast. Rules and adjustable weights produce
the number; Claude does not set or change it. Every result includes the
available factor points, missing-data list, confidence estimate, and
Arabic/English reasons. The score is a relative operational aid, not a measured
probability of an accident and not a promise that a lower-risk beach is safe.

Defaults are in [`config/risk-weights.json`](../config/risk-weights.json).
The active DB row in `risk_config` overrides these defaults. Administrators
publish validated, versioned configurations through
`PUT /api/v1/admin/risk-config`, review prior versions, and roll back. The
public API exposes the active model through `GET /api/v1/meta/risk-model`.
Changes take effect on the next scoring request/refresh; no code change is
needed for supported configuration fields.

## Factors and point rules

The factor maximums total 100 before time/lifeguard modifiers. A "point" is a
weight in this score, not a percentage or an empirically measured risk.
Threshold comparisons below mean "less than"; the final band catches the
remaining values. Inputs that are null are generally omitted and listed as
missing rather than converted to a measured zero.

| Factor                  | Maximum | Default point bands / logic                                                                                                                           |
| ----------------------- | ------: | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Wave height             |      25 | `<0.5 m`: 0; `<1 m`: 4; `<1.5 m`: 9; `<2 m`: 15; `<2.5 m`: 20; `<3.5 m`: 23; `≥3.5 m`: 25                                                             |
| Wave steepness          |      10 | Calculated as wave height divided by wave period squared. `<0.015`: 0; `<0.025`: 3; `<0.04`: 6; `≥0.04`: 10                                           |
| Wind and gusts          |      15 | Use the larger available speed/gust (km/h): `<15`: 0; `<25`: 4; `<35`: 8; `<50`: 12; `≥50`: 15. Offshore multiplies points by 1.35, capped at 15.     |
| Ocean current           |      12 | Current speed (m/s): `<0.2`: 0; `<0.5`: 3; `<0.8`: 6; `<1.2`: 9; `≥1.2`: 12                                                                           |
| Swell                   |      12 | Swell height (m): `<0.5`: 0; `<1`: 3; `<1.5`: 6; `<2.5`: 9; `≥2.5`: 12. Period `≥10 s` multiplies points by 1.15, capped at 12.                       |
| Visibility              |       6 | `<1,000 m`: 6; `<5,000 m`: 4; `<10,000 m`: 2; `≥10,000 m`: 0                                                                                          |
| Storm / weather code    |      12 | Maximum 12 points for configured storm and thunderstorm codes; otherwise 0 points for the available weather code. Threshold codes are listed below.   |
| Heat and UV             |       8 | UV bands: `<3`: 0; `<6`: 2; `<8`: 4; `<11`: 6; `≥11`: 8. Temperature bands: `<30°C`: 0; `<35°C`: 2; `<40°C`: 4; `≥40°C`: 6. Their sum is capped at 8. |
| No lifeguard            |      +8 | Added when a beach is explicitly marked as having no lifeguard.                                                                                       |
| Outside lifeguard hours |      +8 | Added only if a lifeguard exists, hours are known, and the forecast hour is outside them.                                                             |
| After dark              |      +8 | Added before 06:00 or from 18:00 Cairo time onward. The current model uses fixed hours rather than local sunrise/sunset.                              |

### Wind direction

Wind direction is compared with the beach's `facing_direction_deg`. Within 60°
is treated as onshore; within 60° of the opposite direction is offshore; the
remaining sector is cross-shore. Offshore wind points are increased by the
configured multiplier (capped by the wind maximum). Wind magnitude of at least
20 km/h adds the `DANGEROUS_OFFSHORE_WIND` flag. This flag is important for
floats, inflatables, and weak swimmers even when waves are modest. If direction
or beach bearing is unavailable, direction is missing and cannot be classified.

### Weather codes and non-dilutable safety floors

The current default recognizes WMO/Open-Meteo weather codes **95, 96, 99** as
thunderstorms, and **65, 66, 67, 82, 86** as configured severe rain/snow
conditions. The factor awards its 12 points and sets a floor: thunderstorm
forces at least **Red**; other configured storm codes force at least **Orange**.
Wave height of at least **3.5 m** also forces at least **Red**. A floor raises
the categorical level after the score is calculated; it does not rewrite the
numeric score or let averaging conceal the critical condition.

Risk levels from the default configuration:

|  Score | Level  |
| -----: | ------ |
|   0–29 | Green  |
|  30–54 | Yellow |
|  55–74 | Orange |
| 75–100 | Red    |

The ranges and floors are configuration values. If at least five missing
inputs are recorded, the result becomes `unknown` unless a safety floor
already applies. Confidence is `max(0, 1 - missing input count / 8)` under the
default. Missing wave height/period, both wind speed and gust, wind direction
when wind is available, current speed, swell height/period, visibility,
weather code, both UV and air temperature, or required lifeguard metadata can
lower confidence. Direction inputs can be missing even when they do not have
their own point-scored factor. Unknown is not a synonym for safe.

## Estimated rip-current signal and limitations

`ripCurrent.estimated` is always `true`. `possible` becomes true if at least
two of the following four checks pass:

1. Waves are onshore and at least 0.8 m high.
2. Wave period is at least 6 seconds.
3. Current speed is at least 0.4 m/s.
4. Wind is onshore and at least 15 km/h.

This is a coarse signal from forecast variables. It does not detect a rip
current, identify its precise location, or replace lifeguard/local observation.
A "not indicated" result does not establish that no rip current exists. The
API and UI must call it an estimate and must never label it as measured.

## Other forecast values

The ingestion API also preserves wave direction, swell direction, current
direction, sea-surface temperature, and precipitation. These values are
available in normalized forecast records but do **not** currently add separate
score points. Wave direction is used to assess onshore wave energy in the
rip-current estimate. Wind direction determines onshore/offshore classification.
Ocean-current direction, swell direction, sea-surface temperature, and
precipitation are not currently used by the point calculation. The weather
code is used for storm recognition.

The heat/UV factor is combined: when both UV and air temperature are absent,
the factor is marked missing; if only one is present, the available component
is used and the absent component contributes no points. This is a current
implementation detail to consider when interpreting confidence and changing
the schema.

## Trends and swimming windows

`bestSwimmingWindow` returns the longest contiguous daylight sequence whose
hourly risk levels are Green; it does not certify the water as safe. Trend
warnings identify Orange/Red forecasts 24–72 hours ahead when an earlier
Green/Yellow record is available. Trend warnings and all scores remain subject
to forecast uncertainty and stale-data notices.

## Recalibration using incident records

Incidents are linked to the closest stored forecast snapshot at the reported
time when one is available. Admins can inspect `GET /api/v1/admin/incidents`
and `GET /api/v1/admin/incidents/analysis`, which groups incidents by reported
severity and the deterministic risk level recomputed from the linked forecast.

Suggested review process for the project team:

1. Check that the incident time, type, severity, beach, and linked snapshot are
   plausible; account for missing or stale forecasts.
2. Compare incident counts and exposure (where available) across score levels,
   weather types, beaches, and seasons. Raw incident counts alone are not risk
   rates because beach attendance differs.
3. Work with local safety professionals and suitable data/statistical support
   to propose new bands, modifier values, or floors.
4. Validate the candidate against held-out historical periods and safety
   constraints; do not lower a critical floor just to fit a small dataset.
5. Publish a new validated version with `PUT /api/v1/admin/risk-config`, record
   rationale outside the API if required by governance, and review outcomes.
   The former version remains available for rollback.

Incidents are evidence for human-led recalibration, not an automatic training
loop. Current weights have not been scientifically validated against a
representative local incident dataset.
