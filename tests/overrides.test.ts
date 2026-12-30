import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MODIFIERS,
  applyModifier,
  candidateAdjust,
  emptyGodMode,
  neutralAdjust,
  neutralCandidate,
  parseGodMode,
  partyAdjust,
  reinstate,
  resetEffects,
  setInfluence,
  setNationalTurnout,
  setNoise,
  setRating,
  setRegionShift,
  setRegionTurnout,
  withCandidateAdjust,
  withPartyAdjust,
  withdraw,
} from '../src/engine/overrides.ts';
import { createRng } from '../src/engine/rng.ts';

test('усі 12 оригінальних модифікаторів збережені зі своїми значеннями', () => {
  const originals = MODIFIERS.filter((modifier) => modifier.original);
  assert.equal(originals.length, 12);
  const byId = new Map(MODIFIERS.map((modifier) => [modifier.id, modifier.value]));
  assert.equal(byId.get('TURBO_MODE'), 20);
  assert.equal(byId.get('OLIGARCH_MONEY'), 12);
  assert.equal(byId.get('DEBATE_WIN'), 8);
  assert.equal(byId.get('POPULISM'), 5);
  assert.equal(byId.get('BUCKWHEAT'), 3);
  assert.equal(byId.get('SCANDAL'), -15);
  assert.equal(byId.get('COMPROMAT'), -10);
  assert.equal(byId.get('PROTESTS'), -12);
  assert.equal(byId.get('ADMIN_PRESSURE'), -8);
  assert.equal(byId.get('GAFFE'), -5);
  assert.equal(new Set(MODIFIERS.map((modifier) => modifier.id)).size, MODIFIERS.length);
});

test('модифікатори сумуються й не змінюють вихідний об’єкт', () => {
  const rng = createRng(1);
  const start = neutralAdjust();
  const once = applyModifier(start, 'TURBO_MODE', rng);
  const twice = applyModifier(once, 'SCANDAL', rng);
  assert.equal(start.modifier, 0);
  assert.equal(once.modifier, 20);
  assert.equal(twice.modifier, 5);
  assert.deepEqual(twice.log.map((entry) => entry.id), ['TURBO_MODE', 'SCANDAL']);
});

test('«Темна конячка» дає -5…+25 і відтворюється за сідом', () => {
  const values = new Set<number>();
  for (let seed = 0; seed < 400; seed++) {
    const result = applyModifier(neutralAdjust(), 'DARK_HORSE', createRng(seed));
    assert.ok(result.modifier >= -5 && result.modifier <= 25);
    values.add(result.modifier);
    assert.equal(result.log[0]?.applied, result.modifier);
  }
  assert.ok(values.size > 20);
  assert.equal(applyModifier(neutralAdjust(), 'DARK_HORSE', createRng(8)).modifier, applyModifier(neutralAdjust(), 'DARK_HORSE', createRng(8)).modifier);
});

test('зняття з виборів тепер явний статус, а не −999', () => {
  const rng = createRng(3);
  const removed = applyModifier(neutralCandidate(), 'WITHDRAWAL', rng);
  assert.equal(removed.status, 'withdrawn');
  assert.equal(removed.modifier, 0);
  assert.equal(removed.rating, 50);
  assert.equal(reinstate(removed).status, 'running');
  assert.equal(withdraw(neutralAdjust()).status, 'withdrawn');
});

test('вплив, рейтинг, шум і явка обмежуються розумними межами', () => {
  assert.equal(setInfluence(neutralAdjust(), 500).influence, 100);
  assert.equal(setInfluence(neutralAdjust(), -500).influence, -100);
  assert.equal(setInfluence(neutralAdjust(), Number.NaN).influence, 0);
  assert.equal(setRating(neutralCandidate(), 150).rating, 100);
  assert.equal(setRating(neutralCandidate(), -3).rating, 0);
  assert.equal(setNoise(emptyGodMode(), 9).noise, 3);
  assert.equal(setNoise(emptyGodMode(), -1).noise, 0);
  assert.equal(setNationalTurnout(emptyGodMode(), 1.4).turnout.national, 1);
  assert.equal(setNationalTurnout(setNationalTurnout(emptyGodMode(), 0.5), null).turnout.national, null);
  const regional = setRegionTurnout(emptyGodMode(), 'north_bug', 0.4);
  assert.equal(regional.turnout.byRegion.north_bug, 0.4);
  assert.deepEqual(setRegionTurnout(regional, 'north_bug', null).turnout.byRegion, {});
});

test('скидання ефектів лишає рейтинг і статус участі', () => {
  const rng = createRng(2);
  let adjust = applyModifier(setRating(neutralCandidate(), 70), 'POPULISM', rng);
  adjust = setInfluence(withdraw(adjust), 12);
  const cleared = resetEffects(adjust);
  assert.equal(cleared.rating, 70);
  assert.equal(cleared.status, 'withdrawn');
  assert.equal(cleared.influence, 0);
  assert.equal(cleared.modifier, 0);
  assert.deepEqual(cleared.log, []);
});

test('ручний зсув регіону додається й прибирається разом із порожніми записами', () => {
  const shifted = setRegionShift(emptyGodMode(), 'north_bug', 'royal_party', 7);
  assert.deepEqual(shifted.regionShift, { north_bug: { royal_party: 7 } });
  assert.deepEqual(setRegionShift(shifted, 'north_bug', 'royal_party', 0).regionShift, {});
});

test('доступ до налаштувань за замовчуванням і запис за id', () => {
  const gm = withCandidateAdjust(withPartyAdjust(emptyGodMode(), 'p1', setInfluence(neutralAdjust(), 5)), 'c1', setRating(neutralCandidate(), 80));
  assert.equal(partyAdjust(gm, 'p1').influence, 5);
  assert.equal(partyAdjust(gm, 'unknown').influence, 0);
  assert.equal(candidateAdjust(gm, 'c1').rating, 80);
  assert.equal(candidateAdjust(gm, 'unknown').rating, 50);
});

test('parseGodMode відновлює збережений JSON і відсікає сміття', () => {
  const gm = withPartyAdjust(emptyGodMode(), 'p1', setInfluence(neutralAdjust(), 9));
  assert.deepEqual(parseGodMode(JSON.parse(JSON.stringify(gm))), gm);
  assert.deepEqual(parseGodMode(null), emptyGodMode());
  assert.deepEqual(parseGodMode('junk'), emptyGodMode());
  const dirty = parseGodMode({
    parties: { p: { status: 'withdrawn', influence: 9999, modifier: -9999, log: [{ id: 'NOPE', applied: 1 }, { id: 'GAFFE', applied: -5 }, 7] } },
    candidates: { c: { rating: 400, influence: 'x' } },
    turnout: { national: 4, byRegion: { a: 0.5, b: 'x', c: -2 } },
    noise: 100,
    regionShift: { r: { p: 5000, q: 0, z: 'x' }, empty: {}, bad: 3 },
  });
  assert.equal(dirty.parties.p?.status, 'withdrawn');
  assert.equal(dirty.parties.p?.influence, 100);
  assert.equal(dirty.parties.p?.modifier, -300);
  assert.deepEqual(dirty.parties.p?.log, [{ id: 'GAFFE', applied: -5 }]);
  assert.equal(dirty.candidates.c?.rating, 100);
  assert.equal(dirty.candidates.c?.influence, 0);
  assert.equal(dirty.turnout.national, 1);
  assert.deepEqual(dirty.turnout.byRegion, { a: 0.5, c: 0 });
  assert.equal(dirty.noise, 3);
  assert.deepEqual(dirty.regionShift, { r: { p: 100 } });
});
