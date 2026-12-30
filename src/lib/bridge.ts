import { invoke, isTauri as coreIsTauri } from '@tauri-apps/api/core';
import type { SqlParam, Statement } from './db-types.ts';

/** Чи запущено застосунок усередині Tauri (а не у звичайному браузері). */
export function isTauri(): boolean {
  return (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) || coreIsTauri();
}

export interface WorldInfo {
  id: string;
  name: string;
  path: string;
  sizeBytes: number;
  createdAtMs: number;
  updatedAtMs: number;
  schemaVersion: number;
  error: string | null;
}

export interface BackupInfo {
  file: string;
  path: string;
  sizeBytes: number;
  createdAtMs: number;
}

export interface AppPaths {
  dataDir: string;
  worldsDir: string;
  backupsDir: string;
}

export type AppSettings = Record<string, unknown>;

/** Текст помилки для користувача: Rust повертає помилки простими рядками. */
export function errorText(error: unknown): string {
  if (typeof error === 'string') return error;
  if (error instanceof Error) return error.message;
  return 'Невідома помилка';
}

/** Єдина точка входу до Rust-команд. Жодного іншого доступу до сховища в інтерфейсі немає. */
export const bridge = {
  appPaths: () => invoke<AppPaths>('app_paths'),
  listWorlds: () => invoke<WorldInfo[]>('list_worlds'),
  createWorld: (id: string, name: string) => invoke<WorldInfo>('create_world', { id, name }),
  openWorld: (id: string) => invoke<WorldInfo>('open_world', { id }),
  closeWorld: () => invoke<void>('close_world'),
  activeWorld: () => invoke<WorldInfo | null>('active_world'),
  cloneWorld: (id: string, newId: string, newName: string, options?: { clean?: boolean; countryName?: string }) =>
    invoke<WorldInfo>('clone_world', {
      id,
      newId,
      newName,
      clean: options?.clean ?? false,
      countryName: options?.countryName ?? null,
    }),
  renameWorld: (id: string, name: string) => invoke<WorldInfo>('rename_world', { id, name }),
  deleteWorld: (id: string) => invoke<void>('delete_world', { id }),
  backupActive: (label: string) => invoke<BackupInfo>('backup_active', { label }),
  listBackups: (worldId: string) => invoke<BackupInfo[]>('list_backups', { worldId }),
  restoreBackup: (worldId: string, file: string) => invoke<WorldInfo>('restore_backup', { worldId, file }),
  select: (sql: string, params: SqlParam[] = []) => invoke<Record<string, unknown>[]>('db_select', { sql, params }),
  execute: (sql: string, params: SqlParam[] = []) => invoke<number>('db_execute', { sql, params }),
  transaction: (statements: Statement[]) => invoke<number>('db_tx', { statements }),
  getAppSettings: () => invoke<AppSettings>('get_app_settings'),
  setAppSettings: (settings: AppSettings) => invoke<void>('set_app_settings', { settings }),
  saveTextFile: (path: string, contents: string) => invoke<void>('save_text_file', { path, contents }),
};
