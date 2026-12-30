import { bridge } from './bridge.ts';
import type { DbPort } from '../services/port.ts';

/** DbPort поверх Rust-мосту: саме через нього сервіси працюють із відкритим світом у програмі. */
export const tauriDb: DbPort = {
  select: (sql, params) => bridge.select(sql, params),
  execute: (sql, params) => bridge.execute(sql, params),
  transaction: (statements) => bridge.transaction(statements),
};
