import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ulid } from '../src/lib/ids.ts';
import {
  RegistryError,
  ScenarioError,
  applyScenarioInPlace,
  buildScenarioStatements,
  createServices,
  exportScenario,
  isSafeJournalStatement,
  parseScenarioJson,
} from '../src/services/index.ts';
import { NodeDb, seededDb } from './db-node.ts';

async function setup() {
  const db = await seededDb();
  let clock = 1_800_000_200_000;
  const newId = (ms: number) => ulid(ms);
  const services = createServices({ db, now: () => (clock += 1000), newId });
  return { db, services, now: () => clock, newId };
}

test('журнал дозволяє операції над map_shapes та assets', () => {
  assert.equal(isSafeJournalStatement({ sql: 'INSERT INTO map_shapes (id, path_d, role, sort_order) VALUES (?, ?, ?, ?)', params: [] }), true);
  assert.equal(isSafeJournalStatement({ sql: 'DELETE FROM map_shapes WHERE id = ?', params: ['s1'] }), true);
  assert.equal(isSafeJournalStatement({ sql: 'UPDATE map_shapes SET role = ? WHERE id = ?', params: ['decor', 's1'] }), true);
  assert.equal(isSafeJournalStatement({ sql: 'DELETE FROM assets WHERE id = ?', params: ['a1'] }), true);
});

test('партії: створення з прапором, редагування, видалення й повне Undo/Redo', async () => {
  const { db, services } = await setup();
  const initialCount = db.count('parties');
  const flagBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

  const id = await services.registry.createParty({
    name: 'Партія Тесту',
    leaderId: null,
    color: '#123456',
    economic: -2.5,
    social: 3,
    flag: { mime: 'image/png', bytes: flagBytes, origin: 'test.png' },
  });
  assert.equal(db.count('parties'), initialCount + 1);
  assert.equal(db.count('assets'), 1);

  await services.registry.updateParty(id, { name: 'Партія Оновлена', color: '#ABCDEF', active: false });
  const row = db.raw.prepare('SELECT name, color, active FROM parties WHERE id = ?').get(id) as { name: string; color: string; active: number };
  assert.equal(row.name, 'Партія Оновлена');
  assert.equal(row.color, '#ABCDEF');
  assert.equal(row.active, 0);

  await services.journal.undo();
  const reverted = db.raw.prepare('SELECT name, color, active FROM parties WHERE id = ?').get(id) as { name: string; color: string; active: number };
  assert.equal(reverted.name, 'Партія Тесту');
  assert.equal(reverted.active, 1);

  await services.journal.undo();
  assert.equal(db.count('parties'), initialCount);
  assert.equal(db.count('assets'), 0);

  await services.journal.redo();
  assert.equal(db.count('parties'), initialCount + 1);
  assert.equal(db.count('assets'), 1);

  // Видалення існуючої партії нормалізує суму популярності у регіонах та відновлюється через Undo.
  await services.registry.deleteParty('united_republic');
  assert.equal(db.count('parties'), initialCount);
  const badSums = db.raw
    .prepare('SELECT region_id FROM region_party_popularity GROUP BY region_id HAVING ABS(SUM(popularity) - 100) > 0.05 AND SUM(popularity) > 0')
    .all();
  assert.equal(badSums.length, 0);

  await services.journal.undo();
  assert.equal(db.count('parties'), initialCount + 1);
  assert.ok(db.raw.prepare("SELECT id FROM parties WHERE id = 'united_republic'").get());
});

test('політики: створення з фото, очищення посилань при видаленні й Undo', async () => {
  const { db, services } = await setup();
  const initialPeople = db.count('people');

  const id = await services.registry.createPerson({
    name: 'Новий Політик',
    photo: { mime: 'image/png', bytes: new Uint8Array([1, 2, 3, 4]), origin: 'face.png' },
  });
  assert.equal(db.count('people'), initialPeople + 1);
  assert.equal(db.count('assets'), 1);

  await services.registry.updateParty('united_republic', { leaderId: id });
  await services.registry.deletePerson(id);
  const partyAfter = db.raw.prepare("SELECT leader_id FROM parties WHERE id = 'united_republic'").get() as { leader_id: string | null };
  assert.equal(partyAfter.leader_id, null);

  await services.journal.undo();
  const partyRestored = db.raw.prepare("SELECT leader_id FROM parties WHERE id = 'united_republic'").get() as { leader_id: string | null };
  assert.equal(partyRestored.leader_id, id);
});

test('регіони: перенесення столиці без порушення унікальності та Undo/Redo', async () => {
  const { db, services } = await setup();
  const oldCapital = db.raw.prepare('SELECT id FROM regions WHERE is_capital = 1').get() as { id: string };
  assert.ok(oldCapital);

  const newId = await services.registry.createRegion({
    name: 'Новий Край',
    population: 250_000,
    description: 'Тестовий регіон',
    nativeLeaderId: null,
    isCapital: true,
    pathD: 'M 0 0 L 50 0 L 50 50 Z',
    popularity: { united_republic: 2, socialist_party: 1 },
  });
  const caps = db.raw.prepare('SELECT id FROM regions WHERE is_capital = 1').all() as { id: string }[];
  assert.deepEqual(caps.map((c) => c.id), [newId]);

  const popSum = db.raw.prepare('SELECT SUM(popularity) AS s FROM region_party_popularity WHERE region_id = ?').get(newId) as { s: number };
  assert.ok(Math.abs(popSum.s - 100) < 0.01);

  await services.journal.undo();
  const capsAfterUndo = db.raw.prepare('SELECT id FROM regions WHERE is_capital = 1').all() as { id: string }[];
  assert.deepEqual(capsAfterUndo.map((c) => c.id), [oldCapital.id]);

  await services.journal.redo();
  const capsAfterRedo = db.raw.prepare('SELECT id FROM regions WHERE is_capital = 1').all() as { id: string }[];
  assert.deepEqual(capsAfterRedo.map((c) => c.id), [newId]);
});

test('стосунки партій: спрямовані та взаємні, нейтральний видаляє рядок', async () => {
  const { db, services } = await setup();
  await services.registry.setMutualRelation('united_republic', 'socialist_party', 'ally');
  assert.equal(db.count('party_relations'), 2);

  await services.registry.setRelation('united_republic', 'socialist_party', 'competitor');
  const row = db.raw
    .prepare("SELECT relation FROM party_relations WHERE from_party_id = 'united_republic' AND to_party_id = 'socialist_party'")
    .get() as { relation: string };
  assert.equal(row.relation, 'competitor');

  await services.registry.setMutualRelation('united_republic', 'socialist_party', 'neutral');
  assert.equal(db.count('party_relations'), 0);

  await services.journal.undo();
  assert.equal(db.count('party_relations'), 2);
});

test('редактор карти: призначення контуру регіону, створення регіону з контуру, роль та Undo/Redo', async () => {
  const { db, services } = await setup();
  const initialShapes = db.count('map_shapes');
  const shapeId = await services.registry.addShape('M 10 10 L 60 10 L 60 60 Z', 'unassigned');
  assert.equal(db.count('map_shapes'), initialShapes + 1);

  await services.registry.updateShapeRole(shapeId, 'decor');
  assert.equal((db.raw.prepare('SELECT role FROM map_shapes WHERE id = ?').get(shapeId) as { role: string }).role, 'decor');

  await services.journal.undo();
  assert.equal((db.raw.prepare('SELECT role FROM map_shapes WHERE id = ?').get(shapeId) as { role: string }).role, 'unassigned');

  const targetRegion = db.raw.prepare('SELECT id, path_d FROM regions LIMIT 1').get() as { id: string; path_d: string };
  await services.registry.assignShapeToRegion(shapeId, targetRegion.id);
  assert.equal(db.count('map_shapes'), initialShapes);
  const merged = db.raw.prepare('SELECT path_d FROM regions WHERE id = ?').get(targetRegion.id) as { path_d: string };
  assert.ok(merged.path_d.includes('M 10 10 L 60 10 L 60 60 Z'));

  await services.journal.undo();
  assert.equal(db.count('map_shapes'), initialShapes + 1);
  const restored = db.raw.prepare('SELECT path_d FROM regions WHERE id = ?').get(targetRegion.id) as { path_d: string };
  assert.equal(restored.path_d, targetRegion.path_d);

  const newRegId = await services.registry.createRegionFromShape(shapeId, { name: 'Острів Тест', population: 50_000 });
  assert.equal(db.count('map_shapes'), initialShapes);
  assert.ok(db.raw.prepare('SELECT id FROM regions WHERE id = ?').get(newRegId));

  await services.journal.undo();
  assert.equal(db.count('map_shapes'), initialShapes + 1);
  assert.equal(db.raw.prepare('SELECT id FROM regions WHERE id = ?').get(newRegId), undefined);

  await services.registry.updateMapViewBox('0 0 1200 800');
  const vb = db.raw.prepare("SELECT value_json FROM settings WHERE key = 'map.viewBox'").get() as { value_json: string };
  assert.equal(JSON.parse(vb.value_json), '0 0 1200 800');
  await assert.rejects(services.registry.updateMapViewBox('bad'), RegistryError);
});

test('сценарій .zenscenario: експорт із base64, валідація, новий світ і заміна з Undo', async () => {
  const { db, services, now, newId } = await setup();
  // Додаємо зображення, щоб перевірити base64 round-trip.
  const createdPersonId = await services.registry.createPerson({
    name: 'Персона З Фото',
    photo: { mime: 'image/png', bytes: new Uint8Array([10, 20, 30, 40, 50]), origin: 'p.png' },
  });
  await services.registry.setMutualRelation('united_republic', 'socialist_party', 'ally');

  const exported = await exportScenario(db, 'Мій Сценарій', { description: 'Опис тесту', now: now() });
  assert.equal(exported.format, 'zenlandia-scenario');
  assert.equal(exported.assets.length, 1);
  assert.equal(exported.relations.length, 2);

  const roundTripped = parseScenarioJson(JSON.stringify(exported));
  assert.equal(roundTripped.name, 'Мій Сценарій');
  assert.equal(roundTripped.assets[0]?.base64, exported.assets[0]?.base64);

  // Створюємо зовсім новий світ зі сценарію.
  const fresh = new NodeDb();
  await fresh.transaction(buildScenarioStatements(roundTripped, now()));
  assert.equal(fresh.count('parties'), db.count('parties'));
  assert.equal(fresh.count('people'), db.count('people'));
  assert.equal(fresh.count('regions'), db.count('regions'));
  assert.equal(fresh.count('assets'), 1);
  assert.equal(fresh.count('party_relations'), 2);
  assert.ok(fresh.raw.prepare('SELECT id FROM people WHERE id = ?').get(createdPersonId));

  // Перевірка відхилення битого сценарію.
  assert.throws(() => parseScenarioJson('{}'), ScenarioError);
  assert.throws(() => parseScenarioJson('не json'), ScenarioError);

  // Заміна поточного світу з Undo.
  await services.registry.createParty({ name: 'Тимчасова Партія', leaderId: null, color: '#000000', economic: 0, social: 0 });
  const beforeApplyParties = db.count('parties');
  await applyScenarioInPlace(db, services.journal, roundTripped, now(), newId);
  assert.equal(db.count('parties'), roundTripped.parties.length);
  assert.equal(db.count('parties'), beforeApplyParties - 1);

  await services.journal.undo();
  assert.equal(db.count('parties'), beforeApplyParties);
});
