import { bridge, isDesktopRuntime } from './bridge';
import type { ResolvedTheme, ThemePreference } from './types';

const THEME_STORAGE_KEY = 'markedit.theme';

const ICONS: Record<ThemePreference, string> = {
  dark: `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M13 9.5A5.5 5.5 0 0 1 6.5 3a5.5 5.5 0 1 0 6.5 6.5z"/></svg>`,
  light: `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="8" cy="8" r="3"/><path d="M8 1.8v1.4M8 12.8v1.4M1.8 8h1.4M12.8 8h1.4M3.6 3.6l1 1M11.4 11.4l1 1M12.4 3.6l-1 1M4.6 11.4l-1 1"/></svg>`,
};

const LABELS: Record<ThemePreference, string> = {
  dark: 'Dark',
  light: 'Light',
};

export class ThemeManager {
  private preference: ThemePreference = 'dark';
  private onChangeCallbacks: Array<(resolved: ResolvedTheme, pref: ThemePreference) => void> = [];

  constructor() {
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === 'dark' || stored === 'light') {
      this.preference = stored;
    }
  }

  getPreference(): ThemePreference {
    return this.preference;
  }

  getResolvedTheme(): ResolvedTheme {
    return this.preference;
  }

  onChange(cb: (resolved: ResolvedTheme, pref: ThemePreference) => void): void {
    this.onChangeCallbacks.push(cb);
  }

  async setPreference(pref: ThemePreference): Promise<void> {
    const normalized: ThemePreference = pref === 'light' ? 'light' : 'dark';
    this.preference = normalized;
    localStorage.setItem(THEME_STORAGE_KEY, normalized);
    await this.apply();
  }

  async cycle(): Promise<ThemePreference> {
    const next: ThemePreference = this.preference === 'dark' ? 'light' : 'dark';
    await this.setPreference(next);
    return next;
  }

  async apply(): Promise<void> {
    const resolved = this.getResolvedTheme();
    document.documentElement.setAttribute('data-theme', resolved);

    const iconEl = document.getElementById('theme-icon');
    const labelEl = document.getElementById('theme-label');
    if (iconEl) iconEl.innerHTML = ICONS[this.preference];
    if (labelEl) labelEl.textContent = LABELS[this.preference];

    if (isDesktopRuntime()) {
      try {
        await bridge.setWindowTheme(resolved);
      } catch {
        // Ignore if unsupported
      }
    }

    for (const cb of this.onChangeCallbacks) {
      cb(resolved, this.preference);
    }
  }
}
