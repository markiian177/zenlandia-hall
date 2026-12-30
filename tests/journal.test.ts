import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JOURNAL_LIMIT, Journal, isSafeJournalStatement } from '../src/services/journal.ts';
import { NodeDb } from './db-node.ts';

function setup(): { db: NodeDb; journal: Journal; tick: () => number } {
  const db = new NodeDb();
  let clock = 1_000;
  const tick = (): number => (clock += 10);
  return { db, journal: new Journal(db, tick), tick };
}

const addEvent = (id: string, body = 'x') => ({
  forward: [{ sql: "INSERT INTO events (id, occurred_at, kind, body) VALUES (?, 1, 'system', ?)", params: [id, body] }],
  undo: [{ sql: 'DELETE FROM events WHERE id = ?', params: [id] }],
});

test('дія записується, скасовується й повторюється', async () => {
  const { db, journal } = setup();
  await journal.record({ action: 'test.add', summary: 'Додано подію', ...addEvent('e1') });
  assert.equal(db.count('events'), 1);
  assert.deepEqual(await journal.state(), { canUndo: true, canRedo: false, undoLabel: 'Додано подію', redoLabel: null });

  assert.equal(await journal.undo(), 'Додано подію');
  assert.equal(db.count('events'), 0);
  assert.deepEqual(await journal.state(), { canUndo: false, canRedo: true, undoLabel: null, redoLabel: 'Додано подію' });

  assert.equal(await journal.redo(), 'Додано подію');
  assert.equal(db.count('events'), 1);
  assert.equal((await journal.state()).canRedo, false);
});

test('undo/redo без дій нічого не роблять', async () => {
  const { journal } = setup();
  assert.equal(await journal.undo(), null);
  assert.equal(await journal.redo(), null);
});

test('нова дія стирає стек «повторити»', async () => {
  const { db, journal } = setup();
  await journal.record({ action: 'a', summary: 'A', ...addEvent('a') });
  await journal.record({ action: 'b', summary: 'B', ...addEvent('b') });
  await journal.undo();
  await journal.undo();
  assert.equal((await journal.state()).redoLabel, 'A');
  await journal.record({ action: 'c', summary: 'C', ...addEvent('c') });
  assert.equal((await journal.state()).canRedo, false);
  assert.equal(db.count('events'), 1);
  assert.equal(db.count('action_log'), 1);
});

test('кілька скасувань іде у зворотному порядку, повтор у прямому', async () => {
  const { db, journal } = setup();
  for (const id of ['a', 'b', 'c']) await journal.record({ action: id, summary: id.toUpperCase(), ...addEvent(id) });
  assert.equal(await journal.undo(), 'C');
  assert.equal(await journal.undo(), 'B');
  assert.equal(db.count('events'), 1);
  assert.equal(await journal.redo(), 'B');
  assert.equal(await journal.redo(), 'C');
  assert.equal(db.count('events'), 3);
  const history = await journal.history();
  assert.deepEqual(history.map((entry) => entry.summary), ['C', 'B', 'A']);
  assert.ok(history.every((entry) => !entry.undone));
});

test('невдала дія відкочується повністю й не потрапляє в журнал', async () => {
  const { db, journal } = setup();
  await assert.rejects(
    journal.record({
      action: 'broken',
      summary: 'Зламана дія',
      forward: [
        { sql: "INSERT INTO events (id, occurred_at, kind, body) VALUES ('ok', 1, 'system', 'x')" },
        { sql: "INSERT INTO events (id, occurred_at, kind, body) VALUES ('bad', 1, 'невідомий', 'x')" },
      ],
      undo: [],
    }),
  );
  assert.equal(db.count('events'), 0);
  assert.equal(db.count('action_log'), 0);
});

test('журнал обмежений за розміром', async () => {
  const { db, journal } = setup();
  for (let i = 0; i < JOURNAL_LIMIT + 15; i++) {
    await journal.record({ action: 'n', summary: `дія ${i}`, ...addEvent(`e${i}`) });
  }
  assert.ok(db.count('action_log') <= JOURNAL_LIMIT);
  assert.equal((await journal.state()).undoLabel, `дія ${JOURNAL_LIMIT + 14}`);
});

test('недозволені інструкції в журналі не виконуються', async () => {
  const { db, journal } = setup();
  await journal.record({ action: 'a', summary: 'A', ...addEvent('a') });
  const bad = [
    'DROP TABLE events',
    'DELETE FROM meta',
    'DELETE FROM events; DROP TABLE people',
    'PRAGMA writable_schema = 1',
    'ATTACH DATABASE "x" AS y',
    'INSERT INTO sqlite_master VALUES (1)',
  ];
  for (const sql of bad) {
    db.raw.prepare('UPDATE action_log SET undo_json = ? WHERE seq = (SELECT MAX(seq) FROM action_log)').run(JSON.stringify([{ sql }]));
    await assert.rejects(journal.undo(), /недозволені|пошкоджено/, sql);
    assert.equal(db.count('events'), 1);
  }
  db.raw.prepare('UPDATE action_log SET undo_json = ? WHERE seq = (SELECT MAX(seq) FROM action_log)').run('не JSON');
  await assert.rejects(journal.undo(), /пошкоджено/);
});

test('isSafeJournalStatement: дозволені лише INSERT/UPDATE/DELETE над відомими таблицями', () => {
  assert.equal(isSafeJournalStatement({ sql: 'INSERT INTO events (id) VALUES (?)', params: ['x'] }), true);
  assert.equal(isSafeJournalStatement({ sql: 'insert or replace into settings (key) values (?)', params: [] }), true);
  assert.equal(isSafeJournalStatement({ sql: 'UPDATE world_state SET regime = ?' }), true);
  assert.equal(isSafeJournalStatement({ sql: 'DELETE FROM elections WHERE id = ?' }), true);
  assert.equal(isSafeJournalStatement({ sql: 'DELETE FROM action_log' }), false);
  assert.equal(isSafeJournalStatement({ sql: 'DELETE FROM meta' }), false);
  assert.equal(isSafeJournalStatement({ sql: 'SELECT 1' }), false);
  assert.equal(isSafeJournalStatement({ sql: 'DELETE FROM events', params: 'x' }), false);
  assert.equal(isSafeJournalStatement(null), false);
  assert.equal(isSafeJournalStatement({ sql: 5 }), false);
});
