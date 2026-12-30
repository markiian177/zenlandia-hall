import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LAYER_LABEL,
  assignSeats,
  baseData,
  defaultCandidates,
  estimateChamber,
  hemicycleLayout,
  layerCells,
  orderPartiesByIdeology,
  parliamentData,
  presidentialData,
  runParliamentElection,
  runPresidentialElection,
  runSenateElection,
  senateData,
  swingFor,
} from '../src/engine/index.ts';
import { linearScale, lineSegments, niceCeil, ticks } from '../src/lib/charts/scale.ts';
import { seed, world } from './helpers.ts';

const w = world();
const rules = { threshold: 5, populationPerSeat: seed.rules.populationPerSeat, system: 'dhondt' } as const;

test('базові дані: лідер і відрив за популярністю, явки немає', () => {
  const data = baseData(w.regions);
  assert.equal(data.length, 21);
  const north = data.find((entry) => entry.regionId === 'north_bug');
  assert.equal(north?.leaderId, 'royal_party');
  assert.equal(north?.turnout, null);
  assert.ok(Math.abs((north?.margin ?? 0) - (63.64 - 13.64)) < 1e-9);
});

test('дані Палати, Сенату й президента збігаються з результатами виборів', () => {
  const parliament = runParliamentElection({ seed: 4, regions: w.regions, parties: w.parties, rules });
  const data = parliamentData(parliament);
  for (const entry of data) {
    const region = parliament.regions.find((candidate) => candidate.regionId === entry.regionId);
    assert.equal(entry.seats, region?.totalSeats);
    assert.equal(entry.turnout, region?.turnout);
    const top = Object.entries(region?.votes ?? {}).sort((a, b) => b[1] - a[1])[0]?.[0];
    assert.equal(entry.leaderId, top);
  }

  const senate = runSenateElection({ seed: 4, regions: w.regions, parties: w.parties });
  const senateCells = senateData(senate);
  assert.equal(senateCells.reduce((sum, entry) => sum + (entry.seats ?? 0), 0), 42);
  assert.equal(senateCells.filter((entry) => entry.split).length, senate.regions.filter((region) => region.split).length);

  const president = runPresidentialElection({ seed: 4, regions: w.regions, candidates: defaultCandidates(w.parties, w.people) });
  const presidentCells = presidentialData(president);
  assert.equal(presidentCells.length, 21);
  const last = president.rounds[president.rounds.length - 1];
  for (const entry of presidentCells) {
    assert.ok(Math.abs(Object.values(entry.shares).reduce((a, b) => a + b, 0) - 100) < 1e-9);
    assert.ok(last?.candidateIds.includes(entry.leaderId ?? ''));
  }
  assert.deepEqual(presidentialData({ ...president, rounds: [] }), []);
});

test('шари: лідер, відрив, явка і зміна дають нормовані значення й підписи', () => {
  const data = parliamentData(runParliamentElection({ seed: 9, regions: w.regions, parties: w.parties, rules }));
  for (const layer of ['leader', 'margin', 'turnout'] as const) {
    for (const cell of layerCells(layer, data)) {
      assert.ok(cell.t !== null && cell.t >= 0 && cell.t <= 1, `${layer} ${cell.regionId}`);
      assert.ok(cell.label.length > 0);
    }
  }
  assert.equal(layerCells('leader', data)[0]?.kind, 'categorical');
  assert.equal(layerCells('turnout', data)[0]?.kind, 'sequential');
  assert.match(layerCells('turnout', data)[0]?.label ?? '', /^Явка \d+,\d%$/);
  assert.deepEqual(Object.keys(LAYER_LABEL), ['leader', 'margin', 'turnout', 'swing']);

  const base = baseData(w.regions);
  assert.ok(layerCells('turnout', base).every((cell) => cell.t === null));
  assert.ok(layerCells('swing', data).every((cell) => cell.t === null));
  assert.ok(layerCells('swing', data, { subjectId: 'royal_party' }).every((cell) => cell.t === null));
});

test('зміна між виборами: різниця часток, діапазон −1…1 і відсутність даних', () => {
  const a = parliamentData(runParliamentElection({ seed: 1, regions: w.regions, parties: w.parties, rules }));
  const b = parliamentData(runParliamentElection({ seed: 2, regions: w.regions, parties: w.parties, rules }));
  const swings = swingFor(b, a, 'royal_party');
  for (const entry of b) {
    const before = a.find((candidate) => candidate.regionId === entry.regionId);
    assert.ok(Math.abs((swings.get(entry.regionId) ?? 0) - ((entry.shares.royal_party ?? 0) - (before?.shares.royal_party ?? 0))) < 1e-9);
  }
  const cells = layerCells('swing', b, { subjectId: 'royal_party', previous: a });
  assert.ok(cells.every((cell) => cell.kind === 'diverging' && cell.t !== null && cell.t >= -1 && cell.t <= 1));
  assert.ok(cells.some((cell) => /^Зміна [+−]\d/.test(cell.label)));
  assert.equal(swingFor(b, a.slice(1), 'royal_party').get(b[0]?.regionId ?? ''), null);
  assert.equal(swingFor(b, a, 'немає_такої').get(b[0]?.regionId ?? ''), null);
  const extreme = b.map((entry) => ({ ...entry, shares: { ...entry.shares, royal_party: 90 } }));
  const zero = a.map((entry) => ({ ...entry, shares: { ...entry.shares, royal_party: 0 } }));
  assert.ok(layerCells('swing', extreme, { subjectId: 'royal_party', previous: zero }).every((cell) => cell.t === 1));
});

test('орієнтовний склад палати: 314 місць, лідирує партія з найбільшою популярністю, неактивні без місць', () => {
  const estimate = estimateChamber(w.regions, w.parties, seed.rules.populationPerSeat);
  assert.equal(estimate.totalSeats, 314);
  assert.equal(Object.values(estimate.seats).reduce((a, b) => a + b, 0), 314);
  const inactive = w.parties.map((party) => (party.id === 'royal_party' ? { ...party, active: false } : party));
  const without = estimateChamber(w.regions, inactive, seed.rules.populationPerSeat);
  assert.equal(without.seats.royal_party, 0);
  assert.equal(Object.values(without.seats).reduce((a, b) => a + b, 0), 314);
  assert.deepEqual(estimateChamber(w.regions, [], 50_000).seats, {});
});

test('напівколо: партії за ідеологією, послідовне заповнення клинами, перевірки', () => {
  const ordered = orderPartiesByIdeology(w.parties.map((party) => ({ id: party.id, economic: party.economic, social: party.social })));
  for (let i = 1; i < ordered.length; i++) assert.ok((ordered[i - 1]?.economic ?? 0) <= (ordered[i]?.economic ?? 0));
  const layout = hemicycleLayout(10);
  assert.deepEqual(assignSeats(layout.seats.length, ['a', 'b', 'c'], { a: 4, b: 3, c: 2 }), ['a', 'a', 'a', 'a', 'b', 'b', 'b', 'c', 'c', null]);
  assert.deepEqual(assignSeats(3, ['a'], {}), [null, null, null]);
  assert.throws(() => assignSeats(3, ['a'], { a: 4 }), RangeError);
  assert.throws(() => assignSeats(3, ['a'], { a: 1.5 }), RangeError);
  const estimate = estimateChamber(w.regions, w.parties, seed.rules.populationPerSeat);
  const seats = hemicycleLayout(314).seats;
  const assigned = assignSeats(seats.length, ordered.map((party) => party.id), estimate.seats);
  assert.equal(assigned.filter((id) => id === null).length, 0);
  const firstSeatOfLeftmost = assigned[0];
  assert.equal(firstSeatOfLeftmost, ordered[0]?.id);
});

test('математика графіків', () => {
  assert.equal(niceCeil(0), 1);
  assert.equal(niceCeil(0.73), 1);
  assert.equal(niceCeil(1.4), 2);
  assert.equal(niceCeil(2.3), 2.5);
  assert.equal(niceCeil(314), 500);
  assert.equal(niceCeil(48), 50);
  assert.deepEqual(ticks(100, 4), [0, 25, 50, 75, 100]);
  const scale = linearScale([0, 10], [100, 200]);
  assert.equal(scale(0), 100);
  assert.equal(scale(5), 150);
  assert.equal(linearScale([5, 5], [0, 10])(5), 5);
  const x = linearScale([0, 2], [0, 100]);
  const y = linearScale([0, 100], [50, 0]);
  assert.deepEqual(lineSegments([{ x: 0, y: 10 }, { x: 1, y: null }, { x: 2, y: 100 }], x, y), ['M0.00 45.00', 'M100.00 0.00']);
  assert.deepEqual(lineSegments([{ x: 0, y: 0 }, { x: 2, y: 100 }], x, y), ['M0.00 50.00 L100.00 0.00']);
  assert.deepEqual(lineSegments([], x, y), []);
});
