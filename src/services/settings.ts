import { text } from './port.ts';
import type { ServiceContext } from './port.ts';

/** Налаштування світу у вигляді JSON (стан Передвиборчого штабу, правила виборів). Не потрапляють у журнал Undo. */
export class SettingsStore {
  readonly #ctx: ServiceContext;

  constructor(ctx: ServiceContext) {
    this.#ctx = ctx;
  }

  async get(key: string): Promise<unknown> {
    const rows = await this.#ctx.db.select('SELECT value_json FROM settings WHERE key = ?', [key]);
    const row = rows[0];
    if (!row) return null;
    try {
      return JSON.parse(text(row.value_json));
    } catch {
      return null;
    }
  }

  async set(key: string, value: unknown): Promise<void> {
    await this.#ctx.db.execute(
      'INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at',
      [key, JSON.stringify(value), this.#ctx.now()],
    );
  }

  async remove(key: string): Promise<void> {
    await this.#ctx.db.execute('DELETE FROM settings WHERE key = ?', [key]);
  }
}
