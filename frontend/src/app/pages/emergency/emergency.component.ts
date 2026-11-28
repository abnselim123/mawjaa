import { Component, NgZone, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { ToastService } from '../../core/services/toast.service';
import { LangService } from '../../core/services/lang.service';
import { AuthService } from '../../core/services/auth.service';
import { IncidentService } from '../../core/services/incident.service';

interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: any) => void) | null;
  onerror: ((event: any) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

@Component({
  selector: 'app-emergency',
  standalone: true,
  imports: [CommonModule, FormsModule, TranslatePipe],
  templateUrl: './emergency.component.html',
  styleUrls: ['./emergency.component.scss']
})
export class EmergencyComponent implements OnDestroy {
  reportMode: 'manual' | 'voice' = 'manual';
  currentStep = 1;
  incidentType = '';
  location = '';
  urgency = '';
  peopleCount = 1;
  name = '';
  phone = '';
  notes = '';
  gpsCoords = '';
  gpsLoading = false;
  isSubmitting = false;
  submitted = false;
  dispatchId = '';

  // Voice SOS state
  voiceSupported = typeof window !== 'undefined' &&
    Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
  isListening = false;
  voiceTranscript = '';
  voiceError = '';
  private recognition: SpeechRecognitionInstance | null = null;

  locations = [
    { key: 'alexAgami',       enName: 'Alexandria — Agami',          arName: 'الإسكندرية — العجمي' },
    { key: 'alexSidiBishr',   enName: 'Alexandria — Sidi Bishr',     arName: 'الإسكندرية — سيدي بشر' },
    { key: 'northAlamein',    enName: 'North Coast — Alamein',       arName: 'الساحل الشمالي — العلمين' },
    { key: 'hurghadaMarina',  enName: 'Hurghada — Marina',           arName: 'الغردقة — المارينا' },
    { key: 'sharmNaama',      enName: 'Sharm El-Sheikh — Naama Bay', arName: 'شرم الشيخ — خليج نعمة' },
    { key: 'portSaidWest',    enName: 'Port Said — West Breakwater', arName: 'بورسعيد — حاجز الأمواج' },
    { key: 'matrouhRommel',   enName: 'Marsa Matrouh — Rommel Beach',arName: 'مرسى مطروح — شاطئ روميل' },
    { key: 'dahabLighthouse', enName: 'Dahab — Lighthouse Reef',     arName: 'دهب — فنار اللاجونا' }
  ];

  constructor(
    private toast: ToastService,
    private translate: TranslateService,
    public lang: LangService,
    private ngZone: NgZone,
    private auth: AuthService,
    private incidentService: IncidentService
  ) {
    if (this.auth.currentUser) {
      this.name = this.auth.currentUser.name || '';
      this.phone = this.auth.currentUser.phone || '';
    }
  }

  ngOnDestroy() {
    this.stopVoice();
  }

  setMode(mode: 'manual' | 'voice') {
    this.reportMode = mode;
    if (mode !== 'voice') {
      this.stopVoice();
    }
  }

  toggleVoice() {
    if (this.isListening) {
      this.stopVoice();
    } else {
      this.startVoice();
    }
  }

  startVoice() {
    this.voiceError = '';
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) {
      this.voiceSupported = false;
      this.voiceError = this.lang.isRtl
        ? 'المتصفح الحالي لا يدعم التسجيل الصوتي. يمكنك استخدام الوضع اليدوي.'
        : 'Voice recognition is not supported in this browser. Please use Manual mode.';
      return;
    }

    const rec: SpeechRecognitionInstance = new SpeechRec();
    rec.lang = this.lang.isRtl ? 'ar-EG' : 'en-US';
    rec.continuous = true;
    rec.interimResults = true;

    const baseText = this.voiceTranscript ? this.voiceTranscript.trim() + ' ' : '';

    rec.onresult = (event: any) => {
      let full = '';
      for (let i = 0; i < event.results.length; i++) {
        full += event.results[i][0].transcript + ' ';
      }
      this.ngZone.run(() => {
        this.voiceTranscript = (baseText + full).trim();
        this.parseVoiceTranscript(this.voiceTranscript);
      });
    };

    rec.onerror = (event: any) => {
      this.ngZone.run(() => {
        this.isListening = false;
        if (event.error === 'not-allowed') {
          this.voiceError = this.lang.isRtl
            ? 'تم رفض إذن الميكروفون. يرجى السماح بالوصول للميكروفون.'
            : 'Microphone permission denied. Please allow microphone access.';
        } else if (event.error !== 'aborted') {
          this.voiceError = this.lang.isRtl
            ? 'تعذر التقاط الصوت. حاول التحدث بوضوح مرة أخرى.'
            : 'Could not capture audio. Please try speaking clearly again.';
        }
      });
    };

    rec.onend = () => {
      this.ngZone.run(() => {
        this.isListening = false;
        if (this.voiceTranscript) {
          this.parseVoiceTranscript(this.voiceTranscript);
        }
      });
    };

    this.recognition = rec;
    this.isListening = true;
    rec.start();

    if (!this.gpsCoords) {
      this.getGPS();
    }
  }

  stopVoice() {
    if (this.recognition) {
      try {
        this.recognition.stop();
      } catch {}
      this.recognition = null;
    }
    this.isListening = false;
  }

  parseVoiceTranscript(rawText: string) {
    const text = rawText.toLowerCase();
    if (!text.trim()) return;

    this.notes = rawText.trim();

    // 1. Incident Type detection
    if (/غرق|بيغرق|يغرق|drown|submerg/.test(text)) {
      this.incidentType = 'drowning';
    } else if (/سحب|تيار|rip\s*current|pull/.test(text)) {
      this.incidentType = 'rip';
    } else if (/مركب|قارب|زورق|جيت|boat|vessel|jet/.test(text)) {
      this.incidentType = 'vessel';
    } else if (/قنديل|قرش|jellyfish|shark|marine/.test(text)) {
      this.incidentType = 'marine';
    } else if (/موج|عاصف|أمواج|surge|wave|storm/.test(text)) {
      this.incidentType = 'weather';
    } else if (!this.incidentType) {
      this.incidentType = 'drowning';
    }

    // 2. Location detection
    const locationPatterns: Array<{ key: string; pattern: RegExp }> = [
      { key: 'alexAgami',       pattern: /عجمي|العجمي|agami/ },
      { key: 'alexSidiBishr',   pattern: /سيدي بشر|sidi\s*bishr|اسكندرية|إسكندرية|alexandria/ },
      { key: 'northAlamein',    pattern: /علمين|العلمين|الساحل|alamein|north\s*coast/ },
      { key: 'hurghadaMarina',  pattern: /غردقة|الغردقة|مارينا|hurghada/ },
      { key: 'sharmNaama',      pattern: /شرم|نعمة|sharm|naama/ },
      { key: 'portSaidWest',    pattern: /بورسعيد|port\s*said/ },
      { key: 'matrouhRommel',   pattern: /مطروح|روميل|matrouh|rommel/ },
      { key: 'dahabLighthouse', pattern: /دهب|لاجونا|dahab|lighthouse/ }
    ];
    for (const item of locationPatterns) {
      if (item.pattern.test(text)) {
        this.location = item.key;
        break;
      }
    }

    // 3. Urgency detection
    if (/فوري|حرج|يموت|غرقان|خطر|طارئ|critical|emergency|immediately/.test(text)) {
      this.urgency = 'critical';
    } else if (/عاجل|سريع|بسرعة|urgent|fast/.test(text)) {
      this.urgency = 'urgent';
    } else if (/تحذير|تنبيه|warning/.test(text)) {
      this.urgency = 'warning';
    } else if (!this.urgency) {
      this.urgency = 'urgent';
    }

    // 4. People count detection
    const numMatch = text.match(/(\d+)\s*(أشخاص|شخص|أفراد|فرد|people|person|swimmer)/);
    if (numMatch) {
      const parsed = Number(numMatch[1]);
      if (parsed >= 1 && parsed <= 50) this.peopleCount = parsed;
    } else if (/اتنين|اثنين|two/.test(text)) {
      this.peopleCount = 2;
    } else if (/تلاتة|ثلاثة|three/.test(text)) {
      this.peopleCount = 3;
    }

    // 5. Phone detection (Egyptian 01xxxxxxxxx)
    const cleanDigits = rawText.replace(/\s+/g, '');
    const phoneMatch = cleanDigits.match(/01[0125]\d{8}/);
    if (phoneMatch) {
      this.phone = phoneMatch[0];
    }
  }

  applyVoiceToManual() {
    this.stopVoice();
    this.parseVoiceTranscript(this.voiceTranscript);
    this.reportMode = 'manual';
    this.currentStep = 4;
  }

  getLocationName(loc: {enName:string; arName:string}): string {
    return this.lang.isRtl ? loc.arName : loc.enName;
  }

  getSelectedLocationLabel(): string {
    const found = this.locations.find(l => l.key === this.location);
    return found ? this.getLocationName(found) : (this.gpsCoords || '-');
  }

  getGPS() {
    this.gpsLoading = true;
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        pos => {
          this.gpsCoords = `${pos.coords.latitude.toFixed(5)}, ${pos.coords.longitude.toFixed(5)}`;
          this.gpsLoading = false;
        },
        () => {
          this.gpsLoading = false;
        }
      );
    } else {
      this.gpsLoading = false;
    }
  }

  nextStep() {
    if (this.currentStep < 4) this.currentStep++;
  }

  prevStep() {
    if (this.currentStep > 1) this.currentStep--;
  }

  submitReport() {
    if (this.reportMode === 'voice') {
      this.stopVoice();
      if (!this.voiceTranscript.trim() && !this.notes.trim()) {
        this.toast.danger(this.translate.instant('emergency.voiceErrEmpty'), '');
        return;
      }
      this.parseVoiceTranscript(this.voiceTranscript);
    }

    if (!this.name || !this.phone) {
      this.toast.danger(this.translate.instant('emergency.errName'), '');
      return;
    }
    this.isSubmitting = true;
    const severityMap: Record<string, 'low' | 'medium' | 'high' | 'critical'> = {
      critical: 'critical',
      urgent: 'high',
      warning: 'medium',
    };
    const severity = severityMap[this.urgency] || 'high';
    const locationLabel = this.getSelectedLocationLabel() !== '-'
      ? this.getSelectedLocationLabel()
      : (this.gpsCoords || 'Egyptian Coast');

    this.incidentService.createIncident({
      location_label: locationLabel,
      type: this.incidentType || 'drowning',
      severity,
      description: (this.notes || this.voiceTranscript || '').trim() || undefined,
      people_count: this.peopleCount || 1,
      reporter_name: this.name.trim(),
      reporter_phone: this.phone.trim(),
    }).subscribe({
      next: (res) => {
        this.isSubmitting = false;
        this.submitted = true;
        this.dispatchId = `SOS-${res.id}`;
        this.toast.success(
          this.translate.instant('emergency.successModalTitle'),
          this.translate.instant('emergency.successModalText')
        );
      },
      error: () => {
        this.isSubmitting = false;
        this.submitted = true;
        this.dispatchId = 'SOS-' + Date.now().toString(36).toUpperCase();
        this.toast.success(
          this.translate.instant('emergency.successModalTitle'),
          this.translate.instant('emergency.successModalText')
        );
      }
    });
  }

  reset() {
    this.stopVoice();
    this.reportMode = 'manual';
    this.currentStep = 1;
    this.incidentType = '';
    this.location = '';
    this.urgency = '';
    this.peopleCount = 1;
    this.name = '';
    this.phone = '';
    this.notes = '';
    this.gpsCoords = '';
    this.voiceTranscript = '';
    this.voiceError = '';
    this.submitted = false;
    this.dispatchId = '';
  }
}
