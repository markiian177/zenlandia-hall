import { largestRemainder } from '../engine/apportion.ts';
import type { Statement } from '../lib/db-types.ts';
import { insertFromRow } from './election-store.ts';
import { GeometryService } from './geometry.ts';
import { Journal } from './journal.ts';
import { num, text } from './port.ts';
import type { DbPort, ServiceContext } from './port.ts';

export type IssueSeverity = 'error' | 'warning' | 'info';

export type IssueCode =
  | 'sqlite_integrity'
  | 'foreign_keys'
  | 'world_state_missing'
  | 'popularity_sum'
  | 'popularity_missing'
  | 'no_capital'
  | 'geometry_stale'
  | 'geometry_broken'
  | 'bad_result_json'
  | 'seats_changed'
  | 'archive_missing_regions'
  | 'archive_missing_parties'
  | 'archive_missing_people'
  | 'orphan_assets';

export interface IntegrityIssue {
  code: IssueCode;
  severity: IssueSeverity;
  message: string;
  count: number;
  /** Кілька прикладів (ідентифікаторів) для діагностики. */
  sample: string[];
  /** Чи можна виправити автоматично методом repair. */
  repairable: boolean;
}

export interface IntegrityReport {
  checkedAt: number;
  /** Істина, якщо немає жодної помилки (попередження й довідки не рахуються). */
  ok: boolean;
  issues: IntegrityIssue[];
}

const SAMPLE_LIMIT = 5;

function issue(code: IssueCode, severity: IssueSeverity, message: string, ids: readonly string[], repairable = false): IntegrityIssue {
  return { code, severity, message, count: ids.length, sample: ids.slice(0, SAMPLE_LIMIT), repairable };
}

async function column(db: DbPort, sql: string, name: string): Promise<string[]> {
  return (await db.select(sql)).map((row) => text(row[name]));
}

/** Перевірка цілісності світу: рівень SQLite, зовнішні ключі та предметні правила Зенляндії. */
export class IntegrityService {
  readonly #ctx: ServiceContext;
  readonly #journal: Journal;

  constructor(ctx: ServiceContext, journal: Journal) {
    this.#ctx = ctx;
    this.#journal = journal;
  }

  async check(): Promise<IntegrityReport> {
    const db = this.#ctx.db;
    const issues: IntegrityIssue[] = [];

    const integrity = await column(db, 'PRAGMA integrity_check', 'integrity_check');
    if (!(integrity.length === 1 && integrity[0] === 'ok')) {
      issues.push(issue('sqlite_integrity', 'error', 'Файл бази даних пошкоджено', integrity));
    }

    const fkRows = await db.select('PRAGMA foreign_key_check');
    if (fkRows.length > 0) {
      issues.push(issue('foreign_keys', 'error', 'Є записи з посиланнями на неіснуючі об’єкти', fkRows.map((row) => `${text(row.table)}#${text(row.rowid)} → ${text(row.parent)}`)));
    }

    const state = await db.select('SELECT id FROM world_state WHERE id = 1');
    if (state.length === 0) issues.push(issue('world_state_missing', 'error', 'У світі немає рядка стану держави', ['world_state']));

    const regionCount = num((await db.select('SELECT COUNT(*) AS n FROM regions'))[0]?.n);

    const badSums = await column(
      db,
      'SELECT region_id FROM region_party_popularity GROUP BY region_id HAVING ABS(SUM(popularity) - 100) > 0.01 AND SUM(popularity) > 0 ORDER BY region_id',
      'region_id',
    );
    if (badSums.length > 0) {
      issues.push(issue('popularity_sum', 'warning', 'Сума популярності партій у регіоні не дорівнює 100 %', badSums, true));
    }
    const noPopularity = await column(
      db,
      'SELECT r.id AS id FROM regions r WHERE NOT EXISTS (SELECT 1 FROM region_party_popularity p WHERE p.region_id = r.id AND p.popularity > 0) ORDER BY r.id',
      'id',
    );
    if (noPopularity.length > 0) {
      issues.push(issue('popularity_missing', 'warning', 'У регіону немає даних про популярність партій: на виборах там ніхто не отримає голосів', noPopularity));
    }

    if (regionCount > 0 && num((await db.select('SELECT COUNT(*) AS n FROM regions WHERE is_capital = 1'))[0]?.n) === 0) {
      issues.push(issue('no_capital', 'warning', 'Жоден регіон не позначено столицею', ['regions']));
    }

    const geometryStatus = await new GeometryService(this.#ctx).status();
    const staleGeometry = [...new Set([...geometryStatus.stale, ...geometryStatus.obsolete])].sort();
    if (staleGeometry.length > 0) {
      issues.push(issue('geometry_stale', 'warning', 'Геометрію регіонів на карті не обчислено або вона застаріла', staleGeometry, true));
    }
    if (geometryStatus.broken.length > 0) {
      issues.push(issue('geometry_broken', 'error', 'Контур регіону на карті не вдалося розібрати', geometryStatus.broken));
    }

    try {
      const bad = await column(db, 'SELECT id FROM elections WHERE NOT json_valid(result_json) ORDER BY held_at', 'id');
      if (bad.length > 0) issues.push(issue('bad_result_json', 'error', 'Результати виборів пошкоджено й не читаються', bad));
    } catch {
      // Вбудований JSON недоступний у цій збірці SQLite: пропускаємо цю перевірку.
    }

    const latest = await db.select("SELECT id, total_seats FROM elections WHERE kind = 'parliament' ORDER BY held_at DESC, id DESC LIMIT 1");
    const latestRow = latest[0];
    if (latestRow && latestRow.total_seats !== null) {
      const current = num((await db.select('SELECT COALESCE(SUM(seats), 0) AS n FROM v_region_seats'))[0]?.n);
      if (current !== num(latestRow.total_seats)) {
        issues.push(
          issue('seats_changed', 'warning', `Склад палати за поточними регіонами (${current}) відрізняється від останніх виборів (${num(latestRow.total_seats)}): регіони чи правило місць змінилися`, [text(latestRow.id)]),
        );
      }
    }

    const missingRegions = await column(
      db,
      'SELECT DISTINCT region_id AS id FROM election_regional WHERE region_id NOT IN (SELECT id FROM regions) ORDER BY region_id',
      'id',
    );
    if (missingRegions.length > 0) issues.push(issue('archive_missing_regions', 'info', 'Архів посилається на регіони, яких уже немає в реєстрі (дані архіву збережено)', missingRegions));

    const missingParties = await column(
      db,
      "SELECT DISTINCT subject_id AS id FROM election_regional WHERE subject_kind = 'party' AND subject_id NOT IN (SELECT id FROM parties) ORDER BY subject_id",
      'id',
    );
    if (missingParties.length > 0) issues.push(issue('archive_missing_parties', 'info', 'Архів посилається на партії, яких уже немає в реєстрі (дані архіву збережено)', missingParties));

    const missingPeople = await column(
      db,
      "SELECT DISTINCT subject_id AS id FROM election_regional WHERE subject_kind = 'person' AND subject_id NOT IN (SELECT id FROM people) ORDER BY subject_id",
      'id',
    );
    if (missingPeople.length > 0) issues.push(issue('archive_missing_people', 'info', 'Архів посилається на політиків, яких уже немає в реєстрі (дані архіву збережено)', missingPeople));

    const orphans = await column(
      db,
      `SELECT a.id AS id FROM assets a
       WHERE a.id NOT IN (SELECT photo_asset_id FROM people WHERE photo_asset_id IS NOT NULL)
         AND a.id NOT IN (SELECT large_photo_asset_id FROM people WHERE large_photo_asset_id IS NOT NULL)
         AND a.id NOT IN (SELECT flag_asset_id FROM parties WHERE flag_asset_id IS NOT NULL)
         AND a.id NOT IN (SELECT image_asset_id FROM events WHERE image_asset_id IS NOT NULL)
         AND a.kind <> 'map'
       ORDER BY a.id`,
      'id',
    );
    if (orphans.length > 0) issues.push(issue('orphan_assets', 'info', 'Є зображення, на які ніхто не посилається', orphans, true));

    return { checkedAt: this.#ctx.now(), ok: !issues.some((entry) => entry.severity === 'error'), issues };
  }

  /** Виправляє проблему автоматично. Усі виправлення проходять через журнал і скасовуються. Повертає кількість змін. */
  async repair(code: IssueCode): Promise<number> {
    if (code === 'popularity_sum') return this.#normalizePopularity();
    if (code === 'orphan_assets') return this.#deleteOrphanAssets();
    if (code === 'geometry_stale') return (await new GeometryService(this.#ctx).ensure()) ? 1 : 0;
    throw new Error(`Проблему «${code}» не можна виправити автоматично`);
  }

  async #normalizePopularity(): Promise<number> {
    const db = this.#ctx.db;
    const regions = await column(
      db,
      'SELECT region_id FROM region_party_popularity GROUP BY region_id HAVING ABS(SUM(popularity) - 100) > 0.01 AND SUM(popularity) > 0 ORDER BY region_id',
      'region_id',
    );
    const forward: Statement[] = [];
    const undo: Statement[] = [];
    for (const regionId of regions) {
      const rows = await db.select('SELECT party_id, popularity FROM region_party_popularity WHERE region_id = ? ORDER BY party_id', [regionId]);
      const hundredths = largestRemainder(rows.map((row) => num(row.popularity)), 10_000);
      rows.forEach((row, index) => {
        const next = (hundredths[index] ?? 0) / 100;
        forward.push({ sql: 'UPDATE region_party_popularity SET popularity = ? WHERE region_id = ? AND party_id = ?', params: [next, regionId, text(row.party_id)] });
        undo.push({ sql: 'UPDATE region_party_popularity SET popularity = ? WHERE region_id = ? AND party_id = ?', params: [num(row.popularity), regionId, text(row.party_id)] });
      });
    }
    if (forward.length === 0) return 0;
    await this.#journal.record({ action: 'integrity.normalize_popularity', summary: `Нормалізація популярності партій: регіонів ${regions.length}`, forward, undo });
    return regions.length;
  }

  async #deleteOrphanAssets(): Promise<number> {
    const report = await this.check();
    const found = report.issues.find((entry) => entry.code === 'orphan_assets');
    if (!found) return 0;
    const ids = (
      await this.#ctx.db.select(
        `SELECT a.id AS id FROM assets a
         WHERE a.id NOT IN (SELECT photo_asset_id FROM people WHERE photo_asset_id IS NOT NULL)
           AND a.id NOT IN (SELECT large_photo_asset_id FROM people WHERE large_photo_asset_id IS NOT NULL)
           AND a.id NOT IN (SELECT flag_asset_id FROM parties WHERE flag_asset_id IS NOT NULL)
           AND a.id NOT IN (SELECT image_asset_id FROM events WHERE image_asset_id IS NOT NULL)
           AND a.kind <> 'map'`,
      )
    ).map((row) => text(row.id));
    const undo: Statement[] = [];
    for (const id of ids) {
      const rows = await this.#ctx.db.select('SELECT * FROM assets WHERE id = ?', [id]);
      for (const row of rows) undo.push(insertFromRow('assets', row));
    }
    await this.#journal.record({
      action: 'integrity.delete_orphan_assets',
      summary: `Видалення невикористаних зображень: ${ids.length}`,
      forward: ids.map((id) => ({ sql: 'DELETE FROM assets WHERE id = ?', params: [id] })),
      undo,
    });
    return ids.length;
  }
}
