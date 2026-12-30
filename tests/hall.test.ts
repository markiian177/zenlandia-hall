import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultCandidates, runParliamentElection, runPresidentialElection, simpleMajority } from '../src/engine/index.ts';
import type { ParliamentResult, PresidentialResult } from '../src/engine/index.ts';
import { ulid } from '../src/lib/ids.ts';
import { GovernmentError, createServices, registrySnapshot } from '../src/services/index.ts';
import type { StageRecord, VoteRecordSpec } from '../src/services/index.ts';
import { seededDb } from './db-node.ts';
import type { NodeDb } from './db-node.ts';
import { seed, world } from './helpers.ts';

const w = world();
const snapshot = registrySnapshot(w.parties, w.people, w.regions, 'Президент');
const RULES = { threshold: 5, populationPerSeat: seed.rules.populationPerSeat, system: 'dhondt' } as const;

async function setup() {
  const db = await seededDb();
  let clock = 1_800_000_300_000;
  const services = createServices({ db, now: () => (clock += 1000), newId: (n) => ulid(n) });
  const parliament: ParliamentResult = runParliamentElection({ seed: 21, regions: w.regions, parties: w.parties, rules: RULES });
  const parliamentId = await services.elections.commitParliament(parliament, snapshot);
  return { db, services, parliament, parliamentId };
}

function biggest(parliament: ParliamentResult, count: number): string[] {
  return [...parliament.partyOrder].sort((a, b) => (parliament.national.seats[b] ?? 0) - (parliament.national.seats[a] ?? 0)).slice(0, count);
}

const stage = (name: StageRecord['stage'], chamber: 'house' | 'senate', votesFor: number, against: number): StageRecord => ({
  stage: name,
  chamber,
  for: votesFor,
  against,
  total: votesFor + against,
  needed: Math.floor((votesFor + against) / 2) + 1,
  factions: [{ partyId: 'royal_party', seats: votesFor + against, for: votesFor, against, mode: 'percent' }],
});

const bill = (over: Partial<VoteRecordSpec>): VoteRecordSpec => ({
  kind: 'bill',
  title: 'Тестовий закон',
  body: '',
  category: 'martial_law',
  initiator: 'coalition',
  verdict: 'signed',
  parliamentElectionId: null,
  presidentElectionId: null,
  stages: [stage('house', 'house', 180, 134), stage('senate', 'senate', 25, 17)],
  ...over,
});

const stateRow = (db: NodeDb) => db.raw.prepare('SELECT regime, security_state, leader_id, ruling_party_id, resistance_level, election_threshold FROM world_state').get();

// ---------------------------------------------------------------------------------------------
// Уряд
// ---------------------------------------------------------------------------------------------

test('уряд: чинна палата без коаліції, формування коаліції з перевіркою більшості й Undo', async () => {
  const { db, services, parliament, parliamentId } = await setup();
  const current = await services.government.current();
  assert.ok(current);
  assert.equal(current.electionId, parliamentId);
  assert.equal(current.formed, false);
  assert.equal(current.totalSeats, 314);
  assert.ok(current.parties.every((party) => party.status === null && party.loyalty === null));
  assert.deepEqual(current.parties.map((party) => party.seats), [...current.parties.map((party) => party.seats)].sort((a, b) => b - a));

  const smallest = [...parliament.partyOrder].sort((a, b) => (parliament.national.seats[a] ?? 0) - (parliament.national.seats[b] ?? 0))[0] as string;
  await assert.rejects(services.government.formCoalition(parliamentId, [smallest]), GovernmentError);
  await assert.rejects(services.government.formCoalition(parliamentId, []), GovernmentError);
  await assert.rejects(services.government.formCoalition(parliamentId, ['немає такої']), /немає в цій палаті/);
  await assert.rejects(services.government.formCoalition('нема', ['royal_party']), /не знайдено/);

  const all = parliament.partyOrder.filter((id) => (parliament.national.seats[id] ?? 0) > 0);
  const members = biggest(parliament, 3).filter((id) => all.includes(id));
  const seats = members.reduce((sum, id) => sum + (parliament.national.seats[id] ?? 0), 0);
  assert.ok(seats >= simpleMajority(314), 'три найбільші мають більшість у цьому сіді');
  await services.government.formCoalition(parliamentId, members, { royal_party: 'Королівська партія' });

  const formed = await services.government.current();
  assert.equal(formed?.formed, true);
  for (const party of formed?.parties ?? []) {
    if (party.seats === 0) continue;
    assert.equal(party.status, members.includes(party.partyId) ? 'coalition' : 'opposition');
    assert.equal(party.loyalty, members.includes(party.partyId) ? 100 : null);
  }
  const news = db.raw.prepare("SELECT title, body FROM events WHERE kind = 'government'").get() as { title: string; body: string };
  assert.equal(news.title, 'Сформовано уряд');
  assert.match(news.body, /Мандатів: \d+ із 314/);

  await services.journal.undo();
  const undone = await services.government.current();
  assert.equal(undone?.formed, false);
  assert.ok(undone?.parties.every((party) => party.status === null && party.loyalty === null));
  assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM events WHERE kind = 'government'").get()?.n, 0);
});

test('уряд: чинний президент — переможець без імпічменту; розпущена палата не чинна', async () => {
  const { db, services } = await setup();
  assert.equal(await services.government.currentPresident(), null);
  const result: PresidentialResult = runPresidentialElection({ seed: 7, regions: w.regions, candidates: defaultCandidates(w.parties, w.people) });
  const id = await services.elections.commitPresidential(result, snapshot);
  const president = await services.government.currentPresident();
  assert.deepEqual([president?.electionId, president?.personId, president?.partyId], [id, result.winnerId, result.winnerPartyId]);
  db.raw.prepare("UPDATE elections SET status = 'impeached' WHERE id = ?").run(id);
  assert.equal(await services.government.currentPresident(), null);
  db.raw.prepare("UPDATE elections SET status = 'dissolved' WHERE kind = 'parliament'").run();
  assert.equal(await services.government.current(), null);
});

// ---------------------------------------------------------------------------------------------
// Збереження голосувань
// ---------------------------------------------------------------------------------------------

test('закон: результат, підсумки, розбивка за фракціями й подія; Undo прибирає все', async () => {
  const { db, services } = await setup();
  const before = db.count('events');
  const result = await services.votes.record(bill({ title: 'Про воєнний стан', category: 'martial_law', names: {} }));
  assert.deepEqual(result.consequences, [{ type: 'set_security', to: 'martial' }]);
  assert.equal(result.blocked, null);
  const vote = db.raw.prepare('SELECT * FROM votes WHERE id = ?').get(result.voteId) as Record<string, unknown>;
  assert.equal(vote.verdict, 'signed');
  assert.equal(vote.kind, 'bill');
  assert.equal(vote.initiator, 'coalition');
  assert.equal(db.count('vote_tallies'), 2);
  assert.equal(db.count('vote_breakdowns'), 2);
  assert.equal((db.raw.prepare("SELECT security_state AS s FROM world_state").get() as { s: string }).s, 'martial');
  const news = db.raw.prepare("SELECT title, body FROM events WHERE ref_id = ?").get(result.voteId) as { title: string; body: string };
  assert.equal(news.title, 'Закон «Про воєнний стан»: Підписано: Президент');
  assert.match(news.body, /Палата: за 180, проти 134; Сенат: за 25, проти 17/);
  assert.equal(db.count('events'), before + 2);
  assert.deepEqual((await services.votes.list())[0]?.verdict, 'signed');

  await services.journal.undo();
  assert.equal(db.count('votes'), 0);
  assert.equal(db.count('vote_tallies'), 0);
  assert.equal(db.count('vote_breakdowns'), 0);
  assert.equal(db.count('events'), before);
  assert.equal((db.raw.prepare("SELECT security_state AS s FROM world_state").get() as { s: string }).s, 'peace');
  await services.journal.redo();
  assert.equal(db.count('votes'), 1);
  assert.equal((db.raw.prepare("SELECT security_state AS s FROM world_state").get() as { s: string }).s, 'martial');
});

test('закон, що провалився, не має наслідків; вето й подолання зберігаються в extra_json', async () => {
  const { db, services } = await setup();
  const failed = await services.votes.record(bill({ verdict: 'house_failed', stages: [stage('house', 'house', 100, 214)] }));
  assert.deepEqual(failed.consequences, []);
  assert.equal((db.raw.prepare('SELECT security_state AS s FROM world_state').get() as { s: string }).s, 'peace');
  assert.equal(db.count('vote_tallies'), 1);

  const overridden = await services.votes.record(
    bill({
      verdict: 'veto_overridden',
      category: 'state_of_emergency',
      stages: [stage('house', 'house', 180, 134), stage('senate', 'senate', 25, 17), stage('override_house', 'house', 220, 94), stage('override_senate', 'senate', 30, 12)],
    }),
  );
  assert.deepEqual(overridden.consequences, [{ type: 'set_security', to: 'emergency' }]);
  const rows = db.raw.prepare('SELECT chamber, votes_for FROM vote_tallies WHERE vote_id = ? ORDER BY chamber').all(overridden.voteId) as { chamber: string; votes_for: number }[];
  assert.deepEqual(rows.map((row) => [row.chamber, row.votes_for]), [['house', 180], ['senate', 25]]);
  const extra = JSON.parse((db.raw.prepare('SELECT extra_json AS e FROM votes WHERE id = ?').get(overridden.voteId) as { e: string }).e) as { stages: StageRecord[] };
  assert.equal(extra.stages.length, 4);
  assert.equal(extra.stages[2]?.stage, 'override_house');
});

test('перенос столиці й зміна порога: наслідки застосовуються й скасовуються', async () => {
  const { db, services } = await setup();
  const capital = () => (db.raw.prepare('SELECT id FROM regions WHERE is_capital = 1').get() as { id: string }).id;
  assert.equal(capital(), 'capital');
  await services.votes.record(bill({ category: 'move_capital', extra: { targetRegionId: 'bank' }, names: { bank: 'Банківський Квартал' } }));
  assert.equal(capital(), 'bank');
  assert.match((db.raw.prepare("SELECT body FROM events WHERE title = 'Столицю перенесено'").get() as { body: string }).body, /Банківський Квартал/);
  await services.journal.undo();
  assert.equal(capital(), 'capital');
  assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM events WHERE title = 'Столицю перенесено'").get()?.n, 0);

  const missing = await services.votes.record(bill({ category: 'move_capital', extra: { targetRegionId: 'немає' } }));
  assert.match(missing.notes[0] ?? '', /не знайдено/);
  assert.equal(capital(), 'capital');

  await services.votes.record(bill({ category: 'electoral_system_change', extra: { newThreshold: 9 } }));
  assert.equal((await services.state.load()).electionThreshold, 9);
  await services.journal.undo();
  assert.equal((await services.state.load()).electionThreshold, 5);
  const same = await services.votes.record(bill({ category: 'constitutional_reform', extra: { newThreshold: 5 } }));
  assert.deepEqual(same.notes, []);
});

test('лояльність коаліції оновлюється разом із голосуванням і відкочується', async () => {
  const { db, services, parliament, parliamentId } = await setup();
  const members = biggest(parliament, 3);
  await services.government.formCoalition(parliamentId, members);
  const first = members[0] as string;
  await services.votes.record(bill({ parliamentElectionId: parliamentId, loyalty: { [first]: 83 } }));
  assert.equal((await services.government.current())?.parties.find((party) => party.partyId === first)?.loyalty, 83);
  await services.journal.undo();
  assert.equal((await services.government.current())?.parties.find((party) => party.partyId === first)?.loyalty, 100);
  assert.equal(db.count('votes'), 0);
});

test('вотум недовіри: уряд падає, палата розпущена, а Undo її повертає', async () => {
  const { db, services, parliament, parliamentId } = await setup();
  await services.government.formCoalition(parliamentId, biggest(parliament, 3));
  const fell = await services.votes.record({
    kind: 'no_confidence',
    title: 'Вотум недовіри уряду',
    body: '',
    category: 'no_confidence_vote',
    initiator: null,
    verdict: 'government_fell',
    parliamentElectionId: parliamentId,
    presidentElectionId: null,
    stages: [stage('house', 'house', 200, 114)],
  });
  assert.deepEqual(fell.consequences, []);
  assert.equal(await services.government.current(), null);
  const row = db.raw.prepare('SELECT status, government_formed AS formed FROM elections WHERE id = ?').get(parliamentId) as { status: string; formed: number };
  assert.deepEqual({ ...row }, { status: 'dissolved', formed: 0 });
  assert.equal(db.raw.prepare("SELECT kind FROM votes").get()?.kind, 'no_confidence');
  assert.match((db.raw.prepare("SELECT title FROM events WHERE kind = 'government' AND ref_kind = 'vote'").get() as { title: string }).title, /Уряд відправлено у відставку/);

  await services.journal.undo();
  const back = await services.government.current();
  assert.equal(back?.electionId, parliamentId);
  assert.equal(back?.formed, true);

  const survived = await services.votes.record({
    kind: 'no_confidence',
    title: 'Вотум недовіри уряду',
    body: '',
    category: 'no_confidence_vote',
    initiator: null,
    verdict: 'government_survived',
    parliamentElectionId: parliamentId,
    presidentElectionId: null,
    stages: [stage('house', 'house', 100, 214)],
  });
  assert.ok(survived.voteId);
  assert.ok(await services.government.current());
});

test('імпічмент: президент відсторонений, Undo повертає його', async () => {
  const { services } = await setup();
  const president = await services.elections.commitPresidential(runPresidentialElection({ seed: 3, regions: w.regions, candidates: defaultCandidates(w.parties, w.people) }), snapshot);
  assert.ok(await services.government.currentPresident());
  await services.votes.record({
    kind: 'impeachment',
    title: 'Імпічмент',
    body: '',
    category: 'impeachment',
    initiator: 'opposition',
    verdict: 'impeached',
    parliamentElectionId: null,
    presidentElectionId: president,
    stages: [stage('impeachment_house', 'house', 220, 94), stage('impeachment_senate', 'senate', 30, 12)],
  });
  assert.equal(await services.government.currentPresident(), null);
  await services.journal.undo();
  assert.equal((await services.government.currentPresident())?.electionId, president);

  await services.votes.record({
    kind: 'impeachment',
    title: 'Імпічмент',
    body: '',
    category: 'impeachment',
    initiator: 'opposition',
    verdict: 'impeachment_failed',
    parliamentElectionId: null,
    presidentElectionId: president,
    stages: [stage('impeachment_house', 'house', 100, 214)],
  });
  assert.ok(await services.government.currentPresident());
});

test('захоплення влади, указ диктатора з опором і відновлення демократії', async () => {
  const { db, services } = await setup();
  const blocked = await services.votes.record(bill({ category: 'authoritarian_power_grab', president: null }));
  assert.deepEqual(blocked.consequences, []);
  assert.match(blocked.blocked ?? '', /глава держави/);
  assert.equal((await services.state.load()).regime, 'democracy');
  assert.equal(db.count('votes'), 1);

  const before = stateRow(db);
  await services.votes.record(
    bill({ category: 'authoritarian_power_grab', president: { personId: 'viktor_yanukovych', partyId: 'federal_liberation' }, names: { viktor_yanukovych: 'Віктор Янукович', federal_liberation: 'Федеральна Визвольна' } }),
  );
  const dictator = await services.state.load();
  assert.deepEqual([dictator.regime, dictator.leaderId, dictator.rulingPartyId], ['authoritarian', 'viktor_yanukovych', 'federal_liberation']);
  assert.match((db.raw.prepare("SELECT body FROM events WHERE kind = 'regime'").get() as { body: string }).body, /Віктор Янукович/);

  await services.votes.record(bill({ kind: 'decree', category: 'martial_law', verdict: 'decree_enacted' }));
  const afterDecree = await services.state.load();
  assert.equal(afterDecree.securityState, 'martial');
  assert.equal(afterDecree.resistanceLevel, 5);

  await services.votes.record(bill({ kind: 'decree', category: 'restore_democracy', verdict: 'decree_enacted' }));
  const restored = await services.state.load();
  assert.deepEqual([restored.regime, restored.leaderId, restored.resistanceLevel], ['democracy', null, 0]);

  await services.journal.undo();
  await services.journal.undo();
  await services.journal.undo();
  assert.deepEqual(stateRow(db), before);
});

test('референдум зберігає підсумок, не чіпаючи палат', async () => {
  const { db, services } = await setup();
  const result = await services.votes.record({
    kind: 'referendum',
    title: 'Референдум',
    body: '',
    category: 'referendum',
    initiator: null,
    verdict: 'referendum_passed',
    parliamentElectionId: null,
    presidentElectionId: null,
    stages: [],
    referendum: { yes: 9_000_000, total: 15_000_000, share: 60 },
  });
  assert.equal(db.count('vote_tallies'), 0);
  const body = (db.raw.prepare('SELECT body FROM events WHERE ref_id = ?').get(result.voteId) as { body: string }).body;
  assert.match(body, /За 60,0% населення/);
  assert.equal(JSON.parse((db.raw.prepare('SELECT extra_json AS e FROM votes').get() as { e: string }).e).referendum.share, 60);
});
