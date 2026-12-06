import { Component, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { Subscription } from 'rxjs';
import { AssignedBeach, AuthService, UserRole } from '../../core/services/auth.service';
import { ToastService } from '../../core/services/toast.service';
import { LangService } from '../../core/services/lang.service';
import { BeachService, Beach, FALLBACK_BEACHES, sortBeachesForDisplay } from '../../core/services/beach.service';
import { AiService, AiAdviceResponse } from '../../core/services/ai.service';
import { IncidentService, IncidentStatus, LifeguardIncidentRow, MyIncidentRow } from '../../core/services/incident.service';
import { LifeguardAlertService } from '../../core/services/lifeguard-alert.service';

interface Incident {
  id: string;
  dbId?: number;
  time: string;
  location: string;
  type: string;
  wave: string;
  wind: string;
  severity: 'critical' | 'high' | 'medium' | 'low';
  status: IncidentStatus;
  assignedLifeguard?: string | null;
}

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [CommonModule, TranslatePipe, FormsModule, RouterLink],
  templateUrl: './dashboard.component.html',
  styleUrls: ['./dashboard.component.scss']
})
export class DashboardComponent implements OnInit, OnDestroy {
  activeRole: UserRole = 'citizen';
  activeTab = 'overview';
  searchQuery = '';

  // Lifeguard State
  currentFlag: 'green' | 'yellow' | 'red' | 'double-red' = 'yellow';
  dispatchingJetSki = false;
  dispatchingAmbulance = false;
  lifeguardIncidents: LifeguardIncidentRow[] = [];
  assignedBeaches: AssignedBeach[] = [];
  lifeguardFilter: 'all' | 'active' | 'in_progress' | 'resolved' = 'all';
  updatingIncidentId: number | null = null;
  zoneToAssign = '';
  savingZone = false;
  showZoneEditor = false;
  private subs = new Subscription();

  // Citizen Beach - API loaded
  apiBeaches: Beach[] = FALLBACK_BEACHES;
  apiBeachesLoading = true;
  selectedBeachSlug = '';
  beachForecast: { level: string; score: number | null; reasons_ar: string[]; reasons_en: string[]; confidence: number; stale: boolean } | null = null;
  beachForecastLoading = false;
  beachForecastError = '';
  aiAdvice: AiAdviceResponse | null = null;
  aiAdviceLoading = false;

  // Citizen State (legacy fallback when API unavailable)
  selectedBeach = 'alexSidiBishr';
  beachData: Record<string, { flag: string; flagColor: string; wave: string; temp: string; wind: string; safeForKids: boolean; ripRisk: string }> = {
    alexSidiBishr:  { flag: '🟡', flagColor: 'yellow', wave: '1.8m', temp: '23°C', wind: '28 km/h', safeForKids: false, ripRisk: 'Medium' },
    alexAgami:      { flag: '🔴', flagColor: 'red', wave: '2.2m', temp: '22°C', wind: '34 km/h', safeForKids: false, ripRisk: 'High' },
    northAlamein:   { flag: '🟡', flagColor: 'yellow', wave: '1.9m', temp: '22°C', wind: '30 km/h', safeForKids: false, ripRisk: 'Medium' },
    hurghadaMarina: { flag: '🟢', flagColor: 'green', wave: '0.6m', temp: '28°C', wind: '12 km/h', safeForKids: true,  ripRisk: 'Low' },
    sharmNaama:     { flag: '🟢', flagColor: 'green', wave: '0.5m', temp: '27°C', wind: '10 km/h', safeForKids: true,  ripRisk: 'Low' },
    portSaidWest:   { flag: '🔴🔴', flagColor: 'double-red', wave: '2.4m', temp: '21°C', wind: '40 km/h', safeForKids: false, ripRisk: 'Critical' }
  };

  myCitizenReports = [
    {
      id: 'SOS-9482X',
      time: '11:20 AM',
      location: 'Alexandria — Sidi Bishr (Tower 4)',
      type: 'Rip Current Hazard Sighted',
      status: 'en_route',
      statusLabelEn: 'Rescue Unit En Route',
      statusLabelAr: 'فريق الإنقاذ في الطريق',
      eta: '2 mins'
    }
  ];

  /** Opening hours of the selected beach's lifeguards, only when the data actually has them. */
  get selectedLifeguardHours(): string | null {
    const hours = this.apiBeaches.find(b => b.slug === this.selectedBeachSlug)?.lifeguard?.hours;
    return hours?.open && hours?.close ? `${hours.open} – ${hours.close}` : null;
  }

  /** Demo accounts (token 'demo-token') keep the sample data below; real accounts only ever see API data. */
  get isDemo(): boolean {
    return this.auth.accessToken === 'demo-token';
  }

  // Admin KPIs (sample values, demo accounts only; real accounts get counts from the API)
  stats: { labelKey: string; value: string; color: string }[] = [
    { labelKey: 'dashboard.statWaveAvg',         value: '1.4m',    color: '#22d3ee' },
    { labelKey: 'dashboard.statSwellMax',         value: '2.1m',    color: '#60a5fa' },
    { labelKey: 'dashboard.statWaterTemp',        value: '24.5°C',  color: '#34d399' },
    { labelKey: 'dashboard.statActiveLifeguards', value: '127',     color: '#fbbf24' }
  ];

  tabs = [
    { key: 'overview',   labelKey: 'dashboard.overviewTab' },
    { key: 'analytics',  labelKey: 'dashboard.analyticsTab' },
    { key: 'incidents',  labelKey: 'dashboard.incidentsTab' },
    { key: 'sensors',    labelKey: 'dashboard.sensorsTab' }
  ];

  incidents: Incident[] = [
    { id:'INC-01', time:'09:14', location:'Alexandria — Sidi Bishr', type:'Rip Current Warning', wave:'1.8m', wind:'28', severity:'medium', status:'active' },
    { id:'INC-02', time:'08:52', location:'North Coast — Alamein', type:'High Swell Alert', wave:'1.9m', wind:'32', severity:'medium', status:'active' },
    { id:'INC-03', time:'08:30', location:'Port Said — West Breakwater', type:'Rough Sea Closure', wave:'2.4m', wind:'40', severity:'high', status:'active' },
    { id:'INC-04', time:'07:45', location:'Hurghada — Marina', type:'Telemetry Check', wave:'0.6m', wind:'12', severity:'low', status:'resolved' },
    { id:'INC-05', time:'06:20', location:'Sharm El-Sheikh — Naama Bay', type:'System Calibration', wave:'0.5m', wind:'10', severity:'low', status:'resolved' },
    { id:'INC-06', time:'05:10', location:'Alexandria — Agami', type:'Swimmer Rescue Dispatch', wave:'1.4m', wind:'22', severity:'critical', status:'accepted' }
  ];

  constructor(
    public auth: AuthService,
    private toast: ToastService,
    private translate: TranslateService,
    public lang: LangService,
    private router: Router,
    private beachService: BeachService,
    private aiService: AiService,
    private incidentService: IncidentService,
    private lifeguardAlert: LifeguardAlertService
  ) {}

  ngOnInit() {
    if (!this.auth.isLoggedIn) {
      this.router.navigate(['/login']);
      return;
    }
    this.activeRole = this.auth.currentUser!.role;
    if (!this.isDemo) {
      // Never mix invented sample rows with real data.
      this.incidents = [];
      this.myCitizenReports = [];
      this.stats = [];
    }
    this.loadApiBeaches();

    this.subs.add(
      this.lifeguardAlert.zoneIncidents$.subscribe((rows) => {
        this.lifeguardIncidents = rows;
      })
    );
    this.subs.add(
      this.lifeguardAlert.assignedBeaches$.subscribe((beaches) => {
        this.assignedBeaches = beaches;
        if (beaches.length > 0 && !this.zoneToAssign) {
          this.zoneToAssign = beaches[0].slug;
        }
      })
    );

    if (this.isRealLifeguard && this.auth.accessToken !== 'demo-token') {
      if (this.auth.currentUser?.assigned_beaches?.length) {
        this.assignedBeaches = this.auth.currentUser.assigned_beaches;
        this.zoneToAssign = this.assignedBeaches[0].slug;
      }
      this.lifeguardAlert.refreshNow();
    }

    if (this.isRealCitizen && this.auth.accessToken !== 'demo-token') {
      this.loadMyCitizenIncidents();
    }

    if (this.isRealAdmin && this.auth.accessToken !== 'demo-token') {
      this.loadAdminIncidents();
      this.loadAdminStats();
    }
  }

  /** Real KPI cards: how many beaches are watched and how many are at each flag level. */
  private loadAdminStats() {
    this.beachService.getMapForecast({ lang: this.lang.isRtl ? 'ar' : 'en' }).subscribe({
      next: (resp) => {
        const count = (levels: string[]) => resp.beaches.filter(b => levels.includes(b.level)).length;
        this.stats = [
          { labelKey: 'home.watched', value: String(resp.beaches.length), color: 'var(--sd-ink)' },
          { labelKey: 'home.levelGreen', value: String(count(['green'])), color: 'var(--sd-go)' },
          { labelKey: 'home.levelYellow', value: String(count(['yellow', 'orange'])), color: '#8a5a00' },
          { labelKey: 'home.levelRed', value: String(count(['red'])), color: 'var(--sd-stop)' }
        ];
      },
      error: () => { this.stats = []; }
    });
  }

  /** The analytics and sensor tabs only contain sample charts, so real accounts do not get them. */
  get visibleTabs() {
    return this.isDemo ? this.tabs : this.tabs.filter(t => t.key === 'overview' || t.key === 'incidents');
  }

  ngOnDestroy() {
    this.subs.unsubscribe();
  }

  private loadMyCitizenIncidents() {
    this.incidentService.getMyIncidents().subscribe({
      next: (resp) => {
        if (resp.data) {
          this.myCitizenReports = resp.data.map((row: MyIncidentRow) => ({
            id: `SOS-${row.id}`,
            time: new Date(row.occurred_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            location: row.location_label || (this.lang.isRtl ? row.beach.name.ar : row.beach.name.en),
            type: this.formatIncidentType(row.type),
            status: row.status,
            statusLabelEn: this.getCitizenStatusLabel(row.status, row.assigned_lifeguard_name, false),
            statusLabelAr: this.getCitizenStatusLabel(row.status, row.assigned_lifeguard_name, true),
            eta: ''  // no arrival estimate exists in the data, so none is shown
          }));
        }
      },
      error: () => {
        // Nothing to show when offline (no invented report).
      }
    });
  }

  private getCitizenStatusLabel(status: IncidentStatus, lifeguardName: string | null, ar: boolean): string {
    if (status === 'in_progress') {
      return ar
        ? `جارٍ العمل عليه${lifeguardName ? ' (' + lifeguardName + ')' : ''}`
        : `In Progress${lifeguardName ? ' (' + lifeguardName + ')' : ''}`;
    }
    if (status === 'resolved') return ar ? 'تم حل المشكلة وتأمين الموقع' : 'Resolved & Secured';
    if (status === 'accepted') return ar ? 'مؤكد — فريق الإنقاذ في الطريق' : 'Confirmed — Unit En Route';
    if (status === 'rejected') return ar ? 'ملغي' : 'Cancelled';
    return ar ? 'بلاغ جديد — في انتظار استلام المنقذ' : 'New Alert — Waiting for Lifeguard';
  }

  private loadAdminIncidents() {
    this.incidentService.getAdminIncidents().subscribe({
      next: (resp) => {
        if (resp.data && resp.data.length > 0) {
          const apiIncidents: Incident[] = resp.data.map(row => ({
            id: `SOS-${row.id}`,
            dbId: row.id,
            time: new Date(row.occurred_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            location: row.location_label || (this.lang.isRtl ? row.beach.name.ar : row.beach.name.en),
            type: row.type,
            wave: '-',
            wind: '-',
            severity: row.severity,
            status: row.status || 'active',
            assignedLifeguard: row.assigned_lifeguard_name || null,
          }));
          this.incidents = [...apiIncidents, ...this.incidents];
        }
      },
      error: () => {
        // The list simply stays empty when the API is unreachable (no invented rows).
      }
    });
  }

  private loadApiBeaches() {
    this.apiBeachesLoading = true;
    this.beachService.getAllBeaches().subscribe({
      next: (all) => {
        this.apiBeaches = sortBeachesForDisplay(all, this.lang.isRtl);
        if (this.apiBeaches.length > 0) {
          this.selectedBeachSlug = this.apiBeaches[0].slug;
          this.loadBeachForecastFromApi(this.apiBeaches[0].slug);
        }
        this.apiBeachesLoading = false;
      },
      error: () => {
        this.apiBeachesLoading = false;
        // Backend not available; citizen section will fall back to static data
      }
    });
  }

  loadBeachForecastFromApi(slug: string) {
    this.selectedBeachSlug = slug;
    this.beachForecastLoading = true;
    this.beachForecastError = '';
    this.beachForecast = null;
    this.aiAdvice = null;
    const lang = this.lang.isRtl ? 'ar' : 'en';
    this.beachService.getMapForecast({ lang }).subscribe({
      next: (resp) => {
        const found = resp.beaches.find(b => b.beach.slug === slug);
        if (found) {
          this.beachForecast = {
            level: found.level,
            score: found.score,
            reasons_ar: found.reasons_ar,
            reasons_en: found.reasons_en,
            confidence: found.confidence,
            stale: found.stale,
          };
        }
        this.beachForecastLoading = false;
        // Also load AI advice for this beach
        this.loadAiAdvice(slug, lang as 'ar' | 'en');
      },
      error: () => {
        this.beachForecastLoading = false;
        this.beachForecastError = 'Could not load forecast.';
      }
    });
  }

  private loadAiAdvice(slug: string, lang: 'ar' | 'en') {
    this.aiAdviceLoading = true;
    this.aiService.getBeachAdvice({ beach: slug, lang }).subscribe({
      next: (advice) => {
        this.aiAdvice = advice;
        this.aiAdviceLoading = false;
      },
      error: () => {
        this.aiAdviceLoading = false;
      }
    });
  }

  getApiBeachName(beach: Beach): string {
    return this.lang.isRtl ? beach.name.ar : beach.name.en;
  }

  getForecastReasons(): string[] {
    if (!this.beachForecast) return [];
    return this.lang.isRtl ? this.beachForecast.reasons_ar : this.beachForecast.reasons_en;
  }

  getRiskLevelColor(level: string): string {
    const colors: Record<string, string> = {
      green: '#16a06b', yellow: '#e3a008', orange: '#d9650f', red: '#d2402f', unknown: '#8fa3ab'
    };
    return colors[level] ?? '#8fa3ab';
  }

  getRiskLevelEmoji(level: string): string {
    const emojis: Record<string, string> = {
      green: '🟢', yellow: '🟡', orange: '🟠', red: '🔴', unknown: '⚫'
    };
    return emojis[level] ?? '⚫';
  }

  get isRealAdmin(): boolean {
    return this.auth.currentUser?.role === 'admin';
  }

  get isRealLifeguard(): boolean {
    return this.auth.currentUser?.role === 'lifeguard';
  }

  get isRealCitizen(): boolean {
    return this.auth.currentUser?.role === 'citizen';
  }

  setRolePreview(role: UserRole) {
    if (this.isRealAdmin) {
      this.activeRole = role;
    }
  }

  // Lifeguard Zone & Incident Actions
  get assignedZoneLabel(): string {
    if (!this.assignedBeaches.length) {
      return this.lang.isRtl ? 'غير معيّن بعد' : 'Not Assigned';
    }
    return this.assignedBeaches
      .map(b => this.lang.isRtl ? `${b.governorate_ar} — ${b.name_ar}` : `${b.governorate_en} — ${b.name_en}`)
      .join(' • ');
  }

  get activeLifeguardCount(): number {
    return this.lifeguardIncidents.filter(i => i.status === 'active').length;
  }

  get inProgressLifeguardCount(): number {
    return this.lifeguardIncidents.filter(i => i.status === 'in_progress').length;
  }

  get resolvedLifeguardCount(): number {
    return this.lifeguardIncidents.filter(i => i.status === 'resolved').length;
  }

  get filteredLifeguardIncidents(): LifeguardIncidentRow[] {
    if (this.lifeguardFilter === 'all') return this.lifeguardIncidents;
    return this.lifeguardIncidents.filter(i => i.status === this.lifeguardFilter);
  }

  refreshLifeguardIncidents() {
    this.lifeguardAlert.refreshNow();
  }

  markLifeguardInProgress(inc: LifeguardIncidentRow) {
    if (!this.isRealLifeguard) return;
    this.updatingIncidentId = inc.id;
    this.incidentService.updateLifeguardIncidentStatus(inc.id, 'in_progress').subscribe({
      next: () => {
        this.updatingIncidentId = null;
        this.toast.success(
          this.translate.instant('dashboard.incidentInProgress'),
          `#SOS-${inc.id} • ${inc.location_label || (this.lang.isRtl ? inc.beach.name.ar : inc.beach.name.en)}`
        );
        this.lifeguardAlert.refreshNow();
      },
      error: (err) => {
        this.updatingIncidentId = null;
        this.toast.danger(err.error?.error?.message || 'Unable to update status', '');
      }
    });
  }

  markLifeguardResolved(inc: LifeguardIncidentRow) {
    if (!this.isRealLifeguard) return;
    this.updatingIncidentId = inc.id;
    this.incidentService.updateLifeguardIncidentStatus(inc.id, 'resolved').subscribe({
      next: () => {
        this.updatingIncidentId = null;
        this.toast.success(
          this.translate.instant('dashboard.incidentResolved'),
          `#SOS-${inc.id} • ${inc.location_label || (this.lang.isRtl ? inc.beach.name.ar : inc.beach.name.en)}`
        );
        this.lifeguardAlert.refreshNow();
      },
      error: (err) => {
        this.updatingIncidentId = null;
        this.toast.danger(err.error?.error?.message || 'Unable to update status', '');
      }
    });
  }

  saveLifeguardZone() {
    if (!this.zoneToAssign || !this.isRealLifeguard) return;
    this.savingZone = true;
    this.incidentService.assignLifeguardZone(this.zoneToAssign).subscribe({
      next: (resp) => {
        this.savingZone = false;
        this.showZoneEditor = false;
        this.assignedBeaches = resp.assignedBeaches;
        this.auth.updateUserAssignedBeaches(resp.assignedBeaches);
        this.toast.success(this.translate.instant('dashboard.zoneUpdatedSuccess'), this.assignedZoneLabel);
        this.lifeguardAlert.refreshNow();
      },
      error: (err) => {
        this.savingZone = false;
        this.toast.danger(err.error?.error?.message || 'Failed to update zone', '');
      }
    });
  }

  formatIncidentType(type: string): string {
    const ar = this.lang.isRtl;
    const map: Record<string, { ar: string; en: string }> = {
      drowning: { ar: 'غريق / حالة غرق', en: 'Swimmer in Distress / Drowning' },
      rip: { ar: 'تيار سحب جارف', en: 'Rip Current Trapped' },
      vessel: { ar: 'انقلاب قارب / تصادم', en: 'Boat / Jet-Ski Incident' },
      marine: { ar: 'كائنات بحرية خطرة', en: 'Dangerous Marine Hazard' },
      weather: { ar: 'مد بحري / انجراف', en: 'High Surge / Swept Offshore' },
    };
    const found = map[type];
    return found ? (ar ? found.ar : found.en) : type;
  }

  formatIncidentTime(iso: string): string {
    const d = new Date(iso);
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + ' • ' + d.toLocaleDateString();
  }

  getBeachOptionLabel(beach: Beach): string {
    const gov = this.lang.isRtl ? beach.governorate.ar : beach.governorate.en;
    const name = this.lang.isRtl ? beach.name.ar : beach.name.en;
    return `${gov} — ${name}`;
  }

  // Lifeguard Actions
  updateBeachFlag(flag: 'green' | 'yellow' | 'red' | 'double-red') {
    if (!this.isRealLifeguard && !this.isRealAdmin) {
      this.toast.danger(
        this.lang.isRtl ? 'غير مصرح: هذا الإجراء مخصص لطاقم المنقذين فقط' : 'Unauthorized: Lifeguard access only',
        ''
      );
      return;
    }
    this.currentFlag = flag;
    this.toast.success(
      this.translate.instant('dashboard.flagUpdatedSuccess'),
      ''
    );
  }

  requestDispatch(type: 'jetski' | 'ambulance') {
    if (!this.isRealLifeguard && !this.isRealAdmin) {
      this.toast.danger(
        this.lang.isRtl ? 'غير مصرح: طلب الإسناد متاح للمنقذين الميدانيين فقط' : 'Unauthorized: Lifeguards only',
        ''
      );
      return;
    }

    if (type === 'jetski') {
      this.dispatchingJetSki = true;
      setTimeout(() => {
        this.dispatchingJetSki = false;
        this.toast.danger(
          this.translate.instant('dashboard.dispatchSent'),
          'Jet-Ski #JS-04 deployed from Sidi Bishr Marine Hub'
        );
      }, 1000);
    } else {
      this.dispatchingAmbulance = true;
      setTimeout(() => {
        this.dispatchingAmbulance = false;
        this.toast.danger(
          this.translate.instant('dashboard.dispatchSent'),
          'Egyptian Ambulance Service (123) notified for Tower #04'
        );
      }, 1000);
    }
  }

  // Admin Operational Actions
  acceptIncident(inc: Incident) {
    this.updateIncidentStatus(inc, 'accepted', 'dashboard.incidentAccepted', 'success');
  }

  rejectIncident(inc: Incident) {
    this.updateIncidentStatus(inc, 'rejected', 'dashboard.incidentRejected', 'warning');
  }

  resolveIncident(inc: Incident) {
    this.updateIncidentStatus(inc, 'resolved', 'dashboard.incidentResolved', 'success');
  }

  private updateIncidentStatus(
    inc: Incident,
    status: IncidentStatus,
    toastKey: string,
    toastKind: 'success' | 'warning'
  ) {
    if (!this.isRealAdmin) {
      this.toast.danger(this.lang.isRtl ? 'صلاحيات القيادة المركزية فقط' : 'Admin only', '');
      return;
    }
    const applyLocal = () => {
      inc.status = status;
      const msg = this.translate.instant(toastKey);
      const detail = `${inc.id} • ${inc.location}`;
      if (toastKind === 'warning') this.toast.warning(msg, detail);
      else this.toast.success(msg, detail);
    };

    if (inc.dbId && this.auth.accessToken !== 'demo-token') {
      this.incidentService.updateIncidentStatus(inc.dbId, status).subscribe({
        next: () => applyLocal(),
        error: () => applyLocal(),
      });
    } else {
      applyLocal();
    }
  }

  exportCSV() {
    if (!this.isRealAdmin) {
      this.toast.danger(this.lang.isRtl ? 'تصدير البيانات متاح للقيادة فقط' : 'Admin only', '');
      return;
    }
    const headers = 'ID,Time,Location,Type,Wave_m,Wind_kmh,Severity,Status\n';
    const rows = this.incidents.map(i => `${i.id},${i.time},"${i.location}","${i.type}",${i.wave},${i.wind},${i.severity},${i.status}`).join('\n');
    const blob = new Blob([headers + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `mawja_telemetry_${Date.now()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    this.toast.info(
      this.lang.isRtl ? 'تم تصدير التقرير' : 'Export Complete',
      'mawja_telemetry.csv'
    );
  }

  get filteredIncidents() {
    if (!this.searchQuery) return this.incidents;
    return this.incidents.filter(i =>
      i.location.toLowerCase().includes(this.searchQuery.toLowerCase()) ||
      i.type.toLowerCase().includes(this.searchQuery.toLowerCase()) ||
      i.id.toLowerCase().includes(this.searchQuery.toLowerCase())
    );
  }

  severityClass(s: string): string {
    const map: Record<string, string> = { critical:'badge-danger', high:'badge-danger', medium:'badge-warning', low:'badge-success' };
    return map[s] || '';
  }

  statusClass(status: string): string {
    const map: Record<string, string> = {
      active: 'badge-warning',
      in_progress: 'badge-amber',
      accepted: 'badge-cyan',
      resolved: 'badge-success',
      rejected: 'badge-danger'
    };
    return map[status] || '';
  }

  get currentBeachInfo() {
    return this.beachData[this.selectedBeach] || this.beachData['alexSidiBishr'];
  }
}
