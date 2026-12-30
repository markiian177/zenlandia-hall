import { largestRemainder } from './apportion.ts';

/** Виборчі системи розподілу місць усередині одного округу. */
export type SystemId = 'dhondt' | 'sainte_lague' | 'hare' | 'winner_takes_all';

export const SYSTEM_LABEL: Record<SystemId, string> = {
  dhondt: 'Пропорційна, метод Д’Ондта',
  sainte_lague: 'Пропорційна, метод Сент-Лагює',
  hare: 'Пропорційна, метод найбільших залишків (Хейра)',
  winner_takes_all: 'Переможець отримує все',
};

export interface Tally {
  id: string;
  votes: number;
}

function highestAverage(tallies: readonly Tally[], seats: number, divisor: (won: number) => number): Record<string, number> {
  const won: Record<string, number> = {};
  for (const tally of tallies) won[tally.id] = 0;
  for (let seat = 0; seat < seats; seat++) {
    let best: Tally | null = null;
    let bestQuotient = -1;
    for (const tally of tallies) {
      const quotient = tally.votes / divisor(won[tally.id] ?? 0);
      // Строге «більше»: за рівності перемагає той, хто раніше в списку (як у оригіналі).
      if (quotient > bestQuotient) {
        bestQuotient = quotient;
        best = tally;
      }
    }
    if (best) won[best.id] = (won[best.id] ?? 0) + 1;
  }
  return won;
}

/**
 * Розподіляє `seats` місць між списками. Порядок `tallies` важливий для розв'язання рівності.
 * Якщо голосів немає взагалі, місця нікому не дістаються.
 */
export function allocateSeats(system: SystemId, tallies: readonly Tally[], seats: number): Record<string, number> {
  if (!Number.isInteger(seats) || seats < 0) {
    throw new RangeError('Кількість місць має бути невід’ємним цілим числом');
  }
  const empty: Record<string, number> = {};
  for (const tally of tallies) empty[tally.id] = 0;
  const totalVotes = tallies.reduce((sum, tally) => sum + Math.max(0, tally.votes), 0);
  if (seats === 0 || totalVotes <= 0) return empty;
  const cleaned = tallies.map((tally) => ({ id: tally.id, votes: Math.max(0, tally.votes) }));

  switch (system) {
    case 'dhondt':
      return highestAverage(cleaned, seats, (won) => won + 1);
    case 'sainte_lague':
      return highestAverage(cleaned, seats, (won) => 2 * won + 1);
    case 'hare': {
      const shares = largestRemainder(
        cleaned.map((tally) => tally.votes),
        seats,
      );
      const result: Record<string, number> = {};
      cleaned.forEach((tally, index) => {
        result[tally.id] = shares[index] ?? 0;
      });
      return result;
    }
    case 'winner_takes_all': {
      let best: Tally | null = null;
      for (const tally of cleaned) {
        if (!best || tally.votes > best.votes) best = tally;
      }
      if (best) empty[best.id] = seats;
      return empty;
    }
  }
}

export interface ThresholdOutcome {
  /** Списки, що подолали поріг (або всі з голосами, якщо поріг довелося зняти). */
  passed: string[];
  /** Істина, якщо жоден список не подолав поріг і його знято для цього округу. */
  lifted: boolean;
}

/**
 * Відсікає списки з часткою голосів нижче порога (у відсотках від усіх голосів округу).
 * Якщо поріг не подолав ніхто, його знімають, щоб округ не залишився без представників.
 */
export function applyThreshold(tallies: readonly Tally[], thresholdPercent: number): ThresholdOutcome {
  const total = tallies.reduce((sum, tally) => sum + Math.max(0, tally.votes), 0);
  if (total <= 0) return { passed: [], lifted: false };
  const passed = tallies.filter((tally) => tally.votes * 100 >= thresholdPercent * total && tally.votes > 0).map((tally) => tally.id);
  if (passed.length > 0) return { passed, lifted: false };
  return { passed: tallies.filter((tally) => tally.votes > 0).map((tally) => tally.id), lifted: true };
}
