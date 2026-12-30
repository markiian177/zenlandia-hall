import { computeRegionGeometry, flattenPath, pathHash } from '../engine/geometry.ts';
import type { RegionGeometry } from '../engine/geometry.ts';
import type { Statement } from '../lib/db-types.ts';
import { num, text } from './port.ts';
import type { ServiceContext } from './port.ts';

export const GEOMETRY_INSERT =
  'INSERT INTO region_geometry (region_id, bbox_x, bbox_y, bbox_w, bbox_h, centroid_x, centroid_y, label_x, label_y, area, neighbors_json, path_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)';

export function geometryInsert(entry: RegionGeometry): Statement {
  return {
    sql: GEOMETRY_INSERT,
    params: [
      entry.regionId,
      entry.bbox.x,
      entry.bbox.y,
      entry.bbox.w,
      entry.bbox.h,
      entry.centroid.x,
      entry.centroid.y,
      entry.label.x,
      entry.label.y,
      entry.area,
      JSON.stringify(entry.neighbors),
      entry.pathHash,
    ],
  };
}

export interface GeometryStatus {
  /** Регіони, у яких геометрії немає або вона застаріла (контур змінився). */
  stale: string[];
  /** Регіони, чий контур не вдалося розібрати. */
  broken: string[];
  /** Збережена геометрія регіонів, які більше не мають придатного контуру. */
  obsolete: string[];
}

/** Обчислена геометрія регіонів: кеш, що відновлюється з контурів у regions.path_d. */
export class GeometryService {
  readonly #ctx: ServiceContext;

  constructor(ctx: ServiceContext) {
    this.#ctx = ctx;
  }

  async status(): Promise<GeometryStatus> {
    const db = this.#ctx.db;
    const [regions, stored] = await Promise.all([
      db.select('SELECT id, path_d FROM regions WHERE trim(path_d) <> \'\' ORDER BY id'),
      db.select('SELECT region_id, path_hash FROM region_geometry'),
    ]);
    const hashes = new Map(stored.map((row) => [text(row.region_id), text(row.path_hash)]));
    const stale: string[] = [];
    const broken: string[] = [];
    const usable = new Set<string>();
    for (const row of regions) {
      const id = text(row.id);
      const d = text(row.path_d);
      try {
        flattenPath(d);
      } catch {
        broken.push(id);
        continue;
      }
      usable.add(id);
      if (hashes.get(id) !== pathHash(d)) stale.push(id);
    }
    const obsolete = [...hashes.keys()].filter((id) => !usable.has(id)).sort();
    return { stale, broken, obsolete };
  }

  /** Перераховує геометрію, якщо вона відсутня або застаріла. Повертає true, якщо щось перераховано. */
  async ensure(): Promise<boolean> {
    const status = await this.status();
    if (status.stale.length === 0 && status.obsolete.length === 0) return false;
    const rows = await this.#ctx.db.select('SELECT id, path_d FROM regions WHERE trim(path_d) <> \'\' ORDER BY id');
    const usable = rows
      .map((row) => ({ id: text(row.id), pathD: text(row.path_d) }))
      .filter((region) => !status.broken.includes(region.id));
    const computed = computeRegionGeometry(usable);
    await this.#ctx.db.transaction([{ sql: 'DELETE FROM region_geometry' }, ...computed.map(geometryInsert)]);
    return true;
  }

  async load(): Promise<Record<string, RegionGeometry>> {
    const rows = await this.#ctx.db.select('SELECT * FROM region_geometry');
    const out: Record<string, RegionGeometry> = {};
    for (const row of rows) {
      let neighbors: string[] = [];
      try {
        const parsed: unknown = JSON.parse(text(row.neighbors_json));
        if (Array.isArray(parsed)) neighbors = parsed.map((entry) => String(entry));
      } catch {
        neighbors = [];
      }
      const id = text(row.region_id);
      out[id] = {
        regionId: id,
        bbox: { x: num(row.bbox_x), y: num(row.bbox_y), w: num(row.bbox_w), h: num(row.bbox_h) },
        centroid: { x: num(row.centroid_x), y: num(row.centroid_y) },
        label: { x: num(row.label_x), y: num(row.label_y) },
        area: num(row.area),
        neighbors,
        pathHash: text(row.path_hash),
      };
    }
    return out;
  }
}
