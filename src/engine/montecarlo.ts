import { runParliamentElection } from './parliament.ts';
import type { ParliamentRules } from './parliament.ts';
import { runPresidentialElection } from './presidential.ts';
import type { Candidate, PresidentialRules } from './presidential.ts';
import { createRng } from './rng.ts';
import { simpleMajority } from './seats.ts';
import { DEFAULT_SENATE_RULES, runSenateElection } from './senate.ts';
import type { SenateRules } from './senate.ts';
import type { GodMode } from './overrides.ts';
import type { Party, Region } from './types.ts';

/**
 * Монте-Карло: багато виборів з різними сідами за тими самими правилами й оверрайдом. Показує не один можливий
 * результат, а ймовірності: хто виграє, скільки місць отримає, чи вистачить коаліції на більшість.
 * Чисте й детерміноване: той самий `baseSeed` завжди дає ті самі підсумки.
 */

export interface McParliamentConfig {
  kind: 'parliament';
  runs: number;
  baseSeed: number;
  regions: readonly Region[];
  parties: readonly Party[];
  rules: ParliamentRules;
  godMode?: GodMode;
  /** Набори партій, для яких рахується ймовірність спільної більшості. */
  coalitions?: readonly (readonly string[])[];
}

export interface McSenateConfig {
  kind: 'senate';
  runs: number;
  baseSeed: number;
  regions: readonly Region[];
  parties: readonly Party[];
  rules?: SenateRules;
  godMode?: GodMode;
  coalitions?: readonly (readonly string[])[];
}

export interface McPresidentialConfig {
  kind: 'presidential';
  runs: number;
  baseSeed: number;
  regions: readonly Region[];
  candidates: readonly Candidate[];
  rules?: PresidentialRules;
  godMode?: GodMode;
}

export type McConfig = McParliamentConfig | McSenateConfig | McPresidentialConfig;

export interface SeatStats {
  mean: number;
  sd: number;
  min: number;
  max: number;
  p5: number;
  p50: number;
  p95: number;
  /** Ймовірність, що в партії найбільше місць (за рівності частка ділиться порівну). */
  probFirst: number;
  /** Ймовірність, що партія сама має більшість місць. */
  probMajority: number;
  /** Середня частка голосів у відсотках (лише для Палати й Сенату з голосами). */
  meanShare: number;
}

export interface CoalitionStats {
  parties: string[];
  meanSeats: number;
  probMajority: number;
}

export interface McChamberSummary {
  kind: 'parliament' | 'senate';
  runs: number;
  totalSeats: number;
  majority: number;
  parties: Record<string, SeatStats>;
  coalitions: CoalitionStats[];
  meanTurnout: number;
}

export interface CandidateStats {
  winProbability: number;
  meanFirstRoundShare: number;
  /** Ймовірність дійти до другого туру. */
  probRound2: number;
  /** Ймовірність дійти до фінального туру (третього при правилах за замовчуванням). */
  probFinal: number;
}

export interface McPresidentialSummary {
  kind: 'presidential';
  runs: number;
  candidates: Record<string, CandidateStats>;
  /** Скільки турів знадобилося: кількість турів → частка виборів. */
  roundsDistribution: Record<number, number>;
  meanTurnout: number;
}

export type McSummary = McChamberSummary | McPresidentialSummary;

interface ChamberAccumulator {
  kind: 'parliament' | 'senate';
  done: number;
  totalSeats: number;
  turnoutSum: number;
  partyIds: string[];
  seats: Record<string, number[]>;
  shareSum: Record<string, number>;
  firstCredit: Record<string, number>;
}

interface PresidentialAccumulator {
  kind: 'presidential';
  done: number;
  turnoutSum: number;
  candidateIds: string[];
  wins: Record<string, number>;
  shareSum: Record<string, number>;
  round2: Record<string, number>;
  final: Record<string, number>;
  rounds: Record<number, number>;
}

export type McAccumulator = ChamberAccumulator | PresidentialAccumulator;

export function mcRunSeed(baseSeed: number, run: number): number {
  return createRng(baseSeed).fork(`mc:${run}`).seed;
}

function validate(config: McConfig): void {
  if (!Number.isInteger(config.runs) || config.runs < 1 || config.runs > 100_000) {
    throw new RangeError('Кількість прогонів має бути цілим числом від 1 до 100 000');
  }
}

export function createAccumulator(config: McConfig): McAccumulator {
  validate(config);
  if (config.kind === 'presidential') {
    const ids = config.candidates.map((candidate) => candidate.personId);
    const zeros = (): Record<string, number> => Object.fromEntries(ids.map((id) => [id, 0]));
    return { kind: 'presidential', done: 0, turnoutSum: 0, candidateIds: ids, wins: zeros(), shareSum: zeros(), round2: zeros(), final: zeros(), rounds: {} };
  }
  const partyIds = config.parties.filter((party) => party.active).map((party) => party.id);
  const zeros = (): Record<string, number> => Object.fromEntries(partyIds.map((id) => [id, 0]));
  return {
    kind: config.kind,
    done: 0,
    totalSeats: 0,
    turnoutSum: 0,
    partyIds,
    seats: Object.fromEntries(partyIds.map((id) => [id, [] as number[]])),
    shareSum: zeros(),
    firstCredit: zeros(),
  };
}

/** Проганяє вибори з номерами [from, to) і додає результати до накопичувача. */
export function runChunk(acc: McAccumulator, config: McConfig, from: number, to: number): void {
  const end = Math.min(to, config.runs);
  for (let run = from; run < end; run++) {
    const seed = mcRunSeed(config.baseSeed, run);
    if (config.kind === 'presidential' && acc.kind === 'presidential') {
      const result = runPresidentialElection({ seed, regions: config.regions, candidates: config.candidates, rules: config.rules, godMode: config.godMode });
      acc.done += 1;
      acc.wins[result.winnerId] = (acc.wins[result.winnerId] ?? 0) + 1;
      acc.rounds[result.rounds.length] = (acc.rounds[result.rounds.length] ?? 0) + 1;
      const first = result.rounds[0];
      if (first) {
        acc.turnoutSum += first.turnout;
        for (const id of first.candidateIds) acc.shareSum[id] = (acc.shareSum[id] ?? 0) + (first.shares[id] ?? 0);
      }
      for (const id of result.rounds[1]?.candidateIds ?? []) acc.round2[id] = (acc.round2[id] ?? 0) + 1;
      const finalRound = result.rounds[result.rounds.length - 1];
      if (finalRound) {
        for (const id of finalRound.candidateIds) acc.final[id] = (acc.final[id] ?? 0) + 1;
      }
    } else if (config.kind === 'parliament' && acc.kind === 'parliament') {
      const result = runParliamentElection({ seed, regions: config.regions, parties: config.parties, rules: config.rules, godMode: config.godMode });
      acc.done += 1;
      acc.totalSeats = result.totalSeats;
      acc.turnoutSum += result.national.turnout;
      recordSeats(acc, result.national.seats, result.national.shares);
    } else if (config.kind === 'senate' && acc.kind === 'senate') {
      const result = runSenateElection({ seed, regions: config.regions, parties: config.parties, rules: config.rules ?? DEFAULT_SENATE_RULES, godMode: config.godMode });
      acc.done += 1;
      acc.totalSeats = result.totalSeats;
      const voters = result.regions.reduce((sum, region) => sum + region.voters, 0);
      const population = result.regions.reduce((sum, region) => sum + region.population, 0);
      acc.turnoutSum += population > 0 ? voters / population : 0;
      const shares: Record<string, number> = {};
      for (const partyId of acc.partyIds) {
        const votes = result.regions.reduce((sum, region) => sum + (region.votes[partyId] ?? 0), 0);
        shares[partyId] = voters > 0 ? (votes / voters) * 100 : 0;
      }
      recordSeats(acc, result.seats, shares);
    }
  }
}

function recordSeats(acc: ChamberAccumulator, seats: Readonly<Record<string, number>>, shares: Readonly<Record<string, number>>): void {
  let top = -1;
  for (const id of acc.partyIds) top = Math.max(top, seats[id] ?? 0);
  const leaders = acc.partyIds.filter((id) => (seats[id] ?? 0) === top && top > 0);
  for (const id of acc.partyIds) {
    acc.seats[id]?.push(seats[id] ?? 0);
    acc.shareSum[id] = (acc.shareSum[id] ?? 0) + (shares[id] ?? 0);
  }
  for (const id of leaders) acc.firstCredit[id] = (acc.firstCredit[id] ?? 0) + 1 / leaders.length;
}

function quantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))] ?? 0;
}

export function summarize(acc: McAccumulator, config: McConfig): McSummary {
  if (acc.kind === 'presidential') {
    const runs = Math.max(acc.done, 1);
    const candidates: Record<string, CandidateStats> = {};
    for (const id of acc.candidateIds) {
      candidates[id] = {
        winProbability: (acc.wins[id] ?? 0) / runs,
        meanFirstRoundShare: (acc.shareSum[id] ?? 0) / runs,
        probRound2: (acc.round2[id] ?? 0) / runs,
        probFinal: (acc.final[id] ?? 0) / runs,
      };
    }
    const roundsDistribution: Record<number, number> = {};
    for (const [rounds, count] of Object.entries(acc.rounds)) roundsDistribution[Number(rounds)] = count / runs;
    return { kind: 'presidential', runs: acc.done, candidates, roundsDistribution, meanTurnout: acc.turnoutSum / runs };
  }

  const runs = Math.max(acc.done, 1);
  const majority = simpleMajority(acc.totalSeats);
  const parties: Record<string, SeatStats> = {};
  for (const id of acc.partyIds) {
    const values = acc.seats[id] ?? [];
    const mean = values.reduce((sum, value) => sum + value, 0) / runs;
    const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / runs;
    const sorted = [...values].sort((a, b) => a - b);
    parties[id] = {
      mean,
      sd: Math.sqrt(variance),
      min: sorted[0] ?? 0,
      max: sorted[sorted.length - 1] ?? 0,
      p5: quantile(sorted, 0.05),
      p50: quantile(sorted, 0.5),
      p95: quantile(sorted, 0.95),
      probFirst: (acc.firstCredit[id] ?? 0) / runs,
      probMajority: values.filter((value) => value >= majority).length / runs,
      meanShare: (acc.shareSum[id] ?? 0) / runs,
    };
  }
  const coalitionSets = config.kind === 'presidential' ? [] : (config.coalitions ?? []);
  const coalitions: CoalitionStats[] = coalitionSets.map((members) => {
    const totals: number[] = [];
    for (let run = 0; run < acc.done; run++) {
      totals.push(members.reduce((sum, id) => sum + (acc.seats[id]?.[run] ?? 0), 0));
    }
    return {
      parties: [...members],
      meanSeats: totals.reduce((sum, value) => sum + value, 0) / runs,
      probMajority: totals.filter((value) => value >= majority).length / runs,
    };
  });
  return { kind: acc.kind, runs: acc.done, totalSeats: acc.totalSeats, majority, parties, coalitions, meanTurnout: acc.turnoutSum / runs };
}

/** Синхронний запуск усіх прогонів (для тестів і невеликих запитів; у програмі це робить Web Worker). */
export function runMonteCarloSync(config: McConfig): McSummary {
  const acc = createAccumulator(config);
  runChunk(acc, config, 0, config.runs);
  return summarize(acc, config);
}
