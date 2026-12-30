import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  assignSeatsWithPending,
  buildNightFrames,
  defaultCandidates,
  distributeVotes,
  emptyGodMode,
  neutralAdjust,
  nightForParliament,
  nightForPresidential,
  nightForSenate,
  runParliamentElection,
  runPresidentialElection,
  runSenateElection,
  simpleMajority,
  withPartyAdjust,
  withdraw,
} from '../src/engine/index.ts';
import type { NightFrame } from '../src/engine/index.ts';
import { Ticker } from '../src/lib/ticker.ts';
import { ADVANCEMENT_PRESETS, CAMPAIGN_KEY, defaultChamberCampaign, defaultPresidentialCampaign, parseChamberCampaign, parsePresidentialCampaign } from '../src/lib/campaign.ts';
import { ulid } from '../src/lib/ids.ts';
import { SettingsStore } from '../src/services/settings.ts';
import { seededDb } from './db-node.ts';
import { seed, world } from './helpers.ts';

const w = world();
const rules = { threshold: 5, populationPerSeat: seed.rules.populationPerSeat, system: 'dhondt' } as const;
const sum = (record: Record<string, number>): number => Object.values(record).reduce((a, b) => a + b, 0);

test('distributeVotes розподіляє рівно delta й не перевищує ємності', () => {
  assert.deepEqual(distributeVotes(10, [1, 1], [100, 100]), [5, 5]);
  assert.deepEqual(distributeVotes(10, [1, 1], [2, 100]), [2, 8]);
  assert.deepEqual(distributeVotes(0, [1, 1], [5, 5]), [0, 0]);
  assert.deepEqual(distributeVotes(10, [0, 3], [5, 5]), [0, 5]);
  assert.deepEqual(distributeVotes(7, [1, 2, 3], [7, 7, 7]).reduce((a, b) => a + b, 0), 7);
  for (let delta = 0; delta <= 20; delta++) {
    const out = distributeVotes(delta, [3, 1, 2], [4, 6, 10]);
    assert.equal(out.reduce((a, b) => a + b, 0), delta);
    out.forEach((value, index) => assert.ok(value <= [4, 6, 10][index]!));
  }
});

function checkFrames(frames: NightFrame[], ids: readonly string[]): void {
  assert.equal(frames[0]?.progress, 0);
  assert.equal(frames[0]?.counted, 0);
  for (let i = 1; i < frames.length; i++) {
    const before = frames[i - 1] as NightFrame;
    const frame = frames[i] as NightFrame;
    assert.ok(frame.progress >= before.progress - 1e-12);
    assert.ok(frame.counted >= before.counted);
    for (const id of ids) assert.ok((frame.votes[id] ?? 0) >= (before.votes[id] ?? 0), `${id} голоси не спадають`);
    for (const [regionId, region] of Object.entries(frame.regions)) {
      const previous = before.regions[regionId];
      assert.ok(region.fraction >= (previous?.fraction ?? 0));
      for (const id of ids) assert.ok((region.votes[id] ?? 0) >= (previous?.votes[id] ?? 0));
      if (previous?.calledId) assert.equal(region.calledId, previous.calledId, 'оголошений регіон не змінюється');
    }
    assert.equal(frame.index, i);
  }
}

test('Палата: останній кадр дорівнює результату, місця й голоси узгоджені на кожному кадрі', () => {
  const result = runParliamentElection({ seed: 12, regions: w.regions, parties: w.parties, rules });
  const frames = nightForParliament(result);
  assert.equal(frames.length, 1 + 21 * 4);
  checkFrames(frames, result.partyOrder);
  const last = frames[frames.length - 1] as NightFrame;
  assert.equal(last.progress, 1);
  assert.deepEqual(last.confirmedSeats, result.national.seats);
  assert.deepEqual(last.votes, result.national.votes);
  assert.deepEqual(last.projectedSeats, Object.fromEntries(result.partyOrder.map((id) => [id, 0])));
  for (const region of result.regions) {
    assert.deepEqual(last.regions[region.regionId]?.votes, region.votes);
    assert.deepEqual(last.regions[region.regionId]?.seats, region.seats);
    assert.equal(last.regions[region.regionId]?.status, 'done');
    assert.ok(last.regions[region.regionId]?.calledId);
  }
  for (const frame of frames) {
    assert.ok(sum(frame.confirmedSeats) + sum(frame.projectedSeats) <= result.totalSeats);
    assert.ok(frame.regions && Object.values(frame.regions).every((region) => region.status !== 'done' || region.fraction === 1));
  }
});

test('Палата: регіони надходять у порядку звітування з перекриттям, події «оголошено» й «підраховано» єдині', () => {
  const result = runParliamentElection({ seed: 3, regions: w.regions, parties: w.parties, rules });
  const frames = nightForParliament(result);
  const started: string[] = [];
  for (const frame of frames) {
    for (const [id, region] of Object.entries(frame.regions)) if (region.status !== 'waiting' && !started.includes(id)) started.push(id);
  }
  assert.deepEqual(started, result.reportingOrder);
  assert.ok(frames.some((frame) => Object.values(frame.regions).filter((region) => region.status === 'counting').length >= 3));
  const events = frames.flatMap((frame) => frame.events);
  assert.equal(events.filter((event) => event.type === 'region_done').length, 21);
  const calls = events.filter((event) => event.type === 'region_called');
  assert.equal(calls.length, 21);
  assert.equal(new Set(calls.map((event) => (event.type === 'region_called' ? event.regionId : ''))).size, 21);
});

test('оголошення регіону чесне: лідер уже не може бути наздогнаний', () => {
  const result = runParliamentElection({ seed: 5, regions: w.regions, parties: w.parties, rules });
  const frames = nightForParliament(result);
  for (const frame of frames) {
    for (const [regionId, region] of Object.entries(frame.regions)) {
      if (!region.calledId) continue;
      const final = result.regions.find((entry) => entry.regionId === regionId);
      const top = Object.entries(final?.votes ?? {}).sort((a, b) => b[1] - a[1])[0]?.[0];
      assert.equal(region.calledId, top, `${regionId} оголошено не тому`);
    }
  }
});

test('Палата: більшість підтверджується лише за повністю підрахованими регіонами й лише один раз', () => {
  const result = runParliamentElection({ seed: 7, regions: w.regions, parties: w.parties, rules, godMode: withPartyAdjust(emptyGodMode(), 'royal_party', { ...neutralAdjust(), influence: 60 }) });
  const frames = nightForParliament(result);
  const secured = frames.flatMap((frame) => frame.events).filter((event) => event.type === 'secured');
  const majority = simpleMajority(result.totalSeats);
  assert.equal(secured.length, new Set(secured.map((event) => (event.type === 'secured' ? event.id : ''))).size);
  const leader = result.partyOrder.find((id) => (result.national.seats[id] ?? 0) >= majority);
  assert.ok(leader, 'з великим впливом є переможець із більшістю');
  assert.deepEqual(secured.map((event) => (event.type === 'secured' ? event.id : '')), [leader]);
});

test('знята партія не отримує місць на жодному кадрі', () => {
  const result = runParliamentElection({ seed: 8, regions: w.regions, parties: w.parties, rules, godMode: withPartyAdjust(emptyGodMode(), 'united_republic', withdraw(neutralAdjust())) });
  for (const frame of nightForParliament(result)) {
    assert.equal(frame.confirmedSeats.united_republic, 0);
    assert.equal(frame.projectedSeats.united_republic, 0);
    assert.equal(frame.votes.united_republic, 0);
  }
});

test('кадри відтворюються за сідом, а різна кількість порцій змінює кількість кадрів', () => {
  const result = runParliamentElection({ seed: 9, regions: w.regions, parties: w.parties, rules });
  assert.deepEqual(nightForParliament(result), nightForParliament(result));
  assert.equal(nightForParliament(result, 1).length, 1 + 21);
  assert.equal(nightForParliament(result, 8).length, 1 + 21 * 8);
  assert.throws(() => nightForParliament(result, 0), RangeError);
  const single = nightForParliament(result, 1);
  assert.equal(single[single.length - 1]?.progress, 1);
});

test('Сенат: останній кадр збігається з результатом', () => {
  const result = runSenateElection({ seed: 4, regions: w.regions, parties: w.parties });
  const frames = nightForSenate(result, w.regions);
  checkFrames(frames, result.partyOrder);
  const last = frames[frames.length - 1] as NightFrame;
  assert.deepEqual(last.confirmedSeats, result.seats);
  assert.equal(sum(last.confirmedSeats), 42);
});

test('Президент: тури йдуть послідовно, у кожному турі останній кадр збігається з результатом', () => {
  const candidates = defaultCandidates(w.parties, w.people);
  let checkedMulti = false;
  for (let s = 1; s <= 30; s++) {
    const result = runPresidentialElection({ seed: s, regions: w.regions, candidates });
    const night = nightForPresidential(result, w.regions);
    assert.equal(night.rounds.length, result.rounds.length);
    night.frames.forEach((frame, index) => assert.equal(frame.index, index));
    result.rounds.forEach((round, index) => {
      const info = night.rounds[index];
      assert.ok(info);
      const last = night.frames[info.end] as NightFrame;
      assert.equal(last.round, round.round);
      assert.deepEqual(last.votes, round.votes);
      assert.equal(last.progress, 1);
      assert.equal(night.frames[info.start]?.progress, 0);
      assert.deepEqual(info.candidateIds, round.candidateIds);
    });
    if (result.rounds.length > 1) checkedMulti = true;
    const lastRound = night.rounds[night.rounds.length - 1];
    const securedEvents = night.frames.slice(lastRound?.start ?? 0).flatMap((frame) => frame.events).filter((event) => event.type === 'secured');
    const lastResult = result.rounds[result.rounds.length - 1];
    const majority = (lastResult?.votes[result.winnerId] ?? 0) * 2 > (lastResult?.validVotes ?? 0);
    assert.equal(securedEvents.length > 0, majority);
  }
  assert.ok(checkedMulti, 'серед 30 сідів є вибори у кілька турів');
});

test('buildNightFrames відхиляє порядок без усіх регіонів і некоректні порції', () => {
  const regions = [{ regionId: 'a', population: 10, voters: 5, votes: { x: 3, y: 2 }, seatCount: null }];
  assert.throws(() => buildNightFrames({ seed: 1, ids: ['x', 'y'], regions, order: [] }), RangeError);
  assert.throws(() => buildNightFrames({ seed: 1, ids: ['x', 'y'], regions, order: ['a'], batches: 1.5 }), RangeError);
  const frames = buildNightFrames({ seed: 1, ids: ['x', 'y'], regions, order: ['a'], batches: 2 });
  assert.equal(frames.length, 3);
  assert.deepEqual(frames[2]?.votes, { x: 3, y: 2 });
  assert.equal(buildNightFrames({ seed: 1, ids: ['x'], regions: [], order: [] }).length, 1);
});

test('напівколо з підтвердженими й прогнозними місцями', () => {
  const owners = assignSeatsWithPending(8, ['a', 'b'], { a: 2, b: 1 }, { a: 1, b: 2 });
  assert.deepEqual(owners, [
    { owner: 'a', pending: false },
    { owner: 'a', pending: false },
    { owner: 'a', pending: true },
    { owner: 'b', pending: false },
    { owner: 'b', pending: true },
    { owner: 'b', pending: true },
    { owner: null, pending: false },
    { owner: null, pending: false },
  ]);
  assert.throws(() => assignSeatsWithPending(2, ['a'], { a: 2 }, { a: 1 }), RangeError);
  assert.throws(() => assignSeatsWithPending(5, ['a'], { a: -1 }, {}), RangeError);
});

// ---------------------------------------------------------------------------------------------
// Годинник відтворення
// ---------------------------------------------------------------------------------------------

function fakeTimers() {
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
    fire(): void {
      pending.shift()?.callback();
    },
  };
}

test('Ticker: відтворення, пауза, швидкість, крок, перемотування, завершення', () => {
  const timers = fakeTimers();
  const frames: number[] = [];
  let finished = 0;
  const ticker = new Ticker({ frameCount: 5, onFrame: (index) => frames.push(index), onFinish: () => finished++, baseIntervalMs: 1000, setTimer: timers.setTimer, clearTimer: timers.clearTimer });
  assert.equal(ticker.index, 0);
  ticker.play();
  assert.equal(ticker.playing, true);
  assert.equal(timers.pending[0]?.ms, 1000);
  timers.fire();
  assert.deepEqual(frames, [1]);
  ticker.setSpeed(4);
  assert.equal(timers.pending.length, 1);
  assert.equal(timers.pending[0]?.ms, 250);
  ticker.pause();
  assert.equal(timers.pending.length, 0);
  assert.equal(ticker.playing, false);
  ticker.step();
  assert.deepEqual(frames, [1, 2]);
  assert.equal(timers.pending.length, 0);
  ticker.seek(3);
  assert.equal(ticker.index, 3);
  ticker.play();
  timers.fire();
  assert.equal(ticker.index, 4);
  assert.equal(finished, 1);
  assert.equal(ticker.finished, true);
  assert.equal(ticker.playing, false);
  ticker.play();
  assert.equal(timers.pending.length, 0);
  ticker.restart();
  assert.equal(ticker.index, 0);
  ticker.skipToEnd();
  assert.equal(ticker.index, 4);
  assert.equal(finished, 2);
  ticker.seek(-5);
  assert.equal(ticker.index, 0);
  ticker.seek(99);
  assert.equal(ticker.index, 4);
});

test('Ticker: dispose прибирає таймер й вимикає годинник; некоректні параметри відхиляються', () => {
  const timers = fakeTimers();
  const frames: number[] = [];
  const ticker = new Ticker({ frameCount: 10, onFrame: (index) => frames.push(index), setTimer: timers.setTimer, clearTimer: timers.clearTimer });
  ticker.play();
  ticker.dispose();
  assert.equal(timers.pending.length, 0);
  ticker.play();
  ticker.step();
  ticker.seek(5);
  assert.deepEqual(frames, []);
  assert.throws(() => new Ticker({ frameCount: 0, onFrame: () => undefined }), RangeError);
  const other = new Ticker({ frameCount: 3, onFrame: () => undefined, setTimer: timers.setTimer, clearTimer: timers.clearTimer });
  assert.throws(() => other.setSpeed(0), RangeError);
  assert.throws(() => other.setSpeed(Number.NaN), RangeError);
});

test('Ticker: повне відтворення доходить до кінця за кількістю кадрів', () => {
  const timers = fakeTimers();
  const seen: number[] = [];
  const ticker = new Ticker({ frameCount: 6, onFrame: (index) => seen.push(index), setTimer: timers.setTimer, clearTimer: timers.clearTimer });
  ticker.play();
  while (timers.pending.length > 0) timers.fire();
  assert.deepEqual(seen, [1, 2, 3, 4, 5]);
});

// ---------------------------------------------------------------------------------------------
// Налаштування кампанії
// ---------------------------------------------------------------------------------------------

test('налаштування палати й сенату відновлюються з довільного JSON', () => {
  assert.deepEqual(parseChamberCampaign(null), defaultChamberCampaign());
  assert.deepEqual(parseChamberCampaign('junk'), defaultChamberCampaign());
  const parsed = parseChamberCampaign({ system: 'hare', seatsPerRegion: 3, godMode: { noise: 2 } });
  assert.equal(parsed.system, 'hare');
  assert.equal(parsed.seatsPerRegion, 3);
  assert.equal(parsed.godMode.noise, 2);
  const dirty = parseChamberCampaign({ system: 'бредня', seatsPerRegion: 99 });
  assert.equal(dirty.system, 'dhondt');
  assert.equal(dirty.seatsPerRegion, 2);
});

test('налаштування президентських виборів: правило турів і реєстрація', () => {
  assert.deepEqual(parsePresidentialCampaign(undefined), defaultPresidentialCampaign());
  assert.deepEqual(parsePresidentialCampaign({ advancement: [2], registered: ['a', 'a', 'b'] }).advancement, [2]);
  assert.deepEqual(parsePresidentialCampaign({ advancement: [2], registered: ['a', 'a', 'b'] }).registered, ['a', 'b']);
  assert.deepEqual(parsePresidentialCampaign({ advancement: [1] }).advancement, [3, 2]);
  assert.deepEqual(parsePresidentialCampaign({ advancement: [3, 3, 3, 3] }).advancement, [3, 2]);
  assert.equal(parsePresidentialCampaign({ registered: [1, 2] }).registered, null);
  assert.ok(ADVANCEMENT_PRESETS.every((preset) => preset.value.every((value) => value >= 2)));
  assert.deepEqual(Object.keys(CAMPAIGN_KEY), ['parliament', 'senate', 'presidential']);
});

test('сервіс налаштувань: запис, перезапис, читання, видалення, пошкоджений JSON', async () => {
  const db = await seededDb();
  const store = new SettingsStore({ db, now: () => 1234, newId: (n) => ulid(n) });
  assert.equal(await store.get('campaign.parliament'), null);
  await store.set('campaign.parliament', { system: 'hare', godMode: { noise: 2 } });
  assert.deepEqual(await store.get('campaign.parliament'), { system: 'hare', godMode: { noise: 2 } });
  await store.set('campaign.parliament', { system: 'dhondt' });
  assert.deepEqual(await store.get('campaign.parliament'), { system: 'dhondt' });
  assert.equal(parseChamberCampaign(await store.get('campaign.parliament')).system, 'dhondt');
  db.raw.prepare("UPDATE settings SET value_json = 'не json' WHERE key = 'campaign.parliament'").run();
  assert.equal(await store.get('campaign.parliament'), null);
  await store.remove('campaign.parliament');
  assert.equal(await store.get('campaign.parliament'), null);
});
