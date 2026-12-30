import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chamberSeats, qualifiedMajority, rankParties, regimeMood, regionLead, regionSeats, senateSeats, simpleMajority } from '../src/engine/seats.ts';

test('regionSeats округлює до найближчого й не опускається нижче одного', () => {
  assert.equal(regionSeats(2_500_000, 50_000), 50);
  assert.equal(regionSeats(25_000, 50_000), 1); // 0.5 → 1 (округлення вгору й мінімум 1)
  assert.equal(regionSeats(10_000, 50_000), 1);
  assert.equal(regionSeats(125_000, 50_000), 3); // 2.5 → 3, як Math.round в оригіналі
  assert.throws(() => regionSeats(100, 0), RangeError);
});

test('більшості для 314 місць', () => {
  assert.equal(simpleMajority(314), 158);
  assert.equal(qualifiedMajority(314), 210);
  assert.equal(qualifiedMajority(300), 200);
  assert.equal(qualifiedMajority(3), 2);
  assert.equal(qualifiedMajority(0), 0);
});

test('chamberSeats і senateSeats', () => {
  assert.equal(chamberSeats([{ population: 100_000 }, { population: 20_000 }], 50_000), 3);
  assert.equal(senateSeats(21), 42);
});

test('rankParties і regionLead стабільні за рівності', () => {
  const ranked = rankParties({ b: 20, a: 20, c: 60 });
  assert.deepEqual(ranked.map((r) => r.partyId), ['c', 'a', 'b']);
  assert.deepEqual(regionLead({ b: 20, a: 20, c: 60 }), { partyId: 'c', margin: 40 });
  assert.deepEqual(regionLead({}), { partyId: null, margin: 0 });
  assert.deepEqual(regionLead({ a: 0 }), { partyId: null, margin: 0 });
  assert.deepEqual(regionLead({ a: 30 }), { partyId: 'a', margin: 30 });
});

test('regimeMood: авторитаризм має пріоритет над режимом безпеки', () => {
  assert.equal(regimeMood('democracy', 'peace'), 'democracy');
  assert.equal(regimeMood('democracy', 'emergency'), 'emergency');
  assert.equal(regimeMood('democracy', 'martial'), 'martial');
  assert.equal(regimeMood('authoritarian', 'martial'), 'authoritarian');
});
