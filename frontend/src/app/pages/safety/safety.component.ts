import { Component, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TranslatePipe } from '@ngx-translate/core';
import { AiService, AiAdviceResponse, UserType, Lang } from '../../core/services/ai.service';
import { BeachService, Beach } from '../../core/services/beach.service';
import { LangService } from '../../core/services/lang.service';

@Component({
  selector: 'app-safety',
  standalone: true,
  imports: [CommonModule, FormsModule, TranslatePipe],
  templateUrl: './safety.component.html',
  styleUrls: ['./safety.component.scss']
})
export class SafetyComponent implements OnInit {
  flags = [
    { colorClass: 'green',       emoji: '🟢', titleKey: 'safety.flagGreenTitle',       descKey: 'safety.flagGreenDesc' },
    { colorClass: 'yellow',      emoji: '🟡', titleKey: 'safety.flagYellowTitle',      descKey: 'safety.flagYellowDesc' },
    { colorClass: 'red',         emoji: '🔴', titleKey: 'safety.flagRedTitle',         descKey: 'safety.flagRedDesc' },
    { colorClass: 'double-red',  emoji: '🔴🔴', titleKey: 'safety.flagDoubleRedTitle', descKey: 'safety.flagDoubleRedDesc' },
    { colorClass: 'purple',      emoji: '🟣', titleKey: 'safety.flagPurpleTitle',      descKey: 'safety.flagPurpleDesc' }
  ];

  ripSteps = [
    { titleKey: 'safety.ripStep1Title', descKey: 'safety.ripStep1Desc', num: '01' },
    { titleKey: 'safety.ripStep2Title', descKey: 'safety.ripStep2Desc', num: '02' },
    { titleKey: 'safety.ripStep3Title', descKey: 'safety.ripStep3Desc', num: '03' },
    { titleKey: 'safety.ripStep4Title', descKey: 'safety.ripStep4Desc', num: '04' }
  ];

  tips = [
    { titleKey: 'safety.tip1Title', descKey: 'safety.tip1Desc', icon: '🌊' },
    { titleKey: 'safety.tip2Title', descKey: 'safety.tip2Desc', icon: '🪸' },
    { titleKey: 'safety.tip3Title', descKey: 'safety.tip3Desc', icon: '☀️' },
    { titleKey: 'safety.tip4Title', descKey: 'safety.tip4Desc', icon: '🌙' }
  ];

  // AI Advisory section
  beaches: Beach[] = [];
  selectedBeachSlug = '';
  selectedUserType: UserType = 'swimmer';
  isAnalyzing = false;
  adviceResult: AiAdviceResponse | null = null;
  adviceError = '';
  beachesLoading = true;

  userTypes: Array<{ value: UserType; labelEn: string; labelAr: string }> = [
    { value: 'swimmer',          labelEn: 'Swimmer',              labelAr: 'سبّاح' },
    { value: 'family_with_kids', labelEn: 'Family with Kids',    labelAr: 'عائلة مع أطفال' },
    { value: 'diver_snorkeler',  labelEn: 'Diver / Snorkeler',  labelAr: 'غواص / مشاهد' },
    { value: 'fisherman',        labelEn: 'Fisherman',           labelAr: 'صيّاد' },
    { value: 'kitesurfer',       labelEn: 'Kitesurfer',         labelAr: 'راكب طائرة ورقية' },
  ];

  constructor(
    private aiService: AiService,
    private beachService: BeachService,
    public lang: LangService
  ) {}

  ngOnInit() {
    this.loadBeaches();
  }

  private loadBeaches() {
    this.beachesLoading = true;
    this.beachService.getBeachList({ limit: 100 }).subscribe({
      next: (resp) => {
        this.beaches = resp.data;
        if (this.beaches.length > 0) {
          this.selectedBeachSlug = this.beaches[0].slug;
        }
        this.beachesLoading = false;
      },
      error: () => {
        this.beachesLoading = false;
      }
    });
  }

  getBeachName(beach: Beach): string {
    return this.lang.isRtl ? beach.name.ar : beach.name.en;
  }

  getUserTypeLabel(ut: { labelEn: string; labelAr: string }): string {
    return this.lang.isRtl ? ut.labelAr : ut.labelEn;
  }

  analyzeBeach() {
    if (!this.selectedBeachSlug) {
      this.adviceError = this.lang.isRtl ? 'الرجاء اختيار شاطئ' : 'Please select a beach.';
      return;
    }
    this.isAnalyzing = true;
    this.adviceError = '';
    this.adviceResult = null;
    const lang: Lang = this.lang.isRtl ? 'ar' : 'en';

    this.aiService.getBeachAdvice({
      beach: this.selectedBeachSlug,
      userType: this.selectedUserType,
      lang
    }).subscribe({
      next: (result) => {
        this.adviceResult = result;
        this.isAnalyzing = false;
      },
      error: (err) => {
        this.isAnalyzing = false;
        if (err.status === 0) {
          this.adviceError = this.lang.isRtl
            ? 'الخادم غير متاح. تأكد من تشغيل الخادم.'
            : 'Backend unavailable. Ensure the server is running.';
        } else if (err.status === 404) {
          this.adviceError = this.lang.isRtl
            ? 'الشاطئ غير موجود في قاعدة البيانات.'
            : 'Beach not found in the database.';
        } else {
          this.adviceError = `Error ${err.status}: ${err.error?.message || 'Unknown error'}`;
        }
      }
    });
  }

  getRiskLevelColor(level: string): string {
    const colors: Record<string, string> = {
      green: '#10b981',
      yellow: '#f59e0b',
      orange: '#f97316',
      red: '#ef4444',
      unknown: '#94a3b8'
    };
    return colors[level] ?? '#94a3b8';
  }

  getRiskLevelEmoji(level: string): string {
    const emojis: Record<string, string> = {
      green: '🟢',
      yellow: '🟡',
      orange: '🟠',
      red: '🔴',
      unknown: '⚫'
    };
    return emojis[level] ?? '⚫';
  }

  getAdviceText(result: AiAdviceResponse): string {
    return this.lang.isRtl ? result.advice_ar : result.advice_en;
  }

  getRiskReasons(result: AiAdviceResponse): string[] {
    return this.lang.isRtl ? result.risk.reasons_ar : result.risk.reasons_en;
  }
}
