import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BILL_COORDINATES,
  BILL_GROUPS,
  HEAD_OF_STATE_TITLES,
  ProcedureError,
  SPECIAL,
  crisisApplies,
  defaultBillTitle,
  effectiveSupport,
  findBill,
  isEnacted,
  loyaltyChange,
  needsInitiator,
  nextAction,
  partySupport,
  planConsequences,
  qualifiedMajority,
  reduceProcedure,
  runHouseVote,
  runReferendum,
  runSenateVote,
  simpleMajority,
  verdictLabel,
  verdictOf,
  visibleBillGroups,
  votesNeeded,
} from '../src/engine/index.ts';
import type { ProcedureContext, ProcedureEvent, ProcedureState, SupportContext, VoterParty } from '../src/engine/index.ts';
import { world } from './helpers.ts';

const w = world();

const base: SupportContext = {
  category: null,
  initiator: null,
  relation: () => 'neutral',
  presidentPartyId: null,
  rulingPartyId: null,
  crisisUnity: false,
};
const party = (over: Partial<VoterParty> = {}): VoterParty => ({ id: 'p', economic: 0, social: 0, seats: 100, status: null, loyalty: null, ...over });

test('дані законопроєктів перенесено без втрат: 8 груп, 68 категорій, координати для кожної', () => {
  assert.equal(BILL_GROUPS.length, 8);
  const ids = BILL_GROUPS.flatMap((group) => group.categories.map((category) => category.id));
  assert.equal(ids.length, 68);
  assert.equal(new Set(ids).size, 68);
  for (const id of ids) assert.ok(BILL_COORDINATES[id], `координати ${id}`);
  assert.ok(HEAD_OF_STATE_TITLES.includes('Президент'));
  for (const special of Object.values(SPECIAL)) assert.ok(findBill(special), special);
  assert.equal(findBill('немає'), null);
});

test('групи за режимом: укази лише за диктатури, державний устрій лише без неї', () => {
  assert.ok(visibleBillGroups(true).every((group) => group.name !== 'Державний Устрій'));
  assert.ok(visibleBillGroups(false).every((group) => group.name !== 'Укази Вождя'));
  assert.ok(visibleBillGroups(true).some((group) => group.name === 'Укази Вождя'));
  assert.equal(needsInitiator('referendum'), false);
  assert.equal(needsInitiator('impeachment'), false);
  assert.equal(needsInitiator('no_confidence_vote'), false);
  assert.equal(needsInitiator('martial_law'), true);
  assert.equal(defaultBillTitle('no_confidence_vote', { headOfStateTitle: 'Президент' }), 'Вотум недовіри уряду');
  assert.match(defaultBillTitle('impeachment', { headOfStateTitle: 'Президент', presidentName: 'Іван' }) ?? '', /Президент Іван/);
  assert.match(defaultBillTitle('electoral_system_change', { headOfStateTitle: 'Президент', threshold: 7 }) ?? '', /7%/);
  assert.equal(defaultBillTitle('martial_law', { headOfStateTitle: 'Президент' }), null);
});

test('підтримка за ідеологією: збіг дає 95, найдальша точка 0, пояснення зберігає кроки', () => {
  const coords = BILL_COORDINATES.martial_law as { economic: number; social: number };
  const same = partySupport(party({ economic: coords.economic, social: coords.social }), { ...base, category: 'martial_law' });
  assert.equal(same.support, 95);
  assert.equal(same.steps[0]?.kind, 'base');
  const far = partySupport(party({ economic: -coords.economic * 10, social: -coords.social * 10 }), { ...base, category: 'martial_law' });
  assert.ok(far.support >= 0 && far.support < 5);
  const none = partySupport(party(), base);
  assert.equal(none.support, 50);
});

test('ініціатор змінює підтримку: коаліція +15/−10, опозиція +20/−15', () => {
  const c = { ...base, category: 'martial_law' };
  const raw = partySupport(party({ status: 'coalition' }), c).support;
  assert.equal(partySupport(party({ status: 'coalition' }), { ...c, initiator: 'coalition' }).support, Math.min(100, raw + 15));
  assert.equal(partySupport(party({ status: 'opposition' }), { ...c, initiator: 'coalition' }).support, Math.max(0, partySupport(party({ status: 'opposition' }), c).support - 10));
  assert.equal(partySupport(party({ status: 'opposition' }), { ...c, initiator: 'opposition' }).support, Math.min(100, partySupport(party({ status: 'opposition' }), c).support + 20));
  assert.equal(partySupport(party({ status: 'coalition' }), { ...c, initiator: 'opposition' }).support, Math.max(0, raw - 15));
  const explained = partySupport(party({ status: 'coalition' }), { ...c, initiator: 'coalition' });
  assert.ok(explained.steps.some((step) => step.kind === 'delta' && step.value === 15));
});

test('вотум недовіри, відновлення демократії й імпічмент мають власні формули', () => {
  assert.equal(partySupport(party({ status: 'opposition' }), { ...base, category: 'no_confidence_vote' }).support, 100);
  assert.equal(partySupport(party({ status: 'coalition', loyalty: 80 }), { ...base, category: 'no_confidence_vote' }).support, 20);
  assert.equal(partySupport(party({ status: 'coalition', loyalty: null }), { ...base, category: 'no_confidence_vote' }).support, 50);
  assert.equal(partySupport(party({ id: 'ruling' }), { ...base, category: 'restore_democracy', rulingPartyId: 'ruling' }).support, 0);
  assert.equal(partySupport(party({ id: 'other' }), { ...base, category: 'restore_democracy', rulingPartyId: 'ruling' }).support, 100);
  const relation = (_from: string, to: string) => (to === 'ally' ? 'ally' : to === 'rival' ? 'competitor' : 'neutral');
  const imp = (partyId: string, initiator: 'coalition' | 'opposition' | null = null) =>
    partySupport(party(), { ...base, category: 'impeachment', presidentPartyId: partyId, relation, initiator }).support;
  assert.equal(imp('ally'), 10);
  assert.equal(imp('rival'), 90);
  assert.equal(imp('x'), 50);
  assert.equal(imp('rival', 'opposition'), 100);
  assert.equal(imp('x', 'opposition'), 70);
});

test('кризова єдність зв’язує лише коаліцію й не діє на імпічмент та недовіру', () => {
  const c = { ...base, category: 'martial_law', crisisUnity: true };
  const coalition = partySupport(party({ status: 'coalition' }), c);
  assert.equal(coalition.support, 100);
  assert.equal(coalition.crisis, true);
  assert.equal(partySupport(party({ status: 'opposition' }), c).crisis, false);
  assert.equal(crisisApplies('impeachment'), false);
  assert.equal(partySupport(party({ status: 'coalition' }), { ...c, category: 'impeachment' }).crisis, false);
  assert.equal(effectiveSupport('for', 3), 100);
  assert.equal(effectiveSupport('against', 99), 0);
  assert.equal(effectiveSupport('percent', 42), 42);
});

const parties: VoterParty[] = [
  { id: 'a', economic: 0, social: 0, seats: 100, status: 'coalition', loyalty: 100 },
  { id: 'b', economic: 3, social: 3, seats: 60, status: 'opposition', loyalty: null },
  { id: 'c', economic: -3, social: 2, seats: 40, status: 'coalition', loyalty: 70 },
];

test('голосування Палати: відтворюється, голоси й бюлетені узгоджені, пороги працюють', () => {
  const input = { seed: 5, label: 'house', parties, modes: {}, support: { a: 80, b: 20, c: 60 }, crisisUnity: false, needed: 101 };
  const a = runHouseVote(input, true);
  assert.deepEqual(a, runHouseVote(input, true));
  assert.equal(a.total, 200);
  assert.equal(a.for + a.against, 200);
  assert.equal(a.ballots.length, 200);
  assert.equal(a.ballots.filter((ballot) => ballot.vote === 'for').length, a.for);
  assert.equal(a.passed, a.for >= 101);
  for (const faction of a.factions) {
    assert.equal(faction.for + faction.against, faction.seats);
    assert.equal(a.ballots.filter((ballot) => ballot.partyId === faction.partyId && ballot.vote === 'for').length, faction.for);
  }
  assert.notDeepEqual(a.ballots, runHouseVote({ ...input, seed: 6 }, true).ballots);
  assert.notDeepEqual(a.ballots, runHouseVote({ ...input, label: 'senate-override' }, true).ballots);
});

test('Режим Бога в голосуванні: «за», «проти» і власний відсоток перекривають формулу', () => {
  const input = { seed: 5, label: 'house', parties, support: { a: 0, b: 0, c: 0 }, crisisUnity: false, needed: 101 };
  const forced = runHouseVote({ ...input, modes: { a: 'for', b: 'for', c: 'against' } }, false);
  assert.deepEqual(forced.factions.map((faction) => [faction.partyId, faction.for]), [['a', 100], ['b', 60], ['c', 0]]);
  assert.equal(forced.passed, true);
  const against = runHouseVote({ ...input, modes: { a: 'against', b: 'against', c: 'against' } }, false);
  assert.equal(against.for, 0);
  assert.equal(against.passed, false);
  const high = runHouseVote({ ...input, support: { a: 100, b: 100, c: 100 }, modes: {} }, false);
  assert.ok(high.for > 150);
  const crisis = runHouseVote({ ...input, support: { a: 0, b: 0, c: 0 }, crisisUnity: true, modes: {} }, false);
  assert.deepEqual(crisis.factions.filter((faction) => faction.for === faction.seats).map((faction) => faction.partyId), ['a', 'c']);
  const crisisButGodMode = runHouseVote({ ...input, crisisUnity: true, modes: { a: 'against' } }, false);
  assert.equal(crisisButGodMode.factions.find((faction) => faction.partyId === 'a')?.for, 0);
});

test('лояльність: зміна за формулою оригіналу й оновлення лише для коаліції', () => {
  assert.equal(loyaltyChange(80, 80, 'percent'), 2);
  assert.equal(loyaltyChange(80, 70, 'percent'), 1);
  assert.equal(loyaltyChange(80, 30, 'percent'), -5);
  assert.equal(loyaltyChange(80, 80, 'for'), -3);
  const input = { seed: 5, label: 'house', parties, modes: { a: 'against' as const }, support: { a: 100, b: 10, c: 60 }, crisisUnity: false, needed: 101 };
  const withUpdate = runHouseVote(input, true);
  assert.deepEqual(Object.keys(withUpdate.loyalty).sort(), ['a', 'c']);
  assert.ok((withUpdate.loyalty.a ?? 100) < 100);
  assert.ok(Object.values(withUpdate.loyalty).every((value) => value >= 0 && value <= 100));
  assert.deepEqual(runHouseVote(input, false).loyalty, {});
});

test('Сенат: відтворюється, режими, кризова єдність і особлива вимога подолання вето', () => {
  const senators = ['a', 'a', 'a', 'b', 'b', 'c', 'c', 'c', 'c', 'c', 'a', 'b'];
  const statusOf = (id: string) => (id === 'b' ? 'opposition' : 'coalition') as 'coalition' | 'opposition';
  const input = { seed: 9, label: 'senate', senators, statusOf, modes: {}, support: { a: 50, b: 50, c: 50 }, crisisUnity: false, override: false, needed: simpleMajority(12) };
  const first = runSenateVote(input);
  assert.deepEqual(first, runSenateVote(input));
  assert.equal(first.total, 12);
  assert.equal(first.ballots.length, 12);
  assert.equal(first.for + first.against, 12);
  assert.equal(first.passed, first.for >= 7);
  const allFor = runSenateVote({ ...input, modes: { a: 'for', b: 'for', c: 'for' } });
  assert.equal(allFor.for, 12);
  const allAgainst = runSenateVote({ ...input, modes: { a: 'against', b: 'against', c: 'against' } });
  assert.equal(allAgainst.for, 0);
  assert.equal(allAgainst.passed, false);
  const high = runSenateVote({ ...input, support: { a: 100, b: 100, c: 100 } });
  assert.ok(high.for >= 9, 'за високої підтримки майже всі голосують «за»');
  const lowOverride = runSenateVote({ ...input, support: { a: 100, b: 100, c: 60 }, override: true, needed: qualifiedMajority(12) });
  assert.equal(lowOverride.factions.find((faction) => faction.partyId === 'c')?.for, 0);
  const crisis = runSenateVote({ ...input, support: { a: 0, b: 0, c: 0 }, crisisUnity: true });
  assert.equal(crisis.factions.find((faction) => faction.partyId === 'a')?.for, 4);
  assert.equal(crisis.factions.find((faction) => faction.partyId === 'b')?.for, 0);
  const crisisOverride = runSenateVote({ ...input, support: { a: 0, b: 0, c: 0 }, crisisUnity: true, override: true });
  assert.equal(crisisOverride.factions.find((faction) => faction.partyId === 'a')?.for, 0);
  assert.equal(runSenateVote({ ...input, senators: [] }).passed, false);
});

test('референдум: відтворюється, режими перекривають підтримку, поріг понад 50 % населення', () => {
  const partyIds = w.parties.map((entry) => entry.id);
  const input = { seed: 4, regions: w.regions, partyIds, modes: {}, support: Object.fromEntries(partyIds.map((id) => [id, 50])) };
  const a = runReferendum(input);
  assert.deepEqual(a, runReferendum(input));
  assert.equal(a.regions.length, 21);
  assert.ok(Math.abs(a.share - 50) < 6);
  assert.equal(a.total, w.regions.reduce((sum, region) => sum + region.population, 0));
  assert.deepEqual([...a.order].sort(), w.regions.map((region) => region.id).sort());
  for (const region of a.regions) assert.ok(region.yes >= 0 && region.yes <= region.population);
  const yes = runReferendum({ ...input, modes: Object.fromEntries(partyIds.map((id) => [id, 'for'])) });
  assert.equal(yes.passed, true);
  assert.ok(yes.share > 85);
  const no = runReferendum({ ...input, modes: Object.fromEntries(partyIds.map((id) => [id, 'against'])) });
  assert.equal(no.passed, false);
  assert.equal(no.yes, 0);
  assert.equal(runReferendum({ ...input, regions: [] }).passed, false);
});

test('пороги голосів', () => {
  assert.equal(votesNeeded(314, false), 158);
  assert.equal(votesNeeded(314, true), 210);
  assert.equal(votesNeeded(42, true), 28);
});

// ---------------------------------------------------------------------------------------------
// Процедура
// ---------------------------------------------------------------------------------------------

function walk(category: string, authoritarian: boolean, events: ProcedureEvent[]): { state: ProcedureState; trail: string[] } {
  const context: ProcedureContext = { category, authoritarian };
  let state: ProcedureState = 'idle';
  const trail: string[] = [nextAction(state, context)];
  for (const event of events) {
    state = reduceProcedure(state, event, context);
    trail.push(nextAction(state, context));
  }
  return { state, trail };
}

test('процедура закону: підпис', () => {
  const run = walk('martial_law', false, [{ type: 'house_result', passed: true }, { type: 'senate_result', passed: true }, { type: 'sign' }]);
  assert.equal(run.state, 'signed');
  assert.deepEqual(run.trail, ['house_vote', 'senate_vote', 'signature', 'finished']);
  assert.equal(verdictOf(run.state), 'signed');
});

test('процедура закону: вето подолано двома палатами, а також провал на кожному кроці', () => {
  const overridden = walk('martial_law', false, [
    { type: 'house_result', passed: true },
    { type: 'senate_result', passed: true },
    { type: 'veto' },
    { type: 'override_house_result', passed: true },
    { type: 'override_senate_result', passed: true },
  ]);
  assert.equal(overridden.state, 'veto_overridden');
  assert.deepEqual(overridden.trail, ['house_vote', 'senate_vote', 'signature', 'override_house', 'override_senate', 'finished']);
  assert.equal(walk('x', false, [{ type: 'house_result', passed: false }]).state, 'house_failed');
  assert.equal(walk('x', false, [{ type: 'house_result', passed: true }, { type: 'senate_result', passed: false }]).state, 'senate_failed');
  assert.equal(
    walk('x', false, [{ type: 'house_result', passed: true }, { type: 'senate_result', passed: true }, { type: 'veto' }, { type: 'override_house_result', passed: false }]).state,
    'veto_sustained',
  );
  assert.equal(
    walk('x', false, [
      { type: 'house_result', passed: true },
      { type: 'senate_result', passed: true },
      { type: 'veto' },
      { type: 'override_house_result', passed: true },
      { type: 'override_senate_result', passed: false },
    ]).state,
    'veto_sustained',
  );
  assert.equal(verdictOf('vetoed'), 'vetoed');
});

test('процедура: указ диктатора не потребує підпису, референдум, недовіра, імпічмент', () => {
  const decree = walk('martial_law', true, [{ type: 'house_result', passed: true }, { type: 'senate_result', passed: true }]);
  assert.equal(decree.state, 'decree_enacted');
  assert.equal(verdictOf(decree.state), 'decree_enacted');
  assert.equal(walk('referendum', false, [{ type: 'referendum_result', passed: true }]).state, 'referendum_passed');
  assert.deepEqual(walk('referendum', false, [{ type: 'referendum_result', passed: false }]).trail, ['referendum', 'finished']);
  assert.equal(walk('no_confidence_vote', false, [{ type: 'no_confidence_result', passed: true }]).state, 'government_fell');
  assert.equal(walk('no_confidence_vote', false, [{ type: 'no_confidence_result', passed: false }]).state, 'government_survived');
  const impeached = walk('impeachment', false, [{ type: 'impeachment_house_result', passed: true }, { type: 'impeachment_senate_result', passed: true }]);
  assert.equal(impeached.state, 'impeached');
  assert.deepEqual(impeached.trail, ['impeachment_house', 'impeachment_senate', 'finished']);
  assert.equal(verdictOf(walk('impeachment', false, [{ type: 'impeachment_house_result', passed: false }]).state), 'impeachment_failed');
  assert.equal(verdictOf(walk('impeachment', false, [{ type: 'impeachment_house_result', passed: true }, { type: 'impeachment_senate_result', passed: false }]).state), 'impeachment_failed');
});

test('процедура відхиляє недопустимі переходи', () => {
  const ctx = (category: string): ProcedureContext => ({ category, authoritarian: false });
  assert.throws(() => reduceProcedure('idle', { type: 'sign' }, ctx('x')), ProcedureError);
  assert.throws(() => reduceProcedure('idle', { type: 'senate_result', passed: true }, ctx('x')), ProcedureError);
  assert.throws(() => reduceProcedure('house_passed', { type: 'house_result', passed: true }, ctx('x')), ProcedureError);
  assert.throws(() => reduceProcedure('idle', { type: 'house_result', passed: true }, ctx('referendum')), ProcedureError);
  assert.throws(() => reduceProcedure('idle', { type: 'house_result', passed: true }, ctx('impeachment')), ProcedureError);
  assert.throws(() => reduceProcedure('idle', { type: 'referendum_result', passed: true }, ctx('x')), ProcedureError);
  assert.throws(() => reduceProcedure('idle', { type: 'no_confidence_result', passed: true }, ctx('x')), ProcedureError);
  assert.throws(() => reduceProcedure('signed', { type: 'veto' }, ctx('x')), ProcedureError);
  assert.throws(() => reduceProcedure('idle', { type: 'impeachment_senate_result', passed: true }, ctx('impeachment')), ProcedureError);
  assert.equal(verdictOf('idle'), null);
  assert.equal(verdictOf('house_passed'), null);
  assert.equal(nextAction('signed', ctx('x')), 'finished');
});

test('вердикти: підписи містять назву посади, чинними є лише чотири', () => {
  assert.equal(verdictLabel('signed', 'Канцлер'), 'Підписано: Канцлер');
  assert.equal(verdictLabel('house_failed', 'Президент'), 'Рішення не прийнято');
  const all = ['house_failed', 'senate_failed', 'signed', 'vetoed', 'veto_overridden', 'veto_sustained', 'decree_enacted', 'referendum_passed', 'referendum_failed', 'impeached', 'impeachment_failed', 'government_fell', 'government_survived'] as const;
  assert.deepEqual(all.filter((verdict) => isEnacted(verdict)), ['signed', 'veto_overridden', 'decree_enacted', 'referendum_passed']);
  for (const verdict of all) assert.ok(verdictLabel(verdict, 'Президент').length > 0);
});

// ---------------------------------------------------------------------------------------------
// Наслідки
// ---------------------------------------------------------------------------------------------

const peace = { regime: 'democracy', security: 'peace', leaderId: null, rulingPartyId: null, resistance: 0 } as const;
const dictator = { regime: 'authoritarian', security: 'peace', leaderId: 'l', rulingPartyId: 'r', resistance: 10 } as const;

test('наслідки: нічого без набрання чинності', () => {
  assert.deepEqual(planConsequences({ category: 'martial_law', verdict: 'house_failed', regime: peace }), { consequences: [], blocked: null });
  assert.deepEqual(planConsequences({ category: 'martial_law', verdict: 'vetoed', regime: peace }).consequences, []);
});

test('наслідки: перенос столиці, поріг, анексія', () => {
  assert.deepEqual(planConsequences({ category: 'move_capital', verdict: 'signed', regime: peace, extra: { targetRegionId: 'bank' } }).consequences, [{ type: 'move_capital', regionId: 'bank' }]);
  assert.deepEqual(planConsequences({ category: 'move_capital', verdict: 'signed', regime: peace, extra: {} }).consequences, []);
  assert.deepEqual(planConsequences({ category: 'electoral_system_change', verdict: 'signed', regime: peace, extra: { newThreshold: 7 } }).consequences, [{ type: 'set_threshold', value: 7 }]);
  assert.deepEqual(planConsequences({ category: 'constitutional_reform', verdict: 'veto_overridden', regime: peace, extra: { newThreshold: 0 } }).consequences, [{ type: 'set_threshold', value: 0 }]);
  assert.deepEqual(planConsequences({ category: 'annexation', verdict: 'signed', regime: peace }).consequences, [{ type: 'annexation_pending' }]);
});

test('наслідки: воєнний стан і надзвичайний стан за правилами оригіналу', () => {
  const run = (category: string, security: 'peace' | 'emergency' | 'martial') =>
    planConsequences({ category, verdict: 'signed', regime: { ...peace, security } }).consequences;
  assert.deepEqual(run('martial_law', 'peace'), [{ type: 'set_security', to: 'martial' }]);
  assert.deepEqual(run('martial_law', 'martial'), []);
  assert.deepEqual(run('cancel_martial_law', 'martial'), [{ type: 'set_security', to: 'peace' }]);
  assert.deepEqual(run('cancel_martial_law', 'peace'), []);
  assert.deepEqual(run('state_of_emergency', 'peace'), [{ type: 'set_security', to: 'emergency' }]);
  assert.deepEqual(run('state_of_emergency', 'martial'), []);
  assert.deepEqual(run('cancel_state_of_emergency', 'emergency'), [{ type: 'set_security', to: 'peace' }]);
  assert.deepEqual(run('cancel_state_of_emergency', 'martial'), []);
});

test('наслідки: захоплення влади, указ диктатора й відновлення демократії', () => {
  const grab = planConsequences({ category: 'authoritarian_power_grab', verdict: 'signed', regime: peace, president: { personId: 'p', partyId: 'party' } });
  assert.deepEqual(grab.consequences, [{ type: 'seize_power', leaderId: 'p', rulingPartyId: 'party' }]);
  assert.match(planConsequences({ category: 'authoritarian_power_grab', verdict: 'signed', regime: peace, president: null }).blocked ?? '', /глава держави/);
  assert.match(planConsequences({ category: 'authoritarian_power_grab', verdict: 'signed', regime: peace, president: { personId: 'p', partyId: null } }).blocked ?? '', /партію/);
  assert.match(planConsequences({ category: 'authoritarian_power_grab', verdict: 'decree_enacted', regime: dictator, president: { personId: 'p', partyId: 'x' } }).blocked ?? '', /уже/);
  assert.deepEqual(planConsequences({ category: 'martial_law', verdict: 'decree_enacted', regime: dictator }).consequences, [{ type: 'set_security', to: 'martial' }, { type: 'decree', resistanceDelta: 5 }]);
  assert.deepEqual(planConsequences({ category: 'restore_democracy', verdict: 'decree_enacted', regime: dictator }).consequences, [{ type: 'restore_democracy' }]);
});
