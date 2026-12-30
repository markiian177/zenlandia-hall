import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  computeRegionalLeaderPreviews,
  defaultCandidates,
  emptyGodMode,
  runParliamentElection,
  runPresidentialElection,
  runSenateElection,
  setRegionShift,
} from '../src/engine/index.ts';
import type { PreviewSubject } from '../src/engine/index.ts';
import { bytesToBase64 } from '../src/lib/base64.ts';
import { baseFileName } from '../src/lib/files.ts';
import { ulid } from '../src/lib/ids.ts';
import {
  applyScenarioInPlace,
  buildScenarioStatements,
  createServices,
  exportScenario,
  parseScenarioJson,
  registrySnapshot,
} from '../src/services/index.ts';
import { NodeDb, seededDb } from './db-node.ts';
import { seed, world } from './helpers.ts';

const w = world();
const RULES = { threshold: 5, populationPerSeat: seed.rules.populationPerSeat, system: 'dhondt' } as const;

async function setupSeeded() {
  const db = await seededDb();
  let clock = 1_800_001_000_000;
  const services = createServices({ db, now: () => (clock += 5000), newId: (ms) => ulid(ms) });
  return { db, services };
}

test('scenario round-trip: зберігає і відновлює всі налаштування, стан, фото/прапори та повний архів', async () => {
  const { db, services } = await setupSeeded();

  // Налаштовуємо країну, додаткові settings, ассети, стан світу й повний архів.
  await services.registry.updateCountryName('Нова Зенляндія');
  await services.settings.set('custom.flag', { enabled: true, note: 'test-setting' });
  await services.settings.set('campaign.parliament', { system: 'sainte_lague', godMode: emptyGodMode() });

  const photoBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
  const flagBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 5, 6, 7, 8]);
  const mapBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 10, 11, 12]);
  const now = 1_800_001_500_000;

  await db.execute(
    'INSERT INTO assets (id, kind, mime, bytes, sha256, origin, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ['test-photo', 'person', 'image/png', { __blob: bytesToBase64(photoBytes) }, 'abc1', 'test/photo.png', now],
  );
  await db.execute(
    'INSERT INTO assets (id, kind, mime, bytes, sha256, origin, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ['test-flag', 'flag', 'image/png', { __blob: bytesToBase64(flagBytes) }, 'abc2', 'test/flag.png', now],
  );
  await db.execute(
    'INSERT INTO assets (id, kind, mime, bytes, sha256, origin, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ['test-underlay', 'map', 'image/png', { __blob: bytesToBase64(mapBytes) }, 'abc3', 'test/map.png', now],
  );
  await services.settings.set('map.underlayAssetId', 'test-underlay');

  const firstPerson = w.people[0]!;
  const firstParty = w.parties[0]!;
  await db.execute('UPDATE people SET photo_asset_id = ? WHERE id = ?', ['test-photo', firstPerson.id]);
  await db.execute('UPDATE parties SET flag_asset_id = ? WHERE id = ?', ['test-flag', firstParty.id]);
  await db.execute(
    "UPDATE world_state SET regime = 'authoritarian', security_state = 'emergency', leader_id = ?, ruling_party_id = ?, resistance_level = 42, world_date = '2027-06-15' WHERE id = 1",
    [firstPerson.id, firstParty.id],
  );

  const snapshot = registrySnapshot(w.parties, w.people, w.regions, 'Президент');
  const parl = runParliamentElection({ seed: 10, regions: w.regions, parties: w.parties, rules: RULES });
  const parlId = await services.elections.commitParliament(parl, snapshot);
  const sen = runSenateElection({ seed: 20, regions: w.regions, parties: w.parties });
  await services.elections.commitSenate(sen, snapshot);
  const pres = runPresidentialElection({ seed: 30, regions: w.regions, candidates: defaultCandidates(w.parties, w.people) });
  const presId = await services.elections.commitPresidential(pres, snapshot);

  await services.votes.record({
    kind: 'bill',
    title: 'Тестовий закон',
    body: 'Текст тестового закону',
    category: 'економіка',
    initiator: 'coalition',
    verdict: 'signed',
    parliamentElectionId: parlId,
    presidentElectionId: presId,
    stages: [
      {
        stage: 'house',
        chamber: 'house',
        for: 200,
        against: 114,
        total: 314,
        needed: 158,
        factions: [{ partyId: firstParty.id, seats: 90, for: 90, against: 0, mode: 'for' }],
      },
    ],
  });

  await db.execute(
    "INSERT INTO events (id, occurred_at, kind, title, body, image_asset_id, pinned, payload_json) VALUES (?, ?, 'publication', ?, ?, ?, 1, '{}')",
    ['ev-with-img', now + 1000, 'Новина з фото', 'Деталі', 'test-photo'],
  );

  // 1) Експорт без підкладки: map-ассет і map.underlayAssetId не потрапляють у файл.
  const exportedNoMap = await exportScenario(db, 'Повний сценарій', { includeUnderlay: false });
  assert.ok(!exportedNoMap.assets.some((a) => a.id === 'test-underlay'));
  assert.ok(!exportedNoMap.settings?.some((s) => s.key === 'map.underlayAssetId'));

  const expectedState = (await db.select('SELECT resistance_level, regime, security_state FROM world_state WHERE id = 1'))[0]!;
  // 2) Повний експорт із підкладкою -> JSON -> parseScenarioJson -> новий світ.
  const exported = await exportScenario(db, 'Повний сценарій', { description: 'Із архівом', includeUnderlay: true });
  const raw = JSON.stringify(exported, null, 2);
  const parsed = parseScenarioJson(raw);

  assert.equal(parsed.countryName, 'Нова Зенляндія');
  assert.equal(parsed.worldState?.regime, expectedState.regime);
  assert.equal(parsed.worldState?.securityState, expectedState.security_state);
  assert.equal(parsed.worldState?.resistanceLevel, expectedState.resistance_level);
  assert.equal(parsed.worldState?.leaderId, firstPerson.id);
  assert.equal(parsed.worldState?.rulingPartyId, firstParty.id);
  assert.equal(parsed.worldState?.worldDate, '2027-06-15');
  assert.ok(parsed.assets.some((a) => a.id === 'test-photo'));
  assert.ok(parsed.assets.some((a) => a.id === 'test-flag'));
  assert.ok(parsed.assets.some((a) => a.id === 'test-underlay'));
  assert.ok(parsed.archive);
  assert.equal(parsed.archive.elections.length, 3);
  assert.equal(parsed.archive.votes.length, 1);
  assert.ok(parsed.archive.events.some((e) => e.id === 'ev-with-img' && e.imageAssetId === 'test-photo'));

  // Імпортуємо у чисту нову БД.
  const fresh = new NodeDb();
  await fresh.transaction(buildScenarioStatements(parsed, now + 5000));

  assert.equal(fresh.count('elections'), 3);
  assert.equal(fresh.count('election_regional'), db.count('election_regional'));
  assert.equal(fresh.count('election_party_status'), db.count('election_party_status'));
  assert.equal(fresh.count('election_senate_seats'), db.count('election_senate_seats'));
  assert.equal(fresh.count('votes'), 1);
  assert.equal(fresh.count('vote_tallies'), 1);
  assert.equal(fresh.count('vote_breakdowns'), db.count('vote_breakdowns'));
  assert.equal(fresh.count('events'), db.count('events'));

  const personRow = (await fresh.select('SELECT photo_asset_id FROM people WHERE id = ?', [firstPerson.id]))[0];
  const partyRow = (await fresh.select('SELECT flag_asset_id FROM parties WHERE id = ?', [firstParty.id]))[0];
  const stateRow = (await fresh.select('SELECT regime, security_state, leader_id, ruling_party_id, resistance_level, world_date FROM world_state WHERE id = 1'))[0];
  const customSetting = (await fresh.select("SELECT value_json FROM settings WHERE key = 'custom.flag'"))[0];
  const countrySetting = (await fresh.select("SELECT value_json FROM settings WHERE key = 'world.countryName'"))[0];

  assert.equal(personRow?.photo_asset_id, 'test-photo');
  assert.equal(partyRow?.flag_asset_id, 'test-flag');
  assert.equal(stateRow?.regime, expectedState.regime);
  assert.equal(stateRow?.security_state, expectedState.security_state);
  assert.equal(stateRow?.leader_id, firstPerson.id);
  assert.equal(stateRow?.ruling_party_id, firstParty.id);
  assert.equal(stateRow?.resistance_level, expectedState.resistance_level);
  assert.equal(stateRow?.world_date, '2027-06-15');
  assert.deepEqual(JSON.parse(String(customSetting?.value_json)), { enabled: true, note: 'test-setting' });
  assert.equal(JSON.parse(String(countrySetting?.value_json)), 'Нова Зенляндія');

  // applyScenarioInPlace + Undo повністю відновлюють попередній архів і стан.
  const other = await setupSeeded();
  const prevElectionsCount = other.db.count('elections');
  assert.equal(prevElectionsCount, 0);
  await applyScenarioInPlace(other.db, other.services.journal, parsed, now + 9000, (ms) => ulid(ms));
  assert.equal(other.db.count('elections'), 3);
  assert.equal(other.db.count('votes'), 1);

  await other.services.journal.undo();
  assert.equal(other.db.count('elections'), 0);
  assert.equal(other.db.count('votes'), 0);
});

test('scenario зворотна сумісність: старий .zenscenario без archive/settings/worldState імпортується чисто', async () => {
  const { db, services } = await setupSeeded();
  const snapshot = registrySnapshot(w.parties, w.people, w.regions, 'Президент');
  const parl = runParliamentElection({ seed: 5, regions: w.regions, parties: w.parties, rules: RULES });
  await services.elections.commitParliament(parl, snapshot);

  const legacyObj = {
    format: 'zenlandia-scenario',
    version: 1,
    exportedAt: 1_700_000_000_000,
    name: 'Старий сценарій',
    description: '',
    mapViewBox: '0 0 1920 1080',
    rules: {
      headOfStateTitle: 'Канцлер',
      electionThreshold: 4,
      populationPerSeat: 60000,
    },
    assets: [],
    people: [{ id: 'p1', name: 'Іван', photoAssetId: null, largePhotoAssetId: null, sortOrder: 0 }],
    parties: [{ id: 'a1', name: 'Партія А', leaderId: 'p1', color: '#2255AA', flagAssetId: null, economic: 1, social: 0, active: true, sortOrder: 0 }],
    relations: [],
    regions: [{ id: 'r1', name: 'Центр', population: 100000, description: '', nativeLeaderId: null, isCapital: true, pathD: 'M0 0 L10 0 L10 10 Z', sortOrder: 0, popularity: { a1: 100 } }],
    shapes: [],
  };

  const parsed = parseScenarioJson(JSON.stringify(legacyObj));
  assert.equal(parsed.archive, undefined);
  assert.equal(parsed.worldState, undefined);
  assert.equal(parsed.settings, undefined);

  // Старий файл без архіву не чіпає існуючі вибори в поточному світі.
  await applyScenarioInPlace(db, services.journal, parsed, 1_800_002_000_000, (ms) => ulid(ms));
  assert.equal(db.count('elections'), 1);
  assert.equal(db.count('parties'), 1);
  assert.equal(db.count('regions'), 1);

  // І також створює новий чистий світ без помилок.
  const fresh = new NodeDb();
  await fresh.transaction(buildScenarioStatements(parsed, 1_800_002_000_000));
  assert.equal(fresh.count('parties'), 1);
  assert.equal(fresh.count('elections'), 0);
});

test('regional-preview: тимчасовий зсув змінює лідера і колір, НЕ мутуючи базову популярність', () => {
  const region = w.regions[0]!;
  const beforePop = structuredClone(region.popularity);
  const subjects: PreviewSubject[] = w.parties.filter((p) => p.active).map((p) => ({ id: p.id, name: p.name, color: p.color }));

  const basePreviews = computeRegionalLeaderPreviews({
    kind: 'parliament',
    regions: w.regions,
    subjects,
    godMode: emptyGodMode(),
  });
  const baseLeaderId = basePreviews[region.id]?.leaderId;
  assert.ok(baseLeaderId);

  const challenger = subjects.find((s) => s.id !== baseLeaderId)!;
  const shiftedGm = setRegionShift(emptyGodMode(), region.id, challenger.id, 90);

  // Live-прев'ю до застосування
  const livePreviews = computeRegionalLeaderPreviews({
    kind: 'parliament',
    regions: w.regions,
    subjects,
    godMode: emptyGodMode(),
    preview: { regionId: region.id, subjectId: challenger.id, delta: 90 },
  });
  assert.equal(livePreviews[region.id]?.leaderId, challenger.id);
  assert.equal(livePreviews[region.id]?.leaderColor, challenger.color);
  assert.equal(livePreviews[region.id]?.flipped, true);
  assert.equal(livePreviews[region.id]?.hasActiveShift, false);
  assert.equal(livePreviews[region.id]?.hasPreviewDelta, true);

  // Застосований тимчасовий зсув
  const appliedPreviews = computeRegionalLeaderPreviews({
    kind: 'parliament',
    regions: w.regions,
    subjects,
    godMode: shiftedGm,
  });
  assert.equal(appliedPreviews[region.id]?.leaderId, challenger.id);
  assert.equal(appliedPreviews[region.id]?.hasActiveShift, true);
  assert.equal(appliedPreviews[region.id]?.flipped, true);

  // Базова популярність у регіоні повністю незмінна!
  assert.deepEqual(region.popularity, beforePop);

  // Президентські вибори: зсув під конкретним кандидатом діє і в прев'ю, і в runPresidentialElection.
  const candidates = defaultCandidates(w.parties, w.people);
  const presSubjects: PreviewSubject[] = candidates.map((c) => ({
    id: c.personId,
    name: c.personId,
    color: w.parties.find((p) => p.id === c.partyId)?.color ?? '#888888',
    partyId: c.partyId,
  }));
  const basePres = computeRegionalLeaderPreviews({
    kind: 'presidential',
    regions: [region],
    subjects: presSubjects,
    godMode: emptyGodMode(),
  });
  const underdog = presSubjects.find((s) => s.id !== basePres[region.id]?.leaderId)!;
  const presGm = setRegionShift(emptyGodMode(), region.id, underdog.id, 100);
  const shiftedPres = computeRegionalLeaderPreviews({
    kind: 'presidential',
    regions: [region],
    subjects: presSubjects,
    godMode: presGm,
  });
  assert.equal(shiftedPres[region.id]?.leaderId, underdog.id);
  assert.equal(shiftedPres[region.id]?.flipped, true);

  // Реальний розрахунок президентських виборів також враховує regionShift без мутації регіону.
  const runBase = runPresidentialElection({ seed: 7, regions: [region], candidates, godMode: { ...emptyGodMode(), noise: 0 } });
  const runShifted = runPresidentialElection({ seed: 7, regions: [region], candidates, godMode: { ...presGm, noise: 0 } });
  const baseVotes = runBase.rounds[0]?.regions[region.id]?.votes[underdog.id] ?? 0;
  const shiftedVotes = runShifted.rounds[0]?.regions[region.id]?.votes[underdog.id] ?? 0;
  assert.ok(shiftedVotes > baseVotes);
  assert.deepEqual(region.popularity, beforePop);
});

test('files.baseFileName та права dialog plugin у capabilities', () => {
  assert.equal(baseFileName('C:\\Users\\demo\\zenlandia.zenscenario'), 'zenlandia.zenscenario');
  assert.equal(baseFileName('/home/user/my-world.zenscenario'), 'my-world.zenscenario');
  assert.equal(baseFileName('plain.json'), 'plain.json');

  const caps = JSON.parse(readFileSync('src-tauri/capabilities/default.json', 'utf8')) as {
    permissions?: string[];
  };
  assert.ok(caps.permissions?.includes('dialog:allow-save'));
  assert.ok(caps.permissions?.includes('dialog:allow-open'));
});
