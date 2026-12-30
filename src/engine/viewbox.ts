import type { BBox } from './geometry.ts';

/** Вікно перегляду SVG (viewBox) і чисті операції масштабування та панорамування. */
export type ViewBox = BBox;

export function parseViewBox(text: string): ViewBox {
  const parts = text.trim().split(/[\s,]+/).map(Number);
  const [x, y, w, h] = parts;
  if (parts.length !== 4 || [x, y, w, h].some((value) => value === undefined || !Number.isFinite(value)) || (w as number) <= 0 || (h as number) <= 0) {
    throw new RangeError(`Некоректний viewBox: «${text}»`);
  }
  return { x: x as number, y: y as number, w: w as number, h: h as number };
}

export function formatViewBox(view: ViewBox): string {
  const round = (value: number): number => Math.round(value * 100) / 100;
  return `${round(view.x)} ${round(view.y)} ${round(view.w)} ${round(view.h)}`;
}

export const MAX_ZOOM = 12;

/** Утримує вікно в межах base: не віддаляє далі базового виду й не виходить за його краї. */
export function clampView(view: ViewBox, base: ViewBox, maxZoom: number = MAX_ZOOM): ViewBox {
  const lower = base.w / maxZoom / view.w;
  const upper = Math.min(base.w / view.w, base.h / view.h);
  const scale = Math.min(Math.max(1, lower), upper);
  const w = view.w * scale;
  const h = view.h * scale;
  const x = Math.min(Math.max(view.x, base.x), base.x + base.w - w);
  const y = Math.min(Math.max(view.y, base.y), base.y + base.h - h);
  return { x, y, w, h };
}

/** Масштабує вікно в `factor` разів (>1 наближає), залишаючи точку `focus` на місці. */
export function zoomAt(view: ViewBox, factor: number, focus: { x: number; y: number }, base: ViewBox, maxZoom: number = MAX_ZOOM): ViewBox {
  if (!(factor > 0) || !Number.isFinite(factor)) return view;
  const w = view.w / factor;
  const h = view.h / factor;
  const x = focus.x - ((focus.x - view.x) * w) / view.w;
  const y = focus.y - ((focus.y - view.y) * h) / view.h;
  return clampView({ x, y, w, h }, base, maxZoom);
}

export function panBy(view: ViewBox, dx: number, dy: number, base: ViewBox): ViewBox {
  return clampView({ ...view, x: view.x + dx, y: view.y + dy }, base);
}

/** Вікно, що вміщує прямокутник із відступом і зберігає пропорції базового виду. */
export function fitTo(box: BBox, base: ViewBox, padding = 0.15): ViewBox {
  const aspect = base.w / base.h;
  let w = box.w * (1 + 2 * padding);
  let h = box.h * (1 + 2 * padding);
  if (w / h > aspect) h = w / aspect;
  else w = h * aspect;
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  return clampView({ x: cx - w / 2, y: cy - h / 2, w, h }, base);
}

/** Поточний рівень наближення відносно базового виду. */
export function zoomLevel(view: ViewBox, base: ViewBox): number {
  return base.w / view.w;
}
