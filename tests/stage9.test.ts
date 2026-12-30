import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays,
  applyShiftToPopularity,
  daysBetween,
  drawCampaignEvent,
  formatWorldDate,
  isValidIsoDate,
  parseWorldDate,
  runOpinionPoll,
  toIsoDate,
} from '../src/engine/calendar.ts';
import { EN, UK, translate } from '../src/lib/i18n.ts';
import { ulid } from '../src/lib/ids.ts';
import { createServices } from '../src/services/index.ts';
import { seededDb } from './db-node.ts';
import { world } from './helpers.ts';

const w = world();

async function setup() {
  const db = await seededDb();
  let clock = 1_800_000_900_000;
  const services = createServices({ db, now: () => (clock += 2000), newId: (ms) => ulid(ms) });
  return { db, services };
}

test('календар: парсинг, перевірка, зсув днів та форматування дат', () => {
  assert.equal(isValidIsoDate('2026-05-15'), true);
  assert.equal(isValidIsoDate('2026-02-30'), false);
  assert.equal(isValidIsoDate('bad'), false);
  assert.equal(toIsoDate(parseWorldDate('2026-01-31')), '2026-01-31');
  assert.equal(addDays('2026-01-31', 1), '2026-02-01');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(daysBetween('2026-01-01', '2026-01-11'), 10);
  assert.match(formatWorldDate('2026-05-15', 'en'), /May/);
  assert.match(formatWorldDate('2026-05-15', 'uk'), /трав/);
});

test('опитування: детерміноване за сідом і нормалізоване до 100 %', () => {
  const a = runOpinionPoll({ id: 'p1', date: '2026-03-01', seed: 42, regions: w.regions, parties: w.parties, marginOfError: 2.5 });
  const b = runOpinionPoll({ id: 'p1', date: '2026-03-01', seed: 42, regions: w.regions, parties: w.parties, marginOfError: 2.5 });
  assert.deepEqual(a.shares, b.shares);
  const sum = Object.values(a.shares).reduce((acc, v) => acc + v, 0);
  assert.ok(Math.abs(sum - 100) < 0.02);
});

test('події кампанії: генерація детермінована, зсув популярності зберігає суму 100 %', () => {
  const partyIds = w.parties.map((p) => p.id);
  const regionIds = w.regions.map((r) => r.id);
  const e1 = drawCampaignEvent(123, partyIds, regionIds);
  const e2 = drawCampaignEvent(123, partyIds, regionIds);
  assert.deepEqual(e1, e2);

  const region = w.regions[0]!;
  const shifted = applyShiftToPopularity(region.popularity, partyIds, e1.partyId, e1.deltaPp);
  const sum = Object.values(shifted).reduce((acc, v) => acc + v, 0);
  assert.ok(Math.abs(sum - 100) < 0.02);
  assert.ok(Object.values(shifted).every((v) => v >= 0 && v <= 100));
});

test('CalendarService: дата, події календаря, опитування та подія кампанії з повним Undo/Redo', async () => {
  const { db, services } = await setup();

  await services.calendar.setWorldDate('2026-04-01');
  assert.equal((await services.calendar.load()).worldDate, '2026-04-01');
  await services.calendar.advanceDays(10);
  assert.equal((await services.calendar.load()).worldDate, '2026-04-11');
  await services.journal.undo();
  assert.equal((await services.calendar.load()).worldDate, '2026-04-01');

  const msId = await services.calendar.addMilestone({ date: '2026-05-01', kind: 'debate', title: 'Дебати лідерів' });
  assert.equal((await services.calendar.load()).milestones.length, 1);
  await services.calendar.toggleMilestone(msId);
  assert.equal((await services.calendar.load()).milestones[0]?.done, true);
  await services.calendar.removeMilestone(msId);
  assert.equal((await services.calendar.load()).milestones.length, 0);
  await services.journal.undo();
  assert.equal((await services.calendar.load()).milestones.length, 1);

  const poll = runOpinionPoll({ id: 'poll-1', date: '2026-04-01', seed: 7, regions: w.regions, parties: w.parties });
  await services.calendar.recordPoll(poll);
  assert.equal((await services.calendar.load()).polls.length, 1);
  await services.calendar.removePoll('poll-1');
  assert.equal((await services.calendar.load()).polls.length, 0);
  await services.journal.undo();
  assert.equal((await services.calendar.load()).polls.length, 1);

  const draw = drawCampaignEvent(55, w.parties.map((p) => p.id), w.regions.map((r) => r.id));
  const eventsBefore = db.count('events');
  await services.calendar.applyCampaignEvent(draw, {
    applyToPopularity: true,
    worldDate: '2026-04-01',
    partyName: 'Тестова партія',
  });
  assert.equal(db.count('events'), eventsBefore + 1);
  const badSums = db.raw
    .prepare('SELECT region_id FROM region_party_popularity GROUP BY region_id HAVING ABS(SUM(popularity) - 100) > 0.05 AND SUM(popularity) > 0')
    .all();
  assert.equal(badSums.length, 0);

  await services.journal.undo();
  assert.equal(db.count('events'), eventsBefore);
});

test('i18n: повна паритетність ключів між uk та en', () => {
  const ukKeys = Object.keys(UK).sort();
  const enKeys = Object.keys(EN).sort();
  assert.deepEqual(enKeys, ukKeys);
  assert.equal(translate('uk', 'brand.name'), 'Зал підрахунку');
  assert.equal(translate('en', 'brand.name'), 'Tally Hall');
});
