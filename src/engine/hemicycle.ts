import { largestRemainder } from './apportion.ts';

export interface SeatPoint {
  /** Від −1 (ліва межа) до +1 (права межа). */
  x: number;
  /** Від 0 (основа) до 1 (верх), вгору. */
  y: number;
  /** Кут у радіанах: π — ліворуч, 0 — праворуч. */
  angle: number;
  row: number;
}

export interface Hemicycle {
  seats: SeatPoint[];
  rows: number;
  /** Рекомендований радіус місця в одиницях тієї ж одиничної системи координат. */
  seatRadius: number;
}

const INNER_RADIUS = 0.38;

export function defaultRows(total: number): number {
  return Math.max(1, Math.min(12, Math.round(Math.sqrt(total / 2.6))));
}

/**
 * Розкладка напівкола для довільної кількості місць: кількість місць у ряду пропорційна радіусу ряду,
 * сума завжди дорівнює `total`. Місця повертаються впорядкованими зліва направо, а в межах однакового
 * кута від внутрішнього ряду до зовнішнього, тож послідовне фарбування дає акуратні «клини» фракцій.
 */
export function hemicycleLayout(total: number, rows: number = defaultRows(total)): Hemicycle {
  if (!Number.isInteger(total) || total < 0) {
    throw new RangeError('Кількість місць має бути невід’ємним цілим числом');
  }
  if (!Number.isInteger(rows) || rows < 1) {
    throw new RangeError('Кількість рядів має бути додатним цілим числом');
  }
  if (total === 0) return { seats: [], rows, seatRadius: 0 };

  const radii = Array.from({ length: rows }, (_, row) => (rows === 1 ? 1 : INNER_RADIUS + ((1 - INNER_RADIUS) * row) / (rows - 1)));
  const counts = largestRemainder(radii, total);

  const seats: SeatPoint[] = [];
  let minArcGap = Number.POSITIVE_INFINITY;
  radii.forEach((radius, row) => {
    const count = counts[row] ?? 0;
    if (count === 0) return;
    minArcGap = Math.min(minArcGap, (Math.PI * radius) / count);
    for (let index = 0; index < count; index++) {
      const angle = Math.PI * (1 - (index + 0.5) / count);
      seats.push({ x: radius * Math.cos(angle), y: radius * Math.sin(angle), angle, row });
    }
  });

  seats.sort((a, b) => b.angle - a.angle || a.row - b.row);

  const radialGap = rows === 1 ? Number.POSITIVE_INFINITY : (1 - INNER_RADIUS) / (rows - 1);
  const seatRadius = 0.42 * Math.min(minArcGap, radialGap);
  return { seats, rows, seatRadius };
}

export interface IdeologyOrdered {
  id: string;
  economic: number;
  social: number;
}

/** Порядок партій у напівколі зліва направо: за економічною віссю, за рівності за соціальною, далі за id. */
export function orderPartiesByIdeology<T extends IdeologyOrdered>(parties: readonly T[]): T[] {
  return [...parties].sort((a, b) => a.economic - b.economic || a.social - b.social || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * Розподіл місць напівкола між партіями. Місця заповнюються послідовно за порядком `order`, тож
 * кожна фракція займає суцільний «клин», а місце з тим самим номером між різними станами палати лишається на тому
 * самому місці. Неподілені місця (якщо сума менша за кількість місць) повертаються як null.
 */
export function assignSeats(seatCount: number, order: readonly string[], counts: Readonly<Record<string, number>>): (string | null)[] {
  const assigned: (string | null)[] = [];
  for (const id of order) {
    const count = counts[id] ?? 0;
    if (!Number.isInteger(count) || count < 0) throw new RangeError(`Некоректна кількість місць партії ${id}`);
    for (let i = 0; i < count; i++) assigned.push(id);
  }
  if (assigned.length > seatCount) throw new RangeError('Місць у розподілі більше, ніж місць у напівколі');
  while (assigned.length < seatCount) assigned.push(null);
  return assigned;
}

export interface SeatOwner {
  owner: string | null;
  /** Місце ще не підтверджене остаточним підрахунком (прогноз за частковими голосами). */
  pending: boolean;
}

/**
 * Як assignSeats, але для виборчої ночі: у межах «клина» кожної партії спершу йдуть підтверджені місця,
 * потім прогнозні. Так фракція не «стрибає» по напівколу, а лише поступово твердіє.
 */
export function assignSeatsWithPending(
  seatCount: number,
  order: readonly string[],
  confirmed: Readonly<Record<string, number>>,
  pending: Readonly<Record<string, number>>,
): SeatOwner[] {
  const assigned: SeatOwner[] = [];
  for (const id of order) {
    const sure = confirmed[id] ?? 0;
    const maybe = pending[id] ?? 0;
    if (!Number.isInteger(sure) || sure < 0 || !Number.isInteger(maybe) || maybe < 0) {
      throw new RangeError(`Некоректна кількість місць партії ${id}`);
    }
    for (let i = 0; i < sure; i++) assigned.push({ owner: id, pending: false });
    for (let i = 0; i < maybe; i++) assigned.push({ owner: id, pending: true });
  }
  if (assigned.length > seatCount) throw new RangeError('Місць у розподілі більше, ніж місць у напівколі');
  while (assigned.length < seatCount) assigned.push({ owner: null, pending: false });
  return assigned;
}
