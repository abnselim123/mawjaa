import { refreshGridTelemetry } from '../modules/ingestion/gridIngestion.service.js';
import { mapFieldService } from '../modules/mapField/mapField.service.js';
import { clearRiskFieldCaches } from '../modules/mapField/mapFieldCache.js';

export async function refreshGridAndRiskField() {
  const result = await refreshGridTelemetry();
  await clearRiskFieldCaches();
  await mapFieldService.refreshRiskFields();
  return result;
}
