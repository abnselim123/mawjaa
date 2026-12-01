import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { BehaviorSubject, Observable, of, tap, catchError, throwError } from 'rxjs';
import { environment } from '../../../environments/environment';

export type UserRole = 'lifeguard' | 'admin' | 'citizen';

export interface AssignedBeach {
  id: number;
  slug: string;
  name_ar: string;
  name_en: string;
  governorate_ar: string;
  governorate_en: string;
}

export interface MawjaUser {
  id?: number;
  name: string;
  email: string;
  role: UserRole;
  display_name?: string;
  first_name?: string;
  last_name?: string;
  national_id?: string;
  phone?: string;
  preferred_lang?: string;
  default_user_type?: string;
  assigned_beaches?: AssignedBeach[];
}

export interface AuthResponse {
  accessToken: string;
  tokenType: string;
  expiresIn: number;
  user: {
    id: number;
    email: string;
    display_name: string;
    first_name?: string | null;
    last_name?: string | null;
    national_id?: string | null;
    phone?: string | null;
    role: UserRole;
    preferred_lang: string;
    default_user_type: string;
    assigned_beaches?: AssignedBeach[];
  };
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private base = environment.apiUrl;
  private userSubject = new BehaviorSubject<MawjaUser | null>(this.loadUser());
  private tokenSubject = new BehaviorSubject<string | null>(this.loadToken());

  user$ = this.userSubject.asObservable();
  token$ = this.tokenSubject.asObservable();

  constructor(private http: HttpClient) {}

  private loadUser(): MawjaUser | null {
    try {
      const raw = localStorage.getItem('mawja_user');
      return raw ? JSON.parse(raw) : null;
    } catch { return null; }
  }

  private loadToken(): string | null {
    return localStorage.getItem('mawja_token');
  }

  get currentUser(): MawjaUser | null {
    return this.userSubject.value;
  }

  get accessToken(): string | null {
    return this.tokenSubject.value;
  }

  get isLoggedIn(): boolean {
    return !!this.currentUser && !!this.accessToken;
  }

  login(credentials: { email: string; password: string }): Observable<AuthResponse> {
    return this.http.post<AuthResponse>(`${this.base}/auth/login`, credentials, {
      withCredentials: true
    }).pipe(
      tap(response => {
        const user: MawjaUser = {
          id: response.user.id,
          name: response.user.display_name,
          email: response.user.email,
          role: response.user.role,
          display_name: response.user.display_name,
          first_name: response.user.first_name || undefined,
          last_name: response.user.last_name || undefined,
          national_id: response.user.national_id || undefined,
          phone: response.user.phone || undefined,
          preferred_lang: response.user.preferred_lang,
          default_user_type: response.user.default_user_type,
          assigned_beaches: response.user.assigned_beaches || [],
        };
        localStorage.setItem('mawja_user', JSON.stringify(user));
        localStorage.setItem('mawja_token', response.accessToken);
        this.userSubject.next(user);
        this.tokenSubject.next(response.accessToken);
      })
    );
  }

  logout(): Observable<void> {
    if (this.accessToken === 'demo-token') {
      this.clearSession();
      return of(void 0);
    }
    return this.http.post<void>(`${this.base}/auth/logout`, {}, {
      withCredentials: true,
      headers: { 'x-csrf-token': this.getCsrfToken() }
    }).pipe(
      tap(() => this.clearSession()),
      catchError(err => {
        // Even if logout fails on server, clear local session
        this.clearSession();
        return throwError(() => err);
      })
    );
  }

  refreshToken(): Observable<AuthResponse> {
    return this.http.post<AuthResponse>(`${this.base}/auth/refresh`, {}, {
      withCredentials: true,
      headers: { 'x-csrf-token': this.getCsrfToken() }
    }).pipe(
      tap(response => {
        const user: MawjaUser = {
          id: response.user.id,
          name: response.user.display_name,
          email: response.user.email,
          role: response.user.role,
          display_name: response.user.display_name,
          first_name: response.user.first_name || undefined,
          last_name: response.user.last_name || undefined,
          national_id: response.user.national_id || undefined,
          phone: response.user.phone || undefined,
          preferred_lang: response.user.preferred_lang,
          default_user_type: response.user.default_user_type,
          assigned_beaches: response.user.assigned_beaches || [],
        };
        localStorage.setItem('mawja_user', JSON.stringify(user));
        localStorage.setItem('mawja_token', response.accessToken);
        this.userSubject.next(user);
        this.tokenSubject.next(response.accessToken);
      })
    );
  }

  getProfile(): Observable<{ user: AuthResponse['user'] }> {
    return this.http.get<{ user: AuthResponse['user'] }>(`${this.base}/auth/me`, {
      withCredentials: true
    });
  }

  register(data: {
    email: string;
    password: string;
    first_name: string;
    last_name: string;
    national_id: string;
    phone: string;
    display_name?: string;
    lang: 'ar' | 'en';
    role: UserRole;
    beach_slug?: string;
  }): Observable<{ accepted?: boolean; message?: { ar: string; en: string } }> {
    return this.http.post<{ accepted?: boolean; message?: { ar: string; en: string } }>(
      `${this.base}/auth/register`,
      data
    );
  }

  updateUserAssignedBeaches(beaches: AssignedBeach[]): void {
    const current = this.currentUser;
    if (!current) return;
    const updated: MawjaUser = { ...current, assigned_beaches: beaches };
    localStorage.setItem('mawja_user', JSON.stringify(updated));
    this.userSubject.next(updated);
  }

  private getCsrfToken(): string {
    const name = 'mawja_csrf';
    const cookies = document.cookie.split(';');
    for (const cookie of cookies) {
      const [key, value] = cookie.trim().split('=');
      if (key === name) return decodeURIComponent(value);
    }
    return '';
  }

  private clearSession() {
    localStorage.removeItem('mawja_user');
    localStorage.removeItem('mawja_token');
    this.userSubject.next(null);
    this.tokenSubject.next(null);
  }

  // Fallback demo login (kept for offline / no-backend scenarios)
  demoLogin(role: UserRole): void {
    const demos: Record<UserRole, { email: string; name: string }> = {
      lifeguard: { email: 'lifeguard@mawja.gov.eg', name: 'Ahmed Hassan' },
      admin:     { email: 'admin@mawja.gov.eg',     name: 'Dr. Mona Fathy' },
      citizen:   { email: 'citizen@mawja.eg',       name: 'Sara Mohamed' },
    };
    const demo = demos[role];
    const user: MawjaUser = { name: demo.name, email: demo.email, role };
    localStorage.setItem('mawja_user', JSON.stringify(user));
    // No real token in demo mode; set a placeholder so isLoggedIn is true
    localStorage.setItem('mawja_token', 'demo-token');
    this.userSubject.next(user);
    this.tokenSubject.next('demo-token');
  }
}
