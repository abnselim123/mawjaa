import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { AuthService, UserRole } from '../../core/services/auth.service';
import { ToastService } from '../../core/services/toast.service';
import { LangService } from '../../core/services/lang.service';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, TranslatePipe],
  templateUrl: './login.component.html',
  styleUrls: ['./login.component.scss']
})
export class LoginComponent {
  selectedRole: UserRole = 'citizen';
  email = '';
  password = '';
  showPassword = false;
  rememberMe = true;
  isLoading = false;
  apiError = '';

  constructor(
    private auth: AuthService,
    private toast: ToastService,
    private translate: TranslateService,
    public lang: LangService,
    private router: Router
  ) {}

  togglePassword() {
    this.showPassword = !this.showPassword;
  }

  quickDemo(role: UserRole) {
    this.selectedRole = role;
    const demoCredentials: Record<UserRole, { email: string; password: string }> = {
      lifeguard: { email: 'lifeguard@mawja.gov.eg', password: 'rescue2024' },
      admin:     { email: 'admin@mawja.gov.eg',     password: 'admin2024' },
      citizen:   { email: 'citizen@mawja.eg',       password: 'beach2024' },
    };
    const demo = demoCredentials[role];
    this.email = demo.email;
    this.password = demo.password;
    this.onSubmit();
  }

  onSubmit() {
    this.apiError = '';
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
}
