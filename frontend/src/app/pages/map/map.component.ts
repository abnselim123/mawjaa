import { Component, AfterViewInit, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { TranslatePipe } from '@ngx-translate/core';
import { LangService } from '../../core/services/lang.service';
import { BeachService, BeachRiskItem } from '../../core/services/beach.service';
import * as L from 'leaflet';

interface Station {
  id: string;
  nameEn: string;
  nameAr: string;
  lat: number;
  lng: number;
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

@Component({
  selector: 'app-map',
  standalone: true,
  imports: [CommonModule, TranslatePipe],
  templateUrl: './map.component.html',
  styleUrls: ['./map.component.scss']
})
export class MapComponent implements OnInit, AfterViewInit, OnDestroy {
  private map!: L.Map;
  selectedStation: Station | null = null;
  stations: Station[] = [];
  isLoading = true;
  errorMessage = '';
  private mapReady = false;

  constructor(
    public lang: LangService,
    private beachService: BeachService
  ) {}

  ngOnInit() {
    this.loadBeachForecast();
  }

  ngAfterViewInit() {
    this.initMap();
    this.mapReady = true;
    if (this.stations.length > 0) {
      this.addMarkers();
    }
  }

  ngOnDestroy() {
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
        this.stations = response.beaches
          .filter(item => item.beach.location.lat != null && item.beach.location.lng != null)
          .map(item => this.mapBeachToStation(item));
        this.isLoading = false;
        if (this.mapReady) {
          this.addMarkers();
          setTimeout(() => this.map?.invalidateSize(), 50);
        }
      },
      error: (err) => {
        this.isLoading = false;
        this.errorMessage = err.status === 0
          ? 'Backend server is unavailable. Please ensure the server is running.'
          : `Failed to load beach data (${err.status}).`;
        setTimeout(() => this.map?.invalidateSize(), 50);
        console.error('Map forecast error:', err);
      }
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
    return {
      id: item.beach.slug,
      slug: item.beach.slug,
      nameEn: item.beach.name.en,
      nameAr: item.beach.name.ar,
      lat: item.beach.location.lat!,
      lng: item.beach.location.lng!,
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
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© OpenStreetMap contributors'
    }).addTo(this.map);
  }

  addMarkers() {
    const colors: Record<string, string> = {
      safe: '#10b981',
      caution: '#f59e0b',
      danger: '#ef4444',
      closed: '#7f1d1d'
    };
    this.stations.forEach(st => {
      const icon = L.divIcon({
        className: 'custom-map-pin',
        html: `<div style="width:16px;height:16px;border-radius:50%;background:${colors[st.status]};border:2px solid white;box-shadow:0 0 8px ${colors[st.status]}"></div>`,
        iconSize: [16, 16],
        iconAnchor: [8, 8]
      });
      L.marker([st.lat, st.lng], { icon })
        .addTo(this.map)
        .on('click', () => this.selectStation(st));
    });
  }

  selectStation(st: Station) {
    this.selectedStation = st;
  }

  getStationName(st: Station): string {
    return this.lang.isRtl ? st.nameAr : st.nameEn;
  }

  getReasons(st: Station): string[] {
    return this.lang.isRtl ? st.reasons_ar : st.reasons_en;
  }

  jumpTo(st: Station) {
    this.map.flyTo([st.lat, st.lng], 10, { duration: 1.5 });
    this.selectStation(st);
  }

  retry() {
    this.loadBeachForecast();
  }
}
