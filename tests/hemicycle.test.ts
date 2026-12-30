import { test } from 'node:test';
import assert from 'node:assert/strict';
import { largestRemainder } from '../src/engine/apportion.ts';
import { defaultRows, hemicycleLayout } from '../src/engine/hemicycle.ts';

test('largestRemainder завжди повертає рівно total', () => {
  assert.deepEqual(largestRemainder([1, 1, 1], 10), [4, 3, 3]);
  assert.deepEqual(largestRemainder([50, 30, 20], 100), [50, 30, 20]);
  assert.deepEqual(largestRemainder([0, 5, 0], 7), [0, 7, 0]);
  assert.deepEqual(largestRemainder([3, 2], 0), [0, 0]);
  for (let total = 0; total < 60; total++) {
    const result = largestRemainder([13.7, 2.2, 0, 41.1, 7.9], total);
    assert.equal(result.reduce((a, b) => a + b, 0), total);
  }
});

test('largestRemainder відхиляє некоректні вхідні дані', () => {
  assert.throws(() => largestRemainder([0, 0], 5), RangeError);
  assert.throws(() => largestRemainder([1, -1], 5), RangeError);
  assert.throws(() => largestRemainder([1, Number.NaN], 5), RangeError);
  assert.throws(() => largestRemainder([1], 2.5), RangeError);
});

test('hemicycleLayout дає рівно потрібну кількість місць усередині півкола', () => {
  for (const total of [0, 1, 2, 7, 77, 150, 314, 650]) {
    const layout = hemicycleLayout(total);
    assert.equal(layout.seats.length, total, `total=${total}`);
    for (const seat of layout.seats) {
      assert.ok(Math.hypot(seat.x, seat.y) <= 1 + 1e-9);
      assert.ok(seat.y >= 0);
    }
  }
});

test('місця впорядковані зліва направо, а радіус місця додатний', () => {
  const layout = hemicycleLayout(314);
  assert.equal(layout.rows, defaultRows(314));
  assert.ok(layout.seatRadius > 0);
  for (let i = 1; i < layout.seats.length; i++) {
    assert.ok((layout.seats[i - 1]?.angle ?? 0) >= (layout.seats[i]?.angle ?? 0));
  }
  assert.throws(() => hemicycleLayout(10, 0), RangeError);
  assert.throws(() => hemicycleLayout(-1), RangeError);
});
