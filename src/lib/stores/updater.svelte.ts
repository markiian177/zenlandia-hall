import type { Update } from '@tauri-apps/plugin-updater';
import { isTauri } from '../bridge.ts';
import {
  calcProgressPercent,
  canCheckForUpdates,
  formatUpdateError,
  isProdBuild,
} from '../updater-utils.ts';
import type { UpdateStatus } from '../updater-utils.ts';
import { app } from './app.svelte.ts';
import { toast } from './toast.svelte.ts';

/**
 * Стор автооновлень Tauri 2 через GitHub Releases.
 * Безпечно ігнорує мережеві запити у `tauri dev`, браузері та Node-тестах.
 */
class UpdaterStore {
  status = $state<UpdateStatus>('idle');
  currentVersion = $state<string>('');
  availableVersion = $state<string | null>(null);
  releaseNotes = $state<string | null>(null);
  releaseDate = $state<string | null>(null);
  downloadedBytes = $state(0);
  totalBytes = $state<number | null>(null);
  errorMessage = $state<string | null>(null);
  dismissed = $state(false);

  progress = $derived(calcProgressPercent(this.downloadedBytes, this.totalBytes));
  hasUpdate = $derived(this.availableVersion !== null);
  busy = $derived(this.status === 'checking' || this.status === 'downloading');
  visible = $derived(
    !this.dismissed &&
      (this.status === 'available' ||
        this.status === 'downloading' ||
        this.status === 'ready' ||
        (this.status === 'error' && this.availableVersion !== null)),
  );

  #pending: Update | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;

  get canCheck(): boolean {
    return canCheckForUpdates({ isProd: isProdBuild(), isTauri: isTauri() });
  }

  async loadVersion(): Promise<void> {
    if (!isTauri()) return;
    try {
      const { getVersion } = await import('@tauri-apps/api/app');
      this.currentVersion = await getVersion();
    } catch {
      // Не блокуємо запуск застосунку, якщо версію не вдалося прочитати.
    }
  }

  /** Планує тиху перевірку через ~3 с після запуску production-застосунку. */
  scheduleAutoCheck(delayMs = 3000): () => void {
    this.cancelAutoCheck();
    if (!this.canCheck) return () => {};
    this.#timer = setTimeout(() => {
      this.#timer = null;
      void this.checkForUpdates(false);
    }, delayMs);
    return () => this.cancelAutoCheck();
  }

  cancelAutoCheck(): void {
    if (this.#timer !== null) {
      clearTimeout(this.#timer);
      this.#timer = null;
    }
  }

  async checkForUpdates(manual = false): Promise<Update | null> {
    if (!this.canCheck) {
      if (manual) toast.info(app.t('updater.devOrBrowser'));
      return null;
    }
    if (this.busy) return null;

    this.status = 'checking';
    this.errorMessage = null;

    try {
      const { check } = await import('@tauri-apps/plugin-updater');
      const update = await check();

      if (update) {
        await this.#releasePending();
        this.#pending = update;
        this.currentVersion = update.currentVersion;
        this.availableVersion = update.version;
        this.releaseNotes = update.body ?? null;
        this.releaseDate = update.date ?? null;
        this.downloadedBytes = 0;
        this.totalBytes = null;
        this.dismissed = false;
        this.status = 'available';
        return update;
      }

      await this.#releasePending();
      this.availableVersion = null;
      this.releaseNotes = null;
      this.releaseDate = null;
      this.status = 'up-to-date';
      if (manual) toast.ok(app.t('updater.upToDate'));
      return null;
    } catch (error) {
      if (manual) {
        const message = formatUpdateError(error, app.locale);
        this.errorMessage = message;
        this.status = 'error';
        toast.error(`${app.t('updater.checkFailed')}: ${message}`);
      } else {
        // Тиха перевірка ніколи не заважає користувачу при офлайні або 404 (до першого релізу).
        this.status = 'idle';
      }
      return null;
    }
  }

  async downloadAndInstall(): Promise<void> {
    const update = this.#pending;
    if (!update || this.status === 'downloading') return;

    this.status = 'downloading';
    this.errorMessage = null;
    this.downloadedBytes = 0;
    this.totalBytes = null;
    this.dismissed = false;

    try {
      await update.downloadAndInstall(
        (event) => {
          if (event.event === 'Started') {
            this.totalBytes = event.data.contentLength ?? null;
          } else if (event.event === 'Progress') {
            this.downloadedBytes += event.data.chunkLength;
          } else if (event.event === 'Finished' && this.totalBytes !== null) {
            this.downloadedBytes = this.totalBytes;
          }
        },
        { restartAfterInstall: true },
      );

      this.#pending = null;
      this.status = 'ready';
      await this.relaunchApp();
    } catch (error) {
      const message = formatUpdateError(error, app.locale);
      this.errorMessage = message;
      this.status = 'error';
      toast.error(`${app.t('updater.installFailed')}: ${message}`);
    }
  }

  async relaunchApp(): Promise<void> {
    if (!isTauri()) return;
    try {
      const { relaunch } = await import('@tauri-apps/plugin-process');
      await relaunch();
    } catch (error) {
      const message = formatUpdateError(error, app.locale);
      this.errorMessage = message;
      toast.error(`${app.t('updater.installFailed')}: ${message}`);
    }
  }

  dismiss(): void {
    if (this.status === 'downloading') return;
    this.dismissed = true;
  }

  reopenBanner(): void {
    if (this.availableVersion !== null) {
      this.dismissed = false;
    }
  }

  async #releasePending(): Promise<void> {
    const prev = this.#pending;
    this.#pending = null;
    if (!prev) return;
    try {
      await prev.close();
    } catch {
      // Ресурс уже міг бути звільнений.
    }
  }
}

export const updater = new UpdaterStore();
