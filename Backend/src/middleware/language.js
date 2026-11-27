export function detectLanguage(req, res, next) {
  const queryLanguage = req.query.lang;
  const acceptedLanguages = req.get('accept-language') || '';
  const accepted = acceptedLanguages
    .split(',')
    .map((item) => {
      const [tag, quality] = item.trim().split(';q=');
      return { language: tag.split('-')[0].toLowerCase(), quality: Number(quality || 1) };
    })
    .filter(({ language }) => language === 'ar' || language === 'en')
    .sort((first, second) => second.quality - first.quality);
  const preferred = queryLanguage || accepted[0]?.language;
  req.language = preferred === 'ar' ? 'ar' : 'en';
  res.vary('Accept-Language');
  next();
}
