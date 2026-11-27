# AI advisory

The advisory module uses `@anthropic-ai/sdk` server-side only. Configure
`ANTHROPIC_API_KEY`, `CLAUDE_MODEL`, `AI_REQUEST_TIMEOUT_MS`, and
`AI_DAILY_TOKEN_BUDGET`; the default model is `claude-sonnet-5-5`. The key and
prompt are never returned or logged.

`POST /api/v1/ai/advice` is public and limited to 8 requests per IP per 15
minutes. Its `beach` field is an active beach slug. `userType` may be omitted.
For an authenticated citizen the service uses their saved default user type;
otherwise it defaults to `swimmer`.

The deterministic risk engine owns all scores, levels, reasons, and rip-current
estimates. Claude receives only the necessary beach/risk snapshot context and
returns a schema-validated bilingual narrative; it cannot output or change a
score or level. Red/Orange safety-downgrading language is rejected and replaced
with a deterministic template. Stale and missing data are called out explicitly.
Without an API key, after a timeout, invalid JSON, a safety-guard failure, or an
exhausted daily token budget, the endpoints return useful fallback content.

Advice cache keys include beach, snapshot ID, user type, and language, and expire
after 30 minutes. Snapshot ingestion and source-outage handling invalidate that
beach's cached advice so a stale-data transition is reflected immediately. Token
counts are tracked per UTC day in Redis with a local fallback;
logs contain token counts and model only, never prompts or personal data.

`GET /api/v1/ai/brief` requires the admin role.
`GET /api/v1/ai/brief/beach/:slug` requires admin access or an assigned
lifeguard. Priority scores and ordering are calculated in code from forecast
risk, risk trend, recent crowd reports, and lifeguard coverage. Claude receives
that fixed ranking and can write only the explanatory narrative.
