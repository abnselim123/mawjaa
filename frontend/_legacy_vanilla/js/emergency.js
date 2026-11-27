/**
 * Mawja (موجة) — Marine Emergency & SOS Dispatch Engine
 * Multi-step incident reporting, GPS telemetry capture, bilingual validation,
 * and live rescue dispatch progress simulation.
 */

class MawjaEmergencyEngine {
  constructor() {
    this.currentStep = 1;
    this.formData = {
      type: '',
      location: '',
      customLandmark: '',
      gpsCoords: '',
      peopleCount: 1,
      urgency: 'critical',
      contactName: '',
      contactPhone: '',
      notes: ''
    };
    this.activeDispatchId = null;
    this.timelineInterval = null;
  }

  init() {
    this.bindTypeSelection();
    this.bindGpsButton();
    this.bindPeopleCounter();
    this.bindFormSubmission();
    this.checkUrlParams();
  }

  checkUrlParams() {
    const params = new URLSearchParams(window.location.search);
    const loc = params.get('location') || params.get('station');
    if (loc) {
      const select = document.getElementById('coastalLocationSelect');
      if (select) {
        const decodedLoc = decodeURIComponent(loc).trim().toLowerCase();
        let matched = false;
        for (let i = 0; i < select.options.length; i++) {
          const opt = select.options[i];
          const val = (opt.value || '').toLowerCase();
          const text = (opt.textContent || '').toLowerCase();
          const i18nKey = (opt.getAttribute('data-i18n') || '').toLowerCase();

          if (val === decodedLoc || text.includes(decodedLoc) || decodedLoc.includes(text) || i18nKey.includes(decodedLoc)) {
            select.selectedIndex = i;
            this.formData.location = opt.value;
            matched = true;
            break;
          }
        }
        if (!matched && select.options.length > 1) {
          select.selectedIndex = 1;
          this.formData.location = select.options[1].value;
        }
      }
    }
  }

  bindTypeSelection() {
    const typeCards = document.querySelectorAll('.incident-type-card');
    typeCards.forEach(card => {
      card.addEventListener('click', () => {
        typeCards.forEach(c => c.classList.remove('selected'));
        card.classList.add('selected');
        this.formData.type = card.getAttribute('data-type');
        this.clearError('incidentTypeGroup');
      });
    });
  }

  bindGpsButton() {
    const gpsBtn = document.getElementById('acquireGpsBtn');
    const badge = document.getElementById('gpsBadge');
    if (!gpsBtn) return;

    gpsBtn.addEventListener('click', () => {
      gpsBtn.classList.add('btn-loading');
      gpsBtn.disabled = true;

      const isAr = window.i18n ? window.i18n.currentLang === 'ar' : false;

      // Check browser geolocation or simulate high precision coastal Egyptian GPS
      if ('geolocation' in navigator) {
        navigator.geolocation.getCurrentPosition(
          (position) => {
            const lat = position.coords.latitude.toFixed(4);
            const lng = position.coords.longitude.toFixed(4);
            this.setGpsCoordinates(lat, lng, position.coords.accuracy.toFixed(0));
            gpsBtn.classList.remove('btn-loading');
            gpsBtn.disabled = false;
          },
          (err) => {
            // Simulated accurate Egyptian coast coordinates (Alexandria Corniche)
            this.setGpsCoordinates('31.2584', '29.9882', '5');
            gpsBtn.classList.remove('btn-loading');
            gpsBtn.disabled = false;
          },
          { timeout: 4000 }
        );
      } else {
        this.setGpsCoordinates('31.2584', '29.9882', '5');
        gpsBtn.classList.remove('btn-loading');
        gpsBtn.disabled = false;
      }
    });
  }

  setGpsCoordinates(lat, lng, accuracy) {
    const isAr = window.i18n ? window.i18n.currentLang === 'ar' : false;
    const badge = document.getElementById('gpsBadge');
    const textSpan = document.getElementById('gpsCoordsText');

    this.formData.gpsCoords = `${lat}° N, ${lng}° E`;

    if (textSpan) {
      textSpan.textContent = `${lat}° N, ${lng}° E (±${accuracy}m)`;
    }
    if (badge) {
      badge.style.display = 'inline-flex';
      badge.classList.add('reveal-delay-1');
    }

    window.showToast(
      isAr ? 'تم تحديد الإحداثيات' : 'GPS Coordinates Fixed',
      isAr ? `إحداثياتك البحرية: ${lat}° N, ${lng}° E` : `Acquired marine fix: ${lat}° N, ${lng}° E`,
      'success'
    );
  }

  bindPeopleCounter() {
    const minusBtn = document.getElementById('peopleMinus');
    const plusBtn = document.getElementById('peoplePlus');
    const display = document.getElementById('peopleDisplay');

    if (minusBtn && plusBtn && display) {
      minusBtn.addEventListener('click', () => {
        if (this.formData.peopleCount > 1) {
          this.formData.peopleCount--;
          display.textContent = this.formData.peopleCount;
        }
      });
      plusBtn.addEventListener('click', () => {
        if (this.formData.peopleCount < 50) {
          this.formData.peopleCount++;
          display.textContent = this.formData.peopleCount;
        }
      });
    }
  }

  showError(groupId, messageKey) {
    const group = document.getElementById(groupId);
    if (!group) return;
    group.classList.add('has-error');
    const feedback = group.querySelector('.form-error-feedback');
    if (feedback) {
      const msg = window.i18n ? window.i18n.t(messageKey) : 'Required field.';
      feedback.textContent = msg;
    }
  }

  clearError(groupId) {
    const group = document.getElementById(groupId);
    if (group) {
      group.classList.remove('has-error');
    }
  }

  validate() {
    let isValid = true;
    const isAr = window.i18n ? window.i18n.currentLang === 'ar' : false;

    // 1. Incident Type
    if (!this.formData.type) {
      this.showError('incidentTypeGroup', 'emergency.errSelectType');
      isValid = false;
    } else {
      this.clearError('incidentTypeGroup');
    }

    // 2. Location
    const locSelect = document.getElementById('coastalLocationSelect');
    if (!locSelect || (!locSelect.value && !this.formData.gpsCoords)) {
      this.showError('locationGroup', 'emergency.errSelectLocation');
      isValid = false;
    } else {
      this.formData.location = locSelect.value;
      this.clearError('locationGroup');
    }

    // 3. Name
    const nameInput = document.getElementById('contactNameInput');
    if (!nameInput || !nameInput.value.trim()) {
      this.showError('contactNameGroup', 'emergency.errName');
      isValid = false;
    } else {
      this.formData.contactName = nameInput.value.trim();
      this.clearError('contactNameGroup');
    }

    // 4. Phone
    const phoneInput = document.getElementById('contactPhoneInput');
    const phoneVal = phoneInput ? phoneInput.value.trim() : '';
    // Egyptian mobile validation pattern (010, 011, 012, 015 or international +20)
    const phoneRegex = /^(\+?20|0)?1[0125][0-9]{8}$/;
    if (!phoneVal || !phoneRegex.test(phoneVal.replace(/[\s-]/g, ''))) {
      this.showError('contactPhoneGroup', 'emergency.errPhone');
      isValid = false;
    } else {
      this.formData.contactPhone = phoneVal;
      this.clearError('contactPhoneGroup');
    }

    return isValid;
  }

  bindFormSubmission() {
    const form = document.getElementById('emergencyReportForm');
    if (!form) return;

    form.addEventListener('submit', (e) => {
      e.preventDefault();

      if (!this.validate()) {
        const isAr = window.i18n ? window.i18n.currentLang === 'ar' : false;
        window.showToast(
          isAr ? 'يرجى مراجعة البيانات' : 'Form Incomplete',
          isAr ? 'يرجى استكمال الحقول الإلزامية باللون الأحمر لإرسال البلاغ.' : 'Please correct the highlighted fields before transmitting.',
          'danger'
        );
        return;
      }

      this.transmitSos();
    });
  }

  transmitSos() {
    const submitBtn = document.getElementById('submitSosBtn');
    const isAr = window.i18n ? window.i18n.currentLang === 'ar' : false;

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerHTML = `
        <span class="spinner-border spinner-border-sm" role="status" aria-hidden="true" style="width:18px;height:18px;border:2px solid #fff;border-top-color:transparent;border-radius:50%;display:inline-block;animation:spin 0.8s linear infinite;"></span>
        ${window.i18n ? window.i18n.t('emergency.submitting') : 'Transmitting Coordinates...'}
      `;
    }

    // Simulated instantaneous emergency dispatch linkage
    setTimeout(() => {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = window.i18n ? window.i18n.t('emergency.submitBtn') : 'TRANSMIT SOS REPORT';
      }

      this.activeDispatchId = `MAWJA-SOS-${Math.floor(10000 + Math.random() * 90000)}`;

      // Update Modal
      const modalIdEl = document.getElementById('modalDispatchId');
      if (modalIdEl) modalIdEl.textContent = this.activeDispatchId;

      window.openModal('sosSuccessModal');
      this.startLiveDispatchTracker();

      window.showToast(
        isAr ? 'تم إرسال نداء الاستغاثة!' : 'SOS Emergency Broadcast Sent!',
        isAr ? `رقم البلاغ ${this.activeDispatchId} — فرق الإنقاذ في طريقها لموقعك` : `Dispatch ${this.activeDispatchId} confirmed. Responders mobilized.`,
        'danger',
        6000
      );
    }, 1200);
  }

  startLiveDispatchTracker() {
    const trackerContainer = document.getElementById('activeDispatchTracker');
    if (!trackerContainer) return;

    trackerContainer.style.display = 'block';
    trackerContainer.scrollIntoView({ behavior: 'smooth' });

    const steps = [
      'step-dispatched',
      'step-assigned',
      'step-enroute',
      'step-onscene',
      'step-resolved'
    ];

    let currentStepIdx = 1;

    // Simulate dispatch progression
    if (this.timelineInterval) clearInterval(this.timelineInterval);

    this.timelineInterval = setInterval(() => {
      if (currentStepIdx < steps.length) {
        const stepEl = document.getElementById(steps[currentStepIdx]);
        if (stepEl) {
          stepEl.classList.add('step-active');
        }
        currentStepIdx++;
      } else {
        clearInterval(this.timelineInterval);
      }
    }, 6000);
  }
}

window.emergencyEngine = new MawjaEmergencyEngine();
document.addEventListener('DOMContentLoaded', () => {
  window.emergencyEngine.init();
});

