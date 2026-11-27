/**
 * Mawja (موجة) — Egyptian Coastal Map Engine
 * Leaflet.js integration with real-time buoy telemetry, hazard zones,
 * and bilingual dynamic panel updates.
 */

class MawjaMapEngine {
  constructor() {
    this.map = null;
    this.markersLayer = null;
    this.hazardsLayer = null;
    this.stations = [
      {
        id: 'st-alex-agami',
        nameEn: 'Alexandria — Agami (Al-Nakheel)',
        nameAr: 'الإسكندرية — العجمي (شاطئ النخيل)',
        region: 'alexandria',
        lat: 31.112,
        lng: 29.765,
        risk: 'danger',
        flag: 'red',
        wave: 2.1,
        swell: 7.2,
        temp: 22.4,
        wind: 32,
        tide: '+0.4m',
        ripCurrentRisk: 'High',
        lifeguardStatus: 'Active Alert',
        phone: '03-4392100'
      },
      {
        id: 'st-alex-sidibishr',
        nameEn: 'Alexandria — Sidi Bishr & San Stefano',
        nameAr: 'الإسكندرية — سيدي بشر وسان ستيفانو',
        region: 'alexandria',
        lat: 31.258,
        lng: 29.988,
        risk: 'caution',
        flag: 'yellow',
        wave: 1.2,
        swell: 5.4,
        temp: 23.1,
        wind: 21,
        tide: '+0.2m',
        ripCurrentRisk: 'Moderate',
        lifeguardStatus: 'On Duty',
        phone: '03-5821140'
      },
      {
        id: 'st-alamein',
        nameEn: 'North Coast — New Alamein Marina',
        nameAr: 'الساحل الشمالي — مارينا العلمين الجديدة',
        region: 'northCoast',
        lat: 30.835,
        lng: 28.985,
        risk: 'caution',
        flag: 'yellow',
        wave: 1.6,
        swell: 6.5,
        temp: 23.8,
        wind: 26,
        tide: '+0.3m',
        ripCurrentRisk: 'Moderate',
        lifeguardStatus: 'On Duty',
        phone: '046-4190800'
      },
      {
        id: 'st-matrouh',
        nameEn: 'Marsa Matrouh — Rommel & Cleopatra Beach',
        nameAr: 'مرسى مطروح — شاطئ روميل وكليوباترا',
        region: 'matrouh',
        lat: 31.365,
        lng: 27.245,
        risk: 'safe',
        flag: 'green',
        wave: 0.8,
        swell: 4.2,
        temp: 24.2,
        wind: 16,
        tide: '+0.1m',
        ripCurrentRisk: 'Low',
        lifeguardStatus: 'On Duty',
        phone: '046-4932020'
      },
      {
        id: 'st-portsaid',
        nameEn: 'Port Said — Mediterranean North Entry',
        nameAr: 'بورسعيد — المدخل الشمالي للبحر المتوسط',
        region: 'portsaid',
        lat: 31.265,
        lng: 32.302,
        risk: 'caution',
        flag: 'yellow',
        wave: 1.4,
        swell: 5.1,
        temp: 22.8,
        wind: 24,
        tide: '+0.3m',
        ripCurrentRisk: 'Moderate',
        lifeguardStatus: 'On Duty',
        phone: '066-3240050'
      },
      {
        id: 'st-hurghada',
        nameEn: 'Hurghada — Red Sea Central Marina',
        nameAr: 'الغردقة — مارينا البحر الأحمر الرئيسية',
        region: 'redSea',
        lat: 27.228,
        lng: 33.842,
        risk: 'safe',
        flag: 'green',
        wave: 0.5,
        swell: 3.5,
        temp: 26.5,
        wind: 14,
        tide: '+0.1m',
        ripCurrentRisk: 'Low',
        lifeguardStatus: 'On Duty',
        phone: '065-3448820'
      },
      {
        id: 'st-sharm',
        nameEn: 'Sharm El-Sheikh — Naama Bay & Ras Mohamed',
        nameAr: 'شرم الشيخ — خليج نعمة ورأس محمد',
        region: 'sinai',
        lat: 27.915,
        lng: 34.329,
        risk: 'safe',
        flag: 'green',
        wave: 0.4,
        swell: 3.2,
        temp: 27.0,
        wind: 12,
        tide: '+0.1m',
        ripCurrentRisk: 'Low',
        lifeguardStatus: 'On Duty',
        phone: '069-3660111'
      },
      {
        id: 'st-dahab',
        nameEn: 'Dahab — Lighthouse & Laguna',
        nameAr: 'دهب — منطقة اللاجونا والفنار',
        region: 'sinai',
        lat: 28.495,
        lng: 34.515,
        risk: 'safe',
        flag: 'green',
        wave: 0.6,
        swell: 3.8,
        temp: 26.1,
        wind: 18,
        tide: '+0.2m',
        ripCurrentRisk: 'Low',
        lifeguardStatus: 'On Duty',
        phone: '069-3640220'
      },
      {
        id: 'st-sokhna',
        nameEn: 'Ain Sokhna — Gulf of Suez Sector',
        nameAr: 'العين السخنة — قطاع خليج السويس',
        region: 'redSea',
        lat: 29.601,
        lng: 32.318,
        risk: 'safe',
        flag: 'green',
        wave: 0.7,
        swell: 3.6,
        temp: 25.4,
        wind: 15,
        tide: '+0.2m',
        ripCurrentRisk: 'Low',
        lifeguardStatus: 'On Duty',
        phone: '062-3291000'
      }
    ];

    this.activeStation = this.stations[0];
    this.currentFilter = 'all';
    this.activeLayers = {
      buoys: true,
      lifeguards: true,
      hazards: true
    };
  }

  init() {
    const mapContainer = document.getElementById('coastalMap');
    if (!mapContainer) return;

    // Check if Leaflet is loaded
    if (typeof L === 'undefined') {
      console.warn('Leaflet is not yet loaded.');
      return;
    }

    // Centered on Egypt (Mediterranean & Red Sea view)
    this.map = L.map('coastalMap', {
      center: [29.2, 31.5],
      zoom: 6,
      zoomControl: false,
      attributionControl: false
    });

    // Custom positioned zoom control
    L.control.zoom({ position: 'bottomright' }).addTo(this.map);

    // Dark Maritime Basemap tiles
    L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', {
      maxZoom: 18,
      subdomains: 'abcd'
    }).addTo(this.map);

    this.markersLayer = L.layerGroup().addTo(this.map);
    this.hazardsLayer = L.layerGroup().addTo(this.map);

    this.renderStations();
    this.renderHazardPolygons();
    this.bindControls();
    this.updateStationDrawer(this.activeStation);

    // Re-render when language changes
    window.addEventListener('mawja:languageChanged', () => {
      this.renderStations();
      this.updateStationDrawer(this.activeStation);
    });
  }

  getRiskColor(risk) {
    switch (risk) {
      case 'danger': return '#ef4444';
      case 'caution': return '#f59e0b';
      case 'safe':
      default: return '#10b981';
    }
  }

  renderStations() {
    if (!this.markersLayer) return;
    this.markersLayer.clearLayers();

    const isAr = window.i18n ? window.i18n.currentLang === 'ar' : false;

    this.stations.forEach(station => {
      if (this.currentFilter !== 'all' && station.risk !== this.currentFilter) {
        return;
      }

      const color = this.getRiskColor(station.risk);
      const isSelected = this.activeStation && this.activeStation.id === station.id;
      const isPulsing = station.risk === 'danger'; // Only pulse dangerous rip zones!

      // Custom SVG Marker Icon
      const iconHtml = `
        <div class="custom-map-pin ${isSelected ? 'is-selected' : ''} ${isPulsing ? 'marker-pulse-danger' : ''}" style="--pin-color: ${color};">
          <div class="pin-ring"></div>
          <div class="pin-core" style="background: ${color};">
            <svg viewBox="0 0 24 24" fill="#ffffff" width="12" height="12"><path d="M12 2L4.5 20.29l.71.71L12 18l6.79 3 .71-.71z"/></svg>
          </div>
        </div>
      `;

      const customIcon = L.divIcon({
        className: 'mawja-station-icon-wrapper',
        html: iconHtml,
        iconSize: [32, 32],
        iconAnchor: [16, 16],
        popupAnchor: [0, -18]
      });

      const marker = L.marker([station.lat, station.lng], { icon: customIcon });

      // Station Popup
      const stationName = isAr ? station.nameAr : station.nameEn;
      const statusText = station.risk === 'danger'
        ? (isAr ? 'شديد الخطورة — ممنوع السباحة' : 'High Hazard — Swimming Prohibited')
        : station.risk === 'caution'
        ? (isAr ? 'توخي الحذر الشديد' : 'Moderate Surf — Exercise Caution')
        : (isAr ? 'مياه هادئة وآمنة' : 'Calm & Safe for Swimming');

      const popupHtml = `
        <div class="map-popup-card">
          <div class="popup-header">
            <span class="popup-badge" style="background:${color}20; color:${color}; border:1px solid ${color}60;">
              ${station.risk.toUpperCase()}
            </span>
            <span class="popup-temp">${station.temp}°C</span>
          </div>
          <h4 class="popup-title">${stationName}</h4>
          <p class="popup-desc">${statusText}</p>
          <div class="popup-metrics">
            <div class="popup-metric-item">
              <span class="m-label">${isAr ? 'ارتفاع الموج' : 'Wave'}</span>
              <span class="m-val">${station.wave}m</span>
            </div>
            <div class="popup-metric-item">
              <span class="m-label">${isAr ? 'الرياح' : 'Wind'}</span>
              <span class="m-val">${station.wind} km/h</span>
            </div>
          </div>
          <button class="popup-btn" onclick="window.mapEngine.selectStation('${station.id}')">
            ${isAr ? 'معاينة القراءات الكاملة' : 'View Full Telemetry'}
          </button>
        </div>
      `;

      marker.bindPopup(popupHtml, { className: 'mawja-leaflet-popup' });

      marker.on('click', () => {
        this.selectStation(station.id);
      });

      this.markersLayer.addLayer(marker);
    });
  }

  renderHazardPolygons() {
    if (!this.hazardsLayer) return;
    this.hazardsLayer.clearLayers();

    // Dangerous rip current zone around Agami Al-Nakheel
    const agamiRipZone = [
      [31.118, 29.755],
      [31.125, 29.775],
      [31.108, 29.782],
      [31.101, 29.762]
    ];

    const polygon = L.polygon(agamiRipZone, {
      color: '#ef4444',
      fillColor: '#ef4444',
      fillOpacity: 0.18,
      weight: 1.5,
      dashArray: '4, 4'
    });

    polygon.bindTooltip(
      () => window.i18n ? window.i18n.t('features.f1Title') : 'Active Rip Current Channel',
      { permanent: false, direction: 'top' }
    );

    this.hazardsLayer.addLayer(polygon);
  }

  selectStation(stationId) {
    const station = this.stations.find(s => s.id === stationId);
    if (!station) return;

    this.activeStation = station;
    this.updateStationDrawer(station);

    if (this.map) {
      this.map.flyTo([station.lat, station.lng], 11, {
        duration: 1.2,
        easeLinearity: 0.25
      });
    }

    this.renderStations();
  }

  updateStationDrawer(station) {
    const drawer = document.getElementById('stationDrawer');
    if (!drawer) return;

    const isAr = window.i18n ? window.i18n.currentLang === 'ar' : false;
    const nameEl = drawer.querySelector('#stationName');
    const badgeEl = drawer.querySelector('#stationRiskBadge');
    const waveEl = drawer.querySelector('#stationWave');
    const swellEl = drawer.querySelector('#stationSwell');
    const tempEl = drawer.querySelector('#stationTemp');
    const windEl = drawer.querySelector('#stationWind');
    const tideEl = drawer.querySelector('#stationTide');
    const flagEl = drawer.querySelector('#stationFlag');
    const reportLink = drawer.querySelector('#stationReportLink');

    if (nameEl) nameEl.textContent = isAr ? station.nameAr : station.nameEn;

    if (badgeEl) {
      const color = this.getRiskColor(station.risk);
      badgeEl.textContent = station.risk.toUpperCase();
      badgeEl.style.backgroundColor = `${color}25`;
      badgeEl.style.borderColor = `${color}60`;
      badgeEl.style.color = color;
    }

    if (waveEl) waveEl.textContent = `${station.wave} m`;
    if (swellEl) swellEl.textContent = `${station.swell} s`;
    if (tempEl) tempEl.textContent = `${station.temp} °C`;
    if (windEl) windEl.textContent = `${station.wind} km/h`;
    if (tideEl) tideEl.textContent = station.tide;

    if (flagEl) {
      flagEl.className = `station-flag-indicator flag-${station.flag}`;
      const flagText = station.flag === 'red'
        ? (isAr ? 'راية حمراء (خطر)' : 'Red Flag (Hazard)')
        : station.flag === 'yellow'
        ? (isAr ? 'راية صفراء (حذر)' : 'Yellow Flag (Caution)')
        : (isAr ? 'راية خضراء (آمن)' : 'Green Flag (Safe)');
      flagEl.textContent = flagText;
    }

    if (reportLink) {
      reportLink.href = `emergency.html?location=${encodeURIComponent(isAr ? station.nameAr : station.nameEn)}`;
    }
  }

  bindControls() {
    // Risk Filter Pills
    const filterButtons = document.querySelectorAll('[data-risk-filter]');
    filterButtons.forEach(btn => {
      btn.addEventListener('click', () => {
        filterButtons.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        this.currentFilter = btn.getAttribute('data-risk-filter');
        this.renderStations();
      });
    });

    // Quick Jump Buttons
    const jumpButtons = document.querySelectorAll('[data-jump-region]');
    jumpButtons.forEach(btn => {
      btn.addEventListener('click', () => {
        const region = btn.getAttribute('data-jump-region');
        const station = this.stations.find(s => s.region === region);
        if (station) {
          this.selectStation(station.id);
        }
      });
    });

    // Search input
    const searchInput = document.getElementById('mapSearchInput');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        const query = e.target.value.toLowerCase().trim();
        if (!query) {
          this.renderStations();
          return;
        }
        const matches = this.stations.filter(s =>
          s.nameEn.toLowerCase().includes(query) ||
          s.nameAr.toLowerCase().includes(query)
        );
        if (matches.length > 0) {
          this.selectStation(matches[0].id);
        }
      });
    }
  }
}

window.mapEngine = new MawjaMapEngine();
document.addEventListener('DOMContentLoaded', () => {
  window.mapEngine.init();
});

