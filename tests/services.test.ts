import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  RegimeTransitionError,
  defaultCandidates,
  runParliamentElection,
  runPresidentialElection,
  runSenateElection,
} from '../src/engine/index.ts';
import type { ParliamentResult, PresidentialResult, SenateResult } from '../src/engine/index.ts';
import { ulid } from '../src/lib/ids.ts';
import { RulesError, createServices, registrySnapshot } from '../src/services/index.ts';
import { seededDb } from './db-node.ts';
import { seed, world } from './helpers.ts';

const w = world();
const snapshot = registrySnapshot(w.parties, w.people, w.regions, 'Президент');
const RULES = { threshold: 5, populationPerSeat: seed.rules.populationPerSeat, system: 'dhondt' } as const;

async function setup() {
  const db = await seededDb();
  let clock = 1_800_000_100_000;
  const services = createServices({ db, now: () => (clock += 1000), newId: (nowMs) => ulid(nowMs) });
  return { db, services };
}

const parliament = (seedValue: number): ParliamentResult => runParliamentElection({ seed: seedValue, regions: w.regions, parties: w.parties, rules: RULES });

// ---------------------------------------------------------------------------------------------
// Вибори: збереження, читання, Undo/Redo
// ---------------------------------------------------------------------------------------------

test('Палата: збереження пише всі таблиці, подію й дає точне читання', async () => {
  const { db, services } = await setup();
  const result = parliament(10);
  const id = await services.elections.commitParliament(result, snapshot);

  assert.equal(db.count('elections'), 1);
  assert.equal(db.count('election_regional'), 21 * 7);
  assert.equal(db.count('election_party_status'), 7);
  assert.equal(db.count('events'), 2); // «Світ створено» + вибори
  const loaded = await services.elections.load<ParliamentResult>(id);
  assert.ok(loaded);
  assert.deepEqual(loaded.result, JSON.parse(JSON.stringify(result)));
  assert.equal(loaded.summary.kind, 'parliament');
  assert.equal(loaded.summary.totalSeats, 314);
  assert.equal(loaded.summary.seed, 10);
  assert.equal(loaded.summary.engineVersion, 1);
  assert.equal(loaded.snapshot.parties.united_republic?.name, 'Єдина Республіка');

  const seatSum = db.raw.prepare('SELECT SUM(seats) AS n FROM election_party_status WHERE election_id = ?').get(id) as { n: number };
  assert.equal(seatSum.n, 314);
  const news = db.raw.prepare("SELECT title, body FROM events WHERE kind = 'election'").get() as { title: string; body: string };
  assert.equal(news.title, 'Вибори до Палати Делегацій');
  assert.match(news.body, /«.+»/);
  assert.match(news.body, /із 314/);
});

test('Палата: скасування прибирає вибори, дочірні рядки й подію, повтор усе повертає', async () => {
  const { db, services } = await setup();
  const result = parliament(11);
  const id = await services.elections.commitParliament(result, snapshot);
  assert.equal(await services.journal.undo(), 'Вибори до Палати Делегацій');
  assert.equal(db.count('elections'), 0);
  assert.equal(db.count('election_regional'), 0);
  assert.equal(db.count('election_party_status'), 0);
  assert.equal(db.count('events'), 1);
  await services.journal.redo();
  assert.equal(db.count('elections'), 1);
  assert.equal(db.count('election_regional'), 21 * 7);
  assert.deepEqual((await services.elections.load<ParliamentResult>(id))?.result, JSON.parse(JSON.stringify(result)));
});

test('Сенат: 42 місця у таблиці сенаторів і точне читання', async () => {
  const { db, services } = await setup();
  const result = runSenateElection({ seed: 3, regions: w.regions, parties: w.parties });
  const id = await services.elections.commitSenate(result, snapshot);
  assert.equal(db.count('election_senate_seats'), 42);
  assert.equal(db.count('election_regional'), 21 * 7);
  assert.deepEqual((await services.elections.load<SenateResult>(id))?.result, JSON.parse(JSON.stringify(result)));
  const news = db.raw.prepare("SELECT body FROM events WHERE kind = 'senate'").get() as { body: string };
  assert.match(news.body, /42 місць/);
});

test('Президент: туры зберігаються по регіонах, переможець у стовпцях, формулювання нейтральне до назви посади', async () => {
  const { db, services } = await setup();
  const result = runPresidentialElection({ seed: 4, regions: w.regions, candidates: defaultCandidates(w.parties, w.people) });
  const id = await services.elections.commitPresidential(result, { ...snapshot, headOfStateTitle: 'Вождь' });
  const row = db.raw.prepare('SELECT winner_person_id, winner_party_id FROM elections WHERE id = ?').get(id) as { winner_person_id: string; winner_party_id: string | null };
  assert.equal(row.winner_person_id, result.winnerId);
  assert.equal(row.winner_party_id, result.winnerPartyId);
  const expectedRows = result.rounds.reduce((sum, round) => sum + round.candidateIds.length * 21, 0);
  assert.equal(db.count('election_regional'), expectedRows);
  const news = db.raw.prepare("SELECT title, body FROM events WHERE ref_id = ?").get(id) as { title: string; body: string };
  assert.equal(news.title, 'Вибори: Вождь');
  assert.match(news.body, /посаду «Вождь»/);
  assert.deepEqual((await services.elections.load<PresidentialResult>(id))?.result, JSON.parse(JSON.stringify(result)));
});

test('список і останні вибори впорядковані за часом', async () => {
  const { services } = await setup();
  const first = await services.elections.commitParliament(parliament(1), snapshot);
  const second = await services.elections.commitParliament(parliament(2), snapshot);
  await services.elections.commitSenate(runSenateElection({ seed: 1, regions: w.regions, parties: w.parties }), snapshot);
  assert.deepEqual((await services.elections.list('parliament')).map((entry) => entry.id), [second, first]);
  assert.equal((await services.elections.latest('parliament'))?.id, second);
  assert.equal((await services.elections.list()).length, 3);
  assert.equal(await services.elections.latest('presidential'), null);
  assert.equal(await services.elections.load('немає'), null);
});

test('видалення виборів скасовується разом із посиланнями голосувань', async () => {
  const { db, services } = await setup();
  const id = await services.elections.commitParliament(parliament(5), snapshot);
  db.raw
    .prepare("INSERT INTO votes (id, kind, held_at, title, verdict, parliament_election_id, created_at) VALUES ('v1', 'bill', 1, 'Закон', 'passed', ?, 1)")
    .run(id);
  assert.equal(await services.elections.remove(id), true);
  assert.equal(db.count('elections'), 0);
  assert.equal(db.count('election_regional'), 0);
  const orphan = db.raw.prepare("SELECT parliament_election_id AS p FROM votes WHERE id = 'v1'").get() as { p: string | null };
  assert.equal(orphan.p, null);

  await services.journal.undo();
  assert.equal(db.count('elections'), 1);
  assert.equal(db.count('election_regional'), 21 * 7);
  assert.equal(db.count('election_party_status'), 7);
  const restored = db.raw.prepare("SELECT parliament_election_id AS p FROM votes WHERE id = 'v1'").get() as { p: string };
  assert.equal(restored.p, id);
  assert.deepEqual((await services.elections.load<ParliamentResult>(id))?.result, JSON.parse(JSON.stringify(parliament(5))));
  assert.equal(await services.elections.remove('немає такого'), false);
});

test('очищення архіву одного виду скасовується цілком', async () => {
  const { db, services } = await setup();
  await services.elections.commitParliament(parliament(1), snapshot);
  await services.elections.commitParliament(parliament(2), snapshot);
  const senate = await services.elections.commitSenate(runSenateElection({ seed: 1, regions: w.regions, parties: w.parties }), snapshot);
  assert.equal(await services.elections.clear('parliament'), 2);
  assert.equal(db.count('elections'), 1);
  assert.equal(await services.elections.clear('parliament'), 0);
  await services.journal.undo();
  assert.equal(db.count('elections'), 3);
  assert.equal(db.count('election_regional'), 21 * 7 * 3);
  assert.ok(await services.elections.load(senate));
});

// ---------------------------------------------------------------------------------------------
// Правила й режим держави
// ---------------------------------------------------------------------------------------------

test('правила: зміна, валідація, подія в журналі та скасування', async () => {
  const { db, services } = await setup();
  const before = await services.state.load();
  assert.equal(before.electionThreshold, 5);
  assert.equal(before.populationPerSeat, 50_000);

  const after = await services.state.updateRules({ electionThreshold: 7.5, populationPerSeat: 60_000, headOfStateTitle: '  Канцлер ' });
  assert.deepEqual([after.electionThreshold, after.populationPerSeat, after.headOfStateTitle], [7.5, 60_000, 'Канцлер']);
  assert.deepEqual(await services.state.load(), after);
  const event = db.raw.prepare("SELECT title, body FROM events WHERE kind = 'constitutional'").get() as { title: string; body: string };
  assert.equal(event.title, 'Змінено правила держави');
  assert.match(event.body, /поріг 5% → 7\.5%/);
  const seats = db.raw.prepare('SELECT SUM(seats) AS n FROM v_region_seats').get() as { n: number };
  assert.notEqual(seats.n, 314);

  await services.journal.undo();
  assert.deepEqual(await services.state.load(), before);
  assert.equal(db.count('events'), 1);
  await services.journal.redo();
  assert.deepEqual(await services.state.load(), after);

  const same = await services.state.updateRules({ electionThreshold: 7.5 });
  assert.deepEqual(same, after);
  assert.equal((await services.journal.history()).length, 1);
});

test('правила: некоректні значення відхиляються без змін', async () => {
  const { services } = await setup();
  const before = await services.state.load();
  await assert.rejects(services.state.updateRules({ electionThreshold: 101 }), RulesError);
  await assert.rejects(services.state.updateRules({ electionThreshold: Number.NaN }), RulesError);
  await assert.rejects(services.state.updateRules({ populationPerSeat: 0 }), RulesError);
  await assert.rejects(services.state.updateRules({ populationPerSeat: 1500.5 }), RulesError);
  await assert.rejects(services.state.updateRules({ headOfStateTitle: '   ' }), RulesError);
  await assert.rejects(services.state.updateRules({ headOfStateTitle: 'я'.repeat(61) }), RulesError);
  assert.deepEqual(await services.state.load(), before);
  assert.equal((await services.journal.history()).length, 0);
});

test('режим: воєнний стан, відновлення миру й повні наслідки в журналі подій', async () => {
  const { db, services } = await setup();
  const martial = await services.state.applyRegime({ type: 'set_security', to: 'martial' });
  assert.equal(martial.state.securityState, 'martial');
  assert.deepEqual(martial.effects, ['elections_suspended']);
  assert.equal((await services.state.load()).securityState, 'martial');
  const news = db.raw.prepare("SELECT title, body FROM events WHERE kind = 'security'").get() as { title: string; body: string };
  assert.equal(news.title, 'Оголошено воєнний стан');

  await services.state.applyRegime({ type: 'set_security', to: 'peace' });
  assert.equal((await services.state.load()).securityState, 'peace');
  await services.journal.undo();
  assert.equal((await services.state.load()).securityState, 'martial');
  await services.journal.undo();
  assert.equal((await services.state.load()).securityState, 'peace');
  assert.equal(db.count('events'), 1);
});

test('режим: диктатура, опір, повстання — переходи й скасування', async () => {
  const { db, services } = await setup();
  const seized = await services.state.applyRegime({ type: 'seize_power', leaderId: 'viktor_yanukovych', rulingPartyId: 'federal_liberation' }, { leader: 'Віктор Янукович', party: 'Федерально-Визвольна' });
  assert.deepEqual(seized.effects, ['elections_suspended', 'legislature_dissolved']);
  const state = await services.state.load();
  assert.equal(state.regime, 'authoritarian');
  assert.equal(state.leaderId, 'viktor_yanukovych');
  assert.equal(state.rulingPartyId, 'federal_liberation');
  const news = db.raw.prepare("SELECT body FROM events WHERE kind = 'regime'").get() as { body: string };
  assert.match(news.body, /Віктор Янукович/);
  assert.match(news.body, /Парламент розпущено/);

  await services.state.applyRegime({ type: 'resistance_grows', amount: 60 });
  const top = await services.state.applyRegime({ type: 'resistance_grows', amount: 60 });
  assert.equal(top.state.resistanceLevel, 100);
  assert.deepEqual(top.effects, ['uprising_threshold_reached']);
  assert.equal(db.count('events'), 3); // створення світу, диктатура, межа опору

  const restored = await services.state.applyRegime({ type: 'restore_democracy' });
  assert.deepEqual(restored.effects, ['elections_resumed', 'legislature_restored']);
  const after = await services.state.load();
  assert.deepEqual([after.regime, after.leaderId, after.resistanceLevel], ['democracy', null, 0]);

  await services.journal.undo();
  assert.equal((await services.state.load()).resistanceLevel, 100);
  await services.journal.undo();
  await services.journal.undo();
  assert.equal((await services.state.load()).resistanceLevel, 0);
  assert.equal((await services.state.load()).regime, 'authoritarian');
});

test('недопустимий перехід режиму нічого не змінює й не потрапляє в журнал', async () => {
  const { services } = await setup();
  const before = await services.state.load();
  await assert.rejects(services.state.applyRegime({ type: 'set_security', to: 'peace' }), RegimeTransitionError);
  await assert.rejects(services.state.applyRegime({ type: 'restore_democracy' }), RegimeTransitionError);
  await assert.rejects(services.state.applyRegime({ type: 'resistance_grows', amount: 5 }), RegimeTransitionError);
  assert.deepEqual(await services.state.load(), before);
  assert.equal((await services.journal.history()).length, 0);
});
