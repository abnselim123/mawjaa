import { Component, OnInit, computed, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import { CommonModule } from '@angular/common';
import { BeachService, BeachRiskItem } from '../../core/services/beach.service';
import { LangService } from '../../core/services/lang.service';
import { AuthService } from '../../core/services/auth.service';

type IconName = 'forecast' | 'flag' | 'lifeguard' | 'reasons' | 'bell';

/**
 * A sine-like wave built from smooth quadratic curves. One period is 400 units, so shifting the
 * path by 400 units loops seamlessly. Closed at the bottom so it can be filled as sea.
 */
function wavePath(phase: number): string {
  const half = 200;
  const mid = 44;
  const amp = 26;
  const x0 = -400 + phase;
  let d = `M ${x0} ${mid} Q ${x0 + half / 2} ${mid - amp * 2} ${x0 + half} ${mid}`;
  for (let x = x0 + 2 * half; x <= 2000 + phase; x += half) d += ` T ${x} ${mid}`;
  return `${d} L ${2000 + phase} 400 L ${x0} 400 Z`;
}

@Component({
  selector: 'app-home',
  standalone: true,
  imports: [CommonModule, RouterLink, TranslatePipe],
  templateUrl: './home.component.html',
  styleUrls: ['./home.component.scss']
})
export class HomeComponent implements OnInit {
  readonly pillars: { icon: IconName; titleKey: string; descKey: string }[] = [
    { icon: 'forecast', titleKey: 'home.p1Title', descKey: 'home.p1Desc' },
    { icon: 'flag', titleKey: 'home.p2Title', descKey: 'home.p2Desc' },
    { icon: 'lifeguard', titleKey: 'home.p3Title', descKey: 'home.p3Desc' }
  ];

  readonly steps = [
    { titleKey: 'home.s1Title', descKey: 'home.s1Desc' },
    { titleKey: 'home.s2Title', descKey: 'home.s2Desc' },
    { titleKey: 'home.s3Title', descKey: 'home.s3Desc' }
  ];

  readonly features: { icon: IconName; titleKey: string; descKey: string }[] = [
    { icon: 'forecast', titleKey: 'home.f1Title', descKey: 'home.f1Desc' },
    { icon: 'reasons', titleKey: 'home.f2Title', descKey: 'home.f2Desc' },
    { icon: 'lifeguard', titleKey: 'home.f3Title', descKey: 'home.f3Desc' },
    { icon: 'bell', titleKey: 'home.f4Title', descKey: 'home.f4Desc' }
  ];

  readonly regions = [
    { titleKey: 'regions.northCoast', descKey: 'regions.northCoastDesc' },
    { titleKey: 'regions.alexandria', descKey: 'regions.alexandriaDesc' },
    { titleKey: 'regions.portSaid', descKey: 'regions.portSaidDesc' },
    { titleKey: 'regions.sinai', descKey: 'regions.sinaiDesc' },
    { titleKey: 'regions.redSea', descKey: 'regions.redSeaDesc' }
  ];

  readonly waveBack = wavePath(0);
  readonly waveFront = wavePath(130);

  /** Every beach from the live API (empty until loaded). Signals keep the view in sync with async data. */
  readonly beaches = signal<BeachRiskItem[]>([]);
  readonly telemetryLoading = signal(true);
  readonly apiUnavailable = signal(false);

  /** Highest risk first; beaches without a score go last. */
  readonly board = computed(() =>
    [...this.beaches()].sort((a, b) => (b.score ?? -1) - (a.score ?? -1)).slice(0, 6)
  );

  readonly counts = computed(() => {
    const all = this.beaches();
    const count = (levels: string[]) => all.filter(b => levels.includes(b.level)).length;
    return {
      total: all.length,
      safe: count(['green']),
      caution: count(['yellow', 'orange']),
      danger: count(['red'])
    };
  });

  /** The wave swells with the average risk score: calm sea = low swell. */
  readonly waveScale = computed(() => {
    const scored = this.beaches().filter(b => b.score !== null);
    if (!scored.length) return 0.8;
    const avg = scored.reduce((sum, b) => sum + (b.score as number), 0) / scored.length;
    return 0.45 + (Math.min(100, Math.max(0, avg)) / 100) * 1.1;
  });

  constructor(
    private beachService: BeachService,
    public lang: LangService,
    public auth: AuthService
  ) {}

  ngOnInit() {
    const lang = this.lang.isRtl ? 'ar' : 'en';
    this.beachService.getMapForecast({ lang }).subscribe({
      next: (resp) => {
        this.beaches.set(resp.beaches);
        this.telemetryLoading.set(false);
      },
      error: (err) => {
        this.telemetryLoading.set(false);
        if (err.status === 0) this.apiUnavailable.set(true);
      }
    });
  }

  getBeachName(item: BeachRiskItem): string {
    return this.lang.isRtl ? item.beach.name.ar : item.beach.name.en;
  }

  getGovernorate(item: BeachRiskItem): string {
    const g = item.beach.governorate;
    return g ? (this.lang.isRtl ? g.ar : g.en) : '';
  }

  levelColor(level: string): string {
    const map: Record<string, string> = {
      green: 'var(--sd-go)', yellow: 'var(--sd-warn)', orange: '#d9650f', red: 'var(--sd-stop)'
    };
    return map[level] ?? '#8fa3ab';
  }

  levelKey(level: string): string {
    const map: Record<string, string> = {
      green: 'home.levelGreen', yellow: 'home.levelYellow', orange: 'home.levelYellow', red: 'home.levelRed'
    };
    return map[level] ?? 'home.levelUnknown';
  }
}
