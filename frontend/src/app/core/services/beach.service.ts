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
