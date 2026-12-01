import { Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';

export interface BeachName { ar: string; en: string; }
export interface BeachLocation { lat: number | null; lng: number | null; }
export interface BeachLifeguard { available: boolean; hours: { open: string | null; close: string | null } }
export interface Beach {
  id: number;
  slug: string;
  name: BeachName;
  sea: string;
  governorate: BeachName;
  location: BeachLocation;
  facingDirectionDeg: number | null;
  lifeguard: BeachLifeguard;
}

export const FALLBACK_BEACHES: Beach[] = [
  { id: 1, slug: 'agami', name: { ar: 'أجامي', en: 'Agami' }, sea: 'mediterranean', governorate: { ar: 'الإسكندرية', en: 'Alexandria' }, location: { lat: 31.0936, lng: 29.7681 }, facingDirectionDeg: 0, lifeguard: { available: true, hours: { open: null, close: null } } },
  { id: 2, slug: 'stanley', name: { ar: 'ستانلي', en: 'Stanley' }, sea: 'mediterranean', governorate: { ar: 'الإسكندرية', en: 'Alexandria' }, location: { lat: 31.2363, lng: 29.9437 }, facingDirectionDeg: 0, lifeguard: { available: true, hours: { open: null, close: null } } },
  { id: 3, slug: 'miami-alexandria', name: { ar: 'ميامي', en: 'Miami' }, sea: 'mediterranean', governorate: { ar: 'الإسكندرية', en: 'Alexandria' }, location: { lat: 31.2738, lng: 30.0034 }, facingDirectionDeg: 0, lifeguard: { available: true, hours: { open: null, close: null } } },
  { id: 4, slug: 'montaza', name: { ar: 'منتزه', en: 'Montaza' }, sea: 'mediterranean', governorate: { ar: 'الإسكندرية', en: 'Alexandria' }, location: { lat: 31.2885, lng: 30.0184 }, facingDirectionDeg: 15, lifeguard: { available: true, hours: { open: null, close: null } } },
  { id: 5, slug: 'marsa-matrouh', name: { ar: 'مرسى مطروح', en: 'Marsa Matrouh' }, sea: 'mediterranean', governorate: { ar: 'مطروح', en: 'Matrouh' }, location: { lat: 31.3543, lng: 27.2453 }, facingDirectionDeg: 15, lifeguard: { available: true, hours: { open: null, close: null } } },
  { id: 8, slug: 'marina', name: { ar: 'مارينا', en: 'Marina' }, sea: 'mediterranean', governorate: { ar: 'مطروح', en: 'Matrouh' }, location: { lat: 31.0205, lng: 28.6748 }, facingDirectionDeg: 15, lifeguard: { available: true, hours: { open: null, close: null } } },
  { id: 11, slug: 'port-said', name: { ar: 'بورسعيد', en: 'Port Said' }, sea: 'mediterranean', governorate: { ar: 'بورسعيد', en: 'Port Said' }, location: { lat: 31.2653, lng: 32.3019 }, facingDirectionDeg: 10, lifeguard: { available: true, hours: { open: null, close: null } } },
  { id: 13, slug: 'hurghada-marina', name: { ar: 'مرسى الغردقة', en: 'Hurghada Marina' }, sea: 'red_sea', governorate: { ar: 'البحر الأحمر', en: 'Red Sea' }, location: { lat: 27.2579, lng: 33.8116 }, facingDirectionDeg: 90, lifeguard: { available: true, hours: { open: null, close: null } } },
  { id: 19, slug: 'sharm-el-sheikh', name: { ar: 'شرم الشيخ', en: 'Sharm El-Sheikh' }, sea: 'red_sea', governorate: { ar: 'جنوب سيناء', en: 'South Sinai' }, location: { lat: 27.9158, lng: 34.33 }, facingDirectionDeg: 60, lifeguard: { available: true, hours: { open: null, close: null } } },
  { id: 20, slug: 'dahab-red-sea', name: { ar: 'دهب', en: 'Dahab' }, sea: 'gulf_aqaba', governorate: { ar: 'جنوب سيناء', en: 'South Sinai' }, location: { lat: 28.5094, lng: 34.5149 }, facingDirectionDeg: 120, lifeguard: { available: true, hours: { open: null, close: null } } },
  { id: 22, slug: 'ain-sokhna', name: { ar: 'عين السخنة', en: 'Ain Sokhna' }, sea: 'gulf_suez', governorate: { ar: 'السويس', en: 'Suez' }, location: { lat: 29.592, lng: 32.3356 }, facingDirectionDeg: 90, lifeguard: { available: true, hours: { open: null, close: null } } },
];

export interface BeachRiskItem {
  beach: Beach;
  forecastTime: string | null;
  score: number | null;
  level: 'green' | 'yellow' | 'orange' | 'red' | 'unknown';
  factors: string[];
  reasons_ar: string[];
  reasons_en: string[];
  missing: string[];
  confidence: number;
  stale: boolean;
  snapshotAgeSeconds: number | null;
}

export interface MapForecastResponse {
  language: string;
  hour: number;
  beaches: BeachRiskItem[];
}

export interface BeachListResponse {
  language: string;
  data: Beach[];
  pagination: { limit: number; offset: number; total: number; hasMore: boolean };
}

export interface AlertItem {
  id: number;
  beach: { slug: string; name: BeachName };
  fromLevel: string;
  toLevel: string;
  score: number;
  createdAt: string;
}

export interface AnnouncementItem {
  id: number;
  title: BeachName;
  body: BeachName;
  severity: string;
  beach: { slug: string; name: BeachName } | null;
  expiresAt: string | null;
  createdAt: string;
}

export interface AlertsFeedResponse {
  language: string;
  alerts: AlertItem[];
  announcements: AnnouncementItem[];
  pagination: { limit: number; offset: number; alertsTotal: number; announcementsTotal: number };
}

export interface SafestBeachItem {
  beach: Beach;
  score: number | null;
  level: string;
  reasons_ar: string[];
  reasons_en: string[];
  stale: boolean;
  distanceKm: number | null;
}

export interface SafestBeachesResponse {
  language: string;
  data: SafestBeachItem[];
  pagination: { limit: number; offset: number; total: number; hasMore: boolean };
}

export interface BeachForecastResponse {
  language: string;
  data: {
    beach: Beach;
    currentConditions: Record<string, unknown> | null;
    currentRisk: Record<string, unknown> | null;
    hourly: unknown[];
    outlook: unknown[];
    bestSwimmingWindow: unknown | null;
    trendWarnings: unknown[];
    lifeguardStatus: string;
    stale: boolean;
    snapshotAgeSeconds: number | null;
  };
}

@Injectable({ providedIn: 'root' })
export class BeachService {
  private base = environment.apiUrl;

  constructor(private http: HttpClient) {}

  getMapForecast(params: { sea?: string; governorate?: string; hour?: number; lang?: string } = {}): Observable<MapForecastResponse> {
    let httpParams = new HttpParams();
    if (params.sea) httpParams = httpParams.set('sea', params.sea);
    if (params.governorate) httpParams = httpParams.set('governorate', params.governorate);
    if (params.hour !== undefined) httpParams = httpParams.set('hour', String(params.hour));
    if (params.lang) httpParams = httpParams.set('lang', params.lang);
    return this.http.get<MapForecastResponse>(`${this.base}/forecast`, { params: httpParams });
  }

  getBeachList(params: { limit?: number; offset?: number; sea?: string; lang?: string } = {}): Observable<BeachListResponse> {
    let httpParams = new HttpParams();
    if (params.limit !== undefined) httpParams = httpParams.set('limit', String(params.limit));
    if (params.offset !== undefined) httpParams = httpParams.set('offset', String(params.offset));
    if (params.sea) httpParams = httpParams.set('sea', params.sea);
    if (params.lang) httpParams = httpParams.set('lang', params.lang);
    return this.http.get<BeachListResponse>(`${this.base}/beaches`, { params: httpParams });
  }

  getBeachForecast(slug: string, lang?: string): Observable<BeachForecastResponse> {
    let httpParams = new HttpParams();
    if (lang) httpParams = httpParams.set('lang', lang);
    return this.http.get<BeachForecastResponse>(`${this.base}/beaches/${slug}/forecast`, { params: httpParams });
  }

  getSafestBeaches(params: { lat?: number; lng?: number; limit?: number; lang?: string } = {}): Observable<SafestBeachesResponse> {
    let httpParams = new HttpParams();
    if (params.lat !== undefined) httpParams = httpParams.set('lat', String(params.lat));
    if (params.lng !== undefined) httpParams = httpParams.set('lng', String(params.lng));
    if (params.limit !== undefined) httpParams = httpParams.set('limit', String(params.limit));
    if (params.lang) httpParams = httpParams.set('lang', params.lang);
    return this.http.get<SafestBeachesResponse>(`${this.base}/beaches/safest`, { params: httpParams });
  }

  getAlertsFeed(params: { limit?: number; offset?: number; lang?: string } = {}): Observable<AlertsFeedResponse> {
    let httpParams = new HttpParams();
    if (params.limit !== undefined) httpParams = httpParams.set('limit', String(params.limit));
    if (params.offset !== undefined) httpParams = httpParams.set('offset', String(params.offset));
    if (params.lang) httpParams = httpParams.set('lang', params.lang);
    return this.http.get<AlertsFeedResponse>(`${this.base}/alerts/feed`, { params: httpParams });
  }
}
