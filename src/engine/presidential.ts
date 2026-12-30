import { largestRemainder } from './apportion.ts';
import { ElectionConfigError } from './errors.ts';
import { nationalTurnout, regionTurnout } from './electorate.ts';
import { candidateAdjust, emptyGodMode } from './overrides.ts';
import type { GodMode } from './overrides.ts';
import { createRng } from './rng.ts';
import type { Rng } from './rng.ts';
import type { Party, Person, Region } from './types.ts';

/** Кандидат у президенти: політик і (необов'язково) партія, від якої він іде. */
export interface Candidate {
  personId: string;
  partyId: string | null;
}

export interface PresidentialRules {
  /**
   * Скільки кандидатів проходить далі після кожного туру, якщо переможця ще немає.
   * [3, 2] означає: після першого туру в другий проходять троє, після другого в третій двоє.
   * Максимум турів = довжина списку + 1. Це відтворює правило оригіналу (3 тури, топ-3, топ-2).
   */
  advancement: number[];
}

export const DEFAULT_PRESIDENTIAL_RULES: PresidentialRules = { advancement: [3, 2] };

export interface PresidentialInput {
  seed: number;
  regions: readonly Region[];
  candidates: readonly Candidate[];
  rules?: PresidentialRules;
  godMode?: GodMode;
}

export interface RoundRegionResult {
  voters: number;
  validVotes: number;
  turnout: number;
  votes: Record<string, number>;
}

export interface RoundResult {
  round: number;
  candidateIds: string[];
  voters: number;
  validVotes: number;
  turnout: number;
  votes: Record<string, number>;
  shares: Record<string, number>;
  regions: Record<string, RoundRegionResult>;
  /** Переможець туру, якщо він здобув абсолютну більшість (або це фінальний тур). */
  winnerId: string | null;
  advancing: string[];
  eliminated: string[];
}

export interface PresidentialResult {
  seed: number;
  rules: PresidentialRules;
  rounds: RoundResult[];
  winnerId: string;
  winnerPartyId: string | null;
  godMode: GodMode;
}

/** Множники випадковості: національна «хвиля» кандидата й регіональний шум (логнормальні). */
const NATIONAL_MOMENTUM_SD = 0.07;
const REGIONAL_MOMENTUM_SD = 0.05;
/** Найменша вага кандидата в регіоні (як в оригіналі: 0,1), щоб ніхто не мав нульової ваги. */
const MIN_WEIGHT = 0.1;
const NATIVE_BONUS = 30;

/** Реєстрація кандидатів: лідери активних партій, якщо явно не вказано інше. */
export function defaultCandidates(parties: readonly Party[], people: readonly Person[]): Candidate[] {
  const known = new Set(people.map((person) => person.id));
  const out: Candidate[] = [];
  for (const party of parties) {
    if (party.active && party.leaderId && known.has(party.leaderId)) {
      out.push({ personId: party.leaderId, partyId: party.id });
    }
  }
  return out;
}

/** Реєструє довільних політиків; партія береться з тієї, яку вони очолюють, або null. */
export function registerCandidates(personIds: readonly string[], parties: readonly Party[]): Candidate[] {
  return personIds.map((personId) => ({
    personId,
    partyId: parties.find((party) => party.leaderId === personId)?.id ?? null,
  }));
}

function weight(candidate: Candidate, region: Region, godMode: GodMode, nationalFactor: number, regionalFactor: number): number {
  const adjust = candidateAdjust(godMode, candidate.personId);
  let score = adjust.rating * 2 + (adjust.modifier + adjust.influence) * 2;
  if (candidate.partyId) score += region.popularity[candidate.partyId] ?? 0;
  if (region.nativeLeaderId === candidate.personId) score += NATIVE_BONUS;
  const regionShifts = godMode.regionShift[region.id];
  if (regionShifts) {
    score += regionShifts[candidate.personId] ?? 0;
    if (candidate.partyId && candidate.partyId !== candidate.personId) {
      score += regionShifts[candidate.partyId] ?? 0;
    }
  }
  return Math.max(MIN_WEIGHT, score) * nationalFactor * regionalFactor;
}

function runRound(
  round: number,
  candidates: readonly Candidate[],
  regions: readonly Region[],
  godMode: GodMode,
  rng: Rng,
  national: number,
): RoundResult {
  const ids = candidates.map((candidate) => candidate.personId);
  const momentum: Record<string, number> = {};
  for (const id of ids) {
    momentum[id] = Math.exp(rng.fork(`momentum:${id}`).normal(0, NATIONAL_MOMENTUM_SD * godMode.noise));
  }

  const totals: Record<string, number> = {};
  for (const id of ids) totals[id] = 0;
  const regionResults: Record<string, RoundRegionResult> = {};
  let voters = 0;
  let population = 0;

  for (const region of regions) {
    const turnout = regionTurnout(region.id, godMode, national, rng);
    const regionVoters = Math.round(region.population * turnout);
    const weights = candidates.map((candidate) =>
      weight(
        candidate,
        region,
        godMode,
        momentum[candidate.personId] ?? 1,
        Math.exp(rng.fork(`regional:${region.id}:${candidate.personId}`).normal(0, REGIONAL_MOMENTUM_SD * godMode.noise)),
      ),
    );
    const counts = largestRemainder(weights, regionVoters);
    const votes: Record<string, number> = {};
    candidates.forEach((candidate, index) => {
      const count = counts[index] ?? 0;
      votes[candidate.personId] = count;
      totals[candidate.personId] = (totals[candidate.personId] ?? 0) + count;
    });
    regionResults[region.id] = { voters: regionVoters, validVotes: regionVoters, turnout, votes };
    voters += regionVoters;
    population += region.population;
  }

  const shares: Record<string, number> = {};
  for (const id of ids) shares[id] = voters > 0 ? ((totals[id] ?? 0) / voters) * 100 : 0;
  return {
    round,
    candidateIds: ids,
    voters,
    validVotes: voters,
    turnout: population > 0 ? voters / population : 0,
    votes: totals,
    shares,
    regions: regionResults,
    winnerId: null,
    advancing: [],
    eliminated: [],
  };
}

/** Рейтинг кандидатів за голосами; за рівності вищий рейтинг, далі порядок реєстрації. */
function rank(candidates: readonly Candidate[], votes: Readonly<Record<string, number>>, godMode: GodMode): string[] {
  return candidates
    .map((candidate, index) => ({ id: candidate.personId, index, votes: votes[candidate.personId] ?? 0, rating: candidateAdjust(godMode, candidate.personId).rating }))
    .sort((a, b) => b.votes - a.votes || b.rating - a.rating || a.index - b.index)
    .map((entry) => entry.id);
}

/**
 * Президентські вибори в кілька турів. Переможець туру має абсолютну більшість голосів тих, хто проголосував
 * (явка тепер моделюється, а не дорівнює 100 %, як в оригіналі). У фінальному турі виграє той, хто має більше голосів.
 */
export function runPresidentialElection(input: PresidentialInput): PresidentialResult {
  const rules = input.rules ?? DEFAULT_PRESIDENTIAL_RULES;
  const godMode = input.godMode ?? emptyGodMode();
  if (input.regions.length === 0) throw new ElectionConfigError('Немає жодного регіону');
  if (rules.advancement.some((count) => !Number.isInteger(count) || count < 2)) {
    throw new ElectionConfigError('Після кожного туру далі мають проходити щонайменше двоє кандидатів');
  }
  const ids = input.candidates.map((candidate) => candidate.personId);
  if (new Set(ids).size !== ids.length) throw new ElectionConfigError('Той самий кандидат зареєстрований двічі');

  const running = input.candidates.filter((candidate) => candidateAdjust(godMode, candidate.personId).status === 'running');
  if (running.length < 2) {
    throw new ElectionConfigError('Для проведення виборів потрібно щонайменше два кандидати на бюлетені');
  }

  const root = createRng(input.seed).fork('presidential');
  const national = nationalTurnout(godMode, root);
  const maxRounds = rules.advancement.length + 1;
  const rounds: RoundResult[] = [];
  let field: Candidate[] = running;
  let winnerId: string | null = null;

  for (let round = 1; round <= maxRounds; round++) {
    const result = runRound(round, field, input.regions, godMode, root.fork(`round:${round}`), national);
    const ordered = rank(field, result.votes, godMode);
    const leader = ordered[0] as string;
    const majority = result.validVotes > 0 && (result.votes[leader] ?? 0) * 2 > result.validVotes;
    const finalRound = round === maxRounds || field.length <= 2;

    if (majority || finalRound) {
      result.winnerId = leader;
      result.eliminated = ordered.slice(1);
      winnerId = leader;
      rounds.push(result);
      break;
    }

    const keep = Math.min(rules.advancement[round - 1] ?? 2, field.length);
    result.advancing = ordered.slice(0, keep);
    result.eliminated = ordered.slice(keep);
    rounds.push(result);
    field = field.filter((candidate) => result.advancing.includes(candidate.personId));
  }

  const champion = winnerId as string;
  return {
    seed: input.seed,
    rules,
    rounds,
    winnerId: champion,
    winnerPartyId: input.candidates.find((candidate) => candidate.personId === champion)?.partyId ?? null,
    godMode,
  };
}
