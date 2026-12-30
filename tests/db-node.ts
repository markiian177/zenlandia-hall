import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { SQLInputValue } from 'node:sqlite';
import { base64ToBytes, bytesToBase64 } from '../src/lib/base64.ts';
import { buildSeedStatements } from '../src/lib/seed/build-seed.ts';
import type { SqlParam, Statement } from '../src/lib/db-types.ts';
import type { DbPort, Row } from '../src/services/port.ts';
import { seed } from './helpers.ts';

const migrationsDir = new URL('../src-tauri/migrations/', import.meta.url);

export function migrationFiles(): { version: number; sql: string }[] {
  return readdirSync(migrationsDir)
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .map((name) => ({ version: Number(name.slice(0, 4)), sql: readFileSync(new URL(name, migrationsDir), 'utf8') }));
}

function toInput(param: SqlParam | undefined): SQLInputValue {
  if (param === undefined || param === null) return null;
  if (typeof param === 'object') return base64ToBytes(param.__blob);
  return param;
}

function toRow(raw: Record<string, unknown>): Row {
  const row: Row = {};
  for (const [key, value] of Object.entries(raw)) {
    row[key] = value instanceof Uint8Array ? { __blob: bytesToBase64(value) } : value;
  }
  return row;
}

/** Реалізація DbPort поверх node:sqlite для тестів: та сама схема, ті самі міграції, що й у програмі. */
export class NodeDb implements DbPort {
  readonly raw: DatabaseSync;

  constructor(upToVersion = Number.POSITIVE_INFINITY) {
    this.raw = new DatabaseSync(':memory:');
    this.raw.exec('PRAGMA foreign_keys = ON');
    for (const migration of migrationFiles()) {
      if (migration.version > upToVersion) break;
      this.raw.exec('BEGIN');
      this.raw.exec(migration.sql);
      this.raw.exec(`PRAGMA user_version = ${migration.version}`);
      this.raw.exec('COMMIT');
    }
  }

  async select(sql: string, params: SqlParam[] = []): Promise<Row[]> {
    return this.raw.prepare(sql).all(...params.map(toInput)).map((row) => toRow(row as Record<string, unknown>));
  }

  async execute(sql: string, params: SqlParam[] = []): Promise<number> {
    return Number(this.raw.prepare(sql).run(...params.map(toInput)).changes);
  }

  async transaction(statements: Statement[]): Promise<number> {
    let changed = 0;
    this.raw.exec('BEGIN');
    try {
      for (const statement of statements) {
        changed += Number(this.raw.prepare(statement.sql).run(...(statement.params ?? []).map(toInput)).changes);
      }
      this.raw.exec('COMMIT');
    } catch (error) {
      this.raw.exec('ROLLBACK');
      throw error;
    }
    return changed;
  }

  count(table: string): number {
    return Number((this.raw.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n);
  }
}

/** База з усіма міграціями, засіяна стандартним сценарієм Зенляндії. */
export async function seededDb(): Promise<NodeDb> {
  const db = new NodeDb();
  await db.transaction(buildSeedStatements(seed, [], 1_800_000_000_000));
  return db;
}
