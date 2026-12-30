import type { SqlParam, Statement } from '../lib/db-types.ts';

export type Row = Record<string, unknown>;

/**
 * Єдиний інтерфейс доступу до бази світу для сервісів. У програмі його реалізує міст до Rust (db-tauri.ts),
 * у тестах node:sqlite, тож уся логіка збереження, журналу й перевірок тестується без вікна Tauri.
 */
export interface DbPort {
  select(sql: string, params?: SqlParam[]): Promise<Row[]>;
  execute(sql: string, params?: SqlParam[]): Promise<number>;
  /** Усі інструкції виконуються як одна транзакція: або все, або нічого. */
  transaction(statements: Statement[]): Promise<number>;
}

export interface ServiceContext {
  db: DbPort;
  /** Поточний час у мілісекундах; підміняється в тестах. */
  now: () => number;
  /** Генератор ідентифікаторів нових записів (ULID). */
  newId: (nowMs: number) => string;
}

export const text = (value: unknown): string => String(value ?? '');
export const textOrNull = (value: unknown): string | null => (value === null || value === undefined ? null : String(value));
export const num = (value: unknown): number => Number(value ?? 0);
