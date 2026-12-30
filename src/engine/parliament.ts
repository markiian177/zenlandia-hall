import { ElectionConfigError } from './errors.ts';
import { simulateElectorate } from './electorate.ts';
import type { RegionVotes } from './electorate.ts';
import { emptyGodMode, partyAdjust } from './overrides.ts';
import type { GodMode } from './overrides.ts';
import { createRng } from './rng.ts';
import { regionSeats } from './seats.ts';
import { allocateSeats, applyThreshold } from './systems.ts';
import type { SystemId } from './systems.ts';
import type { Party, Region } from './types.ts';

export interface ParliamentRules {
  /** Виборчий поріг у відсотках від голосів у кожному регіоні (в оригіналі так само, 5 %). */
  threshold: number;
  populationPerSeat: number;
  system: SystemId;
}

export interface ParliamentInput {
  seed: number;
  regions: readonly Region[];
  /** Партії в порядку реєстру. Неактивні партії до виборів не допускаються. */
  parties: readonly Party[];
  rules: ParliamentRules;
  godMode?: GodMode;
}

export interface RegionOutcome extends RegionVotes {
  totalSeats: number;
  /** Списки, що подолали поріг у цьому регіоні. */
  passed: string[];
  /** Чи довелося зняти поріг, бо його не подолав ніхто. */
  thresholdLifted: boolean;
  seats: Record<string, number>;
}

export interface NationalOutcome {
  voters: number;
  validVotes: number;
  turnout: number;
  votes: Record<string, number>;
  shares: Record<string, number>;
  seats: Record<string, number>;
}

export interface ParliamentResult {
  seed: number;
  rules: ParliamentRules;
  partyOrder: string[];
  totalSeats: number;
  regions: RegionOutcome[];
  national: NationalOutcome;
  /** Порядок надходження регіонів під час підрахунку: менші регіони, як правило, звітують раніше. */
  reportingOrder: string[];
  godMode: GodMode;
}

export function validateRules(rules: Pick<ParliamentRules, 'threshold' | 'populationPerSeat'>): void {
  if (!Number.isFinite(rules.threshold) || rules.threshold < 0 || rules.threshold > 100) {
    throw new ElectionConfigError('Виборчий поріг має бути від 0 до 100 відсотків');
  }
  if (!Number.isFinite(rules.populationPerSeat) || rules.populationPerSeat <= 0) {
    throw new ElectionConfigError('Населення на одне місце має бути додатним числом');
  }
}

/** Порядок звітування: ключ = випадкове число × √населення, тому малі регіони раніше. */
export function reportingOrder(regions: readonly Pick<Region, 'id' | 'population'>[], seed: number): string[] {
  const rng = createRng(seed).fork('reporting');
  return regions
    .map((region) => ({ id: region.id, key: rng.next() * Math.sqrt(Math.max(region.population, 1)) }))
    .sort((a, b) => a.key - b.key || (a.id < b.id ? -1 : 1))
    .map((entry) => entry.id);
}

/**
 * Парламентські вибори: електорат → поріг → розподіл місць у кожному регіоні → підсумок по країні.
 * Результат повністю визначається сідом, складом регіонів і партій, правилами та знімком Режиму Бога.
 */
export function runParliamentElection(input: ParliamentInput): ParliamentResult {
  const godMode = input.godMode ?? emptyGodMode();
  validateRules(input.rules);
  if (input.regions.length === 0) throw new ElectionConfigError('Немає жодного регіону');
  const parties = input.parties.filter((party) => party.active);
  if (parties.length === 0) throw new ElectionConfigError('Немає жодної активної партії');

  const partyOrder = parties.map((party) => party.id);
  const rng = createRng(input.seed).fork('parliament');
  const electorate = simulateElectorate({ regions: input.regions, partyIds: partyOrder, godMode, rng });

  const regionOutcomes: RegionOutcome[] = electorate.regions.map((votes) => {
    const region = input.regions.find((candidate) => candidate.id === votes.regionId) as Region;
    const totalSeats = regionSeats(region.population, input.rules.populationPerSeat);
    const tallies = partyOrder
      .filter((partyId) => partyAdjust(godMode, partyId).status === 'running')
      .map((partyId) => ({ id: partyId, votes: votes.votes[partyId] ?? 0 }));
    const threshold = applyThreshold(tallies, input.rules.threshold);
    const eligible = tallies.filter((tally) => threshold.passed.includes(tally.id));
    const allocation = allocateSeats(input.rules.system, eligible, totalSeats);
    const seats: Record<string, number> = {};
    for (const partyId of partyOrder) seats[partyId] = allocation[partyId] ?? 0;
    return { ...votes, totalSeats, passed: threshold.passed, thresholdLifted: threshold.lifted, seats };
  });

  const nationalVotes: Record<string, number> = {};
  const nationalSeats: Record<string, number> = {};
  for (const partyId of partyOrder) {
    nationalVotes[partyId] = 0;
    nationalSeats[partyId] = 0;
  }
  let voters = 0;
  let validVotes = 0;
  let population = 0;
  for (const outcome of regionOutcomes) {
    voters += outcome.voters;
    validVotes += outcome.validVotes;
    population += outcome.population;
    for (const partyId of partyOrder) {
      nationalVotes[partyId] = (nationalVotes[partyId] ?? 0) + (outcome.votes[partyId] ?? 0);
      nationalSeats[partyId] = (nationalSeats[partyId] ?? 0) + (outcome.seats[partyId] ?? 0);
    }
  }
  const nationalShares: Record<string, number> = {};
  for (const partyId of partyOrder) {
    nationalShares[partyId] = validVotes > 0 ? ((nationalVotes[partyId] ?? 0) / validVotes) * 100 : 0;
  }

  return {
    seed: input.seed,
    rules: input.rules,
    partyOrder,
    totalSeats: regionOutcomes.reduce((sum, outcome) => sum + outcome.totalSeats, 0),
    regions: regionOutcomes,
    national: {
      voters,
      validVotes,
      turnout: population > 0 ? voters / population : 0,
      votes: nationalVotes,
      shares: nationalShares,
      seats: nationalSeats,
    },
    reportingOrder: reportingOrder(input.regions, input.seed),
    godMode,
  };
}

/** Партії за кількістю місць (від більшої), для відображення складу палати. */
export function seatLeaders(result: Pick<ParliamentResult, 'partyOrder' | 'national'>): { partyId: string; seats: number }[] {
  return result.partyOrder
    .map((partyId) => ({ partyId, seats: result.national.seats[partyId] ?? 0 }))
    .sort((a, b) => b.seats - a.seats);
}
