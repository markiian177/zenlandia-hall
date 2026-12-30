import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COHESION_LABEL, MAX_DISTANCE, cohesionLevel, coalitionCohesion, evaluateCoalition, findCoalitions } from '../src/engine/index.ts';
import type { CoalitionParty, RelationLookup } from '../src/engine/index.ts';
import { world } from './helpers.ts';

const none: RelationLookup = () => 'neutral';
const P = (id: string, seats: number, economic = 0, social = 0): CoalitionParty => ({ id, seats, economic, social });

test('рівні злагодженості за межами оригіналу', () => {
  assert.equal(cohesionLevel(-1), 'incompatible');
  assert.equal(cohesionLevel(0), 'low');
  assert.equal(cohesionLevel(29.9), 'low');
  assert.equal(cohesionLevel(30), 'medium');
  assert.equal(cohesionLevel(60), 'high');
  assert.equal(cohesionLevel(85), 'excellent');
  assert.equal(Object.keys(COHESION_LABEL).length, 5);
});

test('злагодженість: одна партія ідеальна, ідентичні партії 100, відстань знижує, союзники додають, конкуренти руйнують', () => {
  assert.deepEqual(coalitionCohesion([P('a', 10)], none), { level: 'excellent', score: 100 });
  assert.deepEqual(coalitionCohesion([P('a', 10), P('b', 10)], none), { level: 'excellent', score: 100 });
  const far = coalitionCohesion([P('a', 10, -10, -10), P('b', 10, 10, 10)], none);
  assert.equal(far.score, 0);
  assert.ok(Math.hypot(20, 20) / MAX_DISTANCE >= 1);
  const mid = coalitionCohesion([P('a', 10, 0, 0), P('b', 10, 10, 0)], none);
  assert.ok(Math.abs(mid.score - (100 - (10 / MAX_DISTANCE) * 100)) < 1e-9);
  assert.equal(far.level, 'low');
  const ally: RelationLookup = () => 'ally';
  assert.equal(coalitionCohesion([P('a', 10), P('b', 10)], ally).score, 105);
  assert.equal(coalitionCohesion([P('a', 10), P('b', 10), P('c', 10)], ally).score, 115);
  const rival: RelationLookup = (from, to) => (from === 'a' && to === 'b' ? 'competitor' : 'neutral');
  assert.deepEqual(coalitionCohesion([P('a', 10), P('b', 10)], rival), { level: 'incompatible', score: -1 });
});

test('пошук знаходить лише мінімальні виграшні коаліції, відсортовані за злагодженістю', () => {
  const parties = [P('a', 50, 0, 0), P('b', 30, 1, 1), P('c', 20, 8, 8), P('d', 10, -8, -8)];
  const found = findCoalitions(parties, 51, none);
  const sets = found.map((coalition) => [...coalition.partyIds].sort().join('+'));
  assert.deepEqual(new Set(sets), new Set(['a+b', 'a+c', 'a+d', 'b+c+d']));
  for (const coalition of found) {
    assert.ok(coalition.seats >= 51);
    for (const id of coalition.partyIds) {
      const without = coalition.seats - (parties.find((party) => party.id === id)?.seats ?? 0);
      assert.ok(without < 51, `${coalition.partyIds.join('+')} мінімальна`);
    }
  }
  assert.deepEqual([...(found[0]?.partyIds ?? [])].sort(), ['a', 'b']);
  for (let i = 1; i < found.length; i++) assert.ok((found[i - 1]?.cohesion.score ?? 0) >= (found[i]?.cohesion.score ?? 0) || (found[i - 1]?.cohesion.level !== found[i]?.cohesion.level));
  assert.deepEqual(findCoalitions([P('a', 60)], 51, none).map((c) => c.partyIds), [['a']]);
  assert.deepEqual(findCoalitions(parties, 500, none), []);
  assert.deepEqual(findCoalitions(parties, 0, none), []);
  assert.deepEqual(findCoalitions([P('z', 0), P('a', 60)], 51, none).map((c) => c.partyIds), [['a']]);
});

test('несумісні коаліції потрапляють у кінець списку', () => {
  const parties = [P('a', 40), P('b', 30), P('c', 30)];
  const rival: RelationLookup = (from, to) => (from === 'a' && to === 'b') || (from === 'b' && to === 'a') ? 'competitor' : 'neutral';
  const found = findCoalitions(parties, 51, rival);
  assert.equal(found[found.length - 1]?.cohesion.level, 'incompatible');
  assert.ok(found.slice(0, -1).every((coalition) => coalition.cohesion.level !== 'incompatible'));
});

test('пошук не вибухає на великій кількості партій і поважає ліміт', () => {
  const many = Array.from({ length: 24 }, (_, index) => P(`p${index}`, 10 + (index % 5), (index % 7) - 3, (index % 5) - 2));
  const started = performance.now();
  const found = findCoalitions(many, 120, none, 50);
  assert.ok(performance.now() - started < 3000, 'пошук швидкий');
  assert.ok(found.length > 0 && found.length <= 50);
  assert.ok(found.every((coalition) => coalition.seats >= 120));
});

test('партії Зенляндії за результатами симуляції дають коаліції, а ручна оцінка збігається з пошуком', () => {
  const w = world();
  const seats = [90, 70, 60, 40, 30, 15, 9];
  const parties = w.parties.map((party, index) => ({ id: party.id, seats: seats[index] ?? 0, economic: party.economic, social: party.social }));
  const found = findCoalitions(parties, 158, none);
  assert.ok(found.length > 0);
  const first = found[0];
  assert.ok(first);
  assert.deepEqual(evaluateCoalition(parties, first.partyIds, none).cohesion, first.cohesion);
  assert.equal(evaluateCoalition(parties, ['немає'], none).seats, 0);
});
