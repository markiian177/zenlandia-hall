import type { Region, RegimeMood, SecurityState, Regime } from './types.ts';

/** Місця регіону: населення / населення на місце, округлення до найближчого, мінімум одне. */
export function regionSeats(population: number, populationPerSeat: number): number {
  if (!(populationPerSeat > 0)) {
    throw new RangeError('populationPerSeat має бути додатним числом');
  }
  return Math.max(1, Math.round(population / populationPerSeat));
}

/** Загальна кількість місць у палаті за списком регіонів. */
export function chamberSeats(regions: readonly Pick<Region, 'population'>[], populationPerSeat: number): number {
  let total = 0;
  for (const region of regions) total += regionSeats(region.population, populationPerSeat);
  return total;
}

/** Проста більшість: більше половини місць. */
export function simpleMajority(totalSeats: number): number {
  return Math.floor(totalSeats / 2) + 1;
}

/** Кваліфікована більшість: не менше двох третин (цілочисельне округлення вгору). */
export function qualifiedMajority(totalSeats: number): number {
  return Math.floor((2 * totalSeats + 2) / 3);
}

/** Місця Сенату: фіксована кількість місць на кожен регіон. */
export function senateSeats(regionCount: number, seatsPerRegion = 2): number {
  return regionCount * seatsPerRegion;
}

export interface RankedParty {
  partyId: string;
  popularity: number;
}

/** Партії регіону від найпопулярнішої; за рівності — за порядком id, щоб результат був стабільним. */
export function rankParties(popularity: Readonly<Record<string, number>>): RankedParty[] {
  return Object.entries(popularity)
    .map(([partyId, value]) => ({ partyId, popularity: value }))
    .sort((a, b) => b.popularity - a.popularity || (a.partyId < b.partyId ? -1 : a.partyId > b.partyId ? 1 : 0));
}

export interface RegionLead {
  partyId: string | null;
  /** Відрив лідера від другої партії, у відсоткових пунктах. */
  margin: number;
}

export function regionLead(popularity: Readonly<Record<string, number>>): RegionLead {
  const ranked = rankParties(popularity);
  const first = ranked[0];
  if (!first || first.popularity <= 0) return { partyId: null, margin: 0 };
  const second = ranked[1];
  return { partyId: first.partyId, margin: first.popularity - (second ? second.popularity : 0) };
}

/** Режим оформлення інтерфейсу за станом держави. */
export function regimeMood(regime: Regime, security: SecurityState): RegimeMood {
  if (regime === 'authoritarian') return 'authoritarian';
  return security === 'peace' ? 'democracy' : security;
}
