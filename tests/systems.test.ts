import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allocateSeats, applyThreshold } from '../src/engine/systems.ts';

const sample = [
  { id: 'A', votes: 100_000 },
  { id: 'B', votes: 80_000 },
  { id: 'C', votes: 30_000 },
  { id: 'D', votes: 20_000 },
];

test('метод Д’Ондта: класичний приклад на 8 місць', () => {
  assert.deepEqual(allocateSeats('dhondt', sample, 8), { A: 4, B: 3, C: 1, D: 0 });
});

test('метод Сент-Лагює на тих самих голосах', () => {
  assert.deepEqual(allocateSeats('sainte_lague', sample, 8), { A: 3, B: 3, C: 1, D: 1 });
});

test('метод Хейра (найбільші залишки)', () => {
  assert.deepEqual(allocateSeats('hare', sample, 8), { A: 3, B: 3, C: 1, D: 1 });
});

test('переможець отримує все; за рівності перемагає перший у списку', () => {
  assert.deepEqual(allocateSeats('winner_takes_all', sample, 5), { A: 5, B: 0, C: 0, D: 0 });
  assert.deepEqual(
    allocateSeats('winner_takes_all', [{ id: 'X', votes: 10 }, { id: 'Y', votes: 10 }], 3),
    { X: 3, Y: 0 },
  );
  assert.deepEqual(allocateSeats('dhondt', [{ id: 'X', votes: 10 }, { id: 'Y', votes: 10 }], 1), { X: 1, Y: 0 });
});

test('кількість розподілених місць завжди дорівнює запитаній', () => {
  for (const system of ['dhondt', 'sainte_lague', 'hare', 'winner_takes_all'] as const) {
    for (let seats = 0; seats <= 25; seats++) {
      const result = allocateSeats(system, sample, seats);
      assert.equal(Object.values(result).reduce((a, b) => a + b, 0), seats, `${system} ${seats}`);
    }
  }
});

test('без голосів місця нікому не дістаються, некоректні місця відхиляються', () => {
  assert.deepEqual(allocateSeats('dhondt', [{ id: 'A', votes: 0 }], 4), { A: 0 });
  assert.deepEqual(allocateSeats('hare', [], 3), {});
  assert.throws(() => allocateSeats('dhondt', sample, -1), RangeError);
  assert.throws(() => allocateSeats('dhondt', sample, 1.5), RangeError);
});

test('виборчий поріг відсікає слабші списки й знімається, якщо його не подолав ніхто', () => {
  const tallies = [
    { id: 'A', votes: 600 },
    { id: 'B', votes: 340 },
    { id: 'C', votes: 60 },
  ];
  assert.deepEqual(applyThreshold(tallies, 5), { passed: ['A', 'B', 'C'], lifted: false });
  assert.deepEqual(applyThreshold(tallies, 6.1), { passed: ['A', 'B'], lifted: false });
  assert.deepEqual(applyThreshold(tallies, 61), { passed: ['A', 'B', 'C'], lifted: true });
  assert.deepEqual(applyThreshold([{ id: 'A', votes: 0 }], 5), { passed: [], lifted: false });
});
