import { Component, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { AuthService, UserRole } from '../../core/services/auth.service';
import { Beach, BeachService, FALLBACK_BEACHES, sortBeachesForDisplay } from '../../core/services/beach.service';
import { ToastService } from '../../core/services/toast.service';
import { LangService } from '../../core/services/lang.service';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [CommonModule, FormsModule, TranslatePipe],
  templateUrl: './login.component.html',
  styleUrls: ['./login.component.scss']
})
export class LoginComponent implements OnInit {
  mode: 'login' | 'register' = 'login';
  selectedRole: UserRole = 'citizen';
  selectedBeachSlug = '';
  beaches: Beach[] = FALLBACK_BEACHES;
  firstName = '';
  lastName = '';
  nationalId = '';
  phone = '';
  email = '';
  password = '';
  showPassword = false;
  rememberMe = true;
  isLoading = false;
  apiError = '';
  registerSuccess = '';

  readonly roles: { id: UserRole; icon: string; labelKey: string }[] = [
    { id: 'citizen', icon: '🏖️', labelKey: 'auth.badgeCitizen' },
    { id: 'lifeguard', icon: '🏄', labelKey: 'auth.badgeLifeguard' },
    { id: 'admin', icon: '🏛️', labelKey: 'auth.badgeAdmin' },
  ];

  constructor(
    private auth: AuthService,
    private beachService: BeachService,
    private toast: ToastService,
    private translate: TranslateService,
    public lang: LangService,
    private router: Router
  ) {}

  ngOnInit() {
    this.beachService.getAllBeaches().subscribe({
      next: (all) => {
        if (all.length > 0) {
          this.beaches = all;
        }
        this.beaches = sortBeachesForDisplay(this.beaches, this.lang.isRtl);
      },
      error: () => {
        // Keep FALLBACK_BEACHES
      }
    });
  }

  getBeachLabel(beach: Beach): string {
    const gov = this.lang.isRtl ? beach.governorate.ar : beach.governorate.en;
    const name = this.lang.isRtl ? beach.name.ar : beach.name.en;
    return `${gov} — ${name}`;
  }

  switchMode(newMode: 'login' | 'register') {
    this.mode = newMode;
    this.apiError = '';
    this.registerSuccess = '';
  }

  togglePassword() {
    this.showPassword = !this.showPassword;
  }

  selectRole(role: UserRole) {
    this.selectedRole = role;
    this.apiError = '';
  }

  onSubmit() {
    this.apiError = '';
    this.registerSuccess = '';

    if (this.mode === 'register') {
      this.handleRegister();
      return;
    }

    if (!this.email || !this.password) {
      this.toast.danger(this.translate.instant('auth.errFillAll'), '');
      return;
    }

    this.isLoading = true;

    this.auth.login({ email: this.email, password: this.password }).subscribe({
      next: (response) => {
        this.isLoading = false;
        const name = response.user.display_name || response.user.email;
        const role = response.user.role;
        this.toast.success(
          (this.lang.isRtl ? 'مرحباً، ' : 'Welcome, ') + name,
          this.translate.instant(`auth.loginSuccess${role.charAt(0).toUpperCase() + role.slice(1)}`)
        );
        this.router.navigate(['/dashboard']);
      },
      error: (err) => {
        this.isLoading = false;
        if (err.status === 0) {
          // Backend not available — allow demo fallback
          this.apiError = this.lang.isRtl
            ? 'الخادم غير متاح. تسجيل الدخول التجريبي نشط.'
            : 'Backend unavailable. Using demo login.';
          this.auth.demoLogin(this.selectedRole);
          const name = this.auth.currentUser?.name || '';
          this.toast.success(
            (this.lang.isRtl ? 'مرحباً، ' : 'Welcome (Demo), ') + name,
            ''
          );
          this.router.navigate(['/dashboard']);
        } else if (err.status === 401 || err.status === 400) {
          this.apiError = this.lang.isRtl
            ? 'بيانات الدخول غير صحيحة.'
            : 'Invalid email or password.';
          this.toast.danger(this.apiError, '');
        } else if (err.status === 403) {
          this.apiError = this.lang.isRtl
            ? 'الحساب موقوف مؤقتاً. حاول مجدداً لاحقاً.'
            : 'Account temporarily locked. Try again later.';
          this.toast.danger(this.apiError, '');
        } else {
          this.apiError = `Error ${err.status}: ${err.error?.message || 'Unknown error'}`;
          this.toast.danger(this.apiError, '');
        }
      }
    });
  }

  private handleRegister() {
    const cleanFirst = this.firstName.trim();
    const cleanLast = this.lastName.trim();
    const cleanNationalId = this.nationalId.trim();
    const cleanPhone = this.phone.trim();
    const cleanEmail = this.email.trim();

    if (!cleanFirst || !cleanLast || !cleanNationalId || !cleanPhone || !cleanEmail || !this.password) {
      this.apiError = this.translate.instant('auth.errFillAll');
      this.toast.danger(this.apiError, '');
      return;
    }

    if (this.selectedRole === 'lifeguard' && !this.selectedBeachSlug) {
      this.apiError = this.translate.instant('auth.errSelectZone');
      this.toast.danger(this.apiError, '');
      return;
    }

    if (!/^\d{14}$/.test(cleanNationalId)) {
      this.apiError = this.translate.instant('auth.errNationalId');
      this.toast.danger(this.apiError, '');
      return;
    }

    if (!/^\+?[0-9]{10,15}$/.test(cleanPhone)) {
      this.apiError = this.translate.instant('auth.errPhone');
      this.toast.danger(this.apiError, '');
      return;
    }

    if (this.password.length < 12 || !/[A-Za-z]/.test(this.password) || !/[0-9]/.test(this.password)) {
      this.apiError = this.translate.instant('auth.errPasswordWeak');
      this.toast.danger(this.apiError, '');
      return;
    }

    this.isLoading = true;
    this.auth.register({
      email: cleanEmail,
      password: this.password,
      first_name: cleanFirst,
      last_name: cleanLast,
      national_id: cleanNationalId,
      phone: cleanPhone,
      display_name: `${cleanFirst} ${cleanLast}`,
      lang: this.lang.isRtl ? 'ar' : 'en',
      role: this.selectedRole,
      beach_slug: this.selectedRole === 'lifeguard' ? this.selectedBeachSlug : undefined,
    }).subscribe({
      next: () => {
        this.isLoading = false;
        const msg = this.translate.instant('auth.registerSuccess');
        this.toast.success(msg, '');
        this.mode = 'login';
        this.registerSuccess = msg;
      },
      error: (err) => {
        this.isLoading = false;
        if (err.status === 0) {
          this.apiError = this.lang.isRtl
            ? 'الخادم غير متاح حالياً لتسجيل حساب جديد.'
            : 'Backend unavailable for registration.';
        } else if (err.status === 409) {
          const code = err.error?.error?.code;
          if (code === 'DUPLICATE_NATIONAL_ID') {
            this.apiError = this.translate.instant('auth.errDuplicateNationalId');
          } else if (code === 'DUPLICATE_PHONE') {
            this.apiError = this.translate.instant('auth.errDuplicatePhone');
          } else if (code === 'DUPLICATE_EMAIL') {
            this.apiError = this.translate.instant('auth.errDuplicateEmail');
          } else {
            this.apiError = this.translate.instant('auth.errDuplicateAccount');
          }
        } else if (err.status === 429) {
          this.apiError = this.lang.isRtl
            ? 'محاولات كثيرة. يرجى الانتظار قليلاً والمحاولة مجدداً.'
            : 'Too many attempts. Please wait and try again.';
        } else {
          this.apiError = err.error?.error?.message || err.error?.message || `Error ${err.status}`;
        }
        this.toast.danger(this.apiError, '');
      }
    });
  }
}
