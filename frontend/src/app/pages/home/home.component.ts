import { Component, OnInit } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import { CommonModule } from '@angular/common';
import { BeachService, BeachRiskItem, AlertItem, AnnouncementItem } from '../../core/services/beach.service';
import { LangService } from '../../core/services/lang.service';
import { AuthService } from '../../core/services/auth.service';

@Component({
  selector: 'app-home',
  standalone: true,
  imports: [CommonModule, RouterLink, TranslatePipe],
  templateUrl: './home.component.html',
  styleUrls: ['./home.component.scss']
})
export class HomeComponent implements OnInit {
  kpis = [
    { key: 'kpi.coastlineMonitored', valKey: 'kpi.coastlineVal' },
    { key: 'kpi.activeBuoys',        valKey: 'kpi.activeBuoysVal' },
    { key: 'kpi.earlyWarningRate',   valKey: 'kpi.earlyWarningVal' },
    { key: 'kpi.avgResponseTime',    valKey: 'kpi.avgResponseVal' }
  ];

  features = [
    { icon: '🤖', titleKey: 'features.f1Title', descKey: 'features.f1Desc' },
    { icon: '📡', titleKey: 'features.f2Title', descKey: 'features.f2Desc' },
    { icon: '🚩', titleKey: 'features.f3Title', descKey: 'features.f3Desc' },
    { icon: '🚨', titleKey: 'features.f4Title', descKey: 'features.f4Desc' }
  ];

  regions = [
    { icon: '🌊', titleKey: 'regions.alexandria', descKey: 'regions.alexandriaDesc' },
    { icon: '🏖️', titleKey: 'regions.northCoast', descKey: 'regions.northCoastDesc' },
    { icon: '🤿', titleKey: 'regions.redSea',     descKey: 'regions.redSeaDesc' },
    { icon: '⚓', titleKey: 'regions.sinai',      descKey: 'regions.sinaiDesc' },
    { icon: '🛳️', titleKey: 'regions.portSaid',   descKey: 'regions.portSaidDesc' }
  ];

  // Live data from real API
  liveTelemetry: BeachRiskItem[] = [];
  recentAlerts: AlertItem[] = [];
  recentAnnouncements: AnnouncementItem[] = [];
  telemetryLoading = true;
  alertsLoading = true;
  apiUnavailable = false;

  constructor(
    private beachService: BeachService,
    public lang: LangService,
    public auth: AuthService
  ) {}

  ngOnInit() {
    this.loadTelemetry();
    this.loadAlerts();
  }

  private loadTelemetry() {
    this.telemetryLoading = true;
    const lang = this.lang.isRtl ? 'ar' : 'en';
    this.beachService.getMapForecast({ lang }).subscribe({
      next: (resp) => {
        this.liveTelemetry = resp.beaches.slice(0, 6);
        this.telemetryLoading = false;
      },
      error: (err) => {
        this.telemetryLoading = false;
        if (err.status === 0) this.apiUnavailable = true;
      }
    });
  }

  private loadAlerts() {
    this.alertsLoading = true;
    const lang = this.lang.isRtl ? 'ar' : 'en';
    this.beachService.getAlertsFeed({ limit: 5, lang }).subscribe({
      next: (resp) => {
        this.recentAlerts = resp.alerts;
        this.recentAnnouncements = resp.announcements;
        this.alertsLoading = false;
      },
      error: () => {
        this.alertsLoading = false;
      }
    });
  }

  getLevelEmoji(level: string): string {
    const map: Record<string, string> = {
      green: '🟢', yellow: '🟡', orange: '🟠', red: '🔴', unknown: '⚫'
    };
    return map[level] ?? '⚫';
  }

  getLevelColor(level: string): string {
    const map: Record<string, string> = {
      green: '#10b981', yellow: '#f59e0b', orange: '#f97316', red: '#ef4444', unknown: '#94a3b8'
    };
    return map[level] ?? '#94a3b8';
  }

  getBeachName(item: BeachRiskItem): string {
    return this.lang.isRtl ? item.beach.name.ar : item.beach.name.en;
  }

  getLevelLabel(level: string): string {
    const labelsAr: Record<string, string> = {
      green: 'آمن', yellow: 'تحذير', orange: 'تحذير عالي', red: 'خطر', unknown: 'غير معروف'
    };
    const labelsEn: Record<string, string> = {
      green: 'safe', yellow: 'caution', orange: 'high caution', red: 'danger', unknown: 'unknown'
    };
    return this.lang.isRtl ? (labelsAr[level] ?? level) : (labelsEn[level] ?? level);
  }
}
