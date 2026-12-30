import { ElectionConfigError } from './errors.ts';
import { simulateElectorate } from './electorate.ts';
import type { RegionVotes } from './electorate.ts';
import { emptyGodMode, partyAdjust } from './overrides.ts';
import type { GodMode } from './overrides.ts';
import { createRng } from './rng.ts';
import { allocateSeats, applyThreshold } from './systems.ts';
import type { SystemId } from './systems.ts';
import type { Party, Region } from './types.ts';

export interface SenateRules {
  /** Сенаторів від одного регіону (в оригіналі — 2). */
  seatsPerRegion: number;
  system: SystemId;
  /** Поріг у відсотках; в оригіналі для Сенату порога не було. */
  threshold: number;
}

export const DEFAULT_SENATE_RULES: SenateRules = { seatsPerRegion: 2, system: 'dhondt', threshold: 0 };

export interface SenateInput {
  seed: number;
  regions: readonly Region[];
  parties: readonly Party[];
  rules?: SenateRules;
  godMode?: GodMode;
}

export interface SenateRegionOutcome extends RegionVotes {
  seats: Record<string, number>;
  /** Партії сенаторів: спершу ті, хто має більше місць, далі за голосами. */
  senators: string[];
  /** Істина, якщо місця регіону розділили різні партії. */
  split: boolean;
}

export interface SenateResult {
  seed: number;
  rules: SenateRules;
  partyOrder: string[];
  totalSeats: number;
  regions: SenateRegionOutcome[];
  seats: Record<string, number>;
  godMode: GodMode;
}

/** Вибори до Сенату на тій самій моделі електорату, що й Палата, але з незалежним потоком випадковості. */
export function runSenateElection(input: SenateInput): SenateResult {
  const rules = input.rules ?? DEFAULT_SENATE_RULES;
  const godMode = input.godMode ?? emptyGodMode();
  if (!Number.isInteger(rules.seatsPerRegion) || rules.seatsPerRegion < 1) {
    throw new ElectionConfigError('Кількість сенаторів від регіону має бути додатним цілим числом');
  }
  if (!Number.isFinite(rules.threshold) || rules.threshold < 0 || rules.threshold > 100) {
    throw new ElectionConfigError('Виборчий поріг має бути від 0 до 100 відсотків');
  }
  if (input.regions.length === 0) throw new ElectionConfigError('Немає жодного регіону');
  const parties = input.parties.filter((party) => party.active);
  if (parties.length === 0) throw new ElectionConfigError('Немає жодної активної партії');

  const partyOrder = parties.map((party) => party.id);
  const rng = createRng(input.seed).fork('senate');
  const electorate = simulateElectorate({ regions: input.regions, partyIds: partyOrder, godMode, rng });

  const totals: Record<string, number> = {};
  for (const partyId of partyOrder) totals[partyId] = 0;

  const regions: SenateRegionOutcome[] = electorate.regions.map((votes) => {
    const tallies = partyOrder
      .filter((partyId) => partyAdjust(godMode, partyId).status === 'running')
      .map((partyId) => ({ id: partyId, votes: votes.votes[partyId] ?? 0 }));
    const passed = applyThreshold(tallies, rules.threshold).passed;
    const allocation = allocateSeats(
      rules.system,
      tallies.filter((tally) => passed.includes(tally.id)),
      rules.seatsPerRegion,
    );
    const seats: Record<string, number> = {};
    for (const partyId of partyOrder) {
      seats[partyId] = allocation[partyId] ?? 0;
      totals[partyId] = (totals[partyId] ?? 0) + (seats[partyId] ?? 0);
    }
    const senators = partyOrder
      .filter((partyId) => (seats[partyId] ?? 0) > 0)
      .sort((a, b) => (seats[b] ?? 0) - (seats[a] ?? 0) || (votes.votes[b] ?? 0) - (votes.votes[a] ?? 0))
      .flatMap((partyId) => Array.from({ length: seats[partyId] ?? 0 }, () => partyId));
    return { ...votes, seats, senators, split: new Set(senators).size > 1 };
  });

  return {
    seed: input.seed,
    rules,
    partyOrder,
    totalSeats: regions.reduce((sum, region) => sum + region.senators.length, 0),
    regions,
    seats: totals,
    godMode,
  };
}
