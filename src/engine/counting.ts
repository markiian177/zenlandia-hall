import { largestRemainder } from './apportion.ts';
import { partyAdjust } from './overrides.ts';
import { reportingOrder } from './parliament.ts';
import type { ParliamentResult } from './parliament.ts';
import type { PresidentialResult } from './presidential.ts';
import { createRng } from './rng.ts';
import { simpleMajority } from './seats.ts';
import type { SenateResult } from './senate.ts';
import { allocateSeats, applyThreshold } from './systems.ts';
import type { SystemId } from './systems.ts';
import type { Region } from './types.ts';

/**
 * «Виборча ніч»: покадровий підрахунок уже відомого результату. Рушій спершу рахує остаточний результат,
 * а цей модуль розкладає його на кадри: регіони надходять у порядку звітування кількома порціями, часткові
 * голоси мають зсув, що зникає до 100 %, регіон «оголошується» тоді, коли відрив лідера більший за всі ще
 * непорахавані голоси, а місця Палати підтверджуються лише для регіонів, підрахованих повністю.
 * Останній кадр завжди дорівнює остаточному результату.
 */

export interface RegionTally {
  regionId: string;
  population: number;
  voters: number;
  votes: Record<string, number>;
  /** Місця округу (Палата, Сенат); null, якщо вибори без місць (президент). */
  seatCount: number | null;
}

export interface NightConfig {
  seed: number;
  /** Усі учасники (партії чи кандидати) у порядку відображення. */
  ids: readonly string[];
  regions: readonly RegionTally[];
  /** Порядок звітування регіонів. */
  order: readonly string[];
  /** Кількість порцій підрахунку на регіон. */
  batches?: number;
  /** Розподіл місць регіону за (частковими) голосами. */
  allocate?: (tally: RegionTally, votes: Readonly<Record<string, number>>) => Record<string, number>;
  /** Скільки підтверджених місць дає більшість у залі (Палата, Сенат). */
  seatsNeeded?: number;
  /** Президент: більшість визначається за часткою голосів, а не за місцями. */
  voteMajority?: boolean;
}

export type RegionStatus = 'waiting' | 'counting' | 'done';

export interface RegionFrame {
  /** Частка підрахованих голосів регіону, 0–1. */
  fraction: number;
  votes: Record<string, number>;
  status: RegionStatus;
  /** Лідер, чия перемога в регіоні вже не може змінитися. */
  calledId: string | null;
  /** Місця регіону за поточними голосами (остаточні, якщо регіон підрахований). */
  seats: Record<string, number>;
}

export type NightEvent =
  | { type: 'region_called'; regionId: string; id: string }
  | { type: 'region_done'; regionId: string }
  | { type: 'secured'; id: string };

export interface NightFrame {
  index: number;
  /** Номер туру (лише президентські вибори). */
  round: number | null;
  /** Частка підрахованих голосів по країні, 0–1. */
  progress: number;
  regions: Record<string, RegionFrame>;
  counted: number;
  totalVoters: number;
  votes: Record<string, number>;
  /** Частки в підрахованих голосах, відсотки. */
  shares: Record<string, number>;
  /** Місця в повністю підрахованих регіонах. */
  confirmedSeats: Record<string, number>;
  /** Місця в регіонах, де підрахунок іде, за частковими голосами. */
  projectedSeats: Record<string, number>;
  events: NightEvent[];
}

const DEFAULT_BATCHES = 4;
const BIAS_SD = 0.22;

function zeros(ids: readonly string[]): Record<string, number> {
  return Object.fromEntries(ids.map((id) => [id, 0]));
}

/**
 * Розподіляє `delta` голосів між учасниками пропорційно вагам, не перевищуючи ємності (скільки голосів кожному
 * ще залишилося до остаточного результату). Надлишок перерозподіляється між тими, хто ще має запас.
 */
export function distributeVotes(delta: number, weights: readonly number[], capacity: readonly number[]): number[] {
  const out = capacity.map(() => 0);
  let left = delta;
  let active = capacity.map((room, index) => (room > 0 && (weights[index] ?? 0) > 0 ? index : -1)).filter((index) => index >= 0);
  while (left > 0 && active.length > 0) {
    const raw = largestRemainder(
      active.map((index) => weights[index] ?? 0),
      left,
    );
    let overflow = 0;
    const next: number[] = [];
    active.forEach((index, position) => {
      const room = (capacity[index] ?? 0) - (out[index] ?? 0);
      const give = Math.min(raw[position] ?? 0, room);
      out[index] = (out[index] ?? 0) + give;
      overflow += (raw[position] ?? 0) - give;
      if ((out[index] ?? 0) < (capacity[index] ?? 0)) next.push(index);
    });
    left = overflow;
    active = next;
  }
  return out;
}

function leaderOf(votes: Readonly<Record<string, number>>, ids: readonly string[]): { first: string | null; lead: number } {
  let first: string | null = null;
  let best = -1;
  let second = 0;
  for (const id of ids) {
    const value = votes[id] ?? 0;
    if (value > best) {
      second = Math.max(best, 0);
      best = value;
      first = id;
    } else if (value > second) {
      second = value;
    }
  }
  return { first: best > 0 ? first : null, lead: Math.max(best, 0) - second };
}

export function buildNightFrames(config: NightConfig): NightFrame[] {
  const batches = config.batches ?? DEFAULT_BATCHES;
  if (!Number.isInteger(batches) || batches < 1) throw new RangeError('Кількість порцій підрахунку має бути додатним цілим числом');
  const byId = new Map(config.regions.map((region) => [region.regionId, region]));
  const order = config.order.filter((id) => byId.has(id));
  if (order.length !== config.regions.length) throw new RangeError('Порядок звітування має містити всі регіони');

  const ids = config.ids;
  const rng = createRng(config.seed).fork('night');
  const totalVoters = config.regions.reduce((sum, region) => sum + sum_(region.votes, ids), 0);

  // Зсув часткових голосів за учасником у регіоні: «ранні дані» відрізняються від остаточних.
  const bias = new Map<string, Record<string, number>>();
  for (const region of config.regions) {
    const row: Record<string, number> = {};
    for (const id of ids) row[id] = rng.fork(`bias:${region.regionId}:${id}`).normal(0, BIAS_SD);
    bias.set(region.regionId, row);
  }

  // Розклад: регіон r виконує порцію b у момент r + b·крок. Через це кілька регіонів рахуються одночасно.
  const gap = Math.max(1, Math.ceil(order.length / batches));
  interface Step {
    region: string;
    batch: number;
    time: number;
    position: number;
  }
  const steps: Step[] = [];
  order.forEach((region, position) => {
    for (let batch = 0; batch < batches; batch++) steps.push({ region, batch, time: position + batch * gap, position });
  });
  steps.sort((a, b) => a.time - b.time || a.position - b.position);

  const counted = new Map<string, Record<string, number>>(config.regions.map((region) => [region.regionId, zeros(ids)]));
  const fractions = new Map<string, number>(config.regions.map((region) => [region.regionId, 0]));
  const called = new Map<string, string | null>(config.regions.map((region) => [region.regionId, null]));
  const secured = new Set<string>();
  const allocate = config.allocate;

  const frameOf = (index: number, events: NightEvent[]): NightFrame => {
    const regions: Record<string, RegionFrame> = {};
    const votes = zeros(ids);
    const confirmedSeats = zeros(ids);
    const projectedSeats = zeros(ids);
    let countedTotal = 0;
    for (const region of config.regions) {
      const partial = counted.get(region.regionId) as Record<string, number>;
      const fraction = fractions.get(region.regionId) ?? 0;
      const status: RegionStatus = fraction === 0 ? 'waiting' : fraction >= 1 ? 'done' : 'counting';
      const seats = allocate && fraction > 0 ? allocate(region, partial) : {};
      regions[region.regionId] = { fraction, votes: { ...partial }, status, calledId: called.get(region.regionId) ?? null, seats: { ...seats } };
      for (const id of ids) {
        votes[id] = (votes[id] ?? 0) + (partial[id] ?? 0);
        countedTotal += partial[id] ?? 0;
        if (status === 'done') confirmedSeats[id] = (confirmedSeats[id] ?? 0) + (seats[id] ?? 0);
        else if (status === 'counting') projectedSeats[id] = (projectedSeats[id] ?? 0) + (seats[id] ?? 0);
      }
    }
    const shares: Record<string, number> = {};
    for (const id of ids) shares[id] = countedTotal > 0 ? ((votes[id] ?? 0) / countedTotal) * 100 : 0;
    return {
      index,
      round: null,
      progress: totalVoters > 0 ? countedTotal / totalVoters : 0,
      regions,
      counted: countedTotal,
      totalVoters,
      votes,
      shares,
      confirmedSeats,
      projectedSeats,
      events,
    };
  };

  const frames: NightFrame[] = [frameOf(0, [])];
  for (const step of steps) {
    const region = byId.get(step.region) as RegionTally;
    const events: NightEvent[] = [];
    const current = counted.get(step.region) as Record<string, number>;
    const finalVotes = ids.map((id) => region.votes[id] ?? 0);
    const finalTotal = finalVotes.reduce((sum, value) => sum + value, 0);
    const alreadyCounted = ids.reduce((sum, id) => sum + (current[id] ?? 0), 0);
    const fraction = (step.batch + 1) / batches;
    const target = step.batch === batches - 1 ? finalTotal : Math.round(finalTotal * fraction);
    const delta = Math.max(0, target - alreadyCounted);
    const regionBias = bias.get(step.region) as Record<string, number>;
    const weights = ids.map((id, index) => (finalVotes[index] ?? 0) * Math.max(0.01, 1 + (regionBias[id] ?? 0) * (1 - fraction)));
    const capacity = ids.map((id, index) => (finalVotes[index] ?? 0) - (current[id] ?? 0));
    const added = distributeVotes(delta, weights, capacity);
    ids.forEach((id, index) => {
      current[id] = (current[id] ?? 0) + (added[index] ?? 0);
    });
    fractions.set(step.region, fraction);

    const remaining = finalTotal - ids.reduce((sum, id) => sum + (current[id] ?? 0), 0);
    const { first, lead } = leaderOf(current, ids);
    if (called.get(step.region) === null && first !== null && lead > remaining) {
      called.set(step.region, first);
      events.push({ type: 'region_called', regionId: step.region, id: first });
    }
    if (fraction >= 1) events.push({ type: 'region_done', regionId: step.region });

    const frame = frameOf(frames.length, events);
    for (const id of ids) {
      if (secured.has(id)) continue;
      const hasSeats = config.seatsNeeded !== undefined && (frame.confirmedSeats[id] ?? 0) >= config.seatsNeeded;
      const hasVotes = config.voteMajority === true && totalVoters > 0 && (frame.votes[id] ?? 0) * 2 > totalVoters;
      if (hasSeats || hasVotes) {
        secured.add(id);
        frame.events.push({ type: 'secured', id });
      }
    }
    frames.push(frame);
  }
  return frames;
}

function sum_(votes: Readonly<Record<string, number>>, ids: readonly string[]): number {
  return ids.reduce((sum, id) => sum + (votes[id] ?? 0), 0);
}

function allocatorFor(system: SystemId, threshold: number, running: (id: string) => boolean, ids: readonly string[]) {
  return (tally: RegionTally, votes: Readonly<Record<string, number>>): Record<string, number> => {
    const tallies = ids.filter(running).map((id) => ({ id, votes: votes[id] ?? 0 }));
    const passed = applyThreshold(tallies, threshold).passed;
    const result = allocateSeats(system, tallies.filter((entry) => passed.includes(entry.id)), tally.seatCount ?? 0);
    return Object.fromEntries(ids.map((id) => [id, result[id] ?? 0]));
  };
}

export function nightForParliament(result: ParliamentResult, batches?: number): NightFrame[] {
  const ids = result.partyOrder;
  return buildNightFrames({
    seed: result.seed,
    ids,
    batches,
    regions: result.regions.map((region) => ({ regionId: region.regionId, population: region.population, voters: region.voters, votes: region.votes, seatCount: region.totalSeats })),
    order: result.reportingOrder,
    allocate: allocatorFor(result.rules.system, result.rules.threshold, (id) => partyAdjust(result.godMode, id).status === 'running', ids),
    seatsNeeded: simpleMajority(result.totalSeats),
  });
}

export function nightForSenate(result: SenateResult, regions: readonly Pick<Region, 'id' | 'population'>[], batches?: number): NightFrame[] {
  const ids = result.partyOrder;
  return buildNightFrames({
    seed: result.seed,
    ids,
    batches,
    regions: result.regions.map((region) => ({ regionId: region.regionId, population: region.population, voters: region.voters, votes: region.votes, seatCount: result.rules.seatsPerRegion })),
    order: reportingOrder(regions, result.seed),
    allocate: allocatorFor(result.rules.system, result.rules.threshold, (id) => partyAdjust(result.godMode, id).status === 'running', ids),
    seatsNeeded: simpleMajority(result.totalSeats),
  });
}

export interface PresidentialNight {
  frames: NightFrame[];
  /** Межі турів у масиві кадрів. */
  rounds: { round: number; start: number; end: number; candidateIds: string[] }[];
}

/** Підрахунок кожного туру послідовно; кадри мають наскрізну нумерацію, а `round` вказує поточний тур. */
export function nightForPresidential(result: PresidentialResult, regions: readonly Pick<Region, 'id' | 'population'>[], batches?: number): PresidentialNight {
  const frames: NightFrame[] = [];
  const rounds: PresidentialNight['rounds'] = [];
  for (const round of result.rounds) {
    const roundFrames = buildNightFrames({
      seed: result.seed + round.round,
      ids: round.candidateIds,
      batches,
      regions: Object.entries(round.regions).map(([regionId, regional]) => ({
        regionId,
        population: regions.find((region) => region.id === regionId)?.population ?? regional.voters,
        voters: regional.voters,
        votes: regional.votes,
        seatCount: null,
      })),
      order: reportingOrder(regions, result.seed + round.round),
      voteMajority: true,
    });
    const start = frames.length;
    for (const frame of roundFrames) frames.push({ ...frame, index: frames.length, round: round.round });
    rounds.push({ round: round.round, start, end: frames.length - 1, candidateIds: [...round.candidateIds] });
  }
  return { frames, rounds };
}
