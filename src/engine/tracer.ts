import { distanceToSegment, flattenPath } from './geometry.ts';
import type { BBox, Point } from './geometry.ts';
import type { ViewBox } from './viewbox.ts';

/**
 * Чиста математика для інтерактивного SVG-трейсера (без DOM, Svelte і Tauri).
 * Усі вихідні контури гарантовано валідні для `flattenPath` та `computeRegionGeometry`.
 */

/** O(n) перевірка без ReDoS: дозволяє лише M/L/Z, числа й роздільники (жодного backtracking). */
const NON_SIMPLE_MLZ_CHAR = /[^MLZmlz0-9+\-.eE\s,]/;
const TOKEN = /([MLZmlz])|([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)/g;

function roundCoord(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function dedupeClosing(points: Point[]): Point[] {
  if (points.length < 2) return points;
  const first = points[0] as Point;
  const last = points[points.length - 1] as Point;
  if (Math.hypot(first.x - last.x, first.y - last.y) < 1e-4) {
    return points.slice(0, -1);
  }
  return points;
}

/**
 * Розбирає SVG-шлях `d` у масив полігонів (список вершин без дубльованої замикаючої точки).
 * Для простих `M/L/Z` розбирає напряму, для складних кривих/дуг використовує `flattenPath`.
 */
export function parsePathToPolygons(pathD: string): Point[][] {
  const trimmed = pathD.trim();
  if (!trimmed) return [];

  if (!NON_SIMPLE_MLZ_CHAR.test(trimmed)) {
    const out: Point[][] = [];
    let current: Point[] = [];
    let pos: Point = { x: 0, y: 0 };
    let start: Point = { x: 0, y: 0 };
    let cmd = '';

    TOKEN.lastIndex = 0;
    const readNum = (): number | null => {
      const m = TOKEN.exec(trimmed);
      if (!m || m[2] === undefined) return null;
      return Number.parseFloat(m[2]);
    };

    while (true) {
      const match = TOKEN.exec(trimmed);
      if (!match) break;
      if (match[1]) {
        cmd = match[1];
        if (cmd === 'Z' || cmd === 'z') {
          if (current.length > 0) {
            out.push(dedupeClosing(current));
            current = [];
          }
          pos = { ...start };
          cmd = '';
          continue;
        }
        const xVal = readNum();
        const yVal = readNum();
        if (xVal === null || yVal === null) break;
        const rel = cmd === 'm' || cmd === 'l';
        const pt: Point = { x: (rel ? pos.x : 0) + xVal, y: (rel ? pos.y : 0) + yVal };
        if (cmd === 'M' || cmd === 'm') {
          if (current.length > 0) out.push(dedupeClosing(current));
          current = [pt];
          start = { ...pt };
          cmd = cmd === 'm' ? 'l' : 'L';
        } else {
          if (current.length === 0) current = [{ ...pos }];
          current.push(pt);
        }
        pos = pt;
      } else if (match[2] !== undefined && (cmd === 'L' || cmd === 'l')) {
        const xVal = Number.parseFloat(match[2]);
        const yVal = readNum();
        if (yVal === null) break;
        const rel = cmd === 'l';
        const pt: Point = { x: (rel ? pos.x : 0) + xVal, y: (rel ? pos.y : 0) + yVal };
        if (current.length === 0) current = [{ ...pos }];
        current.push(pt);
        pos = pt;
      }
    }
    if (current.length > 0) out.push(dedupeClosing(current));
    return out.filter((poly) => poly.length >= 2);
  }

  return flattenPath(trimmed)
    .map((poly) => dedupeClosing(poly))
    .filter((poly) => poly.length >= 2);
}

/** Серіалізує один полігон у компактний SVG `M x y L ... Z`. */
export function serializePolygon(points: readonly Point[], decimals = 1): string {
  if (points.length < 3) return '';
  const parts = points.map((pt, idx) => {
    const x = roundCoord(pt.x, decimals);
    const y = roundCoord(pt.y, decimals);
    return `${idx === 0 ? 'M' : 'L'} ${x} ${y}`;
  });
  return `${parts.join(' ')} Z`;
}

/** Серіалізує кілька полігонів (наприклад, материк + острови) в один `path_d`. */
export function serializePolygons(polygons: readonly (readonly Point[])[], decimals = 1): string {
  return polygons
    .map((poly) => serializePolygon(poly, decimals))
    .filter(Boolean)
    .join(' ');
}

function rdpRecursive(points: readonly Point[], start: number, end: number, tolerance: number, keep: Uint8Array): void {
  if (end <= start + 1) return;
  const a = points[start] as Point;
  const b = points[end] as Point;
  let maxDist = -1;
  let maxIdx = -1;
  for (let i = start + 1; i < end; i++) {
    const d = distanceToSegment(points[i] as Point, a, b);
    if (d > maxDist) {
      maxDist = d;
      maxIdx = i;
    }
  }
  if (maxDist > tolerance && maxIdx !== -1) {
    keep[maxIdx] = 1;
    rdpRecursive(points, start, maxIdx, tolerance, keep);
    rdpRecursive(points, maxIdx, end, tolerance, keep);
  }
}

/**
 * Спрощує ламану або замкнений контур за алгоритмом Ramer–Douglas–Peucker.
 * Для замкнених полігонів розрізає контур у найвіддаленішій від початку точці, щоб не втратити форму петлі.
 */
export function simplifyPoints(points: readonly Point[], tolerance: number, closed = true): Point[] {
  if (points.length <= 3 || !(tolerance > 0)) return points.map((pt) => ({ x: pt.x, y: pt.y }));

  if (closed) {
    const first = points[0] as Point;
    let splitIdx = 1;
    let maxDist = -1;
    for (let i = 1; i < points.length; i++) {
      const p = points[i] as Point;
      const d = Math.hypot(p.x - first.x, p.y - first.y);
      if (d > maxDist) {
        maxDist = d;
        splitIdx = i;
      }
    }
    const chainA = points.slice(0, splitIdx + 1);
    const chainB = [...points.slice(splitIdx), first];
    const simpA = simplifyPoints(chainA, tolerance, false);
    const simpB = simplifyPoints(chainB, tolerance, false);
    const merged = [...simpA.slice(0, -1), ...simpB.slice(0, -1)];
    if (merged.length >= 3) return merged;
    return [points[0] as Point, points[Math.floor(points.length / 3)] as Point, points[Math.floor((2 * points.length) / 3)] as Point];
  }

  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  rdpRecursive(points, 0, points.length - 1, tolerance, keep);
  const out: Point[] = [];
  for (let i = 0; i < points.length; i++) {
    if (keep[i] === 1) out.push({ ...(points[i] as Point) });
  }
  return out;
}

export interface SnapGeometry {
  id: string;
  polygons: readonly (readonly Point[])[];
}

export interface SnapHit {
  point: Point;
  kind: 'vertex' | 'edge';
  sourceId: string;
  distance: number;
}

function closestPointOnSegment(p: Point, a: Point, b: Point): Point {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return { x: a.x, y: a.y };
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  return { x: a.x + t * dx, y: a.y + t * dy };
}

/**
 * Шукає найближчу точку прилипання (спершу до вершин, за відсутності — до ребер)
 * у радіусі `radius` (у координатах viewBox).
 */
export function findSnapTarget(
  cursor: Point,
  targets: readonly SnapGeometry[],
  radius: number,
  options: { excludeId?: string; includeEdges?: boolean } = {},
): SnapHit | null {
  if (!(radius > 0)) return null;
  let bestVertex: SnapHit | null = null;
  let bestEdge: SnapHit | null = null;
  const includeEdges = options.includeEdges !== false;

  for (const target of targets) {
    if (options.excludeId && target.id === options.excludeId) continue;
    for (const poly of target.polygons) {
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i] as Point;
        const dv = Math.hypot(cursor.x - a.x, cursor.y - a.y);
        if (dv <= radius && (!bestVertex || dv < bestVertex.distance)) {
          bestVertex = { point: { x: a.x, y: a.y }, kind: 'vertex', sourceId: target.id, distance: dv };
        }
        if (includeEdges && poly.length >= 2) {
          const b = poly[(i + 1) % poly.length] as Point;
          const proj = closestPointOnSegment(cursor, a, b);
          const de = Math.hypot(cursor.x - proj.x, cursor.y - proj.y);
          if (de <= radius && (!bestEdge || de < bestEdge.distance)) {
            bestEdge = { point: proj, kind: 'edge', sourceId: target.id, distance: de };
          }
        }
      }
    }
  }

  return bestVertex ?? bestEdge;
}

export function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

export function isClosedNear(cursor: Point, start: Point, radius: number): boolean {
  return Math.hypot(cursor.x - start.x, cursor.y - start.y) <= radius;
}

export function fitViewBoxToImage(width: number, height: number): ViewBox {
  const w = Number.isFinite(width) && width > 0 ? Math.round(width) : 1000;
  const h = Number.isFinite(height) && height > 0 ? Math.round(height) : 600;
  return { x: 0, y: 0, w, h };
}

export function boundsOfPolygons(polygons: readonly (readonly Point[])[]): BBox | null {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const poly of polygons) {
    for (const pt of poly) {
      if (pt.x < minX) minX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y > maxY) maxY = pt.y;
    }
  }
  if (!Number.isFinite(minX)) return null;
  return { x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) };
}

export function fitViewBoxToPolygons(polygons: readonly (readonly Point[])[], padding = 24): ViewBox | null {
  const box = boundsOfPolygons(polygons);
  if (!box) return null;
  return {
    x: Math.round(box.x - padding),
    y: Math.round(box.y - padding),
    w: Math.round(box.w + padding * 2),
    h: Math.round(box.h + padding * 2),
  };
}

/** Перевіряє, що SVG-контур придатний для `flattenPath` та геометрії рушія. */
export function isValidPolygonPath(pathD: string): boolean {
  const trimmed = pathD.trim();
  if (!trimmed) return false;
  try {
    const polys = flattenPath(trimmed);
    return polys.some((poly) => poly.length >= 3);
  } catch {
    return false;
  }
}
