import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BackupScheduler } from '../src/services/backup-scheduler.ts';
import type { BackupTrigger } from '../src/services/backup-scheduler.ts';

function makeTimers() {
  const pending: { id: number; callback: () => void; ms: number }[] = [];
  let next = 1;
  return {
    pending,
    setTimer: (callback: () => void, ms: number): unknown => {
      const id = next++;
      pending.push({ id, callback, ms });
      return id;
    },
    clearTimer: (handle: unknown): void => {
      const index = pending.findIndex((entry) => entry.id === handle);
      if (index >= 0) pending.splice(index, 1);
    },
    fire: (): void => {
      const entry = pending.shift();
      entry?.callback();
    },
  };
}

const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

test('серія змін дає один таймер і одну автоматичну копію', async () => {
  const timers = makeTimers();
  const labels: BackupTrigger[] = [];
  const scheduler = new BackupScheduler({ backup: async (label) => void labels.push(label), intervalMs: 1000, setTimer: timers.setTimer, clearTimer: timers.clearTimer });
  scheduler.notifyChange();
  scheduler.notifyChange();
  scheduler.notifyChange();
  assert.equal(timers.pending.length, 1);
  assert.equal(timers.pending[0]?.ms, 1000);
  assert.equal(scheduler.dirty, true);
  timers.fire();
  await flush();
  assert.deepEqual(labels, ['auto']);
  assert.equal(scheduler.dirty, false);
  assert.equal(timers.pending.length, 0);
  scheduler.notifyChange();
  assert.equal(timers.pending.length, 1);
});

test('checkpoint без змін нічого не робить, із force робить завжди', async () => {
  const timers = makeTimers();
  const labels: BackupTrigger[] = [];
  const scheduler = new BackupScheduler({ backup: async (label) => void labels.push(label), setTimer: timers.setTimer, clearTimer: timers.clearTimer });
  assert.equal(await scheduler.checkpoint('manual', false), false);
  assert.equal(await scheduler.checkpoint('pre-election', true), true);
  scheduler.notifyChange();
  assert.equal(await scheduler.checkpoint('pre-destructive', false), true);
  assert.deepEqual(labels, ['pre-election', 'pre-destructive']);
  assert.equal(scheduler.dirty, false);
});

test('помилка копії повертає прапор змін і повідомляється, наступна спроба можлива', async () => {
  const timers = makeTimers();
  const errors: unknown[] = [];
  let fail = true;
  const scheduler = new BackupScheduler({
    backup: async () => {
      if (fail) throw new Error('диск повний');
    },
    onError: (error) => errors.push(error),
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  });
  scheduler.notifyChange();
  assert.equal(await scheduler.checkpoint('auto', false), false);
  assert.equal(errors.length, 1);
  assert.equal(scheduler.dirty, true);
  fail = false;
  assert.equal(await scheduler.checkpoint('auto', false), true);
  assert.equal(scheduler.dirty, false);
});

test('копії виконуються по черзі, а не паралельно', async () => {
  const order: string[] = [];
  let running = 0;
  let maxRunning = 0;
  const scheduler = new BackupScheduler({
    backup: async (label) => {
      running++;
      maxRunning = Math.max(maxRunning, running);
      order.push(`start:${label}`);
      await flush();
      order.push(`end:${label}`);
      running--;
    },
  });
  await Promise.all([scheduler.checkpoint('pre-election', true), scheduler.checkpoint('manual', true), scheduler.checkpoint('close', true)]);
  assert.equal(maxRunning, 1);
  assert.deepEqual(order, ['start:pre-election', 'end:pre-election', 'start:manual', 'end:manual', 'start:close', 'end:close']);
});

test('dispose прибирає таймер, робить останню копію лише за потреби й вимикає планувальник', async () => {
  const timers = makeTimers();
  const labels: BackupTrigger[] = [];
  const scheduler = new BackupScheduler({ backup: async (label) => void labels.push(label), setTimer: timers.setTimer, clearTimer: timers.clearTimer });
  scheduler.notifyChange();
  await scheduler.dispose();
  assert.deepEqual(labels, ['close']);
  assert.equal(timers.pending.length, 0);
  scheduler.notifyChange();
  assert.equal(timers.pending.length, 0);

  const clean = new BackupScheduler({ backup: async (label) => void labels.push(label), setTimer: timers.setTimer, clearTimer: timers.clearTimer });
  await clean.dispose();
  assert.deepEqual(labels, ['close']);
});
