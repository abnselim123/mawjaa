import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { ToastService } from '../../core/services/toast.service';
import { LangService } from '../../core/services/lang.service';

@Component({
  selector: 'app-emergency',
  standalone: true,
  imports: [CommonModule, FormsModule, TranslatePipe],
  templateUrl: './emergency.component.html',
  styleUrls: ['./emergency.component.scss']
})
export class EmergencyComponent {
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
    public lang: LangService
  ) {}

  getLocationName(loc: {enName:string; arName:string}): string {
    return this.lang.isRtl ? loc.arName : loc.enName;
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
    if (!this.name || !this.phone) {
      this.toast.danger(this.translate.instant('emergency.errName'), '');
      return;
    }
    this.isSubmitting = true;
    setTimeout(() => {
      this.isSubmitting = false;
      this.submitted = true;
      this.dispatchId = 'SOS-' + Date.now().toString(36).toUpperCase();
      this.toast.success(
        this.translate.instant('emergency.successModalTitle'),
        this.translate.instant('emergency.successModalText')
      );
    }, 1200);
  }

  reset() {
    this.currentStep = 1;
    this.incidentType = '';
    this.location = '';
    this.urgency = '';
    this.name = '';
    this.phone = '';
    this.notes = '';
    this.gpsCoords = '';
    this.submitted = false;
    this.dispatchId = '';
  }
}
