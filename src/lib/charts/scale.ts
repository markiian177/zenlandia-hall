/** Чиста математика для власних SVG-графіків: без бібліотек і без DOM. */

export interface LinearScale {
  (value: number): number;
  domain: readonly [number, number];
  range: readonly [number, number];
}

export function linearScale(domain: readonly [number, number], range: readonly [number, number]): LinearScale {
  const [d0, d1] = domain;
  const [r0, r1] = range;
  const span = d1 - d0;
  const scale = ((value: number) => (span === 0 ? (r0 + r1) / 2 : r0 + ((value - d0) / span) * (r1 - r0))) as LinearScale;
  scale.domain = domain;
  scale.range = range;
  return scale;
}

/** Найближче «кругле» число не менше за значення: 1, 2, 2,5, 5 або 10 × степінь десятки. */
export function niceCeil(value: number): number {
  if (!(value > 0)) return 1;
  const exponent = Math.floor(Math.log10(value));
  const base = 10 ** exponent;
  const fraction = value / base;
  const step = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10;
  return step * base;
}

/** Мітки осі від 0 до верхньої межі з заданою кількістю інтервалів. */
export function ticks(max: number, intervals = 4): number[] {
  const out: number[] = [];
  for (let i = 0; i <= intervals; i++) out.push((max * i) / intervals);
  return out;
}

export interface SeriesPoint {
  x: number;
  y: number | null;
}

/** Ламана з розривами: точки без значення (null) розривають лінію на окремі відрізки. */
export function lineSegments(points: readonly SeriesPoint[], x: (value: number) => number, y: (value: number) => number): string[] {
  const segments: string[] = [];
  let current: string[] = [];
  for (const point of points) {
    if (point.y === null) {
      if (current.length > 0) segments.push(current.join(' '));
      current = [];
      continue;
    }
    current.push(`${current.length === 0 ? 'M' : 'L'}${x(point.x).toFixed(2)} ${y(point.y).toFixed(2)}`);
  }
  if (current.length > 0) segments.push(current.join(' '));
  return segments;
}
