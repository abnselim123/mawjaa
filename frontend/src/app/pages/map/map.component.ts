import { ChangeDetectorRef, Component, AfterViewInit, NgZone, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TranslatePipe } from '@ngx-translate/core';
import { LangService } from '../../core/services/lang.service';
import { AuthService, AssignedBeach } from '../../core/services/auth.service';
import { BeachService, BeachRiskItem, FALLBACK_BEACHES } from '../../core/services/beach.service';
import { DangerZone, DangerZoneService, ZoneLevel } from '../../core/services/danger-zone.service';
import * as L from 'leaflet';

interface Station {
  id: string;
  nameEn: string;
  nameAr: string;
  /** Coordinates stored for the beach (used for distance checks). */
  lat: number;
  lng: number;
  /** Where the pin is drawn: nudged out to sea so it is not on the city streets. */
  pinLat: number;
  pinLng: number;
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

function seaward(lat: number, lng: number, bearingDeg: number | null, meters: number): [number, number] {
  if (bearingDeg === null || bearingDeg === undefined) return [lat, lng];
  const rad = (bearingDeg * Math.PI) / 180;
  const dLat = (meters * Math.cos(rad)) / 111320;
  const dLng = (meters * Math.sin(rad)) / (111320 * Math.cos((lat * Math.PI) / 180));
  return [lat + dLat, lng + dLng];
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
  private stationLayer = L.layerGroup();
  private zoneLayer = L.layerGroup();
  private previewCircle: L.Circle | null = null;
  private zoneTimer: ReturnType<typeof setInterval> | null = null;
  private mapReady = false;
  private destroyed = false;

  selectedStation: Station | null = null;
  selectedZone: DangerZone | null = null;
  stations: Station[] = [];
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

  // Search + mobile sheet
  searchTerm = '';
  searchOpen = false;
  sheetOpen = false;

  constructor(
    public lang: LangService,
    private beachService: BeachService,
    private zoneService: DangerZoneService,
    private auth: AuthService,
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
    if (this.myBeaches.length > 0) {
      this.activeBeachSlug = this.myBeaches[0].slug;
    }
    this.loadBeachForecast();
    this.loadZones();
    this.zoneTimer = setInterval(() => this.loadZones(), ZONE_REFRESH_MS);
  }

  ngAfterViewInit() {
    this.initMap();
    this.mapReady = true;
    setTimeout(() => this.map?.invalidateSize(), 100);
    this.drawZones();
    if (this.stations.length > 0) {
      this.addMarkers();
      this.focusLifeguardBeach();
    }
  }

  ngOnDestroy() {
    this.destroyed = true;
    if (this.zoneTimer) clearInterval(this.zoneTimer);
    if (this.map) {
      this.map.remove();
    }
  }

  private loadBeachForecast() {
    this.isLoading = true;
    this.errorMessage = '';
    const lang = this.lang.isRtl ? 'ar' : 'en';
    this.beachService.getMapForecast({ lang }).subscribe({
      next: (response) => {
        const allStations = response.beaches
          .filter(item => item.beach.location.lat != null && item.beach.location.lng != null)
          .map(item => this.mapBeachToStation(item));
        this.applyStations(allStations);
        this.isLoading = false;
        this.refresh();
      },
      error: (err) => {
        this.isLoading = false;
        this.errorMessage = err.status === 0
          ? 'Backend server is unavailable. Please ensure the server is running.'
          : `Failed to load beach data (${err.status}).`;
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
          this.applyStations(fallbackStations);
        }
        setTimeout(() => this.map?.invalidateSize(), 50);
        console.error('Map forecast error:', err);
        this.refresh();
      }
    });
  }

  private applyStations(allStations: Station[]) {
    if (this.isLifeguard && this.myBeaches.length > 0) {
      const assignedSlugs = new Set(this.myBeaches.map(b => b.slug));
      const scoped = allStations.filter(s => assignedSlugs.has(s.slug));
      this.stations = scoped.length > 0 ? scoped : allStations;
    } else {
      this.stations = allStations;
    }

    if (this.mapReady) {
      this.addMarkers();
      this.focusLifeguardBeach();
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
    this.map = L.map('leaflet-map', { center: [28.5, 31.0], zoom: 6 });
    const street = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© OpenStreetMap contributors',
      maxZoom: 19
    });
    const satellite = L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      { attribution: 'Tiles © Esri', maxZoom: 19 }
    );
    street.addTo(this.map);
    L.control.layers({
      [this.lang.isRtl ? 'خريطة' : 'Map']: street,
      [this.lang.isRtl ? 'قمر صناعي' : 'Satellite']: satellite
    }).addTo(this.map);

    this.zoneLayer.addTo(this.map);
    this.stationLayer.addTo(this.map);

    this.map.on('click', (e: L.LeafletMouseEvent) => {
      if (this.placing) {
        this.ngZone.run(() => this.placeZone(e.latlng));
      }
    });
    this.map.on('mousemove', (e: L.LeafletMouseEvent) => this.updatePreview(e.latlng));
  }

  addMarkers() {
    const colors: Record<string, string> = {
      safe: '#10b981',
      caution: '#f59e0b',
      danger: '#ef4444',
      closed: '#7f1d1d'
    };
    this.stationLayer.clearLayers();
    this.stations.forEach(st => {
      const icon = L.divIcon({
        className: 'custom-map-pin',
        html: `<div style="width:16px;height:16px;border-radius:50%;background:${colors[st.status]};border:2px solid white;box-shadow:0 0 8px ${colors[st.status]}"></div>`,
        iconSize: [16, 16],
        iconAnchor: [8, 8]
      });
      L.marker([st.pinLat, st.pinLng], { icon, bubblingMouseEvents: false })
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
    this.selectedZone = null;
    this.sheetOpen = true;
    this.refresh();
  }

  selectZone(zone: DangerZone) {
    this.selectedZone = zone;
    this.selectedStation = null;
    this.sheetOpen = true;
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

  closePanel() {
    this.selectedStation = null;
    this.selectedZone = null;
    this.drawZones();
  }

  // ---- Presentation helpers ----------------------------------------------------

  levelColor(level: string): string {
    const map: Record<string, string> = {
      green: 'var(--sd-go)', yellow: 'var(--sd-warn)', orange: '#d9650f', red: 'var(--sd-stop)'
    };
    return map[level] ?? '#8fa3ab';
  }

  levelKey(level: string): string {
    const map: Record<string, string> = {
      green: 'home.levelGreen', yellow: 'home.levelYellow', orange: 'home.levelYellow', red: 'home.levelRed'
    };
    return map[level] ?? 'home.levelUnknown';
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
