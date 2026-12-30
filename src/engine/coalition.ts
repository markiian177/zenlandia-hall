import type { RelationKind } from './types.ts';

/**
 * Коаліції: пошук мінімальних виграшних наборів партій і оцінка їхньої злагодженості.
 * Замість перебору всіх 2ⁿ підмножин (як в оригіналі) пошук іде вглиб із відсіканням: партії впорядковані за
 * місцями, гілка обривається, щойно набір вже виграшний або заходить у глухий кут, а кожен результат перевіряється на
 * мінімальність (жодну партію не можна прибрати без втрати більшості). Це працює й для десятків партій.
 */

export interface CoalitionParty {
  id: string;
  seats: number;
  economic: number;
  social: number;
}

export type CohesionLevel = 'incompatible' | 'low' | 'medium' | 'high' | 'excellent';

export interface Cohesion {
  level: CohesionLevel;
  /** −1 для несумісних; інакше 0–105 (союзники додають бонус). */
  score: number;
}

export interface Coalition {
  partyIds: string[];
  seats: number;
  cohesion: Cohesion;
}

export type RelationLookup = (from: string, to: string) => RelationKind;

/** Діагональ сітки координат від −10 до +10: найбільша можлива ідеологічна відстань. */
export const MAX_DISTANCE = 28.28;

export const COHESION_LABEL: Record<CohesionLevel, string> = {
  incompatible: 'Несумісна',
  low: 'Низька',
  medium: 'Середня',
  high: 'Висока',
  excellent: 'Ідеальна',
};

const LEVEL_ORDER: Record<CohesionLevel, number> = { excellent: 4, high: 3, medium: 2, low: 1, incompatible: 0 };

export function cohesionLevel(score: number): CohesionLevel {
  if (score < 0) return 'incompatible';
  if (score < 30) return 'low';
  if (score < 60) return 'medium';
  if (score < 85) return 'high';
  return 'excellent';
}

/**
 * Злагодженість набору партій (формула оригіналу): старт 100, +5 за кожну пару союзників, мінус середня ідеологічна
 * відстань у відсотках від максимальної; пара конкурентів робить набір несумісним. Партія сама по собі ідеальна.
 */
export function coalitionCohesion(parties: readonly CoalitionParty[], relation: RelationLookup): Cohesion {
  if (parties.length < 2) return { level: 'excellent', score: 100 };
  let score = 100;
  let totalDistance = 0;
  let pairs = 0;
  for (let i = 0; i < parties.length; i++) {
    for (let j = i + 1; j < parties.length; j++) {
      const a = parties[i] as CoalitionParty;
      const b = parties[j] as CoalitionParty;
      const link = relation(a.id, b.id);
      if (link === 'competitor') return { level: 'incompatible', score: -1 };
      if (link === 'ally') score += 5;
      totalDistance += Math.hypot(a.economic - b.economic, a.social - b.social);
      pairs++;
    }
  }
  score -= ((pairs > 0 ? totalDistance / pairs : 0) / MAX_DISTANCE) * 100;
  // Найдальші партії дають оцінку в околі нуля: від’ємною може бути лише несумісність (пара конкурентів).
  score = Math.max(0, score);
  return { level: cohesionLevel(score), score };
}

/** Мінімальні виграшні коаліції: сума місць не менша за `needed`, а прибрати можна нікого. */
export function findCoalitions(parties: readonly CoalitionParty[], needed: number, relation: RelationLookup, limit = 200): Coalition[] {
  const sorted = parties.filter((party) => party.seats > 0).sort((a, b) => b.seats - a.seats || (a.id < b.id ? -1 : 1));
  const total = sorted.reduce((sum, party) => sum + party.seats, 0);
  if (needed <= 0 || total < needed) return [];

  // Залишок місць після позиції i: для відсікання гілок, що вже не наберуть більшості.
  const suffix: number[] = new Array(sorted.length + 1).fill(0);
  for (let i = sorted.length - 1; i >= 0; i--) suffix[i] = (suffix[i + 1] ?? 0) + (sorted[i]?.seats ?? 0);

  const found: CoalitionParty[][] = [];
  const stack: CoalitionParty[] = [];
  const dfs = (index: number, seats: number): void => {
    if (found.length >= limit * 5) return;
    if (seats >= needed) {
      const smallest = Math.min(...stack.map((party) => party.seats));
      if (seats - smallest < needed) found.push([...stack]);
      return;
    }
    if (index >= sorted.length || seats + (suffix[index] ?? 0) < needed) return;
    const party = sorted[index] as CoalitionParty;
    stack.push(party);
    dfs(index + 1, seats + party.seats);
    stack.pop();
    dfs(index + 1, seats);
  };
  dfs(0, 0);

  return found
    .map((members): Coalition => ({
      partyIds: members.map((party) => party.id),
      seats: members.reduce((sum, party) => sum + party.seats, 0),
      cohesion: coalitionCohesion(members, relation),
    }))
    .sort(
      (a, b) =>
        LEVEL_ORDER[b.cohesion.level] - LEVEL_ORDER[a.cohesion.level] ||
        b.cohesion.score - a.cohesion.score ||
        a.partyIds.length - b.partyIds.length ||
        b.seats - a.seats,
    )
    .slice(0, limit);
}

/** Оцінка довільного набору партій (ручний режим). */
export function evaluateCoalition(parties: readonly CoalitionParty[], ids: readonly string[], relation: RelationLookup): Coalition {
  const members = parties.filter((party) => ids.includes(party.id));
  return {
    partyIds: members.map((party) => party.id),
    seats: members.reduce((sum, party) => sum + party.seats, 0),
    cohesion: coalitionCohesion(members, relation),
  };
}
