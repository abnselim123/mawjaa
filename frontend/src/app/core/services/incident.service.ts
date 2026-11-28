import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';

export type IncidentStatus = 'active' | 'accepted' | 'rejected' | 'resolved';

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
  beach: {
    id: number;
    slug: string;
    name: { ar: string; en: string };
  };
}

@Injectable({ providedIn: 'root' })
export class IncidentService {
  private base = environment.apiUrl;

  constructor(private http: HttpClient) {}

  createIncident(payload: CreateIncidentPayload): Observable<{ id: number; status: IncidentStatus }> {
    return this.http.post<{ id: number; status: IncidentStatus }>(
      `${this.base}/incidents`,
      payload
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
