import { largestRemainder } from './apportion.ts';
import { partyAdjust } from './overrides.ts';
import type { GodMode } from './overrides.ts';
import type { Rng } from './rng.ts';
import type { Region } from './types.ts';

/**
 * Єдина модель електорату для Палати й Сенату (і джерело явки для президентських виборів).
 * Оцінка партії в регіоні = базова популярність + вплив повзунком + модифікатори Режиму Бога
 * + ручний зсув регіону + національний свінг + регіональний шум. Далі оцінки нормалізуються до 100 %,
 * а голоси розподіляються методом найбільших залишків, тож сума голосів завжди дорівнює кількості виборців.
 */

/** Стандартне відхилення національного свінгу партії, відсоткових пунктів. */
export const NATIONAL_SWING_SD = 2;
/** Стандартне відхилення регіонального шуму партії, відсоткових пунктів. */
export const REGIONAL_NOISE_SD = 2;
/** Середня явка по країні (в оригіналі явка рівномірно 50–80 %). */
export const MEAN_TURNOUT = 0.65;
export const NATIONAL_TURNOUT_SD = 0.04;
export const REGIONAL_TURNOUT_SD = 0.04;

export interface RegionVotes {
  regionId: string;
  population: number;
  /** Явка, 0–1. */
  turnout: number;
  /** Кількість виборців, що проголосували. */
  voters: number;
  /** Дійсні голоси (дорівнюють voters, або 0, якщо жодного учасника не залишилося). */
  validVotes: number;
  votes: Record<string, number>;
  /** Частки голосів у відсотках від дійсних. */
  shares: Record<string, number>;
}

export interface ElectorateArgs {
  regions: readonly Region[];
  /** Усі партії списку в порядку реєстру. Знятих із виборів дістанеться нуль голосів. */
  partyIds: readonly string[];
  godMode: GodMode;
  rng: Rng;
}

export interface ElectorateOutcome {
  nationalTurnout: number;
  swings: Record<string, number>;
  regions: RegionVotes[];
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

export function nationalTurnout(godMode: GodMode, rng: Rng): number {
  if (godMode.turnout.national !== null) return clamp(godMode.turnout.national, 0, 1);
  return clamp(MEAN_TURNOUT + rng.fork('turnout:national').normal(0, NATIONAL_TURNOUT_SD * godMode.noise), 0.45, 0.85);
}

export function regionTurnout(regionId: string, godMode: GodMode, national: number, rng: Rng): number {
  const fixed = godMode.turnout.byRegion[regionId];
  if (fixed !== undefined) return clamp(fixed, 0, 1);
  if (godMode.turnout.national !== null) return clamp(godMode.turnout.national, 0, 1);
  return clamp(national + rng.fork(`turnout:${regionId}`).normal(0, REGIONAL_TURNOUT_SD * godMode.noise), 0.35, 0.92);
}

/** Оцінки партій у регіоні до нормалізації. Знята партія отримує рівно 0. */
export function regionScores(region: Region, partyIds: readonly string[], godMode: GodMode, swings: Readonly<Record<string, number>>, rng: Rng): number[] {
  const regionShift = godMode.regionShift[region.id] ?? {};
  return partyIds.map((partyId) => {
    const adjust = partyAdjust(godMode, partyId);
    if (adjust.status === 'withdrawn') return 0;
    const noise = rng.fork(`noise:${region.id}:${partyId}`).normal(0, REGIONAL_NOISE_SD * godMode.noise);
    const raw =
      (region.popularity[partyId] ?? 0) +
      adjust.influence +
      adjust.modifier +
      (regionShift[partyId] ?? 0) +
      (swings[partyId] ?? 0) +
      noise;
    return Math.max(0, raw);
  });
}

export function simulateElectorate(args: ElectorateArgs): ElectorateOutcome {
  const { regions, partyIds, godMode, rng } = args;
  const national = nationalTurnout(godMode, rng);
  const swings: Record<string, number> = {};
  for (const partyId of partyIds) {
    swings[partyId] = rng.fork(`swing:${partyId}`).normal(0, NATIONAL_SWING_SD * godMode.noise);
  }

  const outcome: RegionVotes[] = regions.map((region) => {
    const turnout = regionTurnout(region.id, godMode, national, rng);
    const voters = Math.round(region.population * turnout);
    const scores = regionScores(region, partyIds, godMode, swings, rng);
    const scoreSum = scores.reduce((sum, score) => sum + score, 0);
    const votes: Record<string, number> = {};
    const shares: Record<string, number> = {};
    if (scoreSum <= 0 || voters === 0) {
      for (const partyId of partyIds) {
        votes[partyId] = 0;
        shares[partyId] = 0;
      }
      return { regionId: region.id, population: region.population, turnout, voters, validVotes: 0, votes, shares };
    }
    const counts = largestRemainder(scores, voters);
    partyIds.forEach((partyId, index) => {
      const count = counts[index] ?? 0;
      votes[partyId] = count;
      shares[partyId] = (count / voters) * 100;
    });
    return { regionId: region.id, population: region.population, turnout, voters, validVotes: voters, votes, shares };
  });

  return { nationalTurnout: national, swings, regions: outcome };
}
