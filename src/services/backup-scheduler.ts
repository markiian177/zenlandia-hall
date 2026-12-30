export type BackupTrigger = 'auto' | 'pre-election' | 'pre-destructive' | 'close' | 'manual';

export interface BackupSchedulerOptions {
  /** Створити резервну копію з міткою. Реалізація спирається на команду Rust backup_active. */
  backup: (label: BackupTrigger) => Promise<void>;
  /** Через скільки мілісекунд після першої зміни робити автоматичну копію. */
  intervalMs?: number;
  onError?: (error: unknown) => void;
  /** Підміна таймерів для тестів. */
  setTimer?: (callback: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export const DEFAULT_BACKUP_INTERVAL_MS = 10 * 60 * 1000;

/**
 * Політика резервних копій світу. Копія створюється:
 * - автоматично через інтервал після першої зміни (одна копія на серію змін, без таймера в «порожнечі»);
 * - примусово перед виборами й руйнівними діями (`checkpoint` із `force`);
 * - при закритті світу, якщо після останньої копії були зміни.
 * Усі копії виконуються по черзі, а таймер завжди прибирається в `dispose`.
 */
export class BackupScheduler {
  readonly #backup: (label: BackupTrigger) => Promise<void>;
  readonly #intervalMs: number;
  readonly #onError: (error: unknown) => void;
  readonly #setTimer: (callback: () => void, ms: number) => unknown;
  readonly #clearTimer: (handle: unknown) => void;
  #dirty = false;
  #timer: unknown = null;
  #chain: Promise<void> = Promise.resolve();
  #disposed = false;

  constructor(options: BackupSchedulerOptions) {
    this.#backup = options.backup;
    this.#intervalMs = options.intervalMs ?? DEFAULT_BACKUP_INTERVAL_MS;
    this.#onError = options.onError ?? (() => undefined);
    this.#setTimer = options.setTimer ?? ((callback, ms) => setTimeout(callback, ms));
    this.#clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  }

  get dirty(): boolean {
    return this.#dirty;
  }

  /** Повідомляє, що дані світу змінилися. */
  notifyChange(): void {
    if (this.#disposed) return;
    this.#dirty = true;
    if (this.#timer === null) {
      this.#timer = this.#setTimer(() => {
        this.#timer = null;
        void this.checkpoint('auto', false);
      }, this.#intervalMs);
    }
  }

  /**
   * Створює копію. Без `force` копія робиться лише якщо після попередньої були зміни.
   * Повертає true, якщо копію створено.
   */
  checkpoint(label: BackupTrigger, force: boolean): Promise<boolean> {
    if (!force && !this.#dirty) return Promise.resolve(false);
    this.#dirty = false;
    const run = this.#chain.then(async () => {
      try {
        await this.#backup(label);
        return true;
      } catch (error) {
        this.#dirty = true;
        this.#onError(error);
        return false;
      }
    });
    this.#chain = run.then(() => undefined);
    return run;
  }

  /** Завершує роботу: за потреби робить останню копію й прибирає таймер. */
  async dispose(finalLabel: BackupTrigger = 'close'): Promise<void> {
    if (this.#disposed) return;
    if (this.#timer !== null) {
      this.#clearTimer(this.#timer);
      this.#timer = null;
    }
    await this.checkpoint(finalLabel, false);
    this.#disposed = true;
  }
}
