/** Значення, які можна передати SQLite через міст Rust. Бінарні дані — як {__blob: base64}. */
export type SqlParam = null | number | string | { __blob: string };

export interface Statement {
  sql: string;
  params?: SqlParam[];
}
