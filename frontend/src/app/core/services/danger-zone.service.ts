import { Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import { environment } from '../../../environments/environment';

export type ZoneLevel = 'green' | 'yellow' | 'red';

export interface DangerZone {
  id: number;
  beach: { slug: string; name: { ar: string; en: string } };
  lat: number;
  lng: number;
  radiusM: number;
  level: ZoneLevel;
  note: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateZonePayload {
  beach_slug: string;
  lat: number;
  lng: number;
  radius_m: number;
  level: ZoneLevel;
  note?: string;
}

export interface UpdateZonePayload {
  lat?: number;
  lng?: number;
  radius_m?: number;
  level?: ZoneLevel;
  note?: string | null;
}

@Injectable({ providedIn: 'root' })
export class DangerZoneService {
  private base = environment.apiUrl;

  constructor(private http: HttpClient) {}

  list(beachSlug?: string): Observable<DangerZone[]> {
    let params = new HttpParams();
    if (beachSlug) params = params.set('beach', beachSlug);
    return this.http
      .get<{ data: DangerZone[] }>(`${this.base}/danger-zones`, { params })
      .pipe(map(r => r.data));
  }

  create(payload: CreateZonePayload): Observable<DangerZone> {
    return this.http
      .post<{ data: DangerZone }>(`${this.base}/lifeguard/danger-zones`, payload)
      .pipe(map(r => r.data));
  }

  update(id: number, payload: UpdateZonePayload): Observable<DangerZone> {
    return this.http
      .patch<{ data: DangerZone }>(`${this.base}/lifeguard/danger-zones/${id}`, payload)
      .pipe(map(r => r.data));
  }

  remove(id: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/lifeguard/danger-zones/${id}`);
  }
}
