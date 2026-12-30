import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMcHandler, defaultCandidates, mcRunSeed, runMonteCarloSync, runParliamentElection, runPresidentialElection } from '../src/engine/index.ts';
import type { McChamberSummary, McPresidentialSummary, McResponse, McConfig } from '../src/engine/index.ts';
import { neutralAdjust, setInfluence, emptyGodMode, withPartyAdjust } from '../src/engine/overrides.ts';
import { seed, world } from './helpers.ts';

const w = world();
const rules = { threshold: 5, populationPerSeat: seed.rules.populationPerSeat, system: 'dhondt' } as const;
const parliamentConfig = (runs: number, extra: Partial<McConfig> = {}): McConfig =>
  ({ kind: 'parliament', runs, baseSeed: 99, regions: w.regions, parties: w.parties, rules, ...extra }) as McConfig;

test('прогони Монте-Карло відтворюються й збігаються з окремими виборами', () => {
  const a = runMonteCarloSync(parliamentConfig(30));
  const b = runMonteCarloSync(parliamentConfig(30));
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, runMonteCarloSync(parliamentConfig(30, { baseSeed: 100 })));
  const single = runParliamentElection({ seed: mcRunSeed(99, 0), regions: w.regions, parties: w.parties, rules });
  const one = runMonteCarloSync(parliamentConfig(1)) as McChamberSummary;
  for (const partyId of single.partyOrder) assert.equal(one.parties[partyId]?.mean, single.national.seats[partyId]);
});

test('Палата: підсумки узгоджені (сума місць, ймовірності, квантилі, коаліції)', () => {
  const all = w.parties.map((party) => party.id);
  const summary = runMonteCarloSync(parliamentConfig(150, { coalitions: [all, ['royal_party']] })) as McChamberSummary;
  assert.equal(summary.kind, 'parliament');
  assert.equal(summary.runs, 150);
  assert.equal(summary.totalSeats, 314);
  assert.equal(summary.majority, 158);
  const stats = Object.values(summary.parties);
  assert.ok(Math.abs(stats.reduce((sum, entry) => sum + entry.mean, 0) - 314) < 1e-9);
  assert.ok(Math.abs(stats.reduce((sum, entry) => sum + entry.probFirst, 0) - 1) < 1e-9);
  assert.ok(Math.abs(stats.reduce((sum, entry) => sum + entry.meanShare, 0) - 100) < 1e-6);
  for (const entry of stats) {
    assert.ok(entry.min <= entry.p5 && entry.p5 <= entry.p50 && entry.p50 <= entry.p95 && entry.p95 <= entry.max);
    assert.ok(entry.sd >= 0 && entry.probMajority >= 0 && entry.probMajority <= 1);
  }
  assert.equal(summary.coalitions[0]?.probMajority, 1);
  assert.equal(summary.coalitions[0]?.meanSeats, 314);
  assert.ok((summary.coalitions[1]?.probMajority ?? 1) < 0.01);
  assert.ok(summary.meanTurnout > 0.6 && summary.meanTurnout < 0.7);
});

test('Палата: вплив повзунком підвищує середні місця й ймовірність лідерства', () => {
  const base = runMonteCarloSync(parliamentConfig(120)) as McChamberSummary;
  const boosted = runMonteCarloSync(
    parliamentConfig(120, { godMode: withPartyAdjust(emptyGodMode(), 'socialist_party', setInfluence(neutralAdjust(), 15)) }),
  ) as McChamberSummary;
  assert.ok((boosted.parties.socialist_party?.mean ?? 0) > (base.parties.socialist_party?.mean ?? 0));
  assert.ok((boosted.parties.socialist_party?.probFirst ?? 0) >= (base.parties.socialist_party?.probFirst ?? 0));
});

test('Сенат: 42 місця, ймовірності узгоджені', () => {
  const summary = runMonteCarloSync({ kind: 'senate', runs: 100, baseSeed: 5, regions: w.regions, parties: w.parties }) as McChamberSummary;
  assert.equal(summary.totalSeats, 42);
  assert.equal(summary.majority, 22);
  assert.ok(Math.abs(Object.values(summary.parties).reduce((sum, entry) => sum + entry.mean, 0) - 42) < 1e-9);
  assert.ok(Math.abs(Object.values(summary.parties).reduce((sum, entry) => sum + entry.probFirst, 0) - 1) < 1e-9);
});

test('Президент: ймовірності перемоги й розподіл турів дають одиницю', () => {
  const candidates = defaultCandidates(w.parties, w.people);
  const summary = runMonteCarloSync({ kind: 'presidential', runs: 120, baseSeed: 7, regions: w.regions, candidates }) as McPresidentialSummary;
  const wins = Object.values(summary.candidates).reduce((sum, entry) => sum + entry.winProbability, 0);
  assert.ok(Math.abs(wins - 1) < 1e-9);
  assert.ok(Math.abs(Object.values(summary.roundsDistribution).reduce((sum, value) => sum + value, 0) - 1) < 1e-9);
  assert.ok(Math.abs(Object.values(summary.candidates).reduce((sum, entry) => sum + entry.meanFirstRoundShare, 0) - 100) < 1e-6);
  for (const entry of Object.values(summary.candidates)) {
    assert.ok(entry.winProbability <= entry.probFinal + 1e-9);
  }
  const winner = runPresidentialElection({ seed: mcRunSeed(7, 0), regions: w.regions, candidates });
  assert.ok(summary.candidates[winner.winnerId]);
});

test('некоректна кількість прогонів відхиляється', () => {
  assert.throws(() => runMonteCarloSync(parliamentConfig(0)), RangeError);
  assert.throws(() => runMonteCarloSync(parliamentConfig(100_001)), RangeError);
  assert.throws(() => runMonteCarloSync(parliamentConfig(2.5)), RangeError);
});

test('протокол воркера: прогрес зростає, наприкінці done з тим самим підсумком', async () => {
  const messages: McResponse[] = [];
  const handler = createMcHandler((message) => messages.push(message), 10);
  const config = parliamentConfig(45);
  await handler.handle({ type: 'start', id: 1, config });
  const progress = messages.filter((message) => message.type === 'progress');
  assert.equal(progress.length, 5);
  const dones = progress.map((message) => (message.type === 'progress' ? message.done : 0));
  assert.deepEqual(dones, [10, 20, 30, 40, 45]);
  const last = messages[messages.length - 1];
  assert.equal(last?.type, 'done');
  if (last?.type === 'done') assert.deepEqual(last.summary, runMonteCarloSync(config));
});

test('протокол воркера: cancel перериває розрахунок, помилки повертаються повідомленням', async () => {
  const messages: McResponse[] = [];
  const handler = createMcHandler((message) => {
    messages.push(message);
    if (message.type === 'progress' && message.done >= 10) void handler.handle({ type: 'cancel', id: 2 });
  }, 10);
  await handler.handle({ type: 'start', id: 2, config: parliamentConfig(200) });
  assert.equal(messages[messages.length - 1]?.type, 'cancelled');
  assert.ok(messages.filter((message) => message.type === 'progress').length < 20);
  assert.equal(messages.some((message) => message.type === 'done'), false);

  const errors: McResponse[] = [];
  await createMcHandler((message) => errors.push(message)).handle({ type: 'start', id: 3, config: parliamentConfig(0) });
  assert.equal(errors[0]?.type, 'error');
  assert.equal(errors[0]?.id, 3);
});
