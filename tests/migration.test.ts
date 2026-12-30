import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NodeDb, migrationFiles } from './db-node.ts';

test('міграції впорядковані без пропусків', () => {
  const versions = migrationFiles().map((migration) => migration.version);
  assert.deepEqual(versions, versions.map((_, index) => index + 1));
});

test('оновлення зі схеми v1 до v2 зберігає дані й додає нові стовпці з типовими значеннями', () => {
  const db = new NodeDb(1);
  db.raw
    .prepare("INSERT INTO elections (id, kind, seed, held_at, created_at) VALUES ('old', 'parliament', 7, 1, 1)")
    .run();
  const [, second] = migrationFiles();
  assert.ok(second);
  db.raw.exec('BEGIN');
  db.raw.exec(second.sql);
  db.raw.exec('COMMIT');
  const row = db.raw.prepare("SELECT result_json, engine_version, seed FROM elections WHERE id = 'old'").get() as {
    result_json: string;
    engine_version: number;
    seed: number;
  };
  assert.deepEqual({ ...row }, { result_json: '{}', engine_version: 1, seed: 7 });
  const index = db.raw.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'action_log_undone'").get();
  assert.ok(index);
});
