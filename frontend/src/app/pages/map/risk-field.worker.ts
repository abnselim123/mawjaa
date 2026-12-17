/// <reference lib="webworker" />

import { fillRiskFieldGaps, type BeachFacingHint, type GapFillConfig, type RiskFeature } from './risk-field-gap-fill';

interface WorkerRequest {
  requestId: number;
  features: RiskFeature[];
  beaches: BeachFacingHint[];
  config?: Partial<GapFillConfig>;
}

addEventListener('message', ({ data }: MessageEvent<WorkerRequest>) => {
  const { requestId, features, beaches, config } = data;
  const t0 = performance.now();
  const filledFeatures = fillRiskFieldGaps(features, beaches, config);
  const durationMs = Math.round(performance.now() - t0);
  postMessage({ requestId, filledFeatures, durationMs });
});
