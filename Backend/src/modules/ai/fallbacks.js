export const DISCLAIMER = Object.freeze({
  ar: 'هذا التوجيه معلوماتي ولا يغني عن تعليمات فرق الإنقاذ والجهات الرسمية.',
  en: 'This advisory is informational and does not replace lifeguard or official guidance.',
});

const LEVEL_NAMES = {
  green: { ar: 'الأخضر', en: 'Green' },
  yellow: { ar: 'الأصفر', en: 'Yellow' },
  orange: { ar: 'البرتقالي', en: 'Orange' },
  red: { ar: 'الأحمر', en: 'Red' },
  unknown: { ar: 'غير المعروف', en: 'Unknown' },
};

const USER_TYPE_ADVICE = {
  family_with_kids: {
    ar: 'أبقِ الأطفال قريبين من شخص بالغ واتبع تعليمات المنقذين.',
    en: 'Keep children close to an adult and follow lifeguard instructions.',
  },
  swimmer: {
    ar: 'ابقَ ضمن المنطقة التي يراقبها المنقذون ولا تسبح وحدك.',
    en: 'Stay within the lifeguarded area and do not swim alone.',
  },
  diver_snorkeler: {
    ar: 'تحقق من الرؤية والتيارات واتبع إرشادات فريق الغوص المحلي.',
    en: 'Check visibility and currents and follow local dive-team guidance.',
  },
  fisherman: {
    ar: 'تحقق من الرياح والأمواج قبل الإبحار واستخدم معدات الطفو.',
    en: 'Check wind and waves before departure and use flotation equipment.',
  },
  kitesurfer: {
    ar: 'تحقق من سرعة الرياح وهباتها والتزم بمنطقة النشاط المحددة.',
    en: 'Check wind speed and gusts and stay within the designated activity area.',
  },
};

export function createAdviceFallback({ beach, userType, risk, stale, generatedAt }) {
  const level = LEVEL_NAMES[risk?.level] || LEVEL_NAMES.unknown;
  const score = Number.isFinite(risk?.score) ? `${risk.score}` : 'غير متاح';
  const englishScore = Number.isFinite(risk?.score) ? `${risk.score}` : 'unavailable';
  const summary_ar = `مستوى الخطر في ${beach.name_ar} هو ${level.ar}، والدرجة ${score} من 100.`;
  const summary_en = `${beach.name_en} has a ${level.en} risk level with a score of ${englishScore} out of 100.`;
  const hasMissingData = Boolean(risk?.missing?.length);
  const status_ar = stale
    ? 'البيانات قديمة؛ تحقق من التحديث قبل اتخاذ القرار.'
    : hasMissingData
      ? 'بعض بيانات البحر غير متاحة؛ لا تعتبرها آمنة.'
      : 'تحقق من حالة البحر مجدداً قبل النزول.';
  const status_en = stale
    ? 'The data is stale; check for an update before making a decision.'
    : hasMissingData
      ? 'Some sea data is unavailable; do not assume it is safe.'
      : 'Check current sea conditions again before entering the water.';
  const reasonsAr = risk?.reasons_ar?.length
    ? risk.reasons_ar
    : ['بيانات التنبؤ غير متاحة لبعض العوامل؛ لا تعتبرها آمنة.'];
  const reasonsEn = risk?.reasons_en?.length
    ? risk.reasons_en
    : ['Forecast data is unavailable for some factors; do not assume they are safe.'];
  const reasonAdvice = Array.from(
    { length: Math.max(reasonsAr.length, reasonsEn.length) },
    (_, index) => ({
      ar: reasonsAr[index] || reasonsAr.at(-1),
      en: reasonsEn[index] || reasonsEn.at(-1),
    }),
  );
  const tailored = USER_TYPE_ADVICE[userType] || USER_TYPE_ADVICE.swimmer;
  return {
    summary_ar: `${summary_ar} ${status_ar}`,
    summary_en: `${summary_en} ${status_en}`,
    advice: [...reasonAdvice, tailored],
    disclaimer: DISCLAIMER,
    generated_at: generatedAt,
    source: 'fallback',
    stale: Boolean(stale),
  };
}

export function createBriefFallback({ ranking, generatedAt, stale, missing, hours }) {
  const prioritized = ranking.slice(0, 3);
  const namesAr = prioritized.map((item) => item.beach.name.ar).join('، ');
  const namesEn = prioritized.map((item) => item.beach.name.en).join(', ');
  const noticeAr = [
    stale && 'بعض البيانات المستخدمة قديمة؛ تحقق من أحدث تحديث.',
    missing && 'بعض البيانات غير متاحة؛ راجع التحديث قبل اتخاذ القرار.',
  ]
    .filter(Boolean)
    .join(' ');
  const noticeEn = [
    stale && 'Some source data is stale; check the latest update.',
    missing && 'Some data is unavailable; check again before making a decision.',
  ]
    .filter(Boolean)
    .join(' ');
  const narrative_ar = prioritized.length
    ? `الأولوية التشغيلية للأيام ${hours} القادمة هي ${namesAr}. رُتبت الشواطئ وفق درجة الخطر والاتجاه والكثافة وتغطية المنقذين.${noticeAr ? ` ${noticeAr}` : ''}`
    : `لا توجد بيانات كافية لترتيب الشواطئ خلال ${hours} ساعة القادمة. راجع البيانات عند توفر تحديث جديد.${noticeAr ? ` ${noticeAr}` : ''}`;
  const narrative_en = prioritized.length
    ? `Operational priorities for the next ${hours} hours are ${namesEn}. Beaches are ranked by risk score, trend, crowd reports, and lifeguard coverage.${noticeEn ? ` ${noticeEn}` : ''}`
    : `There is not enough data to rank beaches for the next ${hours} hours. Recheck when an updated forecast is available.${noticeEn ? ` ${noticeEn}` : ''}`;
  return {
    narrative_ar,
    narrative_en,
    generated_at: generatedAt,
    source: 'fallback',
    stale: Boolean(stale),
  };
}
