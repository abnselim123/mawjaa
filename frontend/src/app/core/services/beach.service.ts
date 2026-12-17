import { Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, expand, map, reduce, EMPTY } from 'rxjs';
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
  { id: 1, slug: 'agami', name: { ar: 'أجامي', en: 'Agami' }, sea: 'mediterranean', governorate: { ar: 'الإسكندرية', en: 'Alexandria' }, location: { lat: 31.0936, lng: 29.7681 }, facingDirectionDeg: 0, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 2, slug: 'stanley', name: { ar: 'ستانلي', en: 'Stanley' }, sea: 'mediterranean', governorate: { ar: 'الإسكندرية', en: 'Alexandria' }, location: { lat: 31.2363, lng: 29.9437 }, facingDirectionDeg: 0, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 3, slug: 'miami-alexandria', name: { ar: 'ميامي', en: 'Miami' }, sea: 'mediterranean', governorate: { ar: 'الإسكندرية', en: 'Alexandria' }, location: { lat: 31.2738, lng: 30.0034 }, facingDirectionDeg: 0, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 4, slug: 'montaza', name: { ar: 'منتزه', en: 'Montaza' }, sea: 'mediterranean', governorate: { ar: 'الإسكندرية', en: 'Alexandria' }, location: { lat: 31.2885, lng: 30.0184 }, facingDirectionDeg: 15, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 5, slug: 'marsa-matrouh', name: { ar: 'مرسى مطروح', en: 'Marsa Matrouh' }, sea: 'mediterranean', governorate: { ar: 'مطروح', en: 'Matrouh' }, location: { lat: 31.3543, lng: 27.2453 }, facingDirectionDeg: 15, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 6, slug: 'sidi-abdel-rahman', name: { ar: 'سيدي عبد الرحمن', en: 'Sidi Abdel Rahman' }, sea: 'mediterranean', governorate: { ar: 'مطروح', en: 'Matrouh' }, location: { lat: 30.982, lng: 28.7667 }, facingDirectionDeg: 15, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 7, slug: 'hacienda-bay', name: { ar: 'ممرات هداشيندا باي', en: 'Hacienda Bay' }, sea: 'mediterranean', governorate: { ar: 'مطروح', en: 'Matrouh' }, location: { lat: 30.9813, lng: 28.7391 }, facingDirectionDeg: 15, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 8, slug: 'marina', name: { ar: 'مارينا', en: 'Marina' }, sea: 'mediterranean', governorate: { ar: 'مطروح', en: 'Matrouh' }, location: { lat: 31.0205, lng: 28.6748 }, facingDirectionDeg: 15, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 9, slug: 'gamasa', name: { ar: 'جمصة', en: 'Gamasa' }, sea: 'mediterranean', governorate: { ar: 'الدقهلية', en: 'Dakahlia' }, location: { lat: 31.4425, lng: 31.5424 }, facingDirectionDeg: 15, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 10, slug: 'damietta', name: { ar: 'رأس البر (دمياط)', en: 'Ras El Bar (Damietta)' }, sea: 'mediterranean', governorate: { ar: 'دمياط', en: 'Damietta' }, location: { lat: 31.5, lng: 31.82 }, facingDirectionDeg: 15, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 11, slug: 'port-said', name: { ar: 'بورسعيد', en: 'Port Said' }, sea: 'mediterranean', governorate: { ar: 'بورسعيد', en: 'Port Said' }, location: { lat: 31.2653, lng: 32.3019 }, facingDirectionDeg: 10, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 12, slug: 'arish', name: { ar: 'العريش', en: 'El Arish' }, sea: 'mediterranean', governorate: { ar: 'شمال سيناء', en: 'North Sinai' }, location: { lat: 31.1315, lng: 33.7996 }, facingDirectionDeg: 25, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 13, slug: 'hurghada-marina', name: { ar: 'مرسى الغردقة', en: 'Hurghada Marina' }, sea: 'red_sea', governorate: { ar: 'البحر الأحمر', en: 'Red Sea' }, location: { lat: 27.2579, lng: 33.8116 }, facingDirectionDeg: 90, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 14, slug: 'sahl-hasheesh', name: { ar: 'سهل حشيش', en: 'Sahl Hasheesh' }, sea: 'red_sea', governorate: { ar: 'البحر الأحمر', en: 'Red Sea' }, location: { lat: 27.0332, lng: 33.8752 }, facingDirectionDeg: 90, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 15, slug: 'el-gouna', name: { ar: 'الجونة', en: 'El Gouna' }, sea: 'red_sea', governorate: { ar: 'البحر الأحمر', en: 'Red Sea' }, location: { lat: 27.3948, lng: 33.6792 }, facingDirectionDeg: 90, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 16, slug: 'safaga', name: { ar: 'سفاجا', en: 'Safaga' }, sea: 'red_sea', governorate: { ar: 'البحر الأحمر', en: 'Red Sea' }, location: { lat: 26.7416, lng: 33.9379 }, facingDirectionDeg: 90, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 17, slug: 'marsa-alam', name: { ar: 'مرسى علم', en: 'Marsa Alam' }, sea: 'red_sea', governorate: { ar: 'البحر الأحمر', en: 'Red Sea' }, location: { lat: 25.0712, lng: 34.8947 }, facingDirectionDeg: 90, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 18, slug: 'abu-dabbab', name: { ar: 'أبو دباب', en: 'Abu Dabbab' }, sea: 'red_sea', governorate: { ar: 'البحر الأحمر', en: 'Red Sea' }, location: { lat: 25.3407, lng: 34.7542 }, facingDirectionDeg: 90, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 19, slug: 'sharm-el-sheikh', name: { ar: 'شرم الشيخ', en: 'Sharm El-Sheikh' }, sea: 'red_sea', governorate: { ar: 'جنوب سيناء', en: 'South Sinai' }, location: { lat: 27.9158, lng: 34.33 }, facingDirectionDeg: 60, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 20, slug: 'dahab-red-sea', name: { ar: 'دهب', en: 'Dahab' }, sea: 'gulf_aqaba', governorate: { ar: 'جنوب سيناء', en: 'South Sinai' }, location: { lat: 28.5094, lng: 34.5149 }, facingDirectionDeg: 120, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 21, slug: 'marsa-shagra', name: { ar: 'مرسى شجرة', en: 'Marsa Shagra' }, sea: 'red_sea', governorate: { ar: 'البحر الأحمر', en: 'Red Sea' }, location: { lat: 25.3896, lng: 34.7336 }, facingDirectionDeg: 90, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 22, slug: 'ain-sokhna', name: { ar: 'عين السخنة', en: 'Ain Sokhna' }, sea: 'gulf_suez', governorate: { ar: 'السويس', en: 'Suez' }, location: { lat: 29.592, lng: 32.3356 }, facingDirectionDeg: 90, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 23, slug: 'ras-sedr', name: { ar: 'رأس سدر', en: 'Ras Sedr' }, sea: 'gulf_suez', governorate: { ar: 'جنوب سيناء', en: 'South Sinai' }, location: { lat: 29.5906, lng: 32.7153 }, facingDirectionDeg: 270, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 24, slug: 'nuweiba', name: { ar: 'نويبع', en: 'Nuweiba' }, sea: 'gulf_aqaba', governorate: { ar: 'جنوب سيناء', en: 'South Sinai' }, location: { lat: 29.0374, lng: 34.6747 }, facingDirectionDeg: 120, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 25, slug: 'taba', name: { ar: 'طابا', en: 'Taba' }, sea: 'gulf_aqaba', governorate: { ar: 'جنوب سيناء', en: 'South Sinai' }, location: { lat: 29.4911, lng: 34.8958 }, facingDirectionDeg: 120, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 26, slug: 'ras-shitan', name: { ar: 'رأس شيطان', en: 'Ras Shitan' }, sea: 'gulf_aqaba', governorate: { ar: 'جنوب سيناء', en: 'South Sinai' }, location: { lat: 29.1649, lng: 34.8111 }, facingDirectionDeg: 120, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 27, slug: 'taba-heights', name: { ar: 'تلال طابا', en: 'Taba Heights' }, sea: 'gulf_aqaba', governorate: { ar: 'جنوب سيناء', en: 'South Sinai' }, location: { lat: 29.4316, lng: 34.9058 }, facingDirectionDeg: 120, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 28, slug: 'sallum', name: { ar: 'السلوم', en: 'Sallum' }, sea: 'mediterranean', governorate: { ar: 'مطروح', en: 'Matrouh' }, location: { lat: 31.5667, lng: 25.15 }, facingDirectionDeg: 0, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 29, slug: 'sidi-barrani', name: { ar: 'سيدي براني', en: 'Sidi Barrani' }, sea: 'mediterranean', governorate: { ar: 'مطروح', en: 'Matrouh' }, location: { lat: 31.6086, lng: 25.9188 }, facingDirectionDeg: 0, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 30, slug: 'ras-el-hekma', name: { ar: 'رأس الحكمة', en: 'Ras El Hekma' }, sea: 'mediterranean', governorate: { ar: 'مطروح', en: 'Matrouh' }, location: { lat: 31.2167, lng: 27.8333 }, facingDirectionDeg: 0, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 31, slug: 'el-alamein', name: { ar: 'العلمين', en: 'El Alamein' }, sea: 'mediterranean', governorate: { ar: 'مطروح', en: 'Matrouh' }, location: { lat: 30.8326, lng: 28.9544 }, facingDirectionDeg: 0, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 32, slug: 'sidi-kerir', name: { ar: 'سيدي كرير', en: 'Sidi Kerir' }, sea: 'mediterranean', governorate: { ar: 'الإسكندرية', en: 'Alexandria' }, location: { lat: 31.1056, lng: 29.6372 }, facingDirectionDeg: 0, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 33, slug: 'sidi-bishr', name: { ar: 'سيدي بشر', en: 'Sidi Bishr' }, sea: 'mediterranean', governorate: { ar: 'الإسكندرية', en: 'Alexandria' }, location: { lat: 31.2635, lng: 29.9805 }, facingDirectionDeg: 0, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 34, slug: 'mamoura', name: { ar: 'المعمورة', en: 'El Mamoura' }, sea: 'mediterranean', governorate: { ar: 'الإسكندرية', en: 'Alexandria' }, location: { lat: 31.2965, lng: 30.0405 }, facingDirectionDeg: 15, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 35, slug: 'abu-qir', name: { ar: 'أبو قير', en: 'Abu Qir' }, sea: 'mediterranean', governorate: { ar: 'الإسكندرية', en: 'Alexandria' }, location: { lat: 31.3256, lng: 30.0653 }, facingDirectionDeg: 0, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 36, slug: 'rashid', name: { ar: 'رشيد', en: 'Rashid (Rosetta)' }, sea: 'mediterranean', governorate: { ar: 'البحيرة', en: 'Beheira' }, location: { lat: 31.4667, lng: 30.35 }, facingDirectionDeg: 0, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 37, slug: 'baltim', name: { ar: 'بلطيم', en: 'Baltim' }, sea: 'mediterranean', governorate: { ar: 'كفر الشيخ', en: 'Kafr El-Sheikh' }, location: { lat: 31.5667, lng: 31.0833 }, facingDirectionDeg: 0, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 38, slug: 'port-fouad', name: { ar: 'بورفؤاد', en: 'Port Fouad' }, sea: 'mediterranean', governorate: { ar: 'بورسعيد', en: 'Port Said' }, location: { lat: 31.2486, lng: 32.3283 }, facingDirectionDeg: 10, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 39, slug: 'suez-port-tawfiq', name: { ar: 'السويس (بورتوفيق)', en: 'Suez (Port Tawfiq)' }, sea: 'gulf_suez', governorate: { ar: 'السويس', en: 'Suez' }, location: { lat: 29.9667, lng: 32.5667 }, facingDirectionDeg: 180, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 40, slug: 'el-adabiya', name: { ar: 'العدبية', en: 'El Adabiya' }, sea: 'gulf_suez', governorate: { ar: 'السويس', en: 'Suez' }, location: { lat: 29.8667, lng: 32.4667 }, facingDirectionDeg: 90, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 41, slug: 'zafarana', name: { ar: 'الزعفرانة', en: 'Zafarana' }, sea: 'gulf_suez', governorate: { ar: 'البحر الأحمر', en: 'Red Sea' }, location: { lat: 29.1, lng: 32.65 }, facingDirectionDeg: 90, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 42, slug: 'ras-gharib', name: { ar: 'رأس غارب', en: 'Ras Gharib' }, sea: 'gulf_suez', governorate: { ar: 'البحر الأحمر', en: 'Red Sea' }, location: { lat: 28.36, lng: 33.08 }, facingDirectionDeg: 70, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 43, slug: 'abu-zenima', name: { ar: 'أبو زنيمة', en: 'Abu Zenima' }, sea: 'gulf_suez', governorate: { ar: 'جنوب سيناء', en: 'South Sinai' }, location: { lat: 29.05, lng: 33.1 }, facingDirectionDeg: 270, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 44, slug: 'el-tor', name: { ar: 'الطور', en: 'El Tor' }, sea: 'gulf_suez', governorate: { ar: 'جنوب سيناء', en: 'South Sinai' }, location: { lat: 28.2333, lng: 33.6167 }, facingDirectionDeg: 270, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 45, slug: 'ras-mohamed', name: { ar: 'رأس محمد', en: 'Ras Mohamed' }, sea: 'red_sea', governorate: { ar: 'جنوب سيناء', en: 'South Sinai' }, location: { lat: 27.7333, lng: 34.25 }, facingDirectionDeg: 180, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 46, slug: 'ras-um-sid', name: { ar: 'رأس أم سيد', en: 'Ras Um Sid' }, sea: 'red_sea', governorate: { ar: 'جنوب سيناء', en: 'South Sinai' }, location: { lat: 27.8517, lng: 34.3103 }, facingDirectionDeg: 90, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 47, slug: 'nabq', name: { ar: 'نبق', en: 'Nabq' }, sea: 'gulf_aqaba', governorate: { ar: 'جنوب سيناء', en: 'South Sinai' }, location: { lat: 28.0833, lng: 34.4167 }, facingDirectionDeg: 90, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 48, slug: 'makadi-bay', name: { ar: 'مكادي باي', en: 'Makadi Bay' }, sea: 'red_sea', governorate: { ar: 'البحر الأحمر', en: 'Red Sea' }, location: { lat: 26.9917, lng: 33.9 }, facingDirectionDeg: 90, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 49, slug: 'soma-bay', name: { ar: 'سوما باي', en: 'Soma Bay' }, sea: 'red_sea', governorate: { ar: 'البحر الأحمر', en: 'Red Sea' }, location: { lat: 26.8433, lng: 33.9889 }, facingDirectionDeg: 90, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 50, slug: 'el-quseir', name: { ar: 'القصير', en: 'El Quseir' }, sea: 'red_sea', governorate: { ar: 'البحر الأحمر', en: 'Red Sea' }, location: { lat: 26.1042, lng: 34.2778 }, facingDirectionDeg: 90, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 51, slug: 'port-ghalib', name: { ar: 'بورت غالب', en: 'Port Ghalib' }, sea: 'red_sea', governorate: { ar: 'البحر الأحمر', en: 'Red Sea' }, location: { lat: 25.5333, lng: 34.6333 }, facingDirectionDeg: 90, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 52, slug: 'berenice', name: { ar: 'برنيس', en: 'Berenice' }, sea: 'red_sea', governorate: { ar: 'البحر الأحمر', en: 'Red Sea' }, location: { lat: 23.9, lng: 35.4833 }, facingDirectionDeg: 90, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 53, slug: 'shalateen', name: { ar: 'شلاتين', en: 'Shalateen' }, sea: 'red_sea', governorate: { ar: 'البحر الأحمر', en: 'Red Sea' }, location: { lat: 23.1333, lng: 35.6 }, facingDirectionDeg: 90, lifeguard: { available: false, hours: { open: null, close: null } } },
  { id: 54, slug: 'halayeb', name: { ar: 'حلايب', en: 'Halayeb' }, sea: 'red_sea', governorate: { ar: 'البحر الأحمر', en: 'Red Sea' }, location: { lat: 22.2167, lng: 36.6333 }, facingDirectionDeg: 90, lifeguard: { available: false, hours: { open: null, close: null } } },
];

/** Groups beaches by governorate, then by name, in the language the user sees. */
export function sortBeachesForDisplay(beaches: Beach[], rtl: boolean): Beach[] {
  const locale = rtl ? 'ar' : 'en';
  const gov = (b: Beach) => (rtl ? b.governorate.ar : b.governorate.en);
  const name = (b: Beach) => (rtl ? b.name.ar : b.name.en);
  return [...beaches].sort(
    (a, b) => gov(a).localeCompare(gov(b), locale) || name(a).localeCompare(name(b), locale)
  );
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

export interface SeaGridPoint {
  id: string;
  name: BeachName;
  sea: string;
  requestedLocation: { lat: number; lng: number };
  gridLocation: { lat: number; lng: number };
  forecastTime: string | null;
  score: number | null;
  level: 'green' | 'yellow' | 'orange' | 'red' | 'unknown';
  confidence: number;
  waveHeight: number | null;
  wavePeriod: number | null;
  windSpeed: number | null;
  currentVelocity: number | null;
  sst: number | null;
  reasons_ar: string[];
  reasons_en: string[];
}

export interface SeaGridResponse {
  language: string;
  source: string;
  cellSelection: string;
  fetchedAt: string;
  cached: boolean;
  hour: number;
  points: SeaGridPoint[];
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

  getSeaGridForecast(params: { sea?: string; hour?: number; lang?: string } = {}): Observable<SeaGridResponse> {
    let httpParams = new HttpParams();
    if (params.sea) httpParams = httpParams.set('sea', params.sea);
    if (params.hour !== undefined) httpParams = httpParams.set('hour', String(params.hour));
    if (params.lang) httpParams = httpParams.set('lang', params.lang);
    return this.http.get<SeaGridResponse>(`${this.base}/forecast/sea-grid`, { params: httpParams });
  }

  getBeachList(params: { limit?: number; offset?: number; sea?: string; lang?: string } = {}): Observable<BeachListResponse> {
    let httpParams = new HttpParams();
    if (params.limit !== undefined) httpParams = httpParams.set('limit', String(params.limit));
    if (params.offset !== undefined) httpParams = httpParams.set('offset', String(params.offset));
    if (params.sea) httpParams = httpParams.set('sea', params.sea);
    if (params.lang) httpParams = httpParams.set('lang', params.lang);
    return this.http.get<BeachListResponse>(`${this.base}/beaches`, { params: httpParams });
  }

  /** Loads every active beach by following pagination (the API caps a page at 100). */
  getAllBeaches(lang?: string): Observable<Beach[]> {
    const pageSize = 100;
    return this.getBeachList({ limit: pageSize, offset: 0, lang }).pipe(
      expand(resp =>
        resp.pagination.hasMore
          ? this.getBeachList({ limit: pageSize, offset: resp.pagination.offset + pageSize, lang })
          : EMPTY
      ),
      map(resp => resp.data),
      reduce((all, page) => all.concat(page), [] as Beach[])
    );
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
