/**
 * Mawja (موجة) — Dashboard & Sensor Command Center
 * KPI animated statistics, dynamic SVG oceanographic charts,
 * live incident telemetry stream, and bilingual table filtering.
 */

class MawjaDashboard {
  constructor() {
    this.incidents = [
      {
        id: 'INC-2026-881',
        time: '14:22:10',
        locationEn: 'Alexandria — Agami (Al-Nakheel)',
        locationAr: 'الإسكندرية — العجمي (شاطئ النخيل)',
        typeEn: 'Dangerous Rip Channel Detected',
        typeAr: 'رصد تيار سحب جارف بالعمق',
        wave: '2.1m',
        wind: '32 km/h',
        severity: 'critical',
        status: 'active'
      },
      {
        id: 'INC-2026-880',
        time: '13:45:02',
        locationEn: 'North Coast — Marina 4',
        locationAr: 'الساحل الشمالي — مارينا 4',
        typeEn: 'Sudden High Swell Advisory',
        typeAr: 'تنبيه بارتفاع مفاجئ للمد البحري',
        wave: '1.8m',
        wind: '28 km/h',
        severity: 'warning',
        status: 'active'
      },
      {
        id: 'INC-2026-879',
        time: '12:10:44',
        locationEn: 'Port Said — West Breakwater',
        locationAr: 'بورسعيد — حاجز الأمواج الغربي',
        typeEn: 'Offshore Drift Hazard',
        typeAr: 'تحذير من انجراف قوارب تجديف',
        wave: '1.5m',
        wind: '25 km/h',
        severity: 'warning',
        status: 'resolved'
      },
      {
        id: 'INC-2026-878',
        time: '11:05:18',
        locationEn: 'Alexandria — Sidi Bishr Tower 3',
        locationAr: 'الإسكندرية — سيدي بشر برج 3',
        typeEn: 'Assisted Swimmer Recovery',
        typeAr: 'تمت نجدة سباح مجهد بنجاح',
        wave: '1.2m',
        wind: '20 km/h',
        severity: 'safe',
        status: 'resolved'
      },
      {
        id: 'INC-2026-877',
        time: '09:30:00',
        locationEn: 'Hurghada — Giftun Island Strait',
        locationAr: 'الغردقة — مضيق جزيرة جفتون',
        typeEn: 'Routine Buoy Calibration Complete',
        typeAr: 'اكتمال المعايرة الدورية للمحطة الطافية',
        wave: '0.6m',
        wind: '14 km/h',
        severity: 'safe',
        status: 'resolved'
      }
    ];

    this.chartData = [
      { time: '00:00', alex: 1.1, alamein: 1.4, hurghada: 0.4 },
      { time: '04:00', alex: 1.3, alamein: 1.5, hurghada: 0.5 },
      { time: '08:00', alex: 1.7, alamein: 1.9, hurghada: 0.6 },
      { time: '12:00', alex: 2.2, alamein: 2.1, hurghada: 0.7 },
      { time: '16:00', alex: 1.9, alamein: 1.8, hurghada: 0.5 },
      { time: '20:00', alex: 1.4, alamein: 1.6, hurghada: 0.4 }
    ];
  }

  init() {
    this.renderWaveChart();
    this.renderIncidentTable();
    this.bindTableFilters();
    this.startLiveTelemetryStream();

    window.addEventListener('mawja:languageChanged', () => {
      this.renderWaveChart();
      this.renderIncidentTable();
    });
  }

  renderWaveChart() {
    const container = document.getElementById('waveTrendSvgChart');
    if (!container) return;

    const isAr = window.i18n ? window.i18n.currentLang === 'ar' : false;
    const width = 640;
    const height = 240;
    const padding = { top: 25, right: 30, bottom: 35, left: 45 };

    const maxVal = 2.8;
    const chartW = width - padding.left - padding.right;
    const chartH = height - padding.top - padding.bottom;

    const getX = (idx) => padding.left + (idx / (this.chartData.length - 1)) * chartW;
    const getY = (val) => padding.top + chartH - (val / maxVal) * chartH;

    // Generate path points
    const alexPoints = this.chartData.map((d, i) => `${getX(i)},${getY(d.alex)}`).join(' ');
    const alameinPoints = this.chartData.map((d, i) => `${getX(i)},${getY(d.alamein)}`).join(' ');
    const hurghadaPoints = this.chartData.map((d, i) => `${getX(i)},${getY(d.hurghada)}`).join(' ');

    const labelsHtml = this.chartData.map((d, i) => `
      <text x="${getX(i)}" y="${height - 10}" fill="#64748b" font-size="11" text-anchor="middle" font-family="inherit">${d.time}</text>
    `).join('');

    const gridLines = [0.5, 1.0, 1.5, 2.0, 2.5].map(v => `
      <line x1="${padding.left}" y1="${getY(v)}" x2="${width - padding.right}" y2="${getY(v)}" stroke="rgba(255,255,255,0.06)" stroke-dasharray="3,3"/>
      <text x="${padding.left - 8}" y="${getY(v) + 4}" fill="#64748b" font-size="10" text-anchor="end" font-family="inherit">${v}m</text>
    `).join('');

    container.innerHTML = `
      <svg viewBox="0 0 ${width} ${height}" class="chart-svg-render" preserveAspectRatio="xMidYMid meet">
        <defs>
          <linearGradient id="alexGlow" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#ef4444" stop-opacity="0.25"/>
            <stop offset="100%" stop-color="#ef4444" stop-opacity="0.0"/>
          </linearGradient>
          <linearGradient id="alameinGlow" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#06b6d4" stop-opacity="0.25"/>
            <stop offset="100%" stop-color="#06b6d4" stop-opacity="0.0"/>
          </linearGradient>
        </defs>

        <!-- Grid Lines & Y Labels -->
        ${gridLines}

        <!-- X Axis Labels -->
        ${labelsHtml}

        <!-- Alexandria (Red - High Risk Surge) -->
        <polyline fill="none" stroke="#ef4444" stroke-width="2.5" stroke-linecap="round" points="${alexPoints}"/>
        ${this.chartData.map((d, i) => `<circle cx="${getX(i)}" cy="${getY(d.alex)}" r="4" fill="#071527" stroke="#ef4444" stroke-width="2"/>`).join('')}

        <!-- Alamein (Cyan - Moderate) -->
        <polyline fill="none" stroke="#22d3ee" stroke-width="2.5" stroke-linecap="round" points="${alameinPoints}"/>
        ${this.chartData.map((d, i) => `<circle cx="${getX(i)}" cy="${getY(d.alamein)}" r="4" fill="#071527" stroke="#22d3ee" stroke-width="2"/>`).join('')}

        <!-- Hurghada (Emerald - Calm) -->
        <polyline fill="none" stroke="#10b981" stroke-width="2.5" stroke-linecap="round" points="${hurghadaPoints}"/>
        ${this.chartData.map((d, i) => `<circle cx="${getX(i)}" cy="${getY(d.hurghada)}" r="4" fill="#071527" stroke="#10b981" stroke-width="2"/>`).join('')}
      </svg>
    `;
  }

  renderIncidentTable(filterQuery = '', filterStatus = 'all') {
    const tbody = document.getElementById('incidentTableBody');
    if (!tbody) return;

    const isAr = window.i18n ? window.i18n.currentLang === 'ar' : false;

    const filtered = this.incidents.filter(inc => {
      const loc = isAr ? inc.locationAr : inc.locationEn;
      const typ = isAr ? inc.typeAr : inc.typeEn;
      const matchesSearch = !filterQuery ||
        loc.toLowerCase().includes(filterQuery.toLowerCase()) ||
        typ.toLowerCase().includes(filterQuery.toLowerCase()) ||
        inc.id.toLowerCase().includes(filterQuery.toLowerCase());

      const matchesStatus = filterStatus === 'all' || inc.status === filterStatus;
      return matchesSearch && matchesStatus;
    });

    if (filtered.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="7" style="text-align:center; padding: 2.5rem; color: var(--text-muted);">
            ${isAr ? 'لا توجد سجلات مطابقة لمعايير البحث الحالية' : 'No telemetry records matching search filters.'}
          </td>
        </tr>
      `;
      return;
    }

    tbody.innerHTML = filtered.map(inc => {
      const loc = isAr ? inc.locationAr : inc.locationEn;
      const typ = isAr ? inc.typeAr : inc.typeEn;

      const severityBadge = inc.severity === 'critical'
        ? `<span class="badge badge-danger">${isAr ? 'حرج / خطر' : 'Critical'}</span>`
        : inc.severity === 'warning'
        ? `<span class="badge badge-caution">${isAr ? 'تحذير' : 'Warning'}</span>`
        : `<span class="badge badge-safe">${isAr ? 'مستقر' : 'Normal'}</span>`;

      const statusBadge = inc.status === 'active'
        ? `<span class="badge badge-cyan" style="animation: badgeAlertGlow 2s infinite ease-in-out;">${isAr ? 'نشط' : 'Active'}</span>`
        : `<span class="badge" style="background:rgba(255,255,255,0.06); color:var(--text-muted);">${isAr ? 'تم الحل' : 'Resolved'}</span>`;

      return `
        <tr data-incident-id="${inc.id}">
          <td><span class="num-ltr">${inc.time}</span></td>
          <td><strong>${loc}</strong><br><small style="color:var(--text-muted);">${inc.id}</small></td>
          <td>${typ}</td>
          <td><span class="num-ltr">${inc.wave}</span></td>
          <td><span class="num-ltr">${inc.wind}</span></td>
          <td>${severityBadge}</td>
          <td>${statusBadge}</td>
          <td>
            <div style="display:flex; gap:0.4rem;">
              <button class="btn btn-outline btn-sm" onclick="window.dashboard.inspectIncident('${inc.id}')">
                ${isAr ? 'معاينة' : 'Inspect'}
              </button>
              ${inc.status === 'active' ? `
                <button class="btn btn-ghost btn-sm" style="color:var(--color-safe-400);" onclick="window.dashboard.resolveIncident('${inc.id}')">
                  ${isAr ? 'إنهاء' : 'Resolve'}
                </button>
              ` : ''}
            </div>
          </td>
        </tr>
      `;
    }).join('');
  }

  bindTableFilters() {
    const searchInput = document.getElementById('tableSearchInput');
    const statusSelect = document.getElementById('tableStatusFilter');

    const update = () => {
      const query = searchInput ? searchInput.value.trim() : '';
      const status = statusSelect ? statusSelect.value : 'all';
      this.renderIncidentTable(query, status);
    };

    if (searchInput) searchInput.addEventListener('input', update);
    if (statusSelect) statusSelect.addEventListener('change', update);
  }

  inspectIncident(id) {
    const inc = this.incidents.find(i => i.id === id);
    if (!inc) return;

    const isAr = window.i18n ? window.i18n.currentLang === 'ar' : false;
    const modalTitle = document.getElementById('modalIncidentTitle');
    const modalBody = document.getElementById('modalIncidentBody');

    if (modalTitle) {
      modalTitle.textContent = `${isAr ? 'تفاصيل البلاغ الساحلي' : 'Incident Details'} — ${inc.id}`;
    }

    if (modalBody) {
      modalBody.innerHTML = `
        <div style="display:flex; flex-direction:column; gap:1rem;">
          <div style="display:flex; justify-content:space-between; align-items:center; border-block-end:1px solid var(--border-glass); padding-block-end:0.75rem;">
            <span style="color:var(--text-muted);">${isAr ? 'الموقع الجغرافي:' : 'Location:'}</span>
            <strong>${isAr ? inc.locationAr : inc.locationEn}</strong>
          </div>
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <span style="color:var(--text-muted);">${isAr ? 'طبيعة التنبيه:' : 'Alert Classification:'}</span>
            <span>${isAr ? inc.typeAr : inc.typeEn}</span>
          </div>
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <span style="color:var(--text-muted);">${isAr ? 'ارتفاع الأمواج المسجل:' : 'Wave Height:'}</span>
            <span class="num-ltr">${inc.wave}</span>
          </div>
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <span style="color:var(--text-muted);">${isAr ? 'سرعة الرياح السطحية:' : 'Wind Velocity:'}</span>
            <span class="num-ltr">${inc.wind}</span>
          </div>
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <span style="color:var(--text-muted);">${isAr ? 'الحالة الحالية:' : 'Current Status:'}</span>
            <span class="badge ${inc.status === 'active' ? 'badge-cyan' : 'badge-safe'}">${inc.status.toUpperCase()}</span>
          </div>
        </div>
      `;
    }

    window.openModal('modalIncidentDetails');
  }

  resolveIncident(id) {
    const inc = this.incidents.find(i => i.id === id);
    if (inc) {
      inc.status = 'resolved';
      this.renderIncidentTable();
      const isAr = window.i18n ? window.i18n.currentLang === 'ar' : false;
      window.showToast(
        isAr ? 'تم تحديث حالة البلاغ' : 'Incident Status Updated',
        isAr ? `تم إنهاء وتأمين البلاغ ${id} بنجاح` : `Incident ${id} has been marked as resolved.`,
        'success'
      );
    }
  }

  startLiveTelemetryStream() {
    // Subtle live simulation pulse every 12 seconds
    setInterval(() => {
      const pulseIndicator = document.getElementById('liveStreamPing');
      if (pulseIndicator) {
        pulseIndicator.style.transform = 'scale(1.4)';
        setTimeout(() => {
          pulseIndicator.style.transform = 'scale(1)';
        }, 400);
      }
    }, 12000);
  }
}

window.dashboard = new MawjaDashboard();
document.addEventListener('DOMContentLoaded', () => {
  window.dashboard.init();
});

