import { ChangeDetectorRef, Component, AfterViewInit, NgZone, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { Subscription } from 'rxjs';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { LangService } from '../../core/services/lang.service';
import { AuthService, AssignedBeach } from '../../core/services/auth.service';
import { BeachService, BeachRiskItem, FALLBACK_BEACHES } from '../../core/services/beach.service';
import { DangerZone, DangerZoneService, ZoneLevel } from '../../core/services/danger-zone.service';
import { environment } from '../../../environments/environment';
import * as L from 'leaflet';
import type { Feature, FeatureCollection, Geometry, Position } from 'geojson';
import {
  DEFAULT_GAP_FILL_CONFIG,
  fillRiskFieldGaps,
  type BeachFacingHint,
  type RiskFeature,
} from './risk-field-gap-fill';
import {
  EGYPT_CENTER,
  EGYPT_DEFAULT_BOUNDS,
  EGYPT_MAX_BOUNDS,
  EGYPT_MAX_ZOOM,
  EGYPT_MIN_ZOOM,
  getRiskTierStyle,
  LEGEND_RISK_TIERS,
  RiskTierStyle,
} from './maritime-sectors';

interface RiskFieldProperties {
  layer: string;
  level: string;
  score: number | null;
  estimated?: boolean;
  filled?: boolean;
  distance_from_coast?: number;
  fade_distance_km?: number;
  fill_opacity?: number;
  beach_name_ar?: string | null;
  beach_name_en?: string | null;
  wave_height_m?: number | null;
  wave_period_s?: number | null;
  wave_dir_deg?: number | null;
  swell_wave_height_m?: number | null;
  swell_wave_period_s?: number | null;
  wind_speed_kmh?: number | null;
  wind_gust_kmh?: number | null;
  wind_dir_deg?: number | null;
  current_speed_ms?: number | null;
  current_dir_deg?: number | null;
  sea_surface_temp_c?: number | null;
  sea_level_height_msl?: number | null;
  reasons_ar?: string[];
  reasons_en?: string[];
  nearest_beach_slug?: string | null;
}

type RiskFieldFeature = Feature<Geometry, RiskFieldProperties>;

interface RiskFieldLabel {
  id: string;
  lat: number;
  lng: number;
  priority?: number;
  level: string;
  score: number | null;
  estimated?: boolean;
  beach_name_en?: string | null;
  beach_name_ar?: string | null;
  area_name_en?: string | null;
  area_name_ar?: string | null;
  nearest_beach_slug?: string | null;
  wave_height_m?: number | null;
  wave_period_s?: number | null;
  wave_period?: number | null;
  wave_dir_deg?: number | null;
  wind_speed_kmh?: number | null;
  wind_gust_kmh?: number | null;
  wind_dir_deg?: number | null;
  current_speed_ms?: number | null;
  current_dir_deg?: number | null;
  cell_distance_km?: number | null;
  sea_temperature_c?: number | null;
  sea_temp_c?: number | null;
  sst_c?: number | null;
  reasons_ar?: string[];
  reasons_en?: string[];
}

interface RiskFieldBeachMarker {
  slug: string;
  drawnLat: number;
  drawnLng: number;
  snappedToShore?: boolean;
}

interface RiskFieldResponse extends FeatureCollection<Geometry, RiskFieldProperties> {
  hour: number;
  detail: string;
  stale: boolean;
  partial?: boolean;
  dataTime?: string | null;
  labels?: RiskFieldLabel[];
  beachMarkers?: RiskFieldBeachMarker[];
}

interface ScreenRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const LEVEL_RANK: Record<string, number> = {
  unknown: -1,
  green: 0,
  yellow: 1,
  orange: 2,
  red: 3,
};

interface MapLegendItem {
  key: 'green' | 'yellow' | 'orange' | 'red' | 'estimated';
  color: string;
  fillColor: string;
  labelKey?: string;
  icon?: string;
  pattern?: 'stripes' | 'crosshatch' | 'estimated';
}

const FOUR_LEVEL_LEGEND: MapLegendItem[] = [
  { key: 'green', color: '#10b981', fillColor: '#10b981', labelKey: 'map.levelGreen' },
  { key: 'yellow', color: '#eab308', fillColor: '#facc15', labelKey: 'map.levelYellow' },
  { key: 'orange', color: '#f97316', fillColor: '#fb923c', labelKey: 'map.riskElevated', icon: '▲', pattern: 'stripes' },
  { key: 'red', color: '#dc2626', fillColor: '#ef4444', labelKey: 'map.levelRed', icon: '!', pattern: 'crosshatch' },
  {
    key: 'estimated',
    color: '#334155',
    fillColor: '#f8fafc',
    labelKey: 'map.estimatedFromNearestDataPoint',
    pattern: 'estimated',
  },
];

interface Station {
  id: string;
  nameEn: string;
  nameAr: string;
  /** Coordinates stored for the beach (used for distance checks). */
  lat: number;
  lng: number;
  /** Where the pin/sector center is drawn: nudged out to sea so it is not on the city streets. */
  pinLat: number;
  pinLng: number;
  facingDirectionDeg: number | null;
  sea: string;
  status: 'safe' | 'caution' | 'danger' | 'closed';
  waveHeight: number | null;
  windSpeed: number | null;
  waterTemp: number | null;
  flag: string;
  slug: string;
  score: number | null;
  level: string;
  reasons_ar: string[];
  reasons_en: string[];
  confidence: number;
  stale: boolean;
}

const ZONE_COLORS: Record<ZoneLevel, string> = {
  green: '#10b981',
  yellow: '#f59e0b',
  red: '#ef4444',
};
const ZONE_LEVEL_KEYS: Record<ZoneLevel, string> = {
  green: 'map.levelGreen',
  yellow: 'map.levelYellow',
  red: 'map.levelRed',
};
/** Distance (m) the beach pin is moved towards the sea from the stored coordinates. */
const SEAWARD_OFFSET_M = 350;
/** Must match MAX_DISTANCE_FROM_BEACH_M in the backend. */
const MAX_ZONE_DISTANCE_M = 5000;
const ZONE_REFRESH_MS = 30000;
const FORECAST_REFRESH_MS = 60000;

function seaward(lat: number, lng: number, bearingDeg: number | null, meters: number): [number, number] {
  if (bearingDeg === null || bearingDeg === undefined) return [lat, lng];
  const rad = (bearingDeg * Math.PI) / 180;
  const dLat = (meters * Math.cos(rad)) / 111320;
  const dLng = (meters * Math.sin(rad)) / (111320 * Math.cos((lat * Math.PI) / 180));
  return [lat + dLat, lng + dLng];
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => {
    const entities: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    };
    return entities[char];
  });
}

@Component({
  selector: 'app-map',
  standalone: true,
  imports: [CommonModule, FormsModule, TranslatePipe],
  templateUrl: './map.component.html',
  styleUrls: ['./map.component.scss']
})
export class MapComponent implements OnInit, AfterViewInit, OnDestroy {
  private map!: L.Map;
  private seaGridLayer = L.layerGroup();
  private riskLeaderLayer = L.layerGroup();
  private riskLabelLayer = L.layerGroup();
  private stationLayer = L.layerGroup();
  private zoneLayer = L.layerGroup();
  private previewCircle: L.Circle | null = null;
  private zoneTimer: ReturnType<typeof setInterval> | null = null;
  private forecastTimer: ReturnType<typeof setInterval> | null = null;
  private riskFieldMoveTimer: ReturnType<typeof setTimeout> | null = null;
  private riskFieldSub: Subscription | null = null;
  private riskFieldRequestId = 0;
  private languageSub: Subscription | null = null;
  private riskFieldCache = new Map<
    string,
    { etag: string | null; data: RiskFieldResponse }
  >();
  private processedFieldCache = new Map<string, RiskFeature[]>();
  private gapWorker: Worker | null = null;
  private workerRequestId = 0;
  private mapReady = false;
  private destroyed = false;
  private isolateLayerLayer = L.layerGroup();
  isolateMode: 'coastline' | 'masks' | 'corridor' | null = null;

  readonly riskLegendTiers: RiskTierStyle[] = LEGEND_RISK_TIERS;
  readonly legendItems: MapLegendItem[] = FOUR_LEVEL_LEGEND;

  selectedHour = 0;
  riskFieldStale = false;
  riskFieldPartial = false;
  riskFieldDataTime: string | null = null;
  selectedStation: Station | null = null;
  selectedFeature: RiskFieldProperties | null = null;
  selectedZone: DangerZone | null = null;
  stations: Station[] = [];
  private riskFieldFeatures: RiskFieldFeature[] = [];
  private riskFieldLabels: RiskFieldLabel[] = [];
  private riskFieldBeachMarkers: Map<string, RiskFieldBeachMarker> | null = null;
  private ribbonLevelByBeachSlug = new Map<string, string>();
  showWaveDirectionArrows = false;
  showCurrentArrows = false;
  zones: DangerZone[] = [];
  isLoading = true;
  errorMessage = '';

  // Lifeguard tools
  readonly levels: ZoneLevel[] = ['green', 'yellow', 'red'];
  placing = false;
  activeBeachSlug = '';
  placeLevel: ZoneLevel = 'red';
  placeRadius = 100;
  placeNote = '';
  messageKey = '';
  messageIsError = false;
  saving = false;

  // Search + mobile sheet + settings drawer
  searchTerm = '';
  searchOpen = false;
  sheetOpen = false;
  panelOpen = true;

  constructor(
    public lang: LangService,
    private http: HttpClient,
    private beachService: BeachService,
    private zoneService: DangerZoneService,
    private auth: AuthService,
    private translate: TranslateService,
    private cdr: ChangeDetectorRef,
    private ngZone: NgZone
  ) {}

  /** Async API results must repaint the template even when no zone event follows them. */
  private refresh() {
    if (!this.destroyed) this.cdr.detectChanges();
  }

  get isLifeguard(): boolean {
    return this.auth.currentUser?.role === 'lifeguard';
  }

  get myBeaches(): AssignedBeach[] {
    return this.auth.currentUser?.assigned_beaches ?? [];
  }

  ngOnInit() {
    const iso = new URLSearchParams(window.location.search).get('isolate');
    if (iso === 'coastline' || iso === 'masks' || iso === 'corridor') {
      this.isolateMode = iso;
    }
    if (typeof Worker !== 'undefined') {
      try {
        this.gapWorker = new Worker(new URL('./risk-field.worker', import.meta.url), {
          type: 'module',
        });
      } catch {
        this.gapWorker = null;
      }
    }
    this.languageSub = this.translate.onLangChange.subscribe(() => {
      if (this.mapReady) this.drawRiskLabels();
    });
    if (this.myBeaches.length > 0) {
      this.activeBeachSlug = this.myBeaches[0].slug;
    }
    this.loadBeachForecast();
    this.loadZones();
    this.zoneTimer = setInterval(() => this.loadZones(), ZONE_REFRESH_MS);
    this.forecastTimer = setInterval(() => {
      this.loadBeachForecast(true);
      this.loadRiskField();
    }, FORECAST_REFRESH_MS);
  }

  ngAfterViewInit() {
    this.initMap();
    this.mapReady = true;
    setTimeout(() => {
      this.map?.invalidateSize();
      if (!this.isLifeguard || this.myBeaches.length === 0) {
        this.map?.fitBounds(EGYPT_DEFAULT_BOUNDS, { padding: [20, 20], animate: false });
      }
    }, 100);
    this.loadRiskField();
    this.drawRiskField();
    this.drawZones();
    if (this.stations.length > 0) {
      this.drawMaritimeSectors();
      this.focusLifeguardBeach();
    }
  }

  ngOnDestroy() {
    this.destroyed = true;
    if (this.riskFieldMoveTimer) clearTimeout(this.riskFieldMoveTimer);
    this.riskFieldSub?.unsubscribe();
    this.languageSub?.unsubscribe();
    this.gapWorker?.terminate();
    if (this.zoneTimer) clearInterval(this.zoneTimer);
    if (this.forecastTimer) clearInterval(this.forecastTimer);
    if (this.map) {
      this.map.remove();
    }
  }

  private loadBeachForecast(silent = false) {
    if (!silent) {
      this.isLoading = true;
      this.errorMessage = '';
    }
    const lang = this.lang.isRtl ? 'ar' : 'en';
    this.beachService.getMapForecast({ lang, hour: this.selectedHour }).subscribe({
      next: (response) => {
        const allStations = response.beaches
          .filter(item => item.beach.location.lat != null && item.beach.location.lng != null)
          .map(item => this.mapBeachToStation(item));
        this.applyStations(allStations, silent);
        this.isLoading = false;
        this.refresh();
      },
      error: (err) => {
        this.isLoading = false;
        if (!silent) {
          this.errorMessage = err.status === 0
            ? 'Backend server is unavailable. Please ensure the server is running.'
            : `Failed to load beach data (${err.status}).`;
        }
        if (this.stations.length === 0) {
          const fallbackStations = FALLBACK_BEACHES
            .filter(b => b.location.lat != null && b.location.lng != null)
            .map(b => this.mapBeachToStation({
              beach: b,
              forecastTime: null,
              score: null,
              level: 'unknown',
              factors: [],
              reasons_ar: [],
              reasons_en: [],
              missing: [],
              confidence: 0,
              stale: true,
              snapshotAgeSeconds: null,
            }));
          this.applyStations(fallbackStations, silent);
        }
        setTimeout(() => this.map?.invalidateSize(), 50);
        console.error('Map forecast error:', err);
        this.refresh();
      }
    });
  }

  private applyStations(allStations: Station[], preserveView = false) {
    if (this.isLifeguard && this.myBeaches.length > 0) {
      const assignedSlugs = new Set(this.myBeaches.map(b => b.slug));
      const scoped = allStations.filter(s => assignedSlugs.has(s.slug));
      this.stations = scoped.length > 0 ? scoped : allStations;
    } else {
      this.stations = allStations;
    }

    if (this.selectedStation) {
      this.selectedStation = this.stations.find(s => s.slug === this.selectedStation!.slug) ?? null;
    }

    if (this.mapReady) {
      this.drawMaritimeSectors();
      this.drawRiskLabels();
      if (!preserveView) {
        this.focusLifeguardBeach();
      }
      setTimeout(() => this.map?.invalidateSize(), 50);
    }
  }

  private focusLifeguardBeach() {
    if (!this.isLifeguard || this.myBeaches.length === 0 || !this.map) return;
    const targetSlug = this.activeBeachSlug || this.myBeaches[0].slug;
    const st = this.stations.find(s => s.slug === targetSlug) || this.stations[0];
    if (st) {
      this.activeBeachSlug = st.slug;
      this.map.setView([st.pinLat, st.pinLng], 14);
      if (!this.selectedZone) {
        this.selectedStation = st;
      }
    }
  }

  private loadZones() {
    const beachFilter = this.isLifeguard && this.myBeaches.length === 1
      ? this.myBeaches[0].slug
      : undefined;
    this.zoneService.list(beachFilter).subscribe({
      next: (zones) => {
        if (this.isLifeguard && this.myBeaches.length > 0) {
          const assignedSlugs = new Set(this.myBeaches.map(b => b.slug));
          this.zones = zones.filter(z => assignedSlugs.has(z.beach.slug));
        } else {
          this.zones = zones;
        }
        if (this.selectedZone) {
          this.selectedZone = this.zones.find(z => z.id === this.selectedZone!.id) ?? null;
        }
        if (this.mapReady) this.drawZones();
        this.refresh();
      },
      error: (err) => console.warn('Could not load danger zones', err)
    });
  }

  private mapBeachToStation(item: BeachRiskItem): Station {
    const levelToStatus: Record<string, Station['status']> = {
      green: 'safe',
      yellow: 'caution',
      orange: 'caution',
      red: 'danger',
      unknown: 'closed'
    };
    const levelToFlag: Record<string, string> = {
      green: '🟢',
      yellow: '🟡',
      orange: '🟠',
      red: '🔴',
      unknown: '⚫'
    };
    const lat = item.beach.location.lat!;
    const lng = item.beach.location.lng!;
    const [pinLat, pinLng] = seaward(lat, lng, item.beach.facingDirectionDeg, SEAWARD_OFFSET_M);
    return {
      id: item.beach.slug,
      slug: item.beach.slug,
      nameEn: item.beach.name.en,
      nameAr: item.beach.name.ar,
      lat,
      lng,
      pinLat,
      pinLng,
      facingDirectionDeg: item.beach.facingDirectionDeg ?? null,
      sea: item.beach.sea,
      status: levelToStatus[item.level] ?? 'closed',
      waveHeight: null,  // not in map forecast response; available in per-beach forecast
      windSpeed: null,
      waterTemp: null,
      flag: levelToFlag[item.level] ?? '⚫',
      score: item.score,
      level: item.level,
      reasons_ar: item.reasons_ar,
      reasons_en: item.reasons_en,
      confidence: item.confidence,
      stale: item.stale,
    };
  }

  initMap() {
    this.map = L.map('leaflet-map', {
      center: EGYPT_CENTER,
      zoom: 6,
      minZoom: EGYPT_MIN_ZOOM,
      maxZoom: EGYPT_MAX_ZOOM,
      maxBounds: EGYPT_MAX_BOUNDS,
      maxBoundsViscosity: 1.0,
      renderer: L.svg({ padding: 0.5 }),
    });
    this.map.fitBounds(EGYPT_DEFAULT_BOUNDS, { padding: [20, 20], animate: false });

    const street = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© OpenStreetMap contributors',
      minZoom: EGYPT_MIN_ZOOM,
      maxZoom: EGYPT_MAX_ZOOM,
      bounds: EGYPT_MAX_BOUNDS,
      noWrap: true,
    });
    const satellite = L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      {
        attribution: 'Tiles © Esri',
        minZoom: EGYPT_MIN_ZOOM,
        maxZoom: EGYPT_MAX_ZOOM,
        bounds: EGYPT_MAX_BOUNDS,
        noWrap: true,
      }
    );
    satellite.addTo(this.map);
    this.isolateLayerLayer.addTo(this.map);
    if (!this.isolateMode || this.isolateMode === 'corridor') {
      this.seaGridLayer.addTo(this.map);
    }
    if (!this.isolateMode) {
      this.stationLayer.addTo(this.map);
      this.zoneLayer.addTo(this.map);
      this.riskLeaderLayer.addTo(this.map);
      this.riskLabelLayer.addTo(this.map);
    }
    if (this.isolateMode) {
      this.loadIsolationLayers();
    }

    L.control.layers(
      {
        [this.lang.isRtl ? 'خريطة' : 'Map']: street,
        [this.lang.isRtl ? 'قمر صناعي' : 'Satellite']: satellite
      },
      {
        [this.translate.instant('map.layerSeaGrid')]: this.seaGridLayer
      }
    ).addTo(this.map);

    this.map.on('click', (e: L.LeafletMouseEvent) => {
      if (this.placing) {
        this.ngZone.run(() => this.placeZone(e.latlng));
      }
    });
    this.map.on('mousemove', (e: L.LeafletMouseEvent) => this.updatePreview(e.latlng));
    this.map.on('moveend', () => {
      if (this.mapReady) this.drawRiskLabels();
    });
  }

  onHourChange(hour: number) {
    this.selectedHour = Number(hour);
    this.loadBeachForecast(true);
    this.loadRiskField();
  }

  private runGapFillInWorker(
    cacheKey: string,
    features: RiskFeature[],
    beaches: BeachFacingHint[],
    onDone: (filled: RiskFeature[]) => void,
  ) {
    const cached = this.processedFieldCache.get(cacheKey);
    if (cached) {
      onDone(cached);
      return;
    }

    if (this.gapWorker) {
      const reqId = ++this.workerRequestId;
      const handler = (ev: MessageEvent<{ requestId: number; filledFeatures: RiskFeature[] }>) => {
        if (ev.data?.requestId !== reqId) return;
        this.gapWorker?.removeEventListener('message', handler);
        if (this.destroyed) return;
        this.processedFieldCache.set(cacheKey, ev.data.filledFeatures);
        onDone(ev.data.filledFeatures);
      };
      this.gapWorker.addEventListener('message', handler);
      this.gapWorker.postMessage({
        requestId: reqId,
        features,
        beaches,
        config: DEFAULT_GAP_FILL_CONFIG,
      });
      return;
    }

    const filled = fillRiskFieldGaps(features, beaches, DEFAULT_GAP_FILL_CONFIG);
    this.processedFieldCache.set(cacheKey, filled);
    onDone(filled);
  }

  private applyRiskFieldResponse(res: RiskFieldResponse, cacheKey = `${this.selectedHour}:all`) {
    this.riskFieldStale = Boolean(res.stale);
    this.riskFieldPartial = Boolean(res.partial);
    this.riskFieldDataTime = res.dataTime ?? null;
    this.riskFieldBeachMarkers = Array.isArray(res.beachMarkers)
      ? new Map(
          res.beachMarkers
            .filter(
              (marker) =>
                marker.slug &&
                Number.isFinite(marker.drawnLat) &&
                Number.isFinite(marker.drawnLng),
            )
            .map((marker) => [marker.slug, marker] as const),
        )
      : null;
    this.riskFieldLabels = (res.labels ?? []).filter(
      (label) => Number.isFinite(label.lat) && Number.isFinite(label.lng),
    );
    const rawFeatures = (res.features ?? []).filter((f) => {
      const layer = f.properties?.layer;
      return layer === 'sea_field' || layer === 'sea_halo' || layer === 'shore_strip';
    }) as RiskFeature[];

    this.riskFieldFeatures = rawFeatures as unknown as RiskFieldFeature[];
    this.ribbonLevelByBeachSlug.clear();
    for (const f of this.riskFieldFeatures) {
      if (f.properties?.layer !== 'shore_strip') continue;
      const slug = f.properties?.nearest_beach_slug;
      const level = f.properties?.level;
      if (!slug || !level) continue;
      const prev = this.ribbonLevelByBeachSlug.get(slug);
      if (!prev || (LEVEL_RANK[level] ?? -1) > (LEVEL_RANK[prev] ?? -1)) {
        this.ribbonLevelByBeachSlug.set(slug, level);
      }
    }
    if (this.mapReady) {
      this.drawRiskField();
      this.drawMaritimeSectors();
    }
    this.refresh();
  }

  getRiskFieldAgeText(): string {
    const updatedAt = this.riskFieldDataTime ? Date.parse(this.riskFieldDataTime) : Number.NaN;
    if (!Number.isFinite(updatedAt)) {
      return this.translate.instant('map.updateTimeUnavailable');
    }

    const ageMinutes = Math.max(0, Math.floor((Date.now() - updatedAt) / 60000));
    const ageValue =
      ageMinutes >= 60
        ? `${Math.floor(ageMinutes / 60)} ${this.lang.isRtl ? 'س' : 'h'}`
        : `${ageMinutes} ${this.lang.isRtl ? 'د' : 'min'}`;
    return this.translate.instant('map.updatedAgo', { age: ageValue });
  }

  private getRiskFieldBbox(): string | null {
    return null;
  }

  private fetchRiskField(hour: number, bbox: string | null) {
    const params: Record<string, string> = { hour: String(hour) };
    if (bbox) params['bbox'] = bbox;
    const cacheKey = `${hour}:${bbox ?? 'all'}`;
    const cached = this.riskFieldCache.get(cacheKey);
    const headers = new HttpHeaders({
      'Cache-Control': 'no-cache',
      ...(cached?.etag ? { 'If-None-Match': cached.etag } : {}),
    });
    return this.http.get<RiskFieldResponse>(`${environment.apiUrl}/map/risk-field`, {
      params,
      headers,
      observe: 'response',
    });
  }

  private scheduleRiskFieldLoad() {
    if (this.riskFieldMoveTimer) clearTimeout(this.riskFieldMoveTimer);
    this.riskFieldMoveTimer = setTimeout(() => {
      this.riskFieldMoveTimer = null;
      this.loadRiskField();
    }, 300);
  }

  private cancelRiskFieldRequest() {
    this.riskFieldRequestId += 1;
    this.riskFieldSub?.unsubscribe();
    this.riskFieldSub = null;
  }

  private cacheRiskField(
    key: string,
    value: { etag: string | null; data: RiskFieldResponse },
  ) {
    this.riskFieldCache.delete(key);
    this.riskFieldCache.set(key, value);
    while (this.riskFieldCache.size > 12) {
      const oldestKey = this.riskFieldCache.keys().next().value;
      if (oldestKey === undefined) break;
      this.riskFieldCache.delete(oldestKey);
    }
  }

  private loadRiskField(hour = this.selectedHour) {
    if (this.riskFieldMoveTimer) {
      clearTimeout(this.riskFieldMoveTimer);
      this.riskFieldMoveTimer = null;
    }
    this.cancelRiskFieldRequest();
    const requestId = this.riskFieldRequestId;
    const bbox = this.getRiskFieldBbox();
    const cacheKey = `${hour}:${bbox ?? 'all'}`;
    const cached = this.riskFieldCache.get(cacheKey);

    this.riskFieldSub = this.fetchRiskField(hour, bbox).subscribe({
      next: (resp) => {
        if (requestId !== this.riskFieldRequestId) return;
        const data = resp.body ?? cached?.data;
        if (data) {
          this.cacheRiskField(cacheKey, {
            etag: resp.headers.get('ETag') ?? cached?.etag ?? null,
            data,
          });
          this.applyRiskFieldResponse(data, cacheKey);
        }
      },
      error: (err) => {
        if (requestId !== this.riskFieldRequestId) return;
        if (err?.status === 304 && cached?.data) {
          this.applyRiskFieldResponse(cached.data, cacheKey);
          return;
        }
        console.warn('Could not load risk field; keeping the previous map data visible', err);
      },
    });
  }

  private ensureSvgPatterns() {
    const svg = this.map?.getPane('overlayPane')?.querySelector('svg');
    if (!svg || svg.querySelector('#mp-pat-orange')) return;
    const ns = 'http://www.w3.org/2000/svg';
    const defs = document.createElementNS(ns, 'defs');

    const makePattern = (
      id: string,
      bg: string,
      bgOpacity: string,
      stroke: string,
      cross: boolean,
      strokeWidth = '2.2',
      strokeOpacity = '1',
    ) => {
      const p = document.createElementNS(ns, 'pattern');
      p.setAttribute('id', id);
      p.setAttribute('width', '8');
      p.setAttribute('height', '8');
      p.setAttribute('patternUnits', 'userSpaceOnUse');
      p.setAttribute('patternTransform', 'rotate(45)');

      const rect = document.createElementNS(ns, 'rect');
      rect.setAttribute('width', '8');
      rect.setAttribute('height', '8');
      rect.setAttribute('fill', bg);
      rect.setAttribute('fill-opacity', bgOpacity);
      p.appendChild(rect);

      const l1 = document.createElementNS(ns, 'line');
      l1.setAttribute('x1', '0');
      l1.setAttribute('y1', '0');
      l1.setAttribute('x2', '0');
      l1.setAttribute('y2', '8');
      l1.setAttribute('stroke', stroke);
      l1.setAttribute('stroke-width', strokeWidth);
      l1.setAttribute('stroke-opacity', strokeOpacity);
      p.appendChild(l1);

      if (cross) {
        const l2 = document.createElementNS(ns, 'line');
        l2.setAttribute('x1', '0');
        l2.setAttribute('y1', '0');
        l2.setAttribute('x2', '8');
        l2.setAttribute('y2', '0');
        l2.setAttribute('stroke', stroke);
        l2.setAttribute('stroke-width', strokeWidth);
        l2.setAttribute('stroke-opacity', strokeOpacity);
        p.appendChild(l2);
      }
      defs.appendChild(p);
    };

    makePattern('mp-pat-orange', '#ffffff', '0', '#7c2d12', false, '1.1', '0.32');
    makePattern('mp-pat-red', '#ffffff', '0', '#7f1d1d', true, '1.1', '0.36');
    svg.prepend(defs);
  }

  private getShoreStripWeight(): number {
    const zoom = this.map?.getZoom() ?? 6;
    const zoomProgress = (zoom - EGYPT_MIN_ZOOM) / (EGYPT_MAX_ZOOM - EGYPT_MIN_ZOOM);
    return Math.max(4, Math.min(9, 4 + zoomProgress * 5));
  }

  private buildReasonsTooltip(
    level: string,
    color: string,
    reasons: string[],
    title?: string,
    filled = false,
  ): string {
    const levelLabel =
      level === 'unknown'
        ? (this.lang.isRtl ? 'لا توجد بيانات' : 'No data')
        : this.translate.instant(getRiskTierStyle(null, level).labelKey);
    const icon = level === 'orange' ? '▲ ' : level === 'red' ? '! ' : '';
    const topReasons = reasons.slice(0, 3);
    const reasonsHtml = topReasons.length
      ? `<ul class="mp-tip-reasons">${topReasons.map((r) => `<li>${r}</li>`).join('')}</ul>`
      : '';
    const filledLine = filled
      ? `<div class="mp-tip-estimated">${this.lang.isRtl ? 'مقدّر من أقرب نقطة بيانات' : 'Estimated from the nearest data point'}</div>`
      : '';
    const head = title
      ? `<strong>${title}</strong>`
      : `<strong>${icon}${levelLabel}</strong>`;
    const sub = title ? `<div class="mp-sector-tip-meta"><span>${icon}${levelLabel}</span></div>` : '';
    return `<div class="mp-sector-tip"><div class="mp-sector-tip-head"><span class="mp-sector-dot" style="background:${color}"></span>${head}</div>${sub}${reasonsHtml}${filledLine}</div>`;
  }

  private loadIsolationLayers() {
    this.isolateLayerLayer.clearLayers();
    if (this.isolateMode === 'masks') {
      this.http.get<GeoJSON.GeoJsonObject>('/assets/geo/osm-egypt-open-sea.json').subscribe({
        next: (geo) => {
          L.geoJSON(geo, {
            style: () => ({ color: '#38bdf8', weight: 1, fillColor: '#0284c7', fillOpacity: 0.25 }),
            interactive: false,
          }).addTo(this.isolateLayerLayer);
        },
      });
    }
    this.http.get<GeoJSON.GeoJsonObject>('/assets/geo/egypt-coastline.geojson').subscribe({
      next: (geo) => {
        L.geoJSON(geo, {
          style: () => ({ color: '#00e5ff', weight: 2.5, opacity: 0.95 }),
          interactive: false,
        }).addTo(this.isolateLayerLayer);
      },
    });
  }

  private drawRiskField() {
    this.seaGridLayer.clearLayers();
    if (this.isolateMode === 'coastline' || this.isolateMode === 'masks') {
      return;
    }
    if (this.riskFieldFeatures.length === 0) {
      this.drawRiskLabels();
      return;
    }

    this.ensureSvgPatterns();

    const order: Record<string, number> = { sea_field: 0, sea_halo: 1, shore_strip: 2 };
    const sorted = [...this.riskFieldFeatures].sort(
      (a, b) => (order[a.properties?.layer ?? ''] ?? 9) - (order[b.properties?.layer ?? ''] ?? 9)
    );

    for (const feature of sorted) {
      const layerType = feature.properties?.layer;
      const level = feature.properties?.level ?? 'unknown';
      const palette = FOUR_LEVEL_LEGEND.find((item) => item.key === level);
      if (
        !palette ||
        (layerType !== 'sea_field' && layerType !== 'sea_halo' && layerType !== 'shore_strip')
      ) {
        continue;
      }
      const style = getRiskTierStyle(null, level);
      const reasons = (this.lang.isRtl ? feature.properties?.reasons_ar : feature.properties?.reasons_en) ?? [];
      const tooltipHtml = this.buildReasonsTooltip(
        level,
        style.color,
        reasons,
        undefined,
        Boolean(feature.properties?.filled),
      );
      const distance = feature.properties?.distance_from_coast;
      const fadeDistance = feature.properties?.fade_distance_km;
      const maxFadeDistance =
        typeof fadeDistance === 'number' && Number.isFinite(fadeDistance) && fadeDistance > 0
          ? fadeDistance
          : 25;
      const normalizedDistance =
        typeof distance === 'number' && Number.isFinite(distance)
          ? Math.max(0, Math.min(distance, maxFadeDistance)) / maxFadeDistance
          : 1;
      const seaHaloOpacity = Math.max(0.1, 0.38 * (1 - normalizedDistance));

      const corridorColor = this.isolateMode === 'corridor' ? '#38bdf8' : palette.color;
      const corridorFill = this.isolateMode === 'corridor' ? '#0ea5e9' : palette.fillColor;
      const pathStyle: L.PathOptions =
        layerType === 'shore_strip'
          ? {
              color: corridorColor,
              weight: 1,
              opacity: 0.9,
              fillColor: corridorColor,
              fillOpacity: 0.85,
              lineCap: 'round',
              lineJoin: 'round',
            }
          : {
              stroke: false,
              fillColor: corridorFill,
              fillOpacity: layerType === 'sea_halo' ? seaHaloOpacity : 0.09,
            };

      L.geoJSON(feature, {
        style: () => pathStyle,
        onEachFeature: (_f, layer) => {
          layer.bindTooltip(tooltipHtml, {
            sticky: true,
            direction: 'top',
            offset: [0, -8],
            className: 'mp-sector-tooltip',
          });
          layer.on('click', (e: L.LeafletMouseEvent) => {
            this.ngZone.run(() => {
              if (this.placing) {
                this.placeZone(e.latlng);
              } else {
                this.selectedFeature = feature.properties;
                this.selectedStation = null;
                this.selectedZone = null;
                this.sheetOpen = true;
                this.refresh();
              }
            });
          });
        },
      }).addTo(this.seaGridLayer);

      if (layerType === 'shore_strip' && (level === 'orange' || level === 'red')) {
        L.geoJSON(feature, {
          style: () => ({
            stroke: false,
            fillColor: `url(#mp-pat-${level})`,
            fillOpacity: 0.28,
          }),
          interactive: false,
        }).addTo(this.seaGridLayer);
      }
    }

    this.ensureSvgPatterns();
    this.drawRiskLabels();
  }

  onRiskLabelOptionsChange() {
    if (this.mapReady) this.drawRiskLabels();
  }

  private getRiskLabelName(label: RiskFieldLabel): string {
    const localizedName = this.lang.isRtl
      ? label.beach_name_ar || label.area_name_ar
      : label.beach_name_en || label.area_name_en;
    if (localizedName) return localizedName;
    const name = label.nearest_beach_slug || label.id;
    return name.replace(/[-_]+/g, ' ');
  }

  private formatLabelMetric(value: number | null | undefined, digits = 1): string | null {
    return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(digits) : null;
  }

  private getRiskLabelReasons(label: RiskFieldLabel): string[] {
    const reasons = this.lang.isRtl ? label.reasons_ar : label.reasons_en;
    return (reasons ?? [])
      .filter((reason) => typeof reason === 'string' && reason.trim().length > 0)
      .map((reason) =>
        reason
          .replace(/\s*(?:adds?\s+\d+\s+risk points?|;\s*\d+\s+risk points?)\.?/gi, '')
          .replace(/[؛،]?\s*(?:يضيف|تضيف)\s*[\d٠-٩]+\s*نقطة خطر\.?/gu, '')
          .replace(/[؛،]\s*[\d٠-٩]+\s*نقطة خطر\.?/gu, '')
          .trim(),
      )
      .filter((reason) => reason.length > 0);
  }

  private getRiskLabelColor(level: string): string {
    return FOUR_LEVEL_LEGEND.find((item) => item.key === level)?.color
      ?? getRiskTierStyle(null, level).color;
  }

  private getRiskLabelLevel(level: string): string {
    const levelKey = FOUR_LEVEL_LEGEND.find((item) => item.key === level)?.labelKey
      ?? getRiskTierStyle(null, level).labelKey;
    return this.translate.instant(levelKey);
  }

  private buildDirectionArrow(direction: number | null | undefined, titleKey: string): string {
    if (typeof direction !== 'number' || !Number.isFinite(direction)) return '';
    return `<span class="mp-risk-card-arrow" role="img" aria-label="${escapeHtml(this.translate.instant(titleKey))}" title="${escapeHtml(this.translate.instant(titleKey))}" style="transform:rotate(${direction}deg)">↑</span>`;
  }

  private buildRiskLabelCard(label: RiskFieldLabel, color: string): string {
    const level = this.getRiskLabelLevel(label.level);
    const name = escapeHtml(this.getRiskLabelName(label));
    const score = this.formatLabelMetric(label.score, 0) ?? '—';
    const waveHeight = this.formatLabelMetric(label.wave_height_m) ?? '—';
    const wavePeriod = this.formatLabelMetric(label.wave_period_s ?? label.wave_period) ?? '—';
    const windSpeed = this.formatLabelMetric(label.wind_speed_kmh, 0) ?? '—';
    const windGust = this.formatLabelMetric(label.wind_gust_kmh, 0) ?? '—';
    const currentSpeed = this.formatLabelMetric(label.current_speed_ms) ?? '—';
    const seaTemperature =
      this.formatLabelMetric(label.sea_temperature_c ?? label.sea_temp_c ?? label.sst_c) ?? '—';
    const reasons = this.getRiskLabelReasons(label).slice(0, 2);
    const metrics = [
      `<div class="mp-risk-card-metric"><span>${escapeHtml(this.translate.instant('map.waveHeight'))} / ${escapeHtml(this.translate.instant('map.wavePeriod'))}</span><b>${escapeHtml(waveHeight)} m · ${escapeHtml(wavePeriod)} s</b></div>`,
      `<div class="mp-risk-card-metric"><span>${escapeHtml(this.translate.instant('map.windSpeed'))}</span><b>${this.buildDirectionArrow(label.wind_dir_deg, 'map.windDirection')}${escapeHtml(windSpeed)} km/h · ${escapeHtml(this.translate.instant('map.windGusts'))} ${escapeHtml(windGust)} km/h</b></div>`,
      `<div class="mp-risk-card-metric"><span>${escapeHtml(this.translate.instant('map.currentVelocity'))}</span><b>${this.buildDirectionArrow(label.current_dir_deg, 'map.currentDirection')}${escapeHtml(currentSpeed)} m/s</b></div>`,
      `<div class="mp-risk-card-metric"><span>${escapeHtml(this.translate.instant('map.waterTemp'))}</span><b>${escapeHtml(seaTemperature)}°C</b></div>`,
    ].join('');
    const reasonsHtml = reasons.length
      ? `<ul class="mp-risk-card-reasons">${reasons.map((reason) => `<li>${escapeHtml(reason)}</li>`).join('')}</ul>`
      : '';
    const estimated = label.estimated
      ? `<p class="mp-risk-card-estimated">${escapeHtml(this.translate.instant('map.estimated'))}</p>`
      : '';
    const cellDistance = this.formatLabelMetric(label.cell_distance_km);
    const modelEstimate =
      cellDistance === null
        ? ''
        : `<p class="mp-risk-card-estimated">${escapeHtml(this.translate.instant('map.modelEstimateOffshore', { distance: cellDistance }))}</p>`;
    return `<article class="mp-risk-card" dir="${this.lang.isRtl ? 'rtl' : 'ltr'}">
      <header><span class="mp-risk-card-dot" style="background:${color}"></span><strong>${name}</strong></header>
      <div class="mp-risk-card-level" style="color:${color}">${escapeHtml(level)} <b>${escapeHtml(score)}/100</b></div>
      <div class="mp-risk-card-metrics">${metrics}</div>
      ${reasonsHtml}${estimated}${modelEstimate}
      <a class="mp-risk-card-call" href="tel:123">${escapeHtml(this.translate.instant('map.call123'))}</a>
    </article>`;
  }

  private buildRiskLabelChip(label: RiskFieldLabel, color: string): string {
    const name = escapeHtml(this.getRiskLabelName(label));
    const level = escapeHtml(this.getRiskLabelLevel(label.level));
    const waveHeight = this.formatLabelMetric(label.wave_height_m) ?? '—';
    const waveArrow =
      this.showWaveDirectionArrows && typeof label.wave_dir_deg === 'number'
        ? `<span class="mp-risk-chip-arrow" title="${escapeHtml(this.translate.instant('map.waveDirection'))}" style="transform:rotate(${label.wave_dir_deg}deg)">↑</span>`
        : '';
    const currentArrow =
      this.showCurrentArrows && typeof label.current_dir_deg === 'number'
        ? `<span class="mp-risk-chip-arrow" title="${escapeHtml(this.translate.instant('map.currentDirection'))}" style="transform:rotate(${label.current_dir_deg}deg)">↑</span>`
        : '';
    return `<span class="mp-risk-chip-main"><i style="background:${color}"></i><b>${name} · ${level} · ${escapeHtml(waveHeight)} m</b>${waveArrow}${currentArrow}</span>`;
  }

  private getRiskLabelChipSize(label: RiskFieldLabel): { width: number; height: number } {
    const text = `${this.getRiskLabelName(label)} · ${this.getRiskLabelLevel(label.level)} · ${this.formatLabelMetric(label.wave_height_m) ?? '—'} m`;
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    const fontFamily = getComputedStyle(document.documentElement).getPropertyValue('--sd-font') || 'Arial';
    if (context) context.font = `600 12px ${fontFamily}`;
    const arrowWidth = (this.showWaveDirectionArrows ? 16 : 0) + (this.showCurrentArrows ? 16 : 0);
    const textWidth = (context?.measureText(text).width ?? text.length * 7) + 32 + arrowWidth;
    const maxWidth = Math.max(130, Math.min(300, this.map.getSize().x - 24));
    const width = Math.min(maxWidth, Math.max(Math.min(130, maxWidth), textWidth));
    const lineCount = Math.max(1, Math.ceil((textWidth - 24) / Math.max(90, width - 18)));
    return { width, height: Math.max(40, lineCount * 19 + 16) };
  }

  private getProjectedShoreStripPolygons(): L.Point[][][] {
    const polygons: Position[][][] = [];
    for (const feature of this.riskFieldFeatures) {
      if (feature.properties?.layer !== 'shore_strip' || !feature.geometry) continue;
      if (feature.geometry.type === 'Polygon') {
        polygons.push(feature.geometry.coordinates);
      } else if (feature.geometry.type === 'MultiPolygon') {
        polygons.push(...feature.geometry.coordinates);
      }
    }
    return polygons.map((polygon) =>
      polygon.map((ring) =>
        ring.map(([lng, lat]) => this.map.latLngToContainerPoint([lat, lng])),
      ),
    );
  }

  private isPointInRing(point: L.Point, ring: L.Point[]): boolean {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
      const current = ring[i];
      const previous = ring[j];
      if (
        (current.y > point.y) !== (previous.y > point.y) &&
        point.x <
          ((previous.x - current.x) * (point.y - current.y)) /
            (previous.y - current.y) +
            current.x
      ) {
        inside = !inside;
      }
    }
    return inside;
  }

  private isPointInScreenPolygon(point: L.Point, rings: L.Point[][]): boolean {
    return (
      Boolean(rings[0] && this.isPointInRing(point, rings[0])) &&
      !rings.slice(1).some((hole) => this.isPointInRing(point, hole))
    );
  }

  private doSegmentsIntersect(a: L.Point, b: L.Point, c: L.Point, d: L.Point): boolean {
    const cross = (start: L.Point, end: L.Point, point: L.Point) =>
      (end.x - start.x) * (point.y - start.y) - (end.y - start.y) * (point.x - start.x);
    const onSegment = (start: L.Point, end: L.Point, point: L.Point) =>
      point.x >= Math.min(start.x, end.x) - 0.001 &&
      point.x <= Math.max(start.x, end.x) + 0.001 &&
      point.y >= Math.min(start.y, end.y) - 0.001 &&
      point.y <= Math.max(start.y, end.y) + 0.001;
    const abC = cross(a, b, c);
    const abD = cross(a, b, d);
    const cdA = cross(c, d, a);
    const cdB = cross(c, d, b);
    return (
      (abC * abD < 0 && cdA * cdB < 0) ||
      (Math.abs(abC) < 0.001 && onSegment(a, b, c)) ||
      (Math.abs(abD) < 0.001 && onSegment(a, b, d)) ||
      (Math.abs(cdA) < 0.001 && onSegment(c, d, a)) ||
      (Math.abs(cdB) < 0.001 && onSegment(c, d, b))
    );
  }

  private doesRectIntersectShoreStrip(rect: ScreenRect, polygons: L.Point[][][]): boolean {
    const corners = [
      new L.Point(rect.left, rect.top),
      new L.Point(rect.right, rect.top),
      new L.Point(rect.right, rect.bottom),
      new L.Point(rect.left, rect.bottom),
    ];
    const rectEdges = corners.map((point, index) => [point, corners[(index + 1) % corners.length]]);
    return polygons.some((rings) => {
      const outer = rings[0] ?? [];
      if (outer.length === 0) return false;
      const bounds = outer.reduce(
        (value, point) => ({
          minX: Math.min(value.minX, point.x),
          maxX: Math.max(value.maxX, point.x),
          minY: Math.min(value.minY, point.y),
          maxY: Math.max(value.maxY, point.y),
        }),
        { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity },
      );
      if (
        rect.right < bounds.minX ||
        rect.left > bounds.maxX ||
        rect.bottom < bounds.minY ||
        rect.top > bounds.maxY
      ) {
        return false;
      }
      if (corners.some((corner) => this.isPointInScreenPolygon(corner, rings))) return true;
      return rings.some((ring) =>
        ring.some((point, index) => {
          const next = ring[(index + 1) % ring.length];
          return (
            (point.x >= rect.left &&
              point.x <= rect.right &&
              point.y >= rect.top &&
              point.y <= rect.bottom) ||
            rectEdges.some(([start, end]) =>
              this.doSegmentsIntersect(start, end, point, next),
            )
          );
        }),
      );
    });
  }

  private getRiskLabelSeaDirection(label: RiskFieldLabel, anchor: L.Point): L.Point {
    const station =
      this.stations.find((item) => item.slug === label.nearest_beach_slug) ??
      this.stations.reduce<Station | null>((nearest, item) => {
        if (!nearest) return item;
        const labelLocation = L.latLng(label.lat, label.lng);
        return labelLocation.distanceTo([item.lat, item.lng]) <
          labelLocation.distanceTo([nearest.lat, nearest.lng])
          ? item
          : nearest;
      }, null);
    if (
      typeof station?.facingDirectionDeg === 'number' &&
      Number.isFinite(station.facingDirectionDeg)
    ) {
      const radians = (station.facingDirectionDeg * Math.PI) / 180;
      return new L.Point(Math.sin(radians), -Math.cos(radians));
    }

    const marker = label.nearest_beach_slug
      ? this.riskFieldBeachMarkers?.get(label.nearest_beach_slug)
      : null;
    if (marker) {
      const markerPoint = this.map.latLngToContainerPoint([marker.drawnLat, marker.drawnLng]);
      const direction = anchor.subtract(markerPoint);
      const length = direction.distanceTo([0, 0]);
      if (length > 1) return new L.Point(direction.x / length, direction.y / length);
    }
    return new L.Point(0, -1);
  }

  private findRiskLabelChipPosition(
    anchor: L.Point,
    direction: L.Point,
    width: number,
    height: number,
    accepted: ScreenRect[],
    shorePolygons: L.Point[][][],
  ): { point: L.Point; rect: ScreenRect } | null {
    const baseDistance = Math.hypot(width / 2, height / 2) + 20;
    const rotations = [0, 25, -25, 45, -45, 60, -60];
    const distances = [1, 1.3, 1.65, 2];
    const mapSize = this.map.getSize();
    for (const distanceScale of distances) {
      for (const rotation of rotations) {
        const radians = (rotation * Math.PI) / 180;
        const candidateDirection = new L.Point(
          direction.x * Math.cos(radians) - direction.y * Math.sin(radians),
          direction.x * Math.sin(radians) + direction.y * Math.cos(radians),
        );
        const point = anchor.add(candidateDirection.multiplyBy(baseDistance * distanceScale));
        const rect = {
          left: point.x - width / 2,
          top: point.y - height / 2,
          right: point.x + width / 2,
          bottom: point.y + height / 2,
        };
        if (rect.left < 4 || rect.top < 4 || rect.right > mapSize.x - 4 || rect.bottom > mapSize.y - 4) {
          continue;
        }
        if (
          accepted.some(
            (other) =>
              rect.left - 8 < other.right &&
              rect.right + 8 > other.left &&
              rect.top - 8 < other.bottom &&
              rect.bottom + 8 > other.top,
          )
        ) {
          continue;
        }
        if (this.doesRectIntersectShoreStrip(rect, shorePolygons)) continue;
        return { point, rect };
      }
    }
    return null;
  }

  private drawRiskLabels() {
    this.riskLabelLayer.clearLayers();
    this.riskLeaderLayer.clearLayers();
    if (!this.map || this.map.getZoom() < 10 || this.riskFieldLabels.length === 0) return;
    const levelOrder: Record<string, number> = { red: 4, orange: 3, yellow: 2, green: 1 };
    const seenNames = new Set<string>();
    const visibleLabels = [...this.riskFieldLabels]
      .sort((a, b) =>
        (levelOrder[b.level] ?? 0) - (levelOrder[a.level] ?? 0)
        || (b.priority ?? 0) - (a.priority ?? 0),
      )
      .filter((label) => {
        const key = (label.nearest_beach_slug || this.getRiskLabelName(label)).toLowerCase();
        if (seenNames.has(key)) return false;
        seenNames.add(key);
        return true;
      });
    const accepted: ScreenRect[] = [];
    const shorePolygons = this.getProjectedShoreStripPolygons();

    for (const label of visibleLabels) {
      const anchor = this.map.latLngToContainerPoint([label.lat, label.lng]);
      const { width, height } = this.getRiskLabelChipSize(label);
      const direction = this.getRiskLabelSeaDirection(label, anchor);
      const placement = this.findRiskLabelChipPosition(
        anchor,
        direction,
        width,
        height,
        accepted,
        shorePolygons,
      );
      if (!placement) continue;
      const color = this.getRiskLabelColor(label.level);
      const html = `<div class="mp-risk-chip" dir="${this.lang.isRtl ? 'rtl' : 'ltr'}">${this.buildRiskLabelChip(label, color)}</div>`;
      const chipLatLng = this.map.containerPointToLatLng(placement.point);
      L.polyline([[label.lat, label.lng], chipLatLng], {
        color: '#ffffff',
        weight: 3,
        opacity: 0.9,
        lineCap: 'round',
        interactive: false,
      }).addTo(this.riskLeaderLayer);
      L.polyline([[label.lat, label.lng], chipLatLng], {
        color,
        weight: 1.4,
        opacity: 0.9,
        lineCap: 'round',
        interactive: false,
      }).addTo(this.riskLeaderLayer);
      L.circleMarker([label.lat, label.lng], {
        radius: 3,
        color: '#ffffff',
        weight: 1.5,
        fillColor: color,
        fillOpacity: 1,
        interactive: false,
      }).addTo(this.riskLeaderLayer);
      const icon = L.divIcon({
        className: 'mp-risk-label-icon',
        html,
        iconSize: [width, height],
        iconAnchor: [width / 2, height / 2],
      });
      const marker = L.marker([label.lat, label.lng], {
        icon,
        keyboard: true,
        title: this.getRiskLabelName(label),
        bubblingMouseEvents: false,
      });
      marker.setLatLng(chipLatLng);
      marker.addTo(this.riskLabelLayer);
      const card = this.buildRiskLabelCard(label, color);
      marker.bindTooltip(card, {
        direction: 'top',
        offset: [0, -height / 2],
        sticky: true,
        className: 'mp-risk-label-tooltip',
      });
      marker.bindPopup(card, {
        className: 'mp-risk-label-popup',
        maxWidth: 280,
        minWidth: 210,
        autoPan: true,
      });
      accepted.push(placement.rect);
    }
  }

  resetEgyptView() {
    if (!this.map) return;
    this.map.fitBounds(EGYPT_DEFAULT_BOUNDS, { padding: [20, 20], animate: true });
  }

  private drawMaritimeSectors() {
    this.stationLayer.clearLayers();
    this.stations.forEach(st => {
      const riskFieldMarker = this.riskFieldBeachMarkers?.get(st.slug);
      if (this.riskFieldBeachMarkers && !riskFieldMarker) return;
      const ribbonLevel = this.ribbonLevelByBeachSlug.get(st.slug) ?? st.level;
      const style = getRiskTierStyle(null, ribbonLevel);
      const isSelected = this.selectedStation?.slug === st.slug;
      const size = isSelected ? 22 : 18;
      const half = size / 2;
      const markerLat = riskFieldMarker?.drawnLat ?? st.pinLat;
      const markerLng = riskFieldMarker?.drawnLng ?? st.pinLng;
      const markerIconText = ribbonLevel === 'orange' ? '▲' : ribbonLevel === 'red' ? '!' : '';

      const icon = L.divIcon({
        className: 'custom-map-pin',
        html: `<div style="width:${size}px;height:${size}px;border-radius:50%;background:${style.color};border:${isSelected ? 3 : 2}px solid white;box-shadow:0 0 ${isSelected ? 12 : 8}px ${style.color};display:grid;place-items:center;color:#fff;font-size:10px;font-weight:800;line-height:1">${markerIconText}</div>`,
        iconSize: [size, size],
        iconAnchor: [half, half],
      });

      const tooltipHtml = this.buildReasonsTooltip(
        ribbonLevel,
        style.color,
        this.getReasons(st),
        this.getStationName(st)
      );

      L.marker([markerLat, markerLng], { icon, bubblingMouseEvents: false })
        .bindTooltip(tooltipHtml, {
          direction: 'top',
          offset: [0, -10],
          className: 'mp-sector-tooltip',
        })
        .addTo(this.stationLayer)
        .on('click', (e: L.LeafletMouseEvent) => {
          this.ngZone.run(() => {
            if (this.placing) this.placeZone(e.latlng);
            else this.selectStation(st);
          });
        });
    });
  }

  private drawZones() {
    this.zoneLayer.clearLayers();
    this.zones.forEach(zone => {
      const color = ZONE_COLORS[zone.level];
      const open = (e: L.LeafletMouseEvent) => {
        this.ngZone.run(() => {
          if (this.placing) this.placeZone(e.latlng);
          else this.selectZone(zone);
        });
      };
      L.circle([zone.lat, zone.lng], {
        radius: zone.radiusM,
        color,
        weight: this.selectedZone?.id === zone.id ? 4 : 2,
        fillColor: color,
        fillOpacity: 0.25,
        bubblingMouseEvents: false
      }).addTo(this.zoneLayer).on('click', open);

      const icon = L.divIcon({
        className: 'custom-zone-pin',
        html: `<div style="width:14px;height:14px;transform:rotate(45deg);background:${color};border:2px solid white;box-shadow:0 0 6px ${color}"></div>`,
        iconSize: [14, 14],
        iconAnchor: [7, 7]
      });
      L.marker([zone.lat, zone.lng], { icon, bubblingMouseEvents: false })
        .addTo(this.zoneLayer)
        .on('click', open);
    });
  }

  selectStation(st: Station) {
    this.selectedStation = st;
    this.selectedFeature = null;
    this.selectedZone = null;
    this.sheetOpen = true;
    if (this.mapReady) this.drawMaritimeSectors();
    this.refresh();
  }

  selectZone(zone: DangerZone) {
    this.selectedZone = zone;
    this.selectedFeature = null;
    this.selectedStation = null;
    this.sheetOpen = true;
    this.drawMaritimeSectors();
    this.drawZones();
    this.refresh();
  }

  getStationName(st: Station): string {
    return this.lang.isRtl ? st.nameAr : st.nameEn;
  }

  getReasons(st: Station): string[] {
    return this.lang.isRtl ? st.reasons_ar : st.reasons_en;
  }

  getZoneBeachName(zone: DangerZone): string {
    return this.lang.isRtl ? zone.beach.name.ar : zone.beach.name.en;
  }

  getMyBeachName(b: AssignedBeach): string {
    return this.lang.isRtl ? b.name_ar : b.name_en;
  }

  zoneKey(level: ZoneLevel): string {
    return ZONE_LEVEL_KEYS[level];
  }

  zoneColor(level: ZoneLevel): string {
    return ZONE_COLORS[level];
  }

  jumpTo(st: Station) {
    this.map.flyTo([st.pinLat, st.pinLng], 12, { duration: 0.7 });
    this.selectStation(st);
  }

  // ---- Search ------------------------------------------------------------------

  get filteredStations(): Station[] {
    const q = this.searchTerm.trim().toLowerCase();
    const list = q
      ? this.stations.filter(st => st.nameAr.toLowerCase().includes(q) || st.nameEn.toLowerCase().includes(q))
      : this.stations;
    return list.slice(0, 8);
  }

  pickStation(st: Station) {
    this.searchTerm = this.getStationName(st);
    this.searchOpen = false;
    this.jumpTo(st);
  }

  toggleSheet() {
    this.sheetOpen = !this.sheetOpen;
  }

  togglePanel() {
    this.panelOpen = !this.panelOpen;
    setTimeout(() => this.map?.invalidateSize(), 260);
  }

  locateUser() {
    if (!this.map || !navigator.geolocation) {
      this.resetEgyptView();
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        this.map.flyTo([pos.coords.latitude, pos.coords.longitude], 11, { duration: 0.9 });
      },
      () => this.resetEgyptView(),
      { timeout: 6000 },
    );
  }

  closePanel() {
    this.selectedStation = null;
    this.selectedFeature = null;
    this.selectedZone = null;
    if (this.mapReady) {
      this.drawMaritimeSectors();
      this.drawZones();
    }
  }

  // ---- Presentation helpers ----------------------------------------------------

  stationColor(st: Station): string {
    return getRiskTierStyle(st.score, st.level).color;
  }

  stationLevelKey(st: Station): string {
    return getRiskTierStyle(st.score, st.level).labelKey;
  }

  levelColor(level: string, score: number | null = null): string {
    return getRiskTierStyle(score, level).color;
  }

  levelKey(level: string, score: number | null = null): string {
    return getRiskTierStyle(score, level).labelKey;
  }

  zonesFor(st: Station): DangerZone[] {
    return this.zones.filter(z => z.beach.slug === st.slug);
  }

  retry() {
    this.loadBeachForecast();
  }

  // ---- Lifeguard: marking zones -------------------------------------------------

  onMyBeachChange() {
    const st = this.stations.find(s => s.slug === this.activeBeachSlug);
    if (st) this.map.flyTo([st.pinLat, st.pinLng], 14, { duration: 1.2 });
  }

  togglePlacing() {
    this.placing = !this.placing;
    this.messageKey = '';
    if (this.placing) this.sheetOpen = false;
    const container = this.map.getContainer();
    container.style.cursor = this.placing ? 'crosshair' : '';
    if (!this.placing) this.clearPreview();
    else this.onMyBeachChange();
  }

  private updatePreview(latlng: L.LatLng) {
    if (!this.placing) return;
    if (!this.previewCircle) {
      this.previewCircle = L.circle(latlng, {
        radius: this.placeRadius,
        color: ZONE_COLORS[this.placeLevel],
        dashArray: '6 6',
        fillOpacity: 0.1,
        interactive: false
      }).addTo(this.map);
    }
    this.previewCircle.setLatLng(latlng);
    this.previewCircle.setRadius(this.placeRadius);
    this.previewCircle.setStyle({ color: ZONE_COLORS[this.placeLevel] });
  }

  private clearPreview() {
    if (this.previewCircle) {
      this.previewCircle.remove();
      this.previewCircle = null;
    }
  }

  private setMessage(key: string, isError: boolean) {
    this.messageKey = key;
    this.messageIsError = isError;
  }

  private placeZone(latlng: L.LatLng) {
    if (this.saving || !this.activeBeachSlug) return;
    const beach = this.stations.find(s => s.slug === this.activeBeachSlug);
    if (beach && latlng.distanceTo(L.latLng(beach.lat, beach.lng)) > MAX_ZONE_DISTANCE_M) {
      this.setMessage('map.zoneOutOfArea', true);
      return;
    }
    this.saving = true;
    this.zoneService.create({
      beach_slug: this.activeBeachSlug,
      lat: Number(latlng.lat.toFixed(7)),
      lng: Number(latlng.lng.toFixed(7)),
      radius_m: Number(this.placeRadius),
      level: this.placeLevel,
      note: this.placeNote.trim() || undefined
    }).subscribe({
      next: (zone) => {
        this.saving = false;
        this.zones = [zone, ...this.zones];
        this.drawZones();
        this.setMessage('map.zoneSaved', false);
        this.refresh();
      },
      error: (err) => {
        this.saving = false;
        const code = err?.error?.error?.code;
        this.setMessage(code === 'ZONE_OUT_OF_AREA' ? 'map.zoneOutOfArea' : 'map.zoneError', true);
        this.refresh();
      }
    });
  }

  canEditZone(zone: DangerZone): boolean {
    return this.isLifeguard && this.myBeaches.some(b => b.slug === zone.beach.slug);
  }

  changeZoneLevel(level: ZoneLevel) {
    const zone = this.selectedZone;
    if (!zone || zone.level === level || this.saving) return;
    this.saving = true;
    this.zoneService.update(zone.id, { level }).subscribe({
      next: (updated) => {
        this.saving = false;
        this.zones = this.zones.map(z => (z.id === updated.id ? updated : z));
        this.selectedZone = updated;
        this.drawZones();
        this.setMessage('map.zoneSaved', false);
        this.refresh();
      },
      error: () => {
        this.saving = false;
        this.setMessage('map.zoneError', true);
        this.refresh();
      }
    });
  }

  deleteSelectedZone() {
    const zone = this.selectedZone;
    if (!zone || this.saving) return;
    this.saving = true;
    this.zoneService.remove(zone.id).subscribe({
      next: () => {
        this.saving = false;
        this.zones = this.zones.filter(z => z.id !== zone.id);
        this.selectedZone = null;
        this.drawZones();
        this.setMessage('map.zoneDeleted', false);
        this.refresh();
      },
      error: () => {
        this.saving = false;
        this.setMessage('map.zoneError', true);
        this.refresh();
      }
    });
  }
}
