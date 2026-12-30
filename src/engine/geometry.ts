import { hashString } from './rng.ts';

/**
 * Геометрія контурів карти: розбір SVG-шляхів, межі, центроїд, точка підпису та сусідство регіонів.
 * Усе обчислюється один раз при створенні світу (або зміні контуру) і зберігається в таблиці region_geometry,
 * тож під час роботи інтерфейс не викликає getBBox() і не обходить DOM.
 */

export interface Point {
  x: number;
  y: number;
}

export interface BBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export class PathParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PathParseError';
  }
}

const CURVE_STEPS = 12;
/** Дві фігури вважаються сусідніми, якщо відстань між їхніми контурами не перевищує цього значення (одиниці viewBox). */
export const ADJACENCY_TOLERANCE = 4;

const NUMBER = /[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/y;

class Scanner {
  index = 0;
  readonly text: string;

  constructor(text: string) {
    this.text = text;
  }

  #skip(): void {
    while (this.index < this.text.length) {
      const c = this.text[this.index];
      if (c === ' ' || c === ',' || c === '\n' || c === '\t' || c === '\r') this.index++;
      else break;
    }
  }

  atEnd(): boolean {
    this.#skip();
    return this.index >= this.text.length;
  }

  command(): string | null {
    this.#skip();
    const c = this.text[this.index];
    return c !== undefined && /[A-Za-z]/.test(c) ? c : null;
  }

  number(): number {
    this.#skip();
    NUMBER.lastIndex = this.index;
    const match = NUMBER.exec(this.text);
    if (!match) throw new PathParseError(`Очікувалось число на позиції ${this.index}`);
    this.index = NUMBER.lastIndex;
    return Number.parseFloat(match[0]);
  }

  /** Прапорець дуги: один символ 0 або 1 (може йти без роздільників). */
  flag(): boolean {
    this.#skip();
    const c = this.text[this.index];
    if (c !== '0' && c !== '1') throw new PathParseError(`Очікувався прапорець дуги 0 або 1 на позиції ${this.index}`);
    this.index++;
    return c === '1';
  }
}

function cubic(p0: Point, p1: Point, p2: Point, p3: Point): Point[] {
  const out: Point[] = [];
  for (let step = 1; step <= CURVE_STEPS; step++) {
    const t = step / CURVE_STEPS;
    const u = 1 - t;
    out.push({
      x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
      y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
    });
  }
  return out;
}

function quadratic(p0: Point, p1: Point, p2: Point): Point[] {
  const out: Point[] = [];
  for (let step = 1; step <= CURVE_STEPS; step++) {
    const t = step / CURVE_STEPS;
    const u = 1 - t;
    out.push({ x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x, y: u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y });
  }
  return out;
}

function vectorAngle(ux: number, uy: number, vx: number, vy: number): number {
  const sign = ux * vy - uy * vx < 0 ? -1 : 1;
  const dot = ux * vx + uy * vy;
  const length = Math.hypot(ux, uy) * Math.hypot(vx, vy);
  return sign * Math.acos(Math.max(-1, Math.min(1, dot / length)));
}

/** Дуга SVG (розділ F.6.5 специфікації) у вигляді ламаної; повертає точки після p0, включно з p1. */
function arc(p0: Point, rxIn: number, ryIn: number, rotation: number, large: boolean, sweep: boolean, p1: Point): Point[] {
  if (p0.x === p1.x && p0.y === p1.y) return [];
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  if (rx === 0 || ry === 0) return [p1];
  const phi = (rotation * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);
  const dx = (p0.x - p1.x) / 2;
  const dy = (p0.y - p1.y) / 2;
  const x1p = cosPhi * dx + sinPhi * dy;
  const y1p = -sinPhi * dx + cosPhi * dy;
  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) {
    const scale = Math.sqrt(lambda);
    rx *= scale;
    ry *= scale;
  }
  const numerator = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const denominator = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  const coefficient = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, numerator / denominator));
  const cxp = (coefficient * rx * y1p) / ry;
  const cyp = (-coefficient * ry * x1p) / rx;
  const cx = cosPhi * cxp - sinPhi * cyp + (p0.x + p1.x) / 2;
  const cy = sinPhi * cxp + cosPhi * cyp + (p0.y + p1.y) / 2;
  const theta1 = vectorAngle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let delta = vectorAngle((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && delta > 0) delta -= 2 * Math.PI;
  if (sweep && delta < 0) delta += 2 * Math.PI;
  const steps = Math.max(4, Math.ceil(Math.abs(delta) / (Math.PI / 12)));
  const out: Point[] = [];
  for (let step = 1; step <= steps; step++) {
    const theta = theta1 + (delta * step) / steps;
    out.push({
      x: cosPhi * rx * Math.cos(theta) - sinPhi * ry * Math.sin(theta) + cx,
      y: sinPhi * rx * Math.cos(theta) + cosPhi * ry * Math.sin(theta) + cy,
    });
  }
  const last = out[out.length - 1];
  if (last) {
    last.x = p1.x;
    last.y = p1.y;
  }
  return out;
}

/**
 * Перетворює атрибут `d` SVG-шляху на ламані (кожна підконтурна лінія окремо). Підтримує всі команди
 * M L H V C S Q T A Z у абсолютній та відносній формі, неявні повтори й стиснуті прапорці дуг.
 */
export function flattenPath(d: string): Point[][] {
  const scanner = new Scanner(d);
  const subpaths: Point[][] = [];
  let current: Point[] = [];
  let pos: Point = { x: 0, y: 0 };
  let start: Point = { x: 0, y: 0 };
  let lastCubicControl: Point | null = null;
  let lastQuadControl: Point | null = null;
  let command = '';

  const begin = (point: Point): void => {
    if (current.length > 0) subpaths.push(current);
    current = [point];
    start = point;
  };
  const ensureStarted = (): void => {
    if (current.length === 0) current = [{ ...pos }];
  };
  const line = (point: Point): void => {
    ensureStarted();
    current.push(point);
    pos = point;
  };

  while (!scanner.atEnd()) {
    const next = scanner.command();
    if (next !== null) {
      command = next;
      scanner.index++;
      if (command === 'Z' || command === 'z') {
        if (current.length > 0) {
          subpaths.push(current);
          current = [];
        }
        pos = { ...start };
        lastCubicControl = null;
        lastQuadControl = null;
        continue;
      }
    } else if (command === '') {
      throw new PathParseError('Шлях має починатися з команди');
    }

    const relative = command === command.toLowerCase();
    const ox = relative ? pos.x : 0;
    const oy = relative ? pos.y : 0;
    const upper = command.toUpperCase();

    switch (upper) {
      case 'M': {
        const point = { x: ox + scanner.number(), y: oy + scanner.number() };
        begin(point);
        pos = point;
        command = relative ? 'l' : 'L';
        lastCubicControl = null;
        lastQuadControl = null;
        break;
      }
      case 'L':
        line({ x: ox + scanner.number(), y: oy + scanner.number() });
        lastCubicControl = null;
        lastQuadControl = null;
        break;
      case 'H':
        line({ x: ox + scanner.number(), y: pos.y });
        lastCubicControl = null;
        lastQuadControl = null;
        break;
      case 'V':
        line({ x: pos.x, y: oy + scanner.number() });
        lastCubicControl = null;
        lastQuadControl = null;
        break;
      case 'C': {
        const c1: Point = { x: ox + scanner.number(), y: oy + scanner.number() };
        const c2: Point = { x: ox + scanner.number(), y: oy + scanner.number() };
        const end = { x: ox + scanner.number(), y: oy + scanner.number() };
        ensureStarted();
        current.push(...cubic(pos, c1, c2, end));
        pos = end;
        lastCubicControl = c2;
        lastQuadControl = null;
        break;
      }
      case 'S': {
        const c1: Point = lastCubicControl ? { x: 2 * pos.x - lastCubicControl.x, y: 2 * pos.y - lastCubicControl.y } : { ...pos };
        const c2 = { x: ox + scanner.number(), y: oy + scanner.number() };
        const end = { x: ox + scanner.number(), y: oy + scanner.number() };
        ensureStarted();
        current.push(...cubic(pos, c1, c2, end));
        pos = end;
        lastCubicControl = c2;
        lastQuadControl = null;
        break;
      }
      case 'Q': {
        const c = { x: ox + scanner.number(), y: oy + scanner.number() };
        const end = { x: ox + scanner.number(), y: oy + scanner.number() };
        ensureStarted();
        current.push(...quadratic(pos, c, end));
        pos = end;
        lastQuadControl = c;
        lastCubicControl = null;
        break;
      }
      case 'T': {
        const c: Point = lastQuadControl ? { x: 2 * pos.x - lastQuadControl.x, y: 2 * pos.y - lastQuadControl.y } : { ...pos };
        const end = { x: ox + scanner.number(), y: oy + scanner.number() };
        ensureStarted();
        current.push(...quadratic(pos, c, end));
        pos = end;
        lastQuadControl = c;
        lastCubicControl = null;
        break;
      }
      case 'A': {
        const rx = scanner.number();
        const ry = scanner.number();
        const rotation = scanner.number();
        const large = scanner.flag();
        const sweep = scanner.flag();
        const end = { x: ox + scanner.number(), y: oy + scanner.number() };
        ensureStarted();
        current.push(...arc(pos, rx, ry, rotation, large, sweep, end));
        pos = end;
        lastCubicControl = null;
        lastQuadControl = null;
        break;
      }
      default:
        throw new PathParseError(`Невідома команда шляху: ${command}`);
    }
  }
  if (current.length > 0) subpaths.push(current);
  return subpaths;
}

export function boundingBox(polylines: readonly (readonly Point[])[]): BBox | null {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const line of polylines) {
    for (const point of line) {
      if (point.x < minX) minX = point.x;
      if (point.y < minY) minY = point.y;
      if (point.x > maxX) maxX = point.x;
      if (point.y > maxY) maxY = point.y;
    }
  }
  if (!Number.isFinite(minX)) return null;
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

function signedArea(polygon: readonly Point[]): number {
  let sum = 0;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i] as Point;
    const b = polygon[(i + 1) % polygon.length] as Point;
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}

function polygonCentroid(polygon: readonly Point[], area: number): Point {
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i] as Point;
    const b = polygon[(i + 1) % polygon.length] as Point;
    const cross = a.x * b.y - b.x * a.y;
    cx += (a.x + b.x) * cross;
    cy += (a.y + b.y) * cross;
  }
  return { x: cx / (6 * area), y: cy / (6 * area) };
}

/** Площа й центроїд фігури з урахуванням «дірок» (підконтури протилежного напрямку віднімаються). */
export function areaAndCentroid(polylines: readonly (readonly Point[])[]): { area: number; centroid: Point } | null {
  const usable = polylines.filter((line) => line.length >= 3);
  if (usable.length === 0) return null;
  const areas = usable.map((line) => signedArea(line));
  let reference = 0;
  areas.forEach((value) => {
    if (Math.abs(value) > Math.abs(reference)) reference = value;
  });
  if (reference === 0) return null;
  const orientation = reference > 0 ? 1 : -1;
  let total = 0;
  let cx = 0;
  let cy = 0;
  usable.forEach((line, index) => {
    const area = (areas[index] ?? 0) * orientation;
    if (area === 0) return;
    const centre = polygonCentroid(line, areas[index] ?? 1);
    total += area;
    cx += centre.x * area;
    cy += centre.y * area;
  });
  if (total <= 0) return null;
  return { area: total, centroid: { x: cx / total, y: cy / total } };
}

/** Чи лежить точка всередині фігури (правило парності по всіх підконтурах). */
export function pointInShape(point: Point, polylines: readonly (readonly Point[])[]): boolean {
  let inside = false;
  for (const polygon of polylines) {
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const a = polygon[i] as Point;
      const b = polygon[j] as Point;
      if (a.y > point.y !== b.y > point.y && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
  }
  return inside;
}

export function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSquared));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function distanceToShape(point: Point, polylines: readonly (readonly Point[])[]): number {
  let best = Number.POSITIVE_INFINITY;
  for (const polygon of polylines) {
    for (let i = 0; i < polygon.length; i++) {
      best = Math.min(best, distanceToSegment(point, polygon[i] as Point, polygon[(i + 1) % polygon.length] as Point));
    }
  }
  return best;
}

/**
 * Точка для підпису й маркерів: найвіддаленіша від меж точка всередині фігури (грубий пошук по сітці),
 * на відміну від центроїда, вона гарантовано лежить усередині навіть у увігнутих регіонів.
 */
export function labelPoint(polylines: readonly (readonly Point[])[], box: BBox, fallback: Point): Point {
  const GRID = 24;
  let best: Point | null = null;
  let bestDistance = -1;
  for (let row = 0; row < GRID; row++) {
    for (let col = 0; col < GRID; col++) {
      const candidate = { x: box.x + ((col + 0.5) / GRID) * box.w, y: box.y + ((row + 0.5) / GRID) * box.h };
      if (!pointInShape(candidate, polylines)) continue;
      const distance = distanceToShape(candidate, polylines);
      if (distance > bestDistance) {
        bestDistance = distance;
        best = candidate;
      }
    }
  }
  return best ?? fallback;
}

function nearlyTouching(a: readonly (readonly Point[])[], b: readonly (readonly Point[])[], tolerance: number): boolean {
  for (const line of a) {
    for (const point of line) {
      for (const other of b) {
        for (let i = 0; i < other.length; i++) {
          if (distanceToSegment(point, other[i] as Point, other[(i + 1) % other.length] as Point) <= tolerance) return true;
        }
      }
    }
  }
  return false;
}

export interface RegionGeometry {
  regionId: string;
  bbox: BBox;
  centroid: Point;
  label: Point;
  area: number;
  neighbors: string[];
  /** Хеш рядка шляху: за ним визначається, що збережену геометрію треба перерахувати. */
  pathHash: string;
}

export function pathHash(d: string): string {
  return hashString(d).toString(16).padStart(8, '0');
}

export interface GeometryInput {
  id: string;
  pathD: string;
}

/** Рахує геометрію всіх регіонів. Сусідство симетричне й відсортоване. Регіони з порожнім шляхом пропускаються. */
export function computeRegionGeometry(regions: readonly GeometryInput[], tolerance: number = ADJACENCY_TOLERANCE): RegionGeometry[] {
  interface Shape {
    id: string;
    d: string;
    lines: Point[][];
    box: BBox;
    centre: { area: number; centroid: Point };
  }
  const shapes: Shape[] = [];
  for (const region of regions) {
    if (!region.pathD.trim()) continue;
    const lines = flattenPath(region.pathD);
    const box = boundingBox(lines);
    if (!box) continue;
    const centre = areaAndCentroid(lines) ?? { area: 0, centroid: { x: box.x + box.w / 2, y: box.y + box.h / 2 } };
    shapes.push({ id: region.id, d: region.pathD, lines, box, centre });
  }

  const neighbors = new Map<string, Set<string>>(shapes.map((shape) => [shape.id, new Set<string>()]));
  for (let i = 0; i < shapes.length; i++) {
    for (let j = i + 1; j < shapes.length; j++) {
      const a = shapes[i] as Shape;
      const b = shapes[j] as Shape;
      const apart =
        a.box.x > b.box.x + b.box.w + tolerance ||
        b.box.x > a.box.x + a.box.w + tolerance ||
        a.box.y > b.box.y + b.box.h + tolerance ||
        b.box.y > a.box.y + a.box.h + tolerance;
      if (apart) continue;
      if (nearlyTouching(a.lines, b.lines, tolerance) || nearlyTouching(b.lines, a.lines, tolerance)) {
        neighbors.get(a.id)?.add(b.id);
        neighbors.get(b.id)?.add(a.id);
      }
    }
  }

  return shapes.map((shape) => ({
    regionId: shape.id,
    bbox: shape.box,
    centroid: shape.centre.centroid,
    label: labelPoint(shape.lines, shape.box, shape.centre.centroid),
    area: shape.centre.area,
    neighbors: [...(neighbors.get(shape.id) ?? [])].sort(),
    pathHash: pathHash(shape.d),
  }));
}
