import type { Statement } from '../lib/db-types.ts';
import type { DbPort, Row } from './port.ts';
import { num, text } from './port.ts';

/** Скільки останніх дій зберігає журнал Undo/Redo. */
export const JOURNAL_LIMIT = 200;

/** Таблиці, змінювати які дозволено інструкціям Undo/Redo з журналу. */
const MUTABLE_TABLES = new Set([
  'elections',
  'election_regional',
  'election_party_status',
  'election_senate_seats',
  'votes',
  'vote_tallies',
  'vote_breakdowns',
  'events',
  'world_state',
  'regions',
  'region_party_popularity',
  'parties',
  'people',
  'party_relations',
  'map_shapes',
  'settings',
  'assets',
]);

/**
 * Перевіряє, що інструкція з журналу є одиничною INSERT/UPDATE/DELETE-інструкцією над відомою таблицею.
 * Журнал живе всередині файлу світу, а файл світу можна отримати від когось іншого, тому Undo не має виконувати
 * довільний SQL.
 */
export function isSafeJournalStatement(statement: unknown): statement is Statement {
  if (typeof statement !== 'object' || statement === null) return false;
  const candidate = statement as { sql?: unknown; params?: unknown };
  if (typeof candidate.sql !== 'string') return false;
  if (candidate.params !== undefined && !Array.isArray(candidate.params)) return false;
  const sql = candidate.sql.trim();
  if (sql.includes(';')) return false;
  const match = /^(INSERT\s+(?:OR\s+(?:REPLACE|IGNORE)\s+)?INTO|UPDATE|DELETE\s+FROM)\s+("?)([a-z_]+)\2/i.exec(sql);
  if (!match) return false;
  return MUTABLE_TABLES.has((match[3] ?? '').toLowerCase());
}

function parseStatements(raw: unknown): Statement[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text(raw));
  } catch {
    throw new Error('Запис журналу пошкоджено: не вдалося прочитати інструкції');
  }
  if (!Array.isArray(parsed) || !parsed.every(isSafeJournalStatement)) {
    throw new Error('Запис журналу відхилено: він містить недозволені інструкції');
  }
  return parsed as Statement[];
}

export interface ActionSpec {
  /** Машинна назва дії, наприклад «election.commit». */
  action: string;
  /** Опис для людини: «Вибори до Палати», «Зміна порога». */
  summary: string;
  /** Інструкції, що виконують дію. */
  forward: Statement[];
  /** Інструкції, що точно її скасовують. */
  undo: Statement[];
}

export interface JournalState {
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string | null;
  redoLabel: string | null;
}

export interface JournalEntry {
  seq: number;
  ts: number;
  action: string;
  summary: string;
  undone: boolean;
}

/** Журнал дій з Undo/Redo. Нова дія стирає стек «повторити», як у звичайних редакторах. */
export class Journal {
  readonly #db: DbPort;
  readonly #now: () => number;

  constructor(db: DbPort, now: () => number) {
    this.#db = db;
    this.#now = now;
  }

  /** Виконує дію й записує її в журнал однією транзакцією. */
  async record(spec: ActionSpec): Promise<void> {
    const statements: Statement[] = [
      ...spec.forward,
      { sql: 'DELETE FROM action_log WHERE undone = 1' },
      {
        sql: 'INSERT INTO action_log (ts, action, summary, undo_json, redo_json, undone) VALUES (?, ?, ?, ?, ?, 0)',
        params: [this.#now(), spec.action, spec.summary, JSON.stringify(spec.undo), JSON.stringify(spec.forward)],
      },
      {
        sql: 'DELETE FROM action_log WHERE seq <= (SELECT MAX(seq) FROM action_log) - ?',
        params: [JOURNAL_LIMIT],
      },
    ];
    await this.#db.transaction(statements);
  }

  async state(): Promise<JournalState> {
    const [last, first] = await Promise.all([
      this.#db.select('SELECT summary FROM action_log WHERE undone = 0 ORDER BY seq DESC LIMIT 1'),
      this.#db.select('SELECT summary FROM action_log WHERE undone = 1 ORDER BY seq ASC LIMIT 1'),
    ]);
    return {
      canUndo: last.length > 0,
      canRedo: first.length > 0,
      undoLabel: last[0] ? text(last[0].summary) : null,
      redoLabel: first[0] ? text(first[0].summary) : null,
    };
  }

  /** Скасовує останню дію. Повертає її опис або null, якщо скасовувати нічого. */
  async undo(): Promise<string | null> {
    const rows = await this.#db.select('SELECT seq, summary, undo_json FROM action_log WHERE undone = 0 ORDER BY seq DESC LIMIT 1');
    const row = rows[0];
    if (!row) return null;
    const statements = parseStatements(row.undo_json);
    await this.#db.transaction([...statements, { sql: 'UPDATE action_log SET undone = 1 WHERE seq = ?', params: [num(row.seq)] }]);
    return text(row.summary);
  }

  /** Повторює останню скасовану дію. */
  async redo(): Promise<string | null> {
    const rows = await this.#db.select('SELECT seq, summary, redo_json FROM action_log WHERE undone = 1 ORDER BY seq ASC LIMIT 1');
    const row = rows[0];
    if (!row) return null;
    const statements = parseStatements(row.redo_json);
    await this.#db.transaction([...statements, { sql: 'UPDATE action_log SET undone = 0 WHERE seq = ?', params: [num(row.seq)] }]);
    return text(row.summary);
  }

  async history(limit = 50): Promise<JournalEntry[]> {
    const rows: Row[] = await this.#db.select('SELECT seq, ts, action, summary, undone FROM action_log ORDER BY seq DESC LIMIT ?', [limit]);
    return rows.map((row) => ({
      seq: num(row.seq),
      ts: num(row.ts),
      action: text(row.action),
      summary: text(row.summary),
      undone: num(row.undone) === 1,
    }));
  }
}
