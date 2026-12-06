import { Component } from '@angular/core';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';
import { NavbarComponent } from './shared/navbar/navbar.component';
import { FooterComponent } from './shared/footer/footer.component';

/** Pages designed without the thin conditions ticker under the navbar. */
const NO_TICKER_ROUTES = /^\/(home|login|map)?([/?#]|$)/;

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, NavbarComponent, FooterComponent],
  template: `
    <app-navbar></app-navbar>
    <main>
      <router-outlet></router-outlet>
    </main>
    <app-footer></app-footer>
  `,
  styles: [`
    main {
      min-height: calc(100vh - var(--navbar-height, 70px) - 200px);
    }
  `]
})
export class App {
  constructor(router: Router) {
    // Sea daylight is the only theme.
    document.body.classList.add('theme-day');
    router.events
      .pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd))
      .subscribe(e => {
        document.body.classList.toggle('no-ticker', NO_TICKER_ROUTES.test(e.urlAfterRedirects));
      });
  }
}
export { App as AppComponent };
