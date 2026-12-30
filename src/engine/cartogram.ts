/**
 * Картограма з рівних плиток: кожен регіон отримує клітинку сітки приблизно там, де він лежить на карті.
 * Дрібні регіони (острови, квартали) стають такими ж помітними, як великі. Розкладка детермінована.
 */

export interface CartogramItem {
  id: string;
  x: number;
  y: number;
  /** Чим більша вага, тим раніше регіон вибирає клітинку (зазвичай населення). */
  weight?: number;
}

export interface TileCell {
  col: number;
  row: number;
}

export interface Cartogram {
  cells: Record<string, TileCell>;
  columns: number;
  rows: number;
}

/** Скільки клітинок сітки зайве порівняно з кількістю регіонів: запас потрібен, щоб регіони не тіснилися. */
const SLACK = 1.35;
const REFINE_PASSES = 6;

function distanceSquared(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
}

export function tileCartogram(items: readonly CartogramItem[]): Cartogram {
  if (items.length === 0) return { cells: {}, columns: 0, rows: 0 };
  const ids = new Set(items.map((item) => item.id));
  if (ids.size !== items.length) throw new RangeError('Ідентифікатори регіонів картограми мають бути унікальними');

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const item of items) {
    minX = Math.min(minX, item.x);
    minY = Math.min(minY, item.y);
    maxX = Math.max(maxX, item.x);
    maxY = Math.max(maxY, item.y);
  }
  const spanX = Math.max(maxX - minX, 1);
  const spanY = Math.max(maxY - minY, 1);
  const aspect = spanX / spanY;

  const target = Math.ceil(items.length * SLACK);
  const columns = Math.max(1, Math.ceil(Math.sqrt(target * aspect)));
  const rows = Math.max(1, Math.ceil(target / columns));

  // Бажана (дробова) позиція кожного регіону в координатах сітки.
  const ideal = new Map<string, { x: number; y: number }>();
  for (const item of items) {
    ideal.set(item.id, {
      x: ((item.x - minX) / spanX) * (columns - 1),
      y: ((item.y - minY) / spanY) * (rows - 1),
    });
  }

  const taken = new Map<string, string>(); // "col,row" → id
  const placed = new Map<string, TileCell>();
  const order = [...items].sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0) || (a.id < b.id ? -1 : 1));
  for (const item of order) {
    const want = ideal.get(item.id) as { x: number; y: number };
    let best: TileCell | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < columns; col++) {
        if (taken.has(`${col},${row}`)) continue;
        const distance = distanceSquared({ x: col, y: row }, want);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = { col, row };
        }
      }
    }
    const cell = best as TileCell;
    taken.set(`${cell.col},${cell.row}`, item.id);
    placed.set(item.id, cell);
  }

  // Уточнення: обмін парами регіонів, якщо він зменшує сумарне відхилення від бажаних позицій.
  const sorted = [...items].map((item) => item.id).sort();
  for (let pass = 0; pass < REFINE_PASSES; pass++) {
    let improved = false;
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length; j++) {
        const a = sorted[i] as string;
        const b = sorted[j] as string;
        const cellA = placed.get(a) as TileCell;
        const cellB = placed.get(b) as TileCell;
        const wantA = ideal.get(a) as { x: number; y: number };
        const wantB = ideal.get(b) as { x: number; y: number };
        const current = distanceSquared({ x: cellA.col, y: cellA.row }, wantA) + distanceSquared({ x: cellB.col, y: cellB.row }, wantB);
        const swapped = distanceSquared({ x: cellB.col, y: cellB.row }, wantA) + distanceSquared({ x: cellA.col, y: cellA.row }, wantB);
        if (swapped + 1e-9 < current) {
          placed.set(a, cellB);
          placed.set(b, cellA);
          improved = true;
        }
      }
    }
    if (!improved) break;
  }

  // Стискаємо порожні краї сітки.
  let minCol = Number.POSITIVE_INFINITY;
  let minRow = Number.POSITIVE_INFINITY;
  let maxCol = 0;
  let maxRow = 0;
  for (const cell of placed.values()) {
    minCol = Math.min(minCol, cell.col);
    minRow = Math.min(minRow, cell.row);
    maxCol = Math.max(maxCol, cell.col);
    maxRow = Math.max(maxRow, cell.row);
  }
  const cells: Record<string, TileCell> = {};
  for (const [id, cell] of placed) cells[id] = { col: cell.col - minCol, row: cell.row - minRow };
  return { cells, columns: maxCol - minCol + 1, rows: maxRow - minRow + 1 };
}
