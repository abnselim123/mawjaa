import { Injectable, OnDestroy } from '@angular/core';
import { BehaviorSubject, Subject, Subscription, of, timer } from 'rxjs';
import { catchError, switchMap } from 'rxjs/operators';
import { AssignedBeach, AuthService } from './auth.service';
import { IncidentService, LifeguardIncidentRow } from './incident.service';
import { LangService } from './lang.service';
import { ToastService } from './toast.service';

@Injectable({ providedIn: 'root' })
export class LifeguardAlertService implements OnDestroy {
  private zoneIncidentsSubject = new BehaviorSubject<LifeguardIncidentRow[]>([]);
  private assignedBeachesSubject = new BehaviorSubject<AssignedBeach[]>([]);
  private activeCountSubject = new BehaviorSubject<number>(0);

  zoneIncidents$ = this.zoneIncidentsSubject.asObservable();
  assignedBeaches$ = this.assignedBeachesSubject.asObservable();
  activeCount$ = this.activeCountSubject.asObservable();

  private authSub: Subscription;
  private pollSub: Subscription | null = null;
  private triggerRefresh$ = new Subject<void>();
  private notifiedIncidentIds = new Set<number>();

  constructor(
    private auth: AuthService,
    private incidentService: IncidentService,
    private toast: ToastService,
    private lang: LangService
  ) {
    this.authSub = this.auth.user$.subscribe((user) => {
      this.stopPolling();
      if (user && user.role === 'lifeguard' && this.auth.accessToken !== 'demo-token') {
        if (user.assigned_beaches?.length) {
          this.assignedBeachesSubject.next(user.assigned_beaches);
        }
        this.startPolling();
      } else {
        this.notifiedIncidentIds.clear();
        this.zoneIncidentsSubject.next([]);
        this.assignedBeachesSubject.next([]);
        this.activeCountSubject.next(0);
      }
    });
  }

  ngOnDestroy() {
    this.stopPolling();
    this.authSub.unsubscribe();
  }

  refreshNow() {
    if (this.auth.currentUser?.role !== 'lifeguard' || this.auth.accessToken === 'demo-token') {
      return;
    }
    this.fetchOnce();
  }

  private startPolling() {
    this.pollSub = timer(0, 5000)
      .pipe(
        switchMap(() =>
          this.incidentService.getLifeguardZoneIncidents().pipe(
            catchError(() => of(null))
          )
        )
      )
      .subscribe((resp) => {
        if (resp) {
          this.handleResponse(resp);
        }
      });
  }

  private fetchOnce() {
    this.incidentService
      .getLifeguardZoneIncidents()
      .pipe(catchError(() => of(null)))
      .subscribe((resp) => {
        if (resp) {
          this.handleResponse(resp);
        }
      });
  }

  private stopPolling() {
    if (this.pollSub) {
      this.pollSub.unsubscribe();
      this.pollSub = null;
    }
  }

  private handleResponse(resp: { assignedBeaches: AssignedBeach[]; data: LifeguardIncidentRow[] }) {
    const beaches = resp.assignedBeaches || [];
    const incidents = resp.data || [];

    this.assignedBeachesSubject.next(beaches);
    this.zoneIncidentsSubject.next(incidents);

    const activeIncidents = incidents.filter((inc) => inc.status === 'active');
    this.activeCountSubject.next(activeIncidents.length);

    let hasNewAlert = false;
    for (const inc of activeIncidents) {
      if (!this.notifiedIncidentIds.has(inc.id)) {
        this.notifiedIncidentIds.add(inc.id);
        hasNewAlert = true;
        const zoneName = this.lang.isRtl ? inc.beach.name.ar : inc.beach.name.en;
        const title = this.lang.isRtl
          ? `🚨 بلاغ طوارئ جديد في ${zoneName}!`
          : `🚨 New Emergency Report in ${zoneName}!`;
        const people = inc.people_count && inc.people_count > 0
          ? (this.lang.isRtl ? ` • ${inc.people_count} شخص` : ` • ${inc.people_count} person(s)`)
          : '';
        const details = `${inc.location_label || zoneName}${people} • #SOS-${inc.id}`;
        this.toast.show(title, details, 'danger', 8000);
      }
    }

    if (hasNewAlert) {
      this.playAlertSound();
    }
  }

  private playAlertSound() {
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      [880, 1174].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.16);
        gain.gain.setValueAtTime(0.08, now + idx * 0.16);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.16 + 0.14);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.16);
        osc.stop(now + idx * 0.16 + 0.14);
      });
    } catch {
      // Ignore browser autoplay restrictions
    }
  }
}
