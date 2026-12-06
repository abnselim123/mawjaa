import { Component, OnInit, HostListener, signal } from '@angular/core';
import { RouterLink, RouterLinkActive, Router } from '@angular/router';
import { CommonModule } from '@angular/common';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { AuthService, MawjaUser } from '../../core/services/auth.service';
import { BeachService } from '../../core/services/beach.service';
import { LangService } from '../../core/services/lang.service';
import { LifeguardAlertService } from '../../core/services/lifeguard-alert.service';
import { ToastService } from '../../core/services/toast.service';
import { ToastContainerComponent } from '../toast-container/toast-container.component';

@Component({
  selector: 'app-navbar',
  standalone: true,
  imports: [CommonModule, RouterLink, RouterLinkActive, TranslatePipe, ToastContainerComponent],
  templateUrl: './navbar.component.html',
  styleUrls: ['./navbar.component.scss']
})
export class NavbarComponent implements OnInit {
  user: MawjaUser | null = null;
  activeAlertCount = 0;
  isScrolled = false;
  mobileOpen = false;
  /** Real conditions for the top ticker (highest risk first); empty until the API answers. */
  readonly tickerItems = signal<{ name: string; tone: 'safe' | 'caution' | 'danger'; label: string }[]>([]);

  constructor(
    public auth: AuthService,
    public lang: LangService,
    private lifeguardAlert: LifeguardAlertService,
    private toast: ToastService,
    private translate: TranslateService,
    private router: Router,
    private beachService: BeachService
  ) {}

  ngOnInit() {
    this.auth.user$.subscribe(u => this.user = u);
    this.lifeguardAlert.activeCount$.subscribe(count => this.activeAlertCount = count);
    this.lang.init();
    this.loadTicker();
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
