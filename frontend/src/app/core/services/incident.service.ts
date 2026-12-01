import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { AssignedBeach } from './auth.service';

export type IncidentStatus = 'active' | 'in_progress' | 'accepted' | 'rejected' | 'resolved';

export interface CreateIncidentPayload {
  beach_slug?: string;
  location_label: string;
  type: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  description?: string;
  people_count?: number;
  reporter_name?: string;
  reporter_phone?: string;
}

export interface IncidentBeachInfo {
  id: number;
  slug: string;
  name: { ar: string; en: string };
  governorate?: { ar: string; en: string };
}

export interface AdminIncidentRow {
  id: number;
  occurred_at: string;
  type: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  status: IncidentStatus;
  description: string | null;
  reporter_name: string | null;
  reporter_phone: string | null;
  location_label: string | null;
  people_count: number | null;
  reporter: string | null;
  reporter_national_id: string | null;
  user_phone: string | null;
  assigned_lifeguard_name?: string | null;
  claimed_at?: string | null;
  resolved_at?: string | null;
  beach: IncidentBeachInfo;
}

export interface LifeguardIncidentRow {
  id: number;
  occurred_at: string;
  type: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  status: IncidentStatus;
  description: string | null;
  reporter_name: string | null;
  reporter_phone: string | null;
  location_label: string | null;
  people_count: number;
  claimed_at: string | null;
  resolved_at: string | null;
  assigned_lifeguard: { id: number; name: string } | null;
  beach: IncidentBeachInfo;
}

export interface MyIncidentRow {
  id: number;
  occurred_at: string;
  type: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  status: IncidentStatus;
  description: string | null;
  location_label: string | null;
  people_count: number | null;
  claimed_at: string | null;
  resolved_at: string | null;
  assigned_lifeguard_name: string | null;
  beach: IncidentBeachInfo;
}

@Injectable({ providedIn: 'root' })
export class IncidentService {
  private base = environment.apiUrl;

  constructor(private http: HttpClient) {}

  createIncident(payload: CreateIncidentPayload): Observable<{ id: number; status: IncidentStatus; beach?: IncidentBeachInfo }> {
    return this.http.post<{ id: number; status: IncidentStatus; beach?: IncidentBeachInfo }>(
      `${this.base}/incidents`,
      payload
    );
  }

  getMyIncidents(): Observable<{ data: MyIncidentRow[] }> {
    return this.http.get<{ data: MyIncidentRow[] }>(`${this.base}/incidents/my`);
  }

  getLifeguardZoneIncidents(): Observable<{ assignedBeaches: AssignedBeach[]; data: LifeguardIncidentRow[] }> {
    return this.http.get<{ assignedBeaches: AssignedBeach[]; data: LifeguardIncidentRow[] }>(
      `${this.base}/lifeguard/zone-incidents`
    );
  }

  updateLifeguardIncidentStatus(
    id: number,
    status: 'in_progress' | 'resolved'
  ): Observable<{
    id: number;
    status: IncidentStatus;
    assigned_lifeguard: { id: number; name: string } | null;
    claimed_at: string | null;
    resolved_at: string | null;
  }> {
    return this.http.patch<{
      id: number;
      status: IncidentStatus;
      assigned_lifeguard: { id: number; name: string } | null;
      claimed_at: string | null;
      resolved_at: string | null;
    }>(`${this.base}/lifeguard/incidents/${id}/status`, { status });
  }

  assignLifeguardZone(beach_slug: string): Observable<{ assignedBeaches: AssignedBeach[] }> {
    return this.http.put<{ assignedBeaches: AssignedBeach[] }>(
      `${this.base}/lifeguard/my-zone`,
      { beach_slug }
    );
  }

  getAdminIncidents(limit = 50): Observable<{ data: AdminIncidentRow[] }> {
    return this.http.get<{ data: AdminIncidentRow[] }>(
      `${this.base}/admin/incidents?limit=${limit}`
    );
  }

  updateIncidentStatus(id: number, status: IncidentStatus): Observable<{ id: number; status: IncidentStatus }> {
    return this.http.patch<{ id: number; status: IncidentStatus }>(
      `${this.base}/admin/incidents/${id}/status`,
      { status }
    );
  }
}
