import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';

export interface AiAdviceRipCurrent {
  possible: boolean;
  estimated: boolean;
  reason_ar: string;
  reason_en: string;
}

export interface AiAdviceRisk {
  score: number | null;
  level: string;
  reasons_ar: string[];
  reasons_en: string[];
  missing: string[];
  confidence: number;
  ripCurrent: AiAdviceRipCurrent;
  forecastTime: string | null;
}

export interface AiAdviceResponse {
  beach: { slug: string; name: { ar: string; en: string }; sea: string };
  userType: string;
  lang: string;
  risk: AiAdviceRisk;
  advice_ar: string;
  advice_en: string;
  disclaimer: string;
  generated_at: string;
  source: 'ai' | 'fallback';
  stale: boolean;
}

export interface AiBriefItem {
  rank: number;
  beach: { slug: string; name: { ar: string; en: string }; sea: string };
  score: number | null;
  level: string;
  priorityScore: number;
  trend: string;
  crowdLevel: string;
  lifeguard: boolean;
  stale: boolean;
  reasons_ar: string[];
  reasons_en: string[];
}

export interface AiBriefResponse {
  generated_at: string;
  hours: number;
  ranking: AiBriefItem[];
  narrative_ar: string;
  narrative_en: string;
  source: 'ai' | 'fallback';
  stale: boolean;
}

export type UserType = 'family_with_kids' | 'swimmer' | 'diver_snorkeler' | 'fisherman' | 'kitesurfer';
export type Lang = 'ar' | 'en';

@Injectable({ providedIn: 'root' })
export class AiService {
  private base = environment.apiUrl;

  constructor(private http: HttpClient) {}

  getBeachAdvice(params: {
    beach: string;
    userType?: UserType;
    lang: Lang;
  }): Observable<AiAdviceResponse> {
    return this.http.post<AiAdviceResponse>(`${this.base}/ai/advice`, params);
  }

  getBrief(params: { hours?: number } = {}): Observable<AiBriefResponse> {
    const hours = params.hours ?? 24;
    return this.http.get<AiBriefResponse>(`${this.base}/ai/brief`, {
      params: { hours: String(hours) }
    });
  }
}
