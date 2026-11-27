import { Injectable, signal } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';

@Injectable({ providedIn: 'root' })
export class LangService {
  readonly currentLang = signal<'en' | 'ar'>((localStorage.getItem('mawja_lang') as 'en' | 'ar') || 'en');

  constructor(private translate: TranslateService) {}

  get current(): 'en' | 'ar' {
    return this.currentLang();
  }

  get isRtl(): boolean {
    return this.currentLang() === 'ar';
  }

  switch(lang: 'en' | 'ar'): void {
    this.currentLang.set(lang);
    this.translate.use(lang);
    localStorage.setItem('mawja_lang', lang);
    document.documentElement.setAttribute('lang', lang);
    document.documentElement.setAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
    document.documentElement.classList.toggle('lang-ar', lang === 'ar');
    document.documentElement.classList.toggle('lang-en', lang === 'en');
  }

  init(): void {
    const saved = (localStorage.getItem('mawja_lang') as 'en' | 'ar') || 'en';
    this.switch(saved);
  }
}
