import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeCycleComparison,
  computeGovernmentLifecycles,
  computeParliamentTrends,
  computeRegionalSwings,
  computeSenateTrends,
  defaultCandidates,
  emptyGodMode,
  extractParliamentCycleData,
  regionsOfParliament,
  runParliamentElection,
  runPresidentialElection,
  runSenateElection,
  setInfluence,
  toCsv,
  withPartyAdjust,
  neutralAdjust,
} from '../src/engine/index.ts';
import type { ParliamentResult, PresidentialResult, SenateResult } from '../src/engine/index.ts';
import { ulid } from '../src/lib/ids.ts';
import { buildElectionProtocolHtml, buildVoteProtocolHtml, escapeHtml, hasGodModeOverrides } from '../src/lib/protocol.ts';
import { ArchiveError, createServices, registrySnapshot } from '../src/services/index.ts';
import { seededDb } from './db-node.ts';
import { seed, world } from './helpers.ts';

const w = world();
const snapshot = registrySnapshot(w.parties, w.people, w.regions, 'Президент');
const RULES = { threshold: 5, populationPerSeat: seed.rules.populationPerSeat, system: 'dhondt' } as const;

async function setup() {
  const db = await seededDb();
  let clock = 1_800_000_500_000;
  const services = createServices({ db, now: () => (clock += 5000), newId: (ms) => ulid(ms) });
  return { db, services };
}

test('ArchiveService: фільтри, пошук, закріплення, публікації та видалення з Undo/Redo', async () => {
  const { services } = await setup();
  const pubId = await services.archive.addPublication('Заголовок <тест>', 'Важлива новина про реформи', '#2B4C7E');
  await services.archive.setPinned(pubId, true);

  const pinned = await services.archive.listEvents({ pinnedOnly: true });
  assert.equal(pinned.length, 1);
  assert.equal(pinned[0]?.id, pubId);

  const searched = await services.archive.listEvents({ search: 'реформи' });
  assert.equal(searched.length, 1);
  assert.equal(searched[0]?.kind, 'publication');

  const filtered = await services.archive.listEvents({ kinds: ['system'] });
  assert.ok(filtered.every((e) => e.kind === 'system'));

  await services.journal.undo(); // unpin
  assert.equal((await services.archive.listEvents({ pinnedOnly: true })).length, 0);

  await services.archive.deleteEvent(pubId);
  assert.equal((await services.archive.listEvents({ search: 'реформи' })).length, 0);

  await services.journal.undo(); // restore delete
  assert.equal((await services.archive.listEvents({ search: 'реформи' })).length, 1);

  await assert.rejects(services.archive.addPublication('   ', 'текст'), ArchiveError);
});

test('ArchiveService: завантаження і видалення протоколів голосувань із Undo', async () => {
  const { db, services } = await setup();
  const parl = runParliamentElection({ seed: 1, regions: w.regions, parties: w.parties, rules: RULES });
  const parlId = await services.elections.commitParliament(parl, snapshot);

  const recorded = await services.votes.record({
    kind: 'bill',
    title: 'Закон про освіту',
    body: 'Текст закону',
    category: 'освіта',
    initiator: 'coalition',
    verdict: 'signed',
    parliamentElectionId: parlId,
    presidentElectionId: null,
    stages: [
      {
        stage: 'house',
        chamber: 'house',
        for: 200,
        against: 114,
        total: 314,
        needed: 158,
        factions: [{ partyId: 'united_republic', seats: 80, for: 80, against: 0, mode: 'for' }],
      },
    ],
  });

  const list = await services.archive.listVotes({ kinds: ['bill'], search: 'освіту' });
  assert.equal(list.length, 1);
  assert.equal(list[0]?.id, recorded.voteId);

  const detail = await services.archive.loadVote(recorded.voteId);
  assert.ok(detail);
  assert.equal(detail.tallies.length, 1);
  assert.equal(detail.breakdowns.length, 1);
  assert.equal(detail.stages.length, 1);

  const html = buildVoteProtocolHtml(detail, 'Зенляндія', 'Президент', { united_republic: 'Єдина Республіка' });
  assert.match(html, /Закон про освіту/);
  assert.match(html, /Єдина Республіка/);

  assert.equal(await services.archive.deleteVote(recorded.voteId), true);
  assert.equal(db.count('votes'), 0);

  await services.journal.undo();
  assert.equal(db.count('votes'), 1);
  assert.equal(db.count('vote_tallies'), 1);
  assert.equal(db.count('vote_breakdowns'), 1);
});

test('аналітика: тренди, регіональний своп, волатильність Педерсена та CSV з BOM', () => {
  const p1 = runParliamentElection({ seed: 101, regions: w.regions, parties: w.parties, rules: RULES });
  const p2 = runParliamentElection({ seed: 202, regions: w.regions, parties: w.parties, rules: RULES });
  const s1 = runSenateElection({ seed: 11, regions: w.regions, parties: w.parties });
  const s2 = runSenateElection({ seed: 22, regions: w.regions, parties: w.parties });

  const parlTrends = computeParliamentTrends([
    { id: 'e2', heldAt: 2000, label: '#2', result: p2 },
    { id: 'e1', heldAt: 1000, label: '#1', result: p1 },
  ]);
  assert.deepEqual(parlTrends.labels, ['#1', '#2']);
  assert.equal(parlTrends.parties.length, 7);

  const senTrends = computeSenateTrends([
    { id: 's1', heldAt: 1000, label: '#1', result: s1 },
    { id: 's2', heldAt: 2000, label: '#2', result: s2 },
  ]);
  assert.equal(senTrends.totalSeats[0], 42);

  const swings = computeRegionalSwings(regionsOfParliament(p1), regionsOfParliament(p2));
  assert.equal(swings.length, w.regions.length);

  const comp = computeCycleComparison(extractParliamentCycleData(p1), extractParliamentCycleData(p2));
  assert.ok(comp.volatility >= 0 && comp.volatility <= 100);
  assert.equal(comp.parties.length, 7);

  const selfComp = computeCycleComparison(extractParliamentCycleData(p1), extractParliamentCycleData(p1));
  assert.equal(selfComp.volatility, 0);
  assert.equal(selfComp.flippedRegions, 0);

  const csv = toCsv(['Партія', 'Примітка'], [['Єдина, "Республіка"', 42.5]]);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.match(csv, /"Єдина, ""Республіка""",42\.5/);
});

test('аналітика: життєвий цикл урядів (active, dissolved, superseded, unformed)', () => {
  const lifecycles = computeGovernmentLifecycles(
    [
      {
        id: 'e1',
        heldAt: 1000,
        totalSeats: 314,
        status: 'dissolved',
        governmentFormed: false,
        parties: [
          { partyId: 'a', seats: 170, status: 'coalition', loyalty: 100 },
          { partyId: 'b', seats: 144, status: 'opposition', loyalty: null },
        ],
      },
      {
        id: 'e2',
        heldAt: 2000,
        totalSeats: 314,
        status: 'committed',
        governmentFormed: true,
        parties: [
          { partyId: 'a', seats: 120, status: 'opposition', loyalty: null },
          { partyId: 'b', seats: 194, status: 'coalition', loyalty: 100 },
        ],
      },
      {
        id: 'e3',
        heldAt: 3000,
        totalSeats: 314,
        status: 'committed',
        governmentFormed: true,
        parties: [{ partyId: 'b', seats: 180, status: 'coalition', loyalty: 95 }],
      },
    ],
    [
      { id: 'v1', kind: 'no_confidence', heldAt: 1500, verdict: 'government_fell', parliamentElectionId: 'e1' },
      { id: 'v2', kind: 'bill', heldAt: 3100, verdict: 'signed', parliamentElectionId: 'e3' },
    ],
  );
  assert.equal(lifecycles[0]?.lifecycleStatus, 'dissolved');
  assert.equal(lifecycles[0]?.endReason, 'Вотум недовіри');
  assert.equal(lifecycles[0]?.endedAt, 1500);
  assert.equal(lifecycles[1]?.lifecycleStatus, 'superseded');
  assert.equal(lifecycles[2]?.lifecycleStatus, 'active');
  assert.equal(lifecycles[2]?.votesCount, 1);
  assert.equal(lifecycles[2]?.enactedCount, 1);
});

test('протоколи ЦВК: екранування HTML, банер Режиму Бога та всі види виборів', async () => {
  const { services } = await setup();
  const boosted = withPartyAdjust(emptyGodMode(), 'united_republic', setInfluence(neutralAdjust(), 10));
  assert.equal(hasGodModeOverrides(emptyGodMode()), false);
  assert.equal(hasGodModeOverrides(boosted), true);

  const parl = runParliamentElection({ seed: 77, regions: w.regions, parties: w.parties, rules: RULES, godMode: boosted });
  const parlId = await services.elections.commitParliament(parl, snapshot);
  const storedParl = await services.elections.load<ParliamentResult>(parlId);
  assert.ok(storedParl);
  const parlHtml = buildElectionProtocolHtml(storedParl, 'Зенляндія <script>x</script>');
  assert.ok(!parlHtml.includes('<script>x</script>'));
  assert.match(parlHtml, /&lt;script&gt;x&lt;\/script&gt;/);
  assert.match(parlHtml, /Режим Бога/);
  assert.match(parlHtml, /Офіційний протокол виборів до Палати Делегацій/);

  const sen = runSenateElection({ seed: 88, regions: w.regions, parties: w.parties });
  const senId = await services.elections.commitSenate(sen, snapshot);
  const storedSen = await services.elections.load<SenateResult>(senId);
  assert.ok(storedSen);
  assert.match(buildElectionProtocolHtml(storedSen, 'Зенляндія'), /Сенату Рівних/);

  const pres = runPresidentialElection({ seed: 99, regions: w.regions, candidates: defaultCandidates(w.parties, w.people) });
  const presId = await services.elections.commitPresidential(pres, snapshot);
  const storedPres = await services.elections.load<PresidentialResult>(presId);
  assert.ok(storedPres);
  assert.match(buildElectionProtocolHtml(storedPres, 'Зенляндія'), /Тур 1/);

  assert.equal(escapeHtml('a<b>c&"d"'), 'a&lt;b&gt;c&amp;&quot;d&quot;');
});
