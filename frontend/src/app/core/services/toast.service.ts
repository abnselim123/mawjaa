import { Injectable } from '@angular/core';
import { BehaviorSubject } from 'rxjs';

export interface Toast {
  id: string;
  title: string;
  message: string;
  type: 'info' | 'success' | 'danger' | 'warning';
}

@Injectable({ providedIn: 'root' })
export class ToastService {
  private toastsSubject = new BehaviorSubject<Toast[]>([]);
  toasts$ = this.toastsSubject.asObservable();

  show(title: string, message: string, type: Toast['type'] = 'info', duration = 4500): void {
    const id = crypto.randomUUID();
    const toast: Toast = { id, title, message, type };
    this.toastsSubject.next([...this.toastsSubject.value, toast]);
    if (duration > 0) {
      setTimeout(() => this.dismiss(id), duration);
    }
  }

  dismiss(id: string): void {
    this.toastsSubject.next(this.toastsSubject.value.filter(t => t.id !== id));
  }

  success(title: string, msg: string) { this.show(title, msg, 'success'); }
  danger(title: string, msg: string)  { this.show(title, msg, 'danger'); }
  info(title: string, msg: string)    { this.show(title, msg, 'info'); }
  warning(title: string, msg: string) { this.show(title, msg, 'warning'); }
}

