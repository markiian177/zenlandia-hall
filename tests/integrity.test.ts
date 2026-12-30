import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runParliamentElection } from '../src/engine/index.ts';
import { ulid } from '../src/lib/ids.ts';
import { createServices, registrySnapshot } from '../src/services/index.ts';
import { NodeDb, seededDb } from './db-node.ts';
import { seed, world } from './helpers.ts';

const w = world();

async function setup() {
  const db = await seededDb();
  let clock = 1_800_000_200_000;
  const services = createServices({ db, now: () => (clock += 1000), newId: (nowMs) => ulid(nowMs) });
  return { db, services };
}

const codes = (report: { issues: { code: string }[] }): string[] => report.issues.map((entry) => entry.code).sort();

test('свіжий світ Зенляндії не має жодних зауважень', async () => {
  const { services } = await setup();
  const report = await services.integrity.check();
  assert.equal(report.ok, true);
  assert.deepEqual(report.issues, []);
});

test('порожній світ без регіонів теж проходить перевірку, а пошкоджений JSON результату — помилка', async () => {
  const empty = new NodeDb();
  const services = createServices({ db: empty, now: () => 1, newId: (n) => ulid(n) });
  assert.equal((await services.integrity.check()).ok, true);

  const { db, services: seeded } = await setup();
  const result = runParliamentElection({ seed: 1, regions: w.regions, parties: w.parties, rules: { threshold: 5, populationPerSeat: 50_000, system: 'dhondt' } });
  const id = await seeded.elections.commitParliament(result, registrySnapshot(w.parties, w.people, w.regions, 'Президент'));
  db.raw.prepare('UPDATE elections SET result_json = ? WHERE id = ?').run('{не json', id);
  const report = await seeded.integrity.check();
  assert.equal(report.ok, false);
  assert.deepEqual(report.issues.find((entry) => entry.code === 'bad_result_json')?.sample, [id]);
});

test('сума популярності не 100: попередження, виправлення, скасування', async () => {
  const { db, services } = await setup();
  db.raw.prepare("UPDATE region_party_popularity SET popularity = popularity * 1.2 WHERE region_id = 'north_bug'").run();
  const report = await services.integrity.check();
  const found = report.issues.find((entry) => entry.code === 'popularity_sum');
  assert.ok(found);
  assert.equal(found.severity, 'warning');
  assert.equal(found.repairable, true);
  assert.deepEqual(found.sample, ['north_bug']);
  assert.equal(report.ok, true);

  assert.equal(await services.integrity.repair('popularity_sum'), 1);
  const total = db.raw.prepare("SELECT ROUND(SUM(popularity), 4) AS s FROM region_party_popularity WHERE region_id = 'north_bug'").get() as { s: number };
  assert.equal(total.s, 100);
  const royal = db.raw.prepare("SELECT popularity FROM region_party_popularity WHERE region_id = 'north_bug' AND party_id = 'royal_party'").get() as { popularity: number };
  assert.equal(royal.popularity, 63.64);
  assert.deepEqual(codes(await services.integrity.check()), []);

  await services.journal.undo();
  assert.deepEqual(codes(await services.integrity.check()), ['popularity_sum']);
  assert.equal(await services.integrity.repair('popularity_sum'), 1);
  assert.equal(await services.integrity.repair('popularity_sum'), 0);
});

test('регіон без популярності, без столиці й зі зміненим складом палати', async () => {
  const { db, services } = await setup();
  const result = runParliamentElection({ seed: 2, regions: w.regions, parties: w.parties, rules: { threshold: 5, populationPerSeat: seed.rules.populationPerSeat, system: 'dhondt' } });
  await services.elections.commitParliament(result, registrySnapshot(w.parties, w.people, w.regions, 'Президент'));
  assert.deepEqual(codes(await services.integrity.check()), []);

  db.raw.prepare("DELETE FROM region_party_popularity WHERE region_id = 'north_bug'").run();
  db.raw.prepare('UPDATE regions SET is_capital = 0').run();
  await services.state.updateRules({ populationPerSeat: 100_000 });
  const report = await services.integrity.check();
  assert.deepEqual(codes(report), ['no_capital', 'popularity_missing', 'seats_changed']);
  assert.equal(report.ok, true);
  assert.deepEqual(report.issues.find((entry) => entry.code === 'popularity_missing')?.sample, ['north_bug']);
  assert.match(report.issues.find((entry) => entry.code === 'seats_changed')?.message ?? '', /314/);
});

test('архів переживає видалення регіону, партії й політика, а перевірка про це повідомляє', async () => {
  const { db, services } = await setup();
  const result = runParliamentElection({ seed: 3, regions: w.regions, parties: w.parties, rules: { threshold: 5, populationPerSeat: 50_000, system: 'dhondt' } });
  const id = await services.elections.commitParliament(result, registrySnapshot(w.parties, w.people, w.regions, 'Президент'));
  db.raw.prepare("DELETE FROM regions WHERE id = 'north_bug'").run();
  db.raw.prepare("DELETE FROM parties WHERE id = 'socialist_party'").run();
  const report = await services.integrity.check();
  const byCode = new Map(report.issues.map((entry) => [entry.code, entry]));
  assert.deepEqual(byCode.get('archive_missing_regions')?.sample, ['north_bug']);
  assert.deepEqual(byCode.get('archive_missing_parties')?.sample, ['socialist_party']);
  assert.equal(byCode.get('archive_missing_regions')?.severity, 'info');
  assert.equal(report.ok, true);
  const stored = await services.elections.load(id);
  assert.equal(stored?.snapshot.regions.north_bug?.name, 'Північний Баг');
  assert.equal(stored?.snapshot.parties.socialist_party?.name, 'Соціалістична Партія');
});

test('невикористані зображення знаходяться, видаляються й повертаються після скасування', async () => {
  const { db, services } = await setup();
  const bytes = new Uint8Array([1, 2, 3, 4, 255, 0]);
  db.raw.prepare("INSERT INTO assets (id, kind, mime, bytes, created_at) VALUES ('person:x', 'person', 'image/png', ?, 1)").run(bytes);
  db.raw.prepare("INSERT INTO assets (id, kind, mime, bytes, created_at) VALUES ('flag:used', 'flag', 'image/png', ?, 1)").run(bytes);
  db.raw.prepare("UPDATE parties SET flag_asset_id = 'flag:used' WHERE id = 'royal_party'").run();
  const report = await services.integrity.check();
  assert.deepEqual(report.issues.find((entry) => entry.code === 'orphan_assets')?.sample, ['person:x']);

  assert.equal(await services.integrity.repair('orphan_assets'), 1);
  assert.equal(db.count('assets'), 1);
  await services.journal.undo();
  assert.equal(db.count('assets'), 2);
  const back = db.raw.prepare("SELECT bytes FROM assets WHERE id = 'person:x'").get() as { bytes: Uint8Array };
  assert.deepEqual(Array.from(back.bytes), Array.from(bytes));
  await assert.rejects(services.integrity.repair('sqlite_integrity'), /не можна виправити/);
});

test('геометрія: кеш відновлюється, застарілий контур виявляється й виправляється, зламаний контур це помилка', async () => {
  const { db, services } = await setup();
  assert.equal(await services.geometry.ensure(), false);
  const loaded = await services.geometry.load();
  assert.equal(Object.keys(loaded).length, 21);
  assert.ok((loaded.capital?.neighbors.length ?? 0) >= 5);
  assert.deepEqual(loaded.mini_island?.neighbors, []);

  db.raw.prepare("DELETE FROM region_geometry WHERE region_id = 'bank'").run();
  db.raw.prepare("UPDATE regions SET path_d = 'M0 0 H10 V10 H0 Z' WHERE id = 'mini_island'").run();
  const report = await services.integrity.check();
  const stale = report.issues.find((entry) => entry.code === 'geometry_stale');
  assert.deepEqual(stale?.sample.sort(), ['bank', 'mini_island']);
  assert.equal(stale?.repairable, true);
  assert.equal(await services.integrity.repair('geometry_stale'), 1);
  assert.deepEqual(codes(await services.integrity.check()), []);
  assert.deepEqual((await services.geometry.load()).mini_island?.bbox, { x: 0, y: 0, w: 10, h: 10 });

  db.raw.prepare("UPDATE regions SET path_d = 'M0 0 X5' WHERE id = 'bank'").run();
  const broken = await services.integrity.check();
  assert.equal(broken.ok, false);
  assert.deepEqual(broken.issues.find((entry) => entry.code === 'geometry_broken')?.sample, ['bank']);
  assert.equal(await services.geometry.ensure(), true);
  assert.equal(Object.keys(await services.geometry.load()).includes('bank'), false);
});
