import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { SQLInputValue } from 'node:sqlite';
import { buildSeedStatements, missingSeedImages } from '../src/lib/seed/build-seed.ts';
import type { SeedAsset, SeedWorld } from '../src/lib/seed/seed-types.ts';
import { base64ToBytes, bytesToBase64 } from '../src/lib/base64.ts';
import { chamberSeats } from '../src/engine/seats.ts';
import { ulid, newWorldId } from '../src/lib/ids.ts';
import { NodeDb } from './db-node.ts';

const seed = JSON.parse(readFileSync(new URL('../src/lib/seed/zenlandia.seed.json', import.meta.url), 'utf8')) as SeedWorld;
const NOW = 1_800_000_000_000;

function freshDb(): DatabaseSync {
  return new NodeDb().raw;
}

function convert(param: unknown): SQLInputValue {
  if (param !== null && typeof param === 'object' && '__blob' in param) {
    return base64ToBytes((param as { __blob: string }).__blob);
  }
  return param as SQLInputValue;
}

function seedInto(db: DatabaseSync, assets: SeedAsset[]): void {
  db.exec('BEGIN');
  for (const statement of buildSeedStatements(seed, assets, NOW)) {
    db.prepare(statement.sql).run(...(statement.params ?? []).map(convert));
  }
  db.exec('COMMIT');
}

function scalar(db: DatabaseSync, sql: string): number {
  const row = db.prepare(sql).get() as Record<string, number>;
  return Object.values(row)[0] as number;
}

test('схема застосовується до порожньої бази', () => {
  const db = freshDb();
  assert.equal(scalar(db, 'PRAGMA application_id'), 0x5a454e31);
  assert.equal(scalar(db, 'SELECT COUNT(*) FROM world_state'), 1);
});

test('сід записується без порушення зовнішніх ключів, без зображень', () => {
  const db = freshDb();
  seedInto(db, []);
  assert.equal(scalar(db, 'SELECT COUNT(*) FROM people'), 8);
  assert.equal(scalar(db, 'SELECT COUNT(*) FROM parties'), 7);
  assert.equal(scalar(db, 'SELECT COUNT(*) FROM regions'), 21);
  assert.equal(scalar(db, 'SELECT COUNT(*) FROM region_party_popularity'), 21 * 7);
  assert.equal(scalar(db, 'SELECT COUNT(*) FROM map_shapes'), 7);
  assert.equal(scalar(db, 'SELECT COUNT(*) FROM region_geometry'), 21);
  assert.equal(scalar(db, 'SELECT COUNT(*) FROM party_relations'), 0);
  assert.equal(scalar(db, 'SELECT COUNT(*) FROM events'), 1);
  assert.equal((db.prepare('PRAGMA foreign_key_check').all() as unknown[]).length, 0);
  assert.equal(scalar(db, 'SELECT COUNT(*) FROM people WHERE photo_asset_id IS NOT NULL'), 0);
  assert.equal(missingSeedImages(seed, []).length, 8 + 7);
});

test('популярність у кожному регіоні нормалізована до 100', () => {
  const db = freshDb();
  seedInto(db, []);
  const rows = db
    .prepare('SELECT region_id, ROUND(SUM(popularity), 4) AS total FROM region_party_popularity GROUP BY region_id')
    .all() as { region_id: string; total: number }[];
  assert.equal(rows.length, 21);
  for (const row of rows) assert.equal(row.total, 100, row.region_id);
});

test('місця палати: 314, одна столиця, представлення v_region_seats збігається з рушієм', () => {
  const db = freshDb();
  seedInto(db, []);
  assert.equal(scalar(db, 'SELECT SUM(seats) FROM v_region_seats'), 314);
  assert.equal(chamberSeats(seed.regions, seed.rules.populationPerSeat), 314);
  assert.equal(scalar(db, 'SELECT COUNT(*) FROM regions WHERE is_capital = 1'), 1);
  assert.equal(scalar(db, 'SELECT SUM(population) FROM regions'), seed.regions.reduce((sum, r) => sum + r.population, 0));
});

test('друга столиця відхиляється індексом', () => {
  const db = freshDb();
  seedInto(db, []);
  assert.throws(() => db.exec("UPDATE regions SET is_capital = 1 WHERE is_capital = 0 AND id = (SELECT id FROM regions WHERE is_capital = 0 LIMIT 1)"));
});

test('зображення записуються як BLOB і прив’язуються до людей і партій', () => {
  const db = freshDb();
  const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 255]);
  const first = seed.people[0];
  assert.ok(first);
  const assets: SeedAsset[] = [
    { id: `person:${first.id}`, kind: 'person', mime: 'image/png', bytes, sha256: null, origin: 'seed/images/tymo.png' },
  ];
  seedInto(db, assets);
  const row = db.prepare('SELECT photo_asset_id, large_photo_asset_id FROM people WHERE id = ?').get(first.id) as Record<string, string>;
  assert.equal(row.photo_asset_id, `person:${first.id}`);
  assert.equal(row.large_photo_asset_id, `person:${first.id}`);
  const stored = db.prepare('SELECT bytes FROM assets WHERE id = ?').get(`person:${first.id}`) as { bytes: Uint8Array };
  assert.deepEqual(Array.from(stored.bytes), Array.from(bytes));
  assert.equal(missingSeedImages(seed, assets).length, 8 + 7 - 1);
});

test('кольори, координати й посилання сіда узгоджені', () => {
  const personIds = new Set(seed.people.map((p) => p.id));
  const partyIds = new Set(seed.parties.map((p) => p.id));
  for (const party of seed.parties) {
    assert.match(party.color, /^#[0-9A-Fa-f]{6}$/);
    assert.ok(party.leaderId === null || personIds.has(party.leaderId), party.id);
    assert.ok(Math.abs(party.economic) <= 10 && Math.abs(party.social) <= 10, party.id);
  }
  for (const region of seed.regions) {
    assert.ok(region.pathD.length > 10, region.id);
    assert.ok(region.nativeLeaderId === null || personIds.has(region.nativeLeaderId), region.id);
    assert.deepEqual(new Set(Object.keys(region.popularity)), partyIds, region.id);
  }
});

test('base64 і ULID', () => {
  const data = new Uint8Array(70_000).map((_, i) => i % 251);
  assert.deepEqual(base64ToBytes(bytesToBase64(data)), data);
  const a = ulid(1_800_000_000_000);
  const b = ulid(1_800_000_000_001);
  assert.equal(a.length, 26);
  assert.match(a, /^[0-9A-HJKMNP-TV-Z]{26}$/);
  assert.ok(a.slice(0, 10) < b.slice(0, 10));
  assert.match(newWorldId(), /^w-[0-9a-hjkmnp-tv-z]{26}$/);
});
