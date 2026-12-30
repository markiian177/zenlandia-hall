import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_WIZARD_PARTIES,
  STARTER_REGIONS,
  STARTER_VIEW_BOX,
  buildWizardScenario,
} from '../src/engine/wizard.ts';
import { ulid } from '../src/lib/ids.ts';
import {
  buildScenarioStatements,
  createServices,
  exportScenario,
  parseScenarioJson,
  validateScenario,
} from '../src/services/index.ts';
import { NodeDb, seededDb } from './db-node.ts';

test('майстер створення країни: валідний ScenarioFile, сума популярності 100 %, ассети та запис у БД', async () => {
  const draft = buildWizardScenario(
    {
      worldName: 'Нова Кампанія',
      countryName: 'Республіка Аврора',
      headOfStateTitle: 'Канцлер',
      regime: 'democracy',
      securityState: 'peace',
      electionThreshold: 4,
      populationPerSeat: 60_000,
      worldDate: '2027-03-15',
      mapViewBox: STARTER_VIEW_BOX,
      regions: STARTER_REGIONS.map((r) => ({ ...r })),
      people: [{ id: 'p1', name: 'Олена Коваль', photo: { mime: 'image/png', base64: 'iVBORw0KGgo=', fileName: 'olena.png' } }],
      parties: DEFAULT_WIZARD_PARTIES.map((p, i) => ({
        ...p,
        leaderId: i === 0 ? 'p1' : null,
        flag: i === 0 ? { mime: 'image/png', base64: 'iVBORw0KGgo=', fileName: 'flag.png' } : null,
      })),
      distribution: 'random',
      seed: 42,
    },
    1_800_000_000_000,
  );

  const validated = validateScenario(draft);
  assert.equal(validated.countryName, 'Республіка Аврора');
  assert.equal(validated.rules.headOfStateTitle, 'Канцлер');
  assert.equal(validated.worldDate, '2027-03-15');
  assert.equal(validated.assets.length, 2);

  for (const region of validated.regions) {
    const sum = Object.values(region.popularity).reduce((acc, v) => acc + v, 0);
    assert.ok(Math.abs(sum - 100) < 0.02, `Регіон ${region.name}: сума=${sum}`);
  }

  // Записуємо у свіжу SQLite-базу й перевіряємо ключові таблиці.
  const db = new NodeDb();
  await db.transaction(buildScenarioStatements(validated, 1_800_000_000_000));
  assert.equal(db.count('regions'), 5);
  assert.equal(db.count('parties'), 3);
  assert.equal(db.count('people'), 1);
  assert.equal(db.count('assets'), 2);

  const countryRow = db.raw.prepare("SELECT value_json FROM settings WHERE key = 'world.countryName'").get() as { value_json: string };
  assert.equal(JSON.parse(countryRow.value_json), 'Республіка Аврора');

  const stateRow = db.raw
    .prepare('SELECT head_of_state_title, election_threshold, population_per_seat, world_date FROM world_state WHERE id = 1')
    .get() as { head_of_state_title: string; election_threshold: number; population_per_seat: number; world_date: string };
  assert.equal(stateRow.head_of_state_title, 'Канцлер');
  assert.equal(stateRow.election_threshold, 4);
  assert.equal(stateRow.population_per_seat, 60_000);
  assert.equal(stateRow.world_date, '2027-03-15');
});

test('майстер: рівномірний розподіл, автокапітал і детермінованість випадкового сіда', () => {
  const equal = buildWizardScenario({
    worldName: 'Тест',
    countryName: 'Тестландія',
    headOfStateTitle: 'Король',
    regime: 'authoritarian',
    securityState: 'emergency',
    electionThreshold: 5,
    populationPerSeat: 50_000,
    worldDate: '2026-01-01',
    mapViewBox: STARTER_VIEW_BOX,
    regions: [{ id: 'r1', name: 'Єдиний край', population: 500_000, description: '', isCapital: false, pathD: '' }],
    people: [],
    parties: DEFAULT_WIZARD_PARTIES.map((p) => ({ ...p, leaderId: null })),
    distribution: 'equal',
    seed: 1,
  });
  assert.equal(equal.regions[0]?.isCapital, true);
  assert.equal(equal.regime, 'authoritarian');
  assert.equal(equal.securityState, 'emergency');
  const eqSum = Object.values(equal.regions[0]?.popularity ?? {}).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(eqSum - 100) < 0.01);

  const r1 = buildWizardScenario({
    worldName: 'R',
    countryName: 'R',
    headOfStateTitle: 'Президент',
    regime: 'democracy',
    securityState: 'peace',
    electionThreshold: 5,
    populationPerSeat: 50_000,
    worldDate: '2026-01-01',
    mapViewBox: STARTER_VIEW_BOX,
    regions: [{ id: 'r1', name: 'A', population: 100_000, description: '', isCapital: true, pathD: '' }],
    people: [],
    parties: DEFAULT_WIZARD_PARTIES.map((p) => ({ ...p, leaderId: null })),
    distribution: 'random',
    seed: 99,
  });
  const r2 = buildWizardScenario({
    worldName: 'R',
    countryName: 'R',
    headOfStateTitle: 'Президент',
    regime: 'democracy',
    securityState: 'peace',
    electionThreshold: 5,
    populationPerSeat: 50_000,
    worldDate: '2026-01-01',
    mapViewBox: STARTER_VIEW_BOX,
    regions: [{ id: 'r1', name: 'A', population: 100_000, description: '', isCapital: true, pathD: '' }],
    people: [],
    parties: DEFAULT_WIZARD_PARTIES.map((p) => ({ ...p, leaderId: null })),
    distribution: 'random',
    seed: 99,
  });
  assert.deepEqual(r1.regions[0]?.popularity, r2.regions[0]?.popularity);
});

test('назва країни: оновлення з Undo/Redo та збереження у сценарії .zenscenario', async () => {
  const db = await seededDb();
  let clock = 1_800_001_000_000;
  const services = createServices({ db, now: () => (clock += 1000), newId: (ms) => ulid(ms) });

  await services.registry.updateCountryName('Федеративна Сонячна Республіка');
  const row = db.raw.prepare("SELECT value_json FROM settings WHERE key = 'world.countryName'").get() as { value_json: string };
  assert.equal(JSON.parse(row.value_json), 'Федеративна Сонячна Республіка');

  const exported = await exportScenario(db, 'Сонячний світ', { now: clock });
  assert.equal(exported.countryName, 'Федеративна Сонячна Республіка');
  const round = parseScenarioJson(JSON.stringify(exported));
  assert.equal(round.countryName, 'Федеративна Сонячна Республіка');

  // Чистий клон через сценарій: переносить назву країни та реєстр без історії виборів.
  const fresh = new NodeDb();
  await fresh.transaction(buildScenarioStatements(round, clock));
  assert.equal(fresh.count('elections'), 0);
  assert.equal(fresh.count('votes'), 0);
  assert.equal(fresh.count('parties'), db.count('parties'));
  assert.equal(fresh.count('regions'), db.count('regions'));

  await services.journal.undo();
  assert.equal(db.raw.prepare("SELECT value_json FROM settings WHERE key = 'world.countryName'").get(), undefined);
});
