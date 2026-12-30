import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ElectionConfigError,
  applyModifier,
  chamberSeats,
  defaultCandidates,
  emptyGodMode,
  neutralAdjust,
  neutralCandidate,
  regionSeats,
  registerCandidates,
  reportingOrder,
  runParliamentElection,
  runPresidentialElection,
  runSenateElection,
  seatLeaders,
  setInfluence,
  setNationalTurnout,
  setNoise,
  setRating,
  setRegionShift,
  withCandidateAdjust,
  withPartyAdjust,
  withdraw,
  createRng,
} from '../src/engine/index.ts';
import type { Candidate, GodMode, Region } from '../src/engine/index.ts';
import { seed, world } from './helpers.ts';

const { parties, people, regions } = world();
const RULES = { threshold: seed.rules.electionThreshold, populationPerSeat: seed.rules.populationPerSeat, system: 'dhondt' } as const;

function parliament(seedValue: number, godMode?: GodMode, rules: typeof RULES | { threshold: number; populationPerSeat: number; system: 'hare' | 'sainte_lague' | 'winner_takes_all' | 'dhondt' } = RULES) {
  return runParliamentElection({ seed: seedValue, regions, parties, rules, godMode });
}

// ---------------------------------------------------------------------------------------------
// Палата
// ---------------------------------------------------------------------------------------------

test('Палата: 314 місць, сума місць регіону збігається з правилом, голоси дорівнюють виборцям', () => {
  const result = parliament(1);
  assert.equal(result.totalSeats, 314);
  assert.equal(result.totalSeats, chamberSeats(regions, RULES.populationPerSeat));
  assert.equal(Object.values(result.national.seats).reduce((a, b) => a + b, 0), 314);
  for (const outcome of result.regions) {
    const region = regions.find((candidate) => candidate.id === outcome.regionId) as Region;
    assert.equal(outcome.totalSeats, regionSeats(region.population, RULES.populationPerSeat));
    assert.equal(Object.values(outcome.seats).reduce((a, b) => a + b, 0), outcome.totalSeats, outcome.regionId);
    assert.equal(Object.values(outcome.votes).reduce((a, b) => a + b, 0), outcome.voters, outcome.regionId);
    assert.equal(outcome.voters, Math.round(region.population * outcome.turnout));
    assert.ok(outcome.turnout >= 0.35 && outcome.turnout <= 0.92);
  }
});

test('Палата: той самий сід дає ідентичний результат, інший сід інший', () => {
  assert.deepEqual(parliament(77), parliament(77));
  assert.notDeepEqual(parliament(77).national.votes, parliament(78).national.votes);
});

test('Палата: партії нижче порога не отримують місць у регіоні', () => {
  const result = parliament(5);
  for (const outcome of result.regions) {
    for (const partyId of result.partyOrder) {
      if ((outcome.seats[partyId] ?? 0) > 0) assert.ok(outcome.passed.includes(partyId), `${outcome.regionId}/${partyId}`);
      if (outcome.passed.includes(partyId) && !outcome.thresholdLifted) {
        assert.ok((outcome.shares[partyId] ?? 0) >= RULES.threshold - 1e-9);
      }
    }
  }
});

test('Палата: без випадковості (noise = 0) результат не залежить від сіда й відповідає базовій популярності', () => {
  const gm = setNoise(emptyGodMode(), 0);
  const a = parliament(1, gm);
  const b = parliament(999_999, gm);
  assert.deepEqual(a.national, b.national);
  assert.deepEqual(a.regions, b.regions);
  const north = a.regions.find((outcome) => outcome.regionId === 'north_bug');
  const region = regions.find((candidate) => candidate.id === 'north_bug') as Region;
  assert.ok(north);
  for (const partyId of a.partyOrder) {
    assert.ok(Math.abs((north.shares[partyId] ?? 0) - (region.popularity[partyId] ?? 0)) < 0.01, partyId);
  }
});

test('Палата: вплив повзунком не зменшує кількість місць партії при тому самому сіді', () => {
  const base = parliament(2024);
  for (const partyId of base.partyOrder) {
    const boosted = parliament(2024, withPartyAdjust(emptyGodMode(), partyId, setInfluence(neutralAdjust(), 20)));
    assert.ok((boosted.national.seats[partyId] ?? 0) >= (base.national.seats[partyId] ?? 0), partyId);
    assert.ok((boosted.national.shares[partyId] ?? 0) > (base.national.shares[partyId] ?? 0), partyId);
  }
});

test('Палата: модифікатори Режиму Бога діють, а дебафф зменшує частку', () => {
  const rng = createRng(1);
  const turbo = applyModifier(neutralAdjust(), 'TURBO_MODE', rng);
  const scandal = applyModifier(neutralAdjust(), 'SCANDAL', rng);
  const base = parliament(11);
  const up = parliament(11, withPartyAdjust(emptyGodMode(), 'socialist_party', turbo));
  const down = parliament(11, withPartyAdjust(emptyGodMode(), 'socialist_party', scandal));
  assert.ok((up.national.shares.socialist_party ?? 0) > (base.national.shares.socialist_party ?? 0));
  assert.ok((down.national.shares.socialist_party ?? 0) < (base.national.shares.socialist_party ?? 0));
});

test('Палата: знята партія має нуль голосів і місць, а решта нормально ділять палату', () => {
  const result = parliament(3, withPartyAdjust(emptyGodMode(), 'united_republic', withdraw(neutralAdjust())));
  assert.equal(result.national.votes.united_republic, 0);
  assert.equal(result.national.seats.united_republic, 0);
  assert.equal(Object.values(result.national.seats).reduce((a, b) => a + b, 0), 314);
  assert.ok(result.partyOrder.includes('united_republic'));
});

test('Палата: фіксована явка діє на всі регіони', () => {
  const result = parliament(9, setNationalTurnout(emptyGodMode(), 0.5));
  for (const outcome of result.regions) {
    assert.equal(outcome.turnout, 0.5);
    assert.equal(outcome.voters, Math.round(outcome.population * 0.5));
  }
  assert.ok(Math.abs(result.national.turnout - 0.5) < 0.001);
});

test('Палата: ручний зсув регіону піднімає партію саме там', () => {
  const base = parliament(21);
  const shifted = parliament(21, setRegionShift(emptyGodMode(), 'north_bug', 'socialist_party', 30));
  const before = base.regions.find((outcome) => outcome.regionId === 'north_bug')?.shares.socialist_party ?? 0;
  const after = shifted.regions.find((outcome) => outcome.regionId === 'north_bug')?.shares.socialist_party ?? 0;
  assert.ok(after > before + 10);
  const other = base.regions.find((outcome) => outcome.regionId !== 'north_bug');
  const otherShifted = shifted.regions.find((outcome) => outcome.regionId === other?.regionId);
  assert.deepEqual(other?.votes, otherShifted?.votes);
});

test('Палата: якщо поріг недосяжний, його знімають і місця не втрачаються', () => {
  const result = parliament(4, undefined, { ...RULES, threshold: 100 });
  assert.equal(result.regions.every((outcome) => outcome.thresholdLifted), true);
  assert.equal(Object.values(result.national.seats).reduce((a, b) => a + b, 0), 314);
});

test('Палата: усі партії зняті дає порожній результат без падіння', () => {
  let gm = emptyGodMode();
  for (const party of parties) gm = withPartyAdjust(gm, party.id, withdraw(neutralAdjust()));
  const result = parliament(6, gm);
  assert.equal(result.national.validVotes, 0);
  assert.equal(Object.values(result.national.seats).reduce((a, b) => a + b, 0), 0);
});

test('Палата: усі виборчі системи роздають усі місця', () => {
  for (const system of ['dhondt', 'sainte_lague', 'hare', 'winner_takes_all'] as const) {
    const result = parliament(8, undefined, { ...RULES, system });
    assert.equal(Object.values(result.national.seats).reduce((a, b) => a + b, 0), 314, system);
  }
});

test('Палата: «Переможець отримує все» віддає регіон одній партії', () => {
  const result = parliament(8, undefined, { ...RULES, system: 'winner_takes_all' });
  for (const outcome of result.regions) {
    assert.equal(Object.values(outcome.seats).filter((count) => count > 0).length, 1, outcome.regionId);
  }
});

test('Палата: Королівська партія стабільно лідирує в Північному Багу (100 різних сідів)', () => {
  for (let s = 1; s <= 100; s++) {
    const outcome = parliament(s).regions.find((candidate) => candidate.regionId === 'north_bug');
    assert.ok(outcome);
    const leader = Object.entries(outcome.votes).sort((a, b) => b[1] - a[1])[0]?.[0];
    assert.equal(leader, 'royal_party', `seed ${s}`);
  }
});

test('Палата: порядок підрахунку регіонів — перестановка й відтворюється', () => {
  const order = reportingOrder(regions, 5);
  assert.deepEqual(order, reportingOrder(regions, 5));
  assert.deepEqual([...order].sort(), regions.map((region) => region.id).sort());
  assert.deepEqual(parliament(5).reportingOrder, order);
  const averageRank = (id: string): number => {
    let sum = 0;
    for (let s = 1; s <= 200; s++) sum += reportingOrder(regions, s).indexOf(id);
    return sum / 200;
  };
  const biggest = [...regions].sort((a, b) => b.population - a.population)[0] as Region;
  const smallest = [...regions].sort((a, b) => a.population - b.population)[0] as Region;
  assert.ok(averageRank(smallest.id) < averageRank(biggest.id));
});

test('Палата: seatLeaders сортує за місцями, а конфігураційні помилки пояснюються', () => {
  const leaders = seatLeaders(parliament(13));
  for (let i = 1; i < leaders.length; i++) assert.ok((leaders[i - 1]?.seats ?? 0) >= (leaders[i]?.seats ?? 0));
  assert.throws(() => runParliamentElection({ seed: 1, regions: [], parties, rules: RULES }), ElectionConfigError);
  assert.throws(() => runParliamentElection({ seed: 1, regions, parties: [], rules: RULES }), ElectionConfigError);
  assert.throws(() => parliament(1, undefined, { ...RULES, threshold: 120 }), ElectionConfigError);
  assert.throws(() => parliament(1, undefined, { ...RULES, populationPerSeat: 0 }), ElectionConfigError);
  const inactive = parties.map((party) => ({ ...party, active: false }));
  assert.throws(() => runParliamentElection({ seed: 1, regions, parties: inactive, rules: RULES }), ElectionConfigError);
});

// ---------------------------------------------------------------------------------------------
// Сенат
// ---------------------------------------------------------------------------------------------

test('Сенат: по два сенатори від кожного з 21 регіону, відтворюється за сідом', () => {
  const result = runSenateElection({ seed: 31, regions, parties });
  assert.equal(result.totalSeats, 42);
  assert.equal(Object.values(result.seats).reduce((a, b) => a + b, 0), 42);
  for (const outcome of result.regions) assert.equal(outcome.senators.length, 2, outcome.regionId);
  assert.deepEqual(result, runSenateElection({ seed: 31, regions, parties }));
});

test('Сенат: потік випадковості незалежний від Палати, але зсув і шум ті самі за природою', () => {
  const house = parliament(31);
  const senate = runSenateElection({ seed: 31, regions, parties });
  assert.notDeepEqual(house.regions[0]?.votes, senate.regions[0]?.votes);
});

test('Сенат: «Переможець отримує все» ніколи не ділить регіон, знята партія не потрапляє в Сенат', () => {
  const winner = runSenateElection({ seed: 2, regions, parties, rules: { seatsPerRegion: 2, system: 'winner_takes_all', threshold: 0 } });
  assert.equal(winner.regions.some((outcome) => outcome.split), false);
  const without = runSenateElection({ seed: 2, regions, parties, godMode: withPartyAdjust(emptyGodMode(), 'royal_party', withdraw(neutralAdjust())) });
  assert.equal(without.seats.royal_party, 0);
  assert.equal(without.totalSeats, 42);
});

test('Сенат: некоректні правила відхиляються', () => {
  assert.throws(() => runSenateElection({ seed: 1, regions, parties, rules: { seatsPerRegion: 0, system: 'dhondt', threshold: 0 } }), ElectionConfigError);
  assert.throws(() => runSenateElection({ seed: 1, regions, parties, rules: { seatsPerRegion: 2, system: 'dhondt', threshold: -1 } }), ElectionConfigError);
  assert.throws(() => runSenateElection({ seed: 1, regions: [], parties }), ElectionConfigError);
});

// ---------------------------------------------------------------------------------------------
// Президентські вибори
// ---------------------------------------------------------------------------------------------

test('Президент: кандидати за замовчуванням — лідери активних партій', () => {
  const candidates = defaultCandidates(parties, people);
  assert.ok(candidates.length >= 2);
  for (const candidate of candidates) {
    assert.ok(candidate.partyId);
    assert.equal(parties.find((party) => party.id === candidate.partyId)?.leaderId, candidate.personId);
  }
  const registered = registerCandidates(['trump_leader_missing'], parties);
  assert.deepEqual(registered, [{ personId: 'trump_leader_missing', partyId: null }]);
});

test('Президент: тури, більшість, відтворюваність і сума голосів', () => {
  const candidates = defaultCandidates(parties, people);
  for (let s = 1; s <= 40; s++) {
    const result = runPresidentialElection({ seed: s, regions, candidates });
    assert.ok(result.rounds.length >= 1 && result.rounds.length <= 3);
    const last = result.rounds[result.rounds.length - 1];
    assert.equal(last?.winnerId, result.winnerId);
    assert.ok(candidates.some((candidate) => candidate.personId === result.winnerId));
    result.rounds.forEach((round, index) => {
      assert.equal(Object.values(round.votes).reduce((a, b) => a + b, 0), round.voters, `seed ${s} round ${round.round}`);
      for (const region of Object.values(round.regions)) {
        assert.equal(Object.values(region.votes).reduce((a, b) => a + b, 0), region.voters);
      }
      if (index < result.rounds.length - 1) {
        assert.equal(round.winnerId, null);
        assert.ok(round.advancing.length >= 2);
        assert.deepEqual([...round.advancing, ...round.eliminated].sort(), [...round.candidateIds].sort());
        const nextIds = result.rounds[index + 1]?.candidateIds ?? [];
        assert.deepEqual([...nextIds].sort(), [...round.advancing].sort());
      }
    });
    if (result.rounds.length === 3) assert.equal(last?.candidateIds.length, 2);
    if (result.rounds.length >= 2) assert.equal(result.rounds[1]?.candidateIds.length, Math.min(3, candidates.length));
  }
  assert.deepEqual(runPresidentialElection({ seed: 5, regions, candidates }), runPresidentialElection({ seed: 5, regions, candidates }));
});

test('Президент: переможець першого туру має абсолютну більшість тих, хто проголосував', () => {
  const candidates: Candidate[] = [
    { personId: 'a', partyId: null },
    { personId: 'b', partyId: null },
  ];
  let gm = emptyGodMode();
  gm = withCandidateAdjust(gm, 'a', setRating(neutralCandidate(), 100));
  gm = withCandidateAdjust(gm, 'b', setRating(neutralCandidate(), 0));
  const result = runPresidentialElection({ seed: 1, regions, candidates, godMode: gm });
  assert.equal(result.rounds.length, 1);
  assert.equal(result.winnerId, 'a');
  const round = result.rounds[0];
  assert.ok(round);
  assert.ok((round.votes.a ?? 0) * 2 > round.validVotes);
  assert.ok(round.turnout < 1);
});

test('Президент: поле з багатьох рівних кандидатів без шуму іде в другий і третій тур за правилом 3 → 2', () => {
  const candidates: Candidate[] = ['a', 'b', 'c', 'd', 'e'].map((personId) => ({ personId, partyId: null }));
  let gm = setNoise(emptyGodMode(), 0);
  const ratings: Record<string, number> = { a: 52, b: 51, c: 50, d: 49, e: 48 };
  for (const [id, rating] of Object.entries(ratings)) gm = withCandidateAdjust(gm, id, setRating(neutralCandidate(), rating));
  const result = runPresidentialElection({ seed: 1, regions, candidates, godMode: gm });
  assert.equal(result.rounds.length, 3);
  assert.deepEqual(result.rounds[0]?.candidateIds, ['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(result.rounds[0]?.advancing, ['a', 'b', 'c']);
  assert.deepEqual(result.rounds[1]?.advancing, ['a', 'b']);
  assert.equal(result.winnerId, 'a');
});

test('Президент: знятий кандидат не потрапляє на бюлетень; рівні голоси вирішує рейтинг', () => {
  const candidates = defaultCandidates(parties, people);
  const removedId = candidates[0]?.personId as string;
  const result = runPresidentialElection({ seed: 3, regions, candidates, godMode: withCandidateAdjust(emptyGodMode(), removedId, withdraw(neutralCandidate())) });
  for (const round of result.rounds) assert.equal(round.candidateIds.includes(removedId), false);
  assert.notEqual(result.winnerId, removedId);

  const tied = runPresidentialElection({
    seed: 1,
    regions: [{ ...(regions[0] as Region), popularity: {}, nativeLeaderId: null, population: 100 }],
    candidates: [{ personId: 'x', partyId: null }, { personId: 'y', partyId: null }],
    godMode: setNoise(setNationalTurnout(withCandidateAdjust(emptyGodMode(), 'y', setRating(neutralCandidate(), 51)), 1), 0),
  });
  assert.equal(tied.rounds.length, 1);
  assert.equal(tied.winnerId, 'y');
});

test('Президент: зареєстровані кандидати перевіряються', () => {
  const candidates = defaultCandidates(parties, people);
  assert.throws(() => runPresidentialElection({ seed: 1, regions, candidates: candidates.slice(0, 1) }), ElectionConfigError);
  assert.throws(() => runPresidentialElection({ seed: 1, regions, candidates: [...candidates, ...candidates] }), ElectionConfigError);
  assert.throws(() => runPresidentialElection({ seed: 1, regions: [], candidates }), ElectionConfigError);
  assert.throws(() => runPresidentialElection({ seed: 1, regions, candidates, rules: { advancement: [1] } }), ElectionConfigError);
  let gm = emptyGodMode();
  for (const candidate of candidates.slice(1)) gm = withCandidateAdjust(gm, candidate.personId, withdraw(neutralCandidate()));
  assert.throws(() => runPresidentialElection({ seed: 1, regions, candidates, godMode: gm }), ElectionConfigError);
});

test('Президент: власні правила турів і рейтинг/вплив змінюють результат', () => {
  const candidates = defaultCandidates(parties, people);
  const twoRound = runPresidentialElection({ seed: 5, regions, candidates, rules: { advancement: [2] } });
  assert.ok(twoRound.rounds.length <= 2);
  const base = runPresidentialElection({ seed: 5, regions, candidates });
  const favourite = candidates[0]?.personId as string;
  const boosted = runPresidentialElection({
    seed: 5,
    regions,
    candidates,
    godMode: withCandidateAdjust(emptyGodMode(), favourite, setRating(neutralCandidate(), 100)),
  });
  const firstShare = (result: typeof base): number => result.rounds[0]?.shares[favourite] ?? 0;
  assert.ok(firstShare(boosted) > firstShare(base));
});

test('Президент: земляк отримує бонус у своєму регіоні', () => {
  const regionWithNative = regions.find((region) => region.nativeLeaderId !== null) as Region;
  const native = regionWithNative.nativeLeaderId as string;
  const other = people.find((person) => person.id !== native) as { id: string };
  const gm = setNoise(emptyGodMode(), 0);
  const result = runPresidentialElection({
    seed: 1,
    regions: [{ ...regionWithNative, popularity: {} }],
    candidates: [{ personId: native, partyId: null }, { personId: other.id, partyId: null }],
    godMode: gm,
  });
  const round = result.rounds[0];
  assert.ok((round?.votes[native] ?? 0) > (round?.votes[other.id] ?? 0));
});
