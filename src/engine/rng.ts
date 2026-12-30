/**
 * Генератор випадкових чисел із сідом (xoshiro128**), без Math.random.
 * Однаковий сід завжди дає однакову послідовність, тому вибори можна відтворити з архіву.
 * `fork(мітка)` виводить незалежний потік із поточного сіда й мітки, не змінюючи стан батька:
 * додавання регіону чи партії не зсуває випадковість решти.
 */
export interface Rng {
  readonly seed: number;
  /** Число в [0, 1). */
  next(): number;
  /** Ціле в [min, max], обидві межі включно. */
  int(minInclusive: number, maxInclusive: number): number;
  /** Дійсне число в [min, max). */
  range(min: number, max: number): number;
  /** Нормальний розподіл (Box–Muller). */
  normal(mean?: number, sd?: number): number;
  chance(probability: number): boolean;
  /** Нова перестановка (Фішер–Йейтс), вхідний масив не змінюється. */
  shuffle<T>(items: readonly T[]): T[];
  /** Незалежний потік за міткою. */
  fork(label: string): Rng;
}

const rotl = (value: number, shift: number): number => ((value << shift) | (value >>> (32 - shift))) >>> 0;

/** FNV-1a, 32 біти, за кодовими одиницями UTF-16. */
export function hashString(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function mixSeed(seed: number, labelHash: number): number {
  let x = (seed ^ Math.imul(labelHash, 0x9e3779b1)) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
  return (x ^ (x >>> 16)) >>> 0;
}

function splitmix32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x9e3779b9) >>> 0;
    let t = state ^ (state >>> 16);
    t = Math.imul(t, 0x21f0aaad) >>> 0;
    t ^= t >>> 15;
    t = Math.imul(t, 0x735a2d97) >>> 0;
    t ^= t >>> 15;
    return t >>> 0;
  };
}

export function createRng(seed: number): Rng {
  if (!Number.isFinite(seed)) {
    throw new RangeError('Сід має бути скінченним числом');
  }
  const normalizedSeed = Math.trunc(seed) >>> 0;
  const init = splitmix32(normalizedSeed);
  let s0 = init();
  let s1 = init();
  let s2 = init();
  let s3 = init();
  if ((s0 | s1 | s2 | s3) === 0) s0 = 1;

  const next32 = (): number => {
    const result = Math.imul(rotl(Math.imul(s1, 5) >>> 0, 7), 9) >>> 0;
    const t = (s1 << 9) >>> 0;
    s2 = (s2 ^ s0) >>> 0;
    s3 = (s3 ^ s1) >>> 0;
    s1 = (s1 ^ s2) >>> 0;
    s0 = (s0 ^ s3) >>> 0;
    s2 = (s2 ^ t) >>> 0;
    s3 = rotl(s3, 11);
    return result;
  };

  const rng: Rng = {
    seed: normalizedSeed,
    next: () => next32() / 4294967296,
    int(minInclusive, maxInclusive) {
      if (!Number.isInteger(minInclusive) || !Number.isInteger(maxInclusive) || maxInclusive < minInclusive) {
        throw new RangeError('Некоректний діапазон цілих чисел');
      }
      return minInclusive + Math.floor(rng.next() * (maxInclusive - minInclusive + 1));
    },
    range(min, max) {
      return min + rng.next() * (max - min);
    },
    normal(mean = 0, sd = 1) {
      const u1 = 1 - rng.next();
      const u2 = rng.next();
      return mean + sd * Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    },
    chance(probability) {
      return rng.next() < probability;
    },
    shuffle<T>(items: readonly T[]): T[] {
      const copy = items.slice();
      for (let index = copy.length - 1; index > 0; index--) {
        const swap = rng.int(0, index);
        const held = copy[index] as T;
        copy[index] = copy[swap] as T;
        copy[swap] = held;
      }
      return copy;
    },
    fork(label) {
      return createRng(mixSeed(normalizedSeed, hashString(label)));
    },
  };
  return rng;
}

/** Новий випадковий сід для виборів (єдине місце, де використовується системна випадковість). */
export function randomSeed(): number {
  const buffer = new Uint32Array(1);
  globalThis.crypto.getRandomValues(buffer);
  return buffer[0] ?? 0;
}
