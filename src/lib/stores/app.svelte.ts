import { bridge, isTauri } from '../bridge.ts';
import type { AppSettings } from '../bridge.ts';
import { translate } from '../i18n.ts';
import type { Locale, TranslationKey } from '../i18n.ts';
import type { SectionId } from '../sections.ts';
import { sound } from '../sound.ts';

export type Theme = 'night' | 'day';

function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
}

function applyLocale(locale: Locale): void {
  document.documentElement.lang = locale;
}

/** Стан застосунку, не пов'язаний із конкретним світом: тема, мова, звук, палітра, розділ. */
class AppStore {
  theme = $state<Theme>('night');
  locale = $state<Locale>('uk');
  soundEnabled = $state(true);
  section = $state<SectionId>('dashboard');
  paletteOpen = $state(false);
  shortcutsOpen = $state(false);
  tourInviteOpen = $state(false);
  tourOpen = $state(false);
  tourDismissed = $state(false);
  helpOpen = $state(false);
  helpSection = $state<SectionId | null>(null);
  /** Яке джерело показати на карті при наступному відкритті розділу (id виборів, 'base' або 'preview'). */
  mapSource = $state<string | null>(null);
  ready = $state(false);
  readonly tauri = isTauri();
  #settings: AppSettings = {};

  t(key: TranslationKey): string {
    return translate(this.locale, key);
  }

  async init(): Promise<void> {
    if (this.tauri) {
      try {
        this.#settings = await bridge.getAppSettings();
      } catch {
        this.#settings = {};
      }
    }
    const saved = this.#settings.theme;
    if (saved === 'day' || saved === 'night') this.theme = saved;
    const savedLocale = this.#settings.locale;
    if (savedLocale === 'uk' || savedLocale === 'en') this.locale = savedLocale;
    const savedSound = this.#settings.soundEnabled;
    if (typeof savedSound === 'boolean') this.soundEnabled = savedSound;
    if (this.#settings.tourDismissed === true) this.tourDismissed = true;

    sound.setEnabled(this.soundEnabled);
    applyTheme(this.theme);
    applyLocale(this.locale);
    this.ready = true;
  }

  getSetting<T>(key: string): T | undefined {
    return this.#settings[key] as T | undefined;
  }

  async saveSetting(key: string, value: unknown): Promise<void> {
    this.#settings = { ...this.#settings, [key]: value };
    if (!this.tauri) return;
    try {
      await bridge.setAppSettings(this.#settings);
    } catch {
      // Налаштування інтерфейсу не варті переривання роботи: наступне збереження спробує знову.
    }
  }

  async setTheme(theme: Theme): Promise<void> {
    this.theme = theme;
    applyTheme(theme);
    sound.play('click');
    await this.saveSetting('theme', theme);
  }

  async toggleTheme(): Promise<void> {
    await this.setTheme(this.theme === 'night' ? 'day' : 'night');
  }

  async setLocale(locale: Locale): Promise<void> {
    this.locale = locale;
    applyLocale(locale);
    sound.play('click');
    await this.saveSetting('locale', locale);
  }

  async toggleLocale(): Promise<void> {
    await this.setLocale(this.locale === 'uk' ? 'en' : 'uk');
  }

  async setSoundEnabled(value: boolean): Promise<void> {
    this.soundEnabled = value;
    sound.setEnabled(value);
    if (value) sound.play('click');
    await this.saveSetting('soundEnabled', value);
  }

  async toggleSound(): Promise<void> {
    await this.setSoundEnabled(!this.soundEnabled);
  }

  /** Пропонує тур лише після створення нового світу (якщо користувач не вимкнув назавжди). */
  maybeInviteTour(): void {
    if (!this.tourDismissed) this.tourInviteOpen = true;
  }

  async dismissTourInvite(neverAgain: boolean): Promise<void> {
    this.tourInviteOpen = false;
    if (neverAgain) {
      this.tourDismissed = true;
      await this.saveSetting('tourDismissed', true);
    }
  }

  startTour(): void {
    this.tourInviteOpen = false;
    this.helpOpen = false;
    this.paletteOpen = false;
    this.tourOpen = true;
    sound.play('click');
  }

  openHelp(section?: SectionId): void {
    this.helpSection = section ?? this.section;
    this.paletteOpen = false;
    this.helpOpen = true;
    sound.play('click');
  }
}

export const app = new AppStore();
