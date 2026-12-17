import { delByPrefix } from '../../services/cache/cache.js';

const RISK_FIELD_CACHE_PREFIXES = [
  'map:risk-field:v2:',
  'http:/api/v1/map/risk-field?',
  'http:/api/v1/map/risk-field:lang:',
  'http:/api/v1/map/risk-field/meta',
];

export async function clearRiskFieldCaches() {
  await Promise.all(RISK_FIELD_CACHE_PREFIXES.map((prefix) => delByPrefix(prefix)));
}
