import { largestRemainder } from './apportion.ts';
import { regionSeats } from './seats.ts';
import type { Party, Region } from './types.ts';

export interface ChamberEstimate {
  totalSeats: number;
  /** Орієнтовна кількість місць за партіями. */
  seats: Record<string, number>;
}

/**
 * Орієнтовний склад палати «якби кожен регіон проголосував за базовою популярністю»: голоси = населення × популярність,
 * місця за методом найбільших залишків. Без випадковості, явки й порога. Показується на панелі до перших виборів.
 */
export function estimateChamber(regions: readonly Region[], parties: readonly Party[], populationPerSeat: number): ChamberEstimate {
  const active = parties.filter((party) => party.active);
  const totalSeats = regions.reduce((sum, region) => sum + regionSeats(region.population, populationPerSeat), 0);
  const seats: Record<string, number> = {};
  for (const party of parties) seats[party.id] = 0;
  const weights = active.map((party) => regions.reduce((sum, region) => sum + (region.population * (region.popularity[party.id] ?? 0)) / 100, 0));
  if (active.length === 0 || weights.every((weight) => weight <= 0) || totalSeats === 0) return { totalSeats, seats };
  const counts = largestRemainder(weights, totalSeats);
  active.forEach((party, index) => {
    seats[party.id] = counts[index] ?? 0;
  });
  return { totalSeats, seats };
}
