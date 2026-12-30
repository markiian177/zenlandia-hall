export interface TickerOptions {
  frameCount: number;
  onFrame: (index: number) => void;
  onFinish?: () => void;
  /** Тривалість одного кадру при швидкості 1×, мс. */
  baseIntervalMs?: number;
  setTimer?: (callback: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export const SPEEDS = [1, 2, 4, 8] as const;

/**
 * Єдиний годинник відтворення виборчої ночі: пауза, швидкість, крок, перемотування. Одна функція таймера на весь
 * екран замість трьох окремих механізмів оригіналу; таймер завжди прибирається в `dispose`.
 */
export class Ticker {
  readonly #frameCount: number;
  readonly #onFrame: (index: number) => void;
  readonly #onFinish: () => void;
  readonly #base: number;
  readonly #setTimer: (callback: () => void, ms: number) => unknown;
  readonly #clearTimer: (handle: unknown) => void;
  #index = 0;
  #speed = 1;
  #timer: unknown = null;
  #disposed = false;

  constructor(options: TickerOptions) {
    if (!Number.isInteger(options.frameCount) || options.frameCount < 1) {
      throw new RangeError('Кількість кадрів має бути додатним цілим числом');
    }
    this.#frameCount = options.frameCount;
    this.#onFrame = options.onFrame;
    this.#onFinish = options.onFinish ?? (() => undefined);
    this.#base = options.baseIntervalMs ?? 900;
    this.#setTimer = options.setTimer ?? ((callback, ms) => setTimeout(callback, ms));
    this.#clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  }

  get index(): number {
    return this.#index;
  }

  get speed(): number {
    return this.#speed;
  }

  get playing(): boolean {
    return this.#timer !== null;
  }

  get finished(): boolean {
    return this.#index >= this.#frameCount - 1;
  }

  play(): void {
    if (this.#disposed || this.playing) return;
    if (this.finished) return;
    this.#schedule();
  }

  pause(): void {
    if (this.#timer !== null) {
      this.#clearTimer(this.#timer);
      this.#timer = null;
    }
  }

  toggle(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  setSpeed(speed: number): void {
    if (!(speed > 0) || !Number.isFinite(speed)) throw new RangeError('Швидкість має бути додатним числом');
    this.#speed = speed;
    if (this.playing) {
      this.pause();
      this.#schedule();
    }
  }

  /** Один кадр уперед (з паузою). */
  step(): void {
    this.pause();
    this.#goto(this.#index + 1);
  }

  seek(index: number): void {
    this.#goto(index);
  }

  skipToEnd(): void {
    this.pause();
    this.#goto(this.#frameCount - 1);
  }

  restart(): void {
    this.pause();
    this.#goto(0);
  }

  dispose(): void {
    this.pause();
    this.#disposed = true;
  }

  #goto(target: number): void {
    if (this.#disposed) return;
    const clamped = Math.min(Math.max(Math.trunc(target), 0), this.#frameCount - 1);
    if (clamped === this.#index) return;
    this.#index = clamped;
    this.#onFrame(clamped);
    if (clamped >= this.#frameCount - 1) {
      this.pause();
      this.#onFinish();
    }
  }

  #schedule(): void {
    this.#timer = this.#setTimer(() => {
      this.#timer = null;
      this.#goto(this.#index + 1);
      if (!this.#disposed && !this.finished) this.#schedule();
    }, this.#base / this.#speed);
  }
}
