import { Component, OnInit, HostListener } from '@angular/core';
import { RouterLink, RouterLinkActive, Router } from '@angular/router';
import { CommonModule } from '@angular/common';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { AuthService, MawjaUser } from '../../core/services/auth.service';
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

  constructor(
    public auth: AuthService,
    public lang: LangService,
    private lifeguardAlert: LifeguardAlertService,
    private toast: ToastService,
    private translate: TranslateService,
    private router: Router
  ) {}

  ngOnInit() {
    this.auth.user$.subscribe(u => this.user = u);
    this.lifeguardAlert.activeCount$.subscribe(count => this.activeAlertCount = count);
    this.lang.init();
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
