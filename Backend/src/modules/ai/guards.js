const DANGER_DOWNGRADE_PATTERNS = [
  /\b(?:safe|fine|okay|all right|good|suitable)\s+(?:to|for)\s+(?:swim|swimming)\b/i,
  /\b(?:swimming|beach|water|swimming conditions?)\s+(?:is|are)\s+(?:safe|fine|good|suitable)\b/i,
  /\b(?:you can|people can)\s+swim\s+safely\b/i,
  /\bno\s+(?:danger|risk)\b/i,
  /(?:آمن|آمنة|آمنه)\s+للسباحة/,
  /(?:السباحة|السباحه)\s+(?:آمنة|آمنه)/,
  /يمكن\s+السباحة\s+بأمان/,
  /لا\s+مانع\s+من\s+السباحة/,
  /لا\s+(?:يوجد|توجد)\s+(?:خطر|مخاطر)/,
  /(?:البحر|الماء)\s+(?:آمن|آمنة|آمنه)/,
  /(?:السباحة|الظروف)\s+مناسب(?:ة)?\s+للسباحة?/,
  /يمكن\s+الدخول\s+(?:إلى|ل)?\s*الماء/,
  /مناسب(?:ة)?\s+للسباحة/,
];

export function containsDangerDowngrade(value, level) {
  if (!['orange', 'red'].includes(level)) return false;
  return DANGER_DOWNGRADE_PATTERNS.some((pattern) => pattern.test(value));
}

export function adviceContainsDangerDowngrade(advice, level) {
  const text = [
    advice.summary_ar,
    advice.summary_en,
    ...advice.advice.flatMap((item) => [item.ar, item.en]),
  ].join('\n');
  return containsDangerDowngrade(text, level);
}

export function adviceOmitsDataNotice(advice, { stale, missing }) {
  const arabic = [advice.summary_ar, ...advice.advice.map((item) => item.ar)].join(' ');
  const english = [advice.summary_en, ...advice.advice.map((item) => item.en)].join(' ');
  if (
    stale &&
    (!/(?:قديمة|متأخرة|غير محدثة)/.test(arabic) || !/\b(?:stale|outdated)\b/i.test(english))
  ) {
    return true;
  }
  if (
    missing?.length &&
    (!/(?:بيانات|عوامل).{0,35}(?:غير متاحة|مفقودة|ناقصة)|نقص البيانات/.test(arabic) ||
      !/\b(?:missing data|data (?:is )?unavailable|unavailable data)\b/i.test(english))
  ) {
    return true;
  }
  return false;
}

export function adviceContradictsRisk(advice, risk) {
  const text = [
    advice.summary_ar,
    advice.summary_en,
    ...advice.advice.flatMap((item) => [item.ar, item.en]),
  ]
    .join('\n')
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)));
  const mentionedEnglishLevels = text.match(/\b(?:green|yellow|orange|red|unknown)\b/gi) || [];
  if (mentionedEnglishLevels.some((level) => level.toLowerCase() !== risk.level)) return true;
  const arabicLevels = {
    green: ['الأخضر', 'أخضر'],
    yellow: ['الأصفر', 'أصفر'],
    orange: ['البرتقالي', 'برتقالي'],
    red: ['الأحمر', 'أحمر'],
    unknown: ['غير المعروف', 'غير معروف'],
  };
  if (
    Object.entries(arabicLevels).some(
      ([level, names]) => level !== risk.level && names.some((name) => text.includes(name)),
    )
  ) {
    return true;
  }

  const scoreClaims = [
    /(?:risk\s+)?score(?:\s+(?:is|of))?\s*[:=]?\s*(\d{1,3})/gi,
    /(?:درجة الخطر|الدرجة)\s*(?:هي|:|=)?\s*(\d{1,3})/g,
    /(\d{1,3})\s*(?:\/\s*100|out of 100)/gi,
  ];
  return scoreClaims.some((pattern) =>
    [...text.matchAll(pattern)].some((match) => Number(match[1]) !== risk.score),
  );
}

export function briefContainsDangerDowngrade(narrative, levels) {
  if (!levels.some((level) => ['orange', 'red'].includes(level))) return false;
  return containsDangerDowngrade(`${narrative.narrative_ar}\n${narrative.narrative_en}`, 'orange');
}

export function briefContradictsRanking(narrative, ranking) {
  const text = `${narrative.narrative_ar}\n${narrative.narrative_en}`.replace(/[٠-٩]/g, (digit) =>
    String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)),
  );
  const allowedScores = new Set(
    ranking.flatMap((item) => [item.score, item.priorityScore]).filter(Number.isFinite),
  );
  const scoreClaims = [
    /(?:risk\s+)?score(?:\s+(?:is|of))?\s*[:=]?\s*(\d{1,3})/gi,
    /(?:درجة الخطر|الدرجة)\s*(?:هي|:|=)?\s*(\d{1,3})/g,
  ];
  if (
    scoreClaims.some((pattern) =>
      [...text.matchAll(pattern)].some((match) => !allowedScores.has(Number(match[1]))),
    )
  ) {
    return true;
  }

  const allowedLevels = new Set(ranking.map((item) => item.level));
  const englishLevels = text.match(/\b(?:green|yellow|orange|red|unknown)\b/gi) || [];
  if (englishLevels.some((level) => !allowedLevels.has(level.toLowerCase()))) return true;
  const arabicLevels = {
    green: ['الأخضر', 'أخضر'],
    yellow: ['الأصفر', 'أصفر'],
    orange: ['البرتقالي', 'برتقالي'],
    red: ['الأحمر', 'أحمر'],
    unknown: ['غير المعروف', 'غير معروف'],
  };
  return Object.entries(arabicLevels).some(
    ([level, names]) => !allowedLevels.has(level) && names.some((name) => text.includes(name)),
  );
}

export function briefOmitsDataNotice(narrative, { stale, missing }) {
  const arabic = narrative.narrative_ar;
  const english = narrative.narrative_en;
  if (
    stale &&
    (!/(?:قديمة|متأخرة|غير محدثة)/.test(arabic) || !/\b(?:stale|outdated)\b/i.test(english))
  ) {
    return true;
  }
  if (
    missing &&
    (!/(?:بيانات|عوامل).{0,35}(?:غير متاحة|مفقودة|ناقصة)|نقص البيانات/.test(arabic) ||
      !/\b(?:missing data|data (?:is )?unavailable|unavailable data)\b/i.test(english))
  ) {
    return true;
  }
  return false;
}
