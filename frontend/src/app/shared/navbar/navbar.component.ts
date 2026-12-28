import { Component, OnInit, OnDestroy, HostListener, ElementRef, signal } from '@angular/core';
import { RouterLink, RouterLinkActive, Router } from '@angular/router';
import { CommonModule } from '@angular/common';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { AuthService, MawjaUser } from '../../core/services/auth.service';
import { AlertItem, AnnouncementItem, BeachService } from '../../core/services/beach.service';
import { LangService } from '../../core/services/lang.service';
import { LifeguardAlertService } from '../../core/services/lifeguard-alert.service';
import { ToastService } from '../../core/services/toast.service';
import { ToastContainerComponent } from '../toast-container/toast-container.component';

const NOTIF_SEEN_KEY = 'mawja_notif_seen_at';

@Component({
  selector: 'app-navbar',
  standalone: true,
  imports: [CommonModule, RouterLink, RouterLinkActive, TranslatePipe, ToastContainerComponent],
  templateUrl: './navbar.component.html',
  styleUrls: ['./navbar.component.scss']
})
export class NavbarComponent implements OnInit, OnDestroy {
  user: MawjaUser | null = null;
  activeAlertCount = 0;
  isScrolled = false;
  mobileOpen = false;
  notifOpen = false;
  notifLoading = false;
  alerts: AlertItem[] = [];
  announcements: AnnouncementItem[] = [];
  unreadFeedCount = 0;
  private notifTimer: ReturnType<typeof setInterval> | null = null;

  /** Real conditions for the top ticker (highest risk first); empty until the API answers. */
  readonly tickerItems = signal<{ name: string; tone: 'safe' | 'caution' | 'danger'; label: string }[]>([]);

  constructor(
    public auth: AuthService,
    public lang: LangService,
    private lifeguardAlert: LifeguardAlertService,
    private toast: ToastService,
    private translate: TranslateService,
    private router: Router,
    private beachService: BeachService,
    private elRef: ElementRef<HTMLElement>
  ) {}

  ngOnInit() {
    this.auth.user$.subscribe(u => this.user = u);
    this.lifeguardAlert.activeCount$.subscribe(count => this.activeAlertCount = count);
    this.lang.init();
    this.loadTicker();
    this.loadNotifications();
    this.notifTimer = setInterval(() => this.loadNotifications(), 60_000);
  }

  ngOnDestroy() {
    if (this.notifTimer) {
      clearInterval(this.notifTimer);
      this.notifTimer = null;
    }
  }

  get totalBadgeCount(): number {
    if (this.user?.role === 'lifeguard' && this.activeAlertCount > 0) {
      return this.activeAlertCount + this.unreadFeedCount;
    }
    return this.unreadFeedCount;
  }

  toggleNotifications(event: Event) {
    event.stopPropagation();
    this.notifOpen = !this.notifOpen;
    if (this.notifOpen) {
      this.loadNotifications(true);
      if (this.user?.role === 'lifeguard') {
        this.lifeguardAlert.refreshNow();
      }
      this.markNotificationsSeen();
    }
  }

  loadNotifications(showSpinner = false) {
    if (showSpinner) this.notifLoading = true;
    const lang = this.lang.isRtl ? 'ar' : 'en';
    this.beachService.getAlertsFeed({ limit: 8, lang }).subscribe({
      next: (resp) => {
        this.alerts = resp.alerts ?? [];
        this.announcements = resp.announcements ?? [];
        this.notifLoading = false;
        if (this.notifOpen) {
          this.markNotificationsSeen();
        } else {
          this.recomputeUnread();
        }
      },
      error: () => {
        this.notifLoading = false;
      }
    });
  }

  private recomputeUnread() {
    const seenAt = Date.parse(localStorage.getItem(NOTIF_SEEN_KEY) || '') || 0;
    const newAlerts = this.alerts.filter(a => Date.parse(a.createdAt) > seenAt).length;
    const newAnn = this.announcements.filter(a => Date.parse(a.createdAt) > seenAt).length;
    this.unreadFeedCount = newAlerts + newAnn;
  }

  private markNotificationsSeen() {
    const latestTs = Math.max(
      Date.now(),
      ...this.alerts.map(a => Date.parse(a.createdAt) || 0),
      ...this.announcements.map(a => Date.parse(a.createdAt) || 0)
    );
    localStorage.setItem(NOTIF_SEEN_KEY, new Date(latestTs).toISOString());
    this.unreadFeedCount = 0;
  }

  levelLabel(level: string): string {
    const ar = this.lang.isRtl;
    const map: Record<string, { ar: string; en: string }> = {
      green: { ar: 'آمن', en: 'Safe' },
      yellow: { ar: 'حذر', en: 'Caution' },
      orange: { ar: 'خطر متوسط', en: 'High' },
      red: { ar: 'خطر شديد', en: 'Danger' },
    };
    const item = map[level];
    return item ? (ar ? item.ar : item.en) : level;
  }

  formatTime(iso: string): string {
    const diffMin = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60_000));
    const ar = this.lang.isRtl;
    if (diffMin < 1) return ar ? 'الآن' : 'Just now';
    if (diffMin < 60) return ar ? `منذ ${diffMin} د` : `${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return ar ? `منذ ${diffHr} س` : `${diffHr}h ago`;
    return new Date(iso).toLocaleDateString(ar ? 'ar-EG' : 'en-US', { month: 'short', day: 'numeric' });
  }

  goToMapFromNotif() {
    this.notifOpen = false;
    this.router.navigate(['/map']);
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: Event) {
    if (this.notifOpen && !this.elRef.nativeElement.contains(event.target as Node)) {
      this.notifOpen = false;
    }
  }

  @HostListener('document:keydown.escape')
  onEscape() {
    this.notifOpen = false;
  }

  private loadTicker() {
    const rtl = this.lang.isRtl;
    this.beachService.getMapForecast({ lang: rtl ? 'ar' : 'en' }).subscribe({
      next: (resp) => {
        const toneOf = (level: string): 'safe' | 'caution' | 'danger' =>
          level === 'red' ? 'danger' : level === 'yellow' || level === 'orange' ? 'caution' : 'safe';
        const labels = rtl
          ? { safe: 'آمن', caution: 'حذر', danger: 'خطر' }
          : { safe: 'Safe', caution: 'Caution', danger: 'Danger' };
        this.tickerItems.set(
          [...resp.beaches]
            .filter(b => b.level !== 'unknown')
            .sort((a, b) => (b.score ?? -1) - (a.score ?? -1))
            .slice(0, 8)
            .map(b => ({ name: rtl ? b.beach.name.ar : b.beach.name.en, tone: toneOf(b.level), label: labels[toneOf(b.level)] }))
        );
      },
      error: () => this.tickerItems.set([])
    });
  }

  openLifeguardAlerts() {
    this.lifeguardAlert.refreshNow();
    this.router.navigate(['/dashboard']);
  }

  @HostListener('window:scroll')
  onScroll() {
    this.isScrolled = window.scrollY > 20;
  }

  switchLang(l: 'en' | 'ar') {
    this.lang.switch(l);
  }

  toggleMobileMenu() {
    this.mobileOpen = !this.mobileOpen;
  }

  closeMobileMenu() {
    this.mobileOpen = false;
  }

  logout() {
    const finishLogout = () => {
      const isAr = this.lang.isRtl;
      this.toast.info(
        isAr ? 'تم تسجيل الخروج' : 'Signed Out',
        isAr ? 'تم تسجيل الخروج بنجاح' : 'Signed out successfully.'
      );
      this.router.navigate(['/home']);
    };

    this.auth.logout().subscribe({
      next: finishLogout,
      error: finishLogout
    });
  }

  get roleLabel(): string {
    if (!this.user) return '';
    const key = `auth.badge${this.user.role.charAt(0).toUpperCase() + this.user.role.slice(1)}`;
    return this.translate.instant(key);
  }
}
