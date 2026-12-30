/** Легкий синтезатор звукових ефектів через Web Audio API (без зовнішніх mp3/wav-файлів). */

export type SoundKind = 'click' | 'success' | 'alert' | 'gavel' | 'poll' | 'undo';

class SoundEngine {
  #ctx: AudioContext | null = null;
  #enabled = true;

  get enabled(): boolean {
    return this.#enabled;
  }

  setEnabled(value: boolean): void {
    this.#enabled = value;
  }

  #context(): AudioContext | null {
    if (!this.#enabled || typeof window === 'undefined') return null;
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    try {
      if (!this.#ctx) this.#ctx = new Ctor();
      if (this.#ctx.state === 'suspended') {
        void this.#ctx.resume();
      }
      return this.#ctx;
    } catch {
      return null;
    }
  }

  #tone(
    ctx: AudioContext,
    freq: number,
    durationSec: number,
    startOffset: number,
    gainPeak: number,
    type: OscillatorType = 'sine',
    endFreq?: number,
  ): void {
    const now = ctx.currentTime + startOffset;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + durationSec);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec + 0.02);
  }

  play(kind: SoundKind): void {
    const ctx = this.#context();
    if (!ctx) return;
    try {
      switch (kind) {
        case 'click':
          this.#tone(ctx, 560, 0.045, 0, 0.028, 'triangle', 420);
          break;
        case 'success':
          this.#tone(ctx, 523.25, 0.14, 0, 0.04, 'sine');
          this.#tone(ctx, 659.25, 0.2, 0.09, 0.045, 'sine');
          break;
        case 'alert':
          this.#tone(ctx, 260, 0.12, 0, 0.045, 'triangle', 220);
          this.#tone(ctx, 220, 0.18, 0.14, 0.04, 'triangle', 190);
          break;
        case 'gavel':
          this.#tone(ctx, 180, 0.09, 0, 0.06, 'triangle', 85);
          this.#tone(ctx, 150, 0.11, 0.12, 0.055, 'triangle', 72);
          break;
        case 'poll':
          this.#tone(ctx, 440, 0.08, 0, 0.035, 'sine', 520);
          this.#tone(ctx, 587.33, 0.11, 0.08, 0.035, 'sine');
          break;
        case 'undo':
          this.#tone(ctx, 420, 0.09, 0, 0.03, 'sine', 300);
          break;
      }
    } catch {
      // Звукові помилки ніколи не повинні переривати роботу інтерфейсу.
    }
  }
}

export const sound = new SoundEngine();
