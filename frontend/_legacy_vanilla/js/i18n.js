/**
 * Mawja Internationalization (i18n) Engine
 * Supports full English (LTR) and Arabic (RTL) localization.
 * Seamless zero-reload dynamic language switching.
 */

class MawjaI18n {
  constructor() {
    this.currentLang = localStorage.getItem('mawja_lang') || 'en';
    this.translations = {
      en: null,
      ar: null
    };
    this.isLoaded = false;
    this.callbacks = [];
  }

  async init() {
    await this.loadTranslations();
    this.setLanguage(this.currentLang, false);
    this.bindEvents();
    return this;
  }

  async loadTranslations() {
    try {
      const [enRes, arRes] = await Promise.all([
        fetch('assets/translations/en.json').then(r => r.json()),
        fetch('assets/translations/ar.json').then(r => r.json())
      ]);
      this.translations.en = enRes;
      this.translations.ar = arRes;
      this.isLoaded = true;
    } catch (err) {
      console.warn('Network fetch of translations failed or running under file:// scheme. Falling back to embedded dictionary.', err);
      if (window.__MAWJA_TRANSLATIONS__) {
        this.translations.en = window.__MAWJA_TRANSLATIONS__.en;
        this.translations.ar = window.__MAWJA_TRANSLATIONS__.ar;
        this.isLoaded = true;
      }
    }
  }

  t(path, fallback = '') {
    if (!this.translations[this.currentLang]) {
      return fallback || path;
    }
    const keys = path.split('.');
    let result = this.translations[this.currentLang];
    for (const key of keys) {
      if (result && typeof result === 'object' && key in result) {
        result = result[key];
      } else {
        // Fallback to English if missing in target
        let enResult = this.translations['en'];
        for (const k of keys) {
          if (enResult && typeof enResult === 'object' && k in enResult) {
            enResult = enResult[k];
          } else {
            return fallback || path;
          }
        }
        return enResult || fallback || path;
      }
    }
    return typeof result === 'string' ? result : fallback || path;
  }

  setLanguage(lang, triggerEvent = true) {
    if (lang !== 'en' && lang !== 'ar') lang = 'en';
    this.currentLang = lang;
    localStorage.setItem('mawja_lang', lang);

    const dir = lang === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.setAttribute('lang', lang);
    document.documentElement.setAttribute('dir', dir);
    document.documentElement.classList.toggle('lang-ar', lang === 'ar');
    document.documentElement.classList.toggle('lang-en', lang === 'en');

    // Update document title if hero title is available
    const brandName = this.t('brand.name');
    const brandTagline = this.t('brand.tagline');
    if (document.title && !document.title.includes('—') && !document.title.includes('|')) {
      document.title = `${brandName} — ${brandTagline}`;
    }

    this.translateDOM();
    this.updateSwitcherUI();

    if (triggerEvent) {
      const event = new CustomEvent('mawja:languageChanged', {
        detail: { lang, dir, isRTL: dir === 'rtl' }
      });
      window.dispatchEvent(event);
      this.callbacks.forEach(cb => {
        try { cb({ lang, dir, isRTL: dir === 'rtl' }); } catch (e) { console.error(e); }
      });
    }
  }

  onLanguageChange(callback) {
    if (typeof callback === 'function') {
      this.callbacks.push(callback);
    }
  }

  translateDOM(root = document) {
    // 1. Text content nodes
    const textElements = root.querySelectorAll('[data-i18n]');
    textElements.forEach(el => {
      const key = el.getAttribute('data-i18n');
      if (key) {
        const translation = this.t(key);
        if (translation) {
          // If element contains children like icons that should be preserved
          const preserveIcon = el.querySelector('i, svg');
          if (preserveIcon && el.getAttribute('data-i18n-preserve-icon') === 'true') {
            const iconClone = preserveIcon.cloneNode(true);
            el.textContent = ' ' + translation + ' ';
            if (this.currentLang === 'ar') {
              el.appendChild(iconClone);
            } else {
              el.insertBefore(iconClone, el.firstChild);
            }
          } else {
            el.textContent = translation;
          }
        }
      }
    });

    // 2. HTML content nodes
    const htmlElements = root.querySelectorAll('[data-i18n-html]');
    htmlElements.forEach(el => {
      const key = el.getAttribute('data-i18n-html');
      if (key) {
        const translation = this.t(key);
        if (translation) {
          el.innerHTML = translation;
        }
      }
    });

    // 3. Attribute nodes (e.g. placeholder, title, aria-label)
    const attrElements = root.querySelectorAll('[data-i18n-attr]');
    attrElements.forEach(el => {
      const attrDefs = el.getAttribute('data-i18n-attr').split('|');
      attrDefs.forEach(def => {
        const [attr, key] = def.split(':');
        if (attr && key) {
          const translation = this.t(key);
          if (translation) {
            el.setAttribute(attr.trim(), translation);
          }
        }
      });
    });

    // 4. Numbers formatting if needed
    const numElements = root.querySelectorAll('[data-format-number]');
    numElements.forEach(el => {
      const num = parseFloat(el.getAttribute('data-number-val') || el.textContent);
      if (!isNaN(num)) {
        el.textContent = new Intl.NumberFormat(this.currentLang === 'ar' ? 'ar-EG' : 'en-US').format(num);
      }
    });
  }

  updateSwitcherUI() {
    const switchers = document.querySelectorAll('.lang-switcher, .mawja-lang-toggle');
    switchers.forEach(container => {
      const enBtn = container.querySelector('[data-lang="en"]');
      const arBtn = container.querySelector('[data-lang="ar"]');
      if (enBtn && arBtn) {
        enBtn.classList.toggle('active', this.currentLang === 'en');
        arBtn.classList.toggle('active', this.currentLang === 'ar');
        enBtn.setAttribute('aria-pressed', this.currentLang === 'en');
        arBtn.setAttribute('aria-pressed', this.currentLang === 'ar');
      }
    });
  }

  bindEvents() {
    document.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-lang-switch]');
      if (btn) {
        e.preventDefault();
        const targetLang = btn.getAttribute('data-lang-switch');
        this.setLanguage(targetLang);
      }
    });
  }

  formatDate(date, options = { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) {
    const locale = this.currentLang === 'ar' ? 'ar-EG' : 'en-US';
    return new Intl.DateTimeFormat(locale, options).format(date);
  }

  formatNumber(val, decimals = 1) {
    const locale = this.currentLang === 'ar' ? 'ar-EG' : 'en-US';
    return new Intl.NumberFormat(locale, {
      minimumFractionDigits: 0,
      maximumFractionDigits: decimals
    }).format(val);
  }
}

// Global instance
window.i18n = new MawjaI18n();

