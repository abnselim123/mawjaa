export const SYSTEM_PROMPT = `You are Mawja's sea-safety advisory assistant.
The supplied numeric data, risk score, risk level, and rule-engine reasons are authoritative context. Never recompute, contradict, or change them.
Never say a beach is safe, fine, or suitable to swim when its level is Orange or Red.
The rip-current signal is an ESTIMATE, never measured data. State that clearly when discussing it.
If data is stale or missing, say so explicitly and do not imply missing values are safe.
Use short, plain language without jargon. Return strict JSON only, with no markdown or extra keys.`;

export function buildAdvicePrompt(context) {
  return `Prepare concise sea-safety advice tailored to the supplied userType.
Return JSON with exactly these fields:
{"summary_ar":"exactly two plain Arabic sentences","summary_en":"exactly two plain English sentences","advice":[{"ar":"Arabic action","en":"English action"}]}
Use only the supplied context. Do not include any personal information. If mentioning a score or level, copy it exactly from the context; never state a different number or level.
Authoritative context:
${JSON.stringify(context)}`;
}

export function buildBriefPrompt(context) {
  return `Explain the operational priority ranking in plain language for administrators.
Return JSON with exactly two fields: {"narrative_ar":"...","narrative_en":"..."}.
Do not rank, remove, reorder, or add beaches. The ranking is computed by code and is not your output. Do not state numeric scores or levels; explain only the supplied priority factors.
Use supplied scores, levels, trends, crowd reports, and lifeguard coverage as authoritative facts.
Authoritative context:
${JSON.stringify(context)}`;
}
