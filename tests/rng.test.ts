import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng, hashString, randomSeed } from '../src/engine/rng.ts';

test('однаковий сід дає однакову послідовність, різні сіди різні', () => {
  const a = createRng(12345);
  const b = createRng(12345);
  const c = createRng(12346);
  const left = Array.from({ length: 50 }, () => a.next());
  const same = Array.from({ length: 50 }, () => b.next());
  const other = Array.from({ length: 50 }, () => c.next());
  assert.deepEqual(left, same);
  assert.notDeepEqual(left, other);
});

test('next повертає числа в [0, 1)', () => {
  const rng = createRng(7);
  for (let i = 0; i < 10_000; i++) {
    const value = rng.next();
    assert.ok(value >= 0 && value < 1);
  }
});

test('int дотримується меж і відхиляє некоректні діапазони', () => {
  const rng = createRng(99);
  const seen = new Set<number>();
  for (let i = 0; i < 2_000; i++) seen.add(rng.int(-5, 25));
  assert.equal(Math.min(...seen), -5);
  assert.equal(Math.max(...seen), 25);
  assert.equal(seen.size, 31);
  assert.throws(() => rng.int(3, 2), RangeError);
  assert.throws(() => rng.int(1.5, 3), RangeError);
});

test('normal має очікувані середнє й відхилення', () => {
  const rng = createRng(2024);
  const samples = Array.from({ length: 40_000 }, () => rng.normal(10, 2));
  const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
  const variance = samples.reduce((a, b) => a + (b - mean) ** 2, 0) / samples.length;
  assert.ok(Math.abs(mean - 10) < 0.05, `mean=${mean}`);
  assert.ok(Math.abs(Math.sqrt(variance) - 2) < 0.05, `sd=${Math.sqrt(variance)}`);
});

test('fork не змінює батька й дає стабільні незалежні потоки', () => {
  const parent = createRng(555);
  const expected = createRng(555).next();
  const forkA1 = parent.fork('a');
  const forkA2 = createRng(555).fork('a');
  const forkB = parent.fork('b');
  assert.equal(forkA1.next(), forkA2.next());
  assert.notEqual(createRng(555).fork('a').next(), forkB.next());
  assert.equal(parent.next(), expected);
});

test('shuffle повертає перестановку й не міняє вхідний масив', () => {
  const rng = createRng(1);
  const input = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const result = rng.shuffle(input);
  assert.deepEqual(input, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.deepEqual([...result].sort((a, b) => a - b), input);
  assert.notDeepEqual(result, input);
});

test('hashString і randomSeed', () => {
  assert.equal(hashString('region:north_bug'), hashString('region:north_bug'));
  assert.notEqual(hashString('a'), hashString('b'));
  const seedValue = randomSeed();
  assert.ok(Number.isInteger(seedValue) && seedValue >= 0 && seedValue < 2 ** 32);
  assert.throws(() => createRng(Number.NaN), RangeError);
});
