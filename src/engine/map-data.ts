import type { ParliamentResult } from './parliament.ts';
import type { PresidentialResult } from './presidential.ts';
import type { SenateResult } from './senate.ts';
import { rankParties } from './seats.ts';
import type { Region } from './types.ts';

/** Одна «клітинка» даних карти: що відомо про регіон у вибраному джерелі (базова популярність чи конкретні вибори). */
export interface RegionDatum {
  regionId: string;
  /** Партія (або кандидат) з найбільшою часткою; null, якщо даних немає. */
  leaderId: string | null;
  /** Відрив лідера від другого, у відсоткових пунктах. */
  margin: number;
  /** Явка 0–1; null для базової популярності. */
  turnout: number | null;
  /** Частки в регіоні, відсотки. */
  shares: Record<string, number>;
  /** Місця регіону (Палата: місця округу, Сенат: сенатори); null, якщо не застосовується. */
  seats: number | null;
  /** Сенат: місця поділили різні партії. */
  split: boolean;
}

function leadOf(shares: Readonly<Record<string, number>>): { leaderId: string | null; margin: number } {
  const ranked = rankParties(shares);
  const first = ranked[0];
  if (!first || first.popularity <= 0) return { leaderId: null, margin: 0 };
  return { leaderId: first.partyId, margin: first.popularity - (ranked[1]?.popularity ?? 0) };
}

function datum(regionId: string, shares: Record<string, number>, turnout: number | null, seats: number | null, split: boolean, forcedLeader?: string | null): RegionDatum {
  const lead = leadOf(shares);
  const leaderId = forcedLeader ?? lead.leaderId;
  return { regionId, leaderId, margin: lead.margin, turnout, shares, seats, split };
}

export function baseData(regions: readonly Region[]): RegionDatum[] {
  return regions.map((region) => datum(region.id, { ...region.popularity }, null, null, false));
}

export function parliamentData(result: ParliamentResult): RegionDatum[] {
  return result.regions.map((region) => datum(region.regionId, { ...region.shares }, region.turnout, region.totalSeats, false));
}

export function senateData(result: SenateResult): RegionDatum[] {
  return result.regions.map((region) => datum(region.regionId, { ...region.shares }, region.turnout, region.senators.length, region.split, region.senators[0] ?? null));
}

/** Президентські вибори: дані фінального туру (частки кандидатів серед тих, хто проголосував). */
export function presidentialData(result: PresidentialResult): RegionDatum[] {
  const last = result.rounds[result.rounds.length - 1];
  if (!last) return [];
  return Object.entries(last.regions).map(([regionId, regional]) => {
    const shares: Record<string, number> = {};
    for (const id of last.candidateIds) {
      shares[id] = regional.validVotes > 0 ? ((regional.votes[id] ?? 0) / regional.validVotes) * 100 : 0;
    }
    return datum(regionId, shares, regional.turnout, null, false);
  });
}

/** Зміна частки суб'єкта (партії чи кандидата) між двома виборами по регіонах, відсоткових пунктів. null, якщо порівняти не можна. */
export function swingFor(current: readonly RegionDatum[], previous: readonly RegionDatum[], subjectId: string): Map<string, number | null> {
  const before = new Map(previous.map((entry) => [entry.regionId, entry]));
  const out = new Map<string, number | null>();
  for (const entry of current) {
    const old = before.get(entry.regionId);
    if (!old || entry.shares[subjectId] === undefined || old.shares[subjectId] === undefined) {
      out.set(entry.regionId, null);
      continue;
    }
    out.set(entry.regionId, (entry.shares[subjectId] ?? 0) - (old.shares[subjectId] ?? 0));
  }
  return out;
}

export type LayerId = 'leader' | 'margin' | 'turnout' | 'swing';

export const LAYER_LABEL: Record<LayerId, string> = {
  leader: 'Лідер',
  margin: 'Відрив',
  turnout: 'Явка',
  swing: 'Зміна',
};

/** Межі шкал: відрив 0–40 п. п., явка 35–92 %, зміна ±10 п. п. */
export const MARGIN_SATURATION = 40;
export const TURNOUT_MIN = 0.35;
export const TURNOUT_MAX = 0.92;
export const SWING_SATURATION = 10;

export interface LayerCell {
  regionId: string;
  /** categorical: колір лідера; sequential: t від 0 до 1; diverging: t від −1 до 1. */
  kind: 'categorical' | 'sequential' | 'diverging';
  /** Нормоване значення; null означає «немає даних». */
  t: number | null;
  leaderId: string | null;
  /** Числова підказка для читача: «Відрив 12,3 п. п.», «Явка 64,1%», «Зміна +2,4 п. п.». */
  label: string;
}

const number1 = new Intl.NumberFormat('uk-UA', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const signed1 = (value: number): string => (value > 0 ? '+' : value < 0 ? '−' : '') + number1.format(Math.abs(value));
const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

export interface LayerOptions {
  /** Для шару «Зміна»: партія чи кандидат, чию частку порівнюємо. */
  subjectId?: string | null;
  /** Для шару «Зміна»: дані попередніх виборів того самого виду. */
  previous?: readonly RegionDatum[] | null;
}

export function layerCells(layer: LayerId, data: readonly RegionDatum[], options: LayerOptions = {}): LayerCell[] {
  switch (layer) {
    case 'leader':
      return data.map((entry) => ({
        regionId: entry.regionId,
        kind: 'categorical',
        t: entry.leaderId ? clamp(entry.margin / MARGIN_SATURATION, 0, 1) : null,
        leaderId: entry.leaderId,
        label: entry.leaderId ? `Відрив ${number1.format(entry.margin)} п. п.` : 'Немає даних',
      }));
    case 'margin':
      return data.map((entry) => ({
        regionId: entry.regionId,
        kind: 'sequential',
        t: entry.leaderId ? clamp(entry.margin / MARGIN_SATURATION, 0, 1) : null,
        leaderId: entry.leaderId,
        label: entry.leaderId ? `Відрив ${number1.format(entry.margin)} п. п.` : 'Немає даних',
      }));
    case 'turnout':
      return data.map((entry) => ({
        regionId: entry.regionId,
        kind: 'sequential',
        t: entry.turnout === null ? null : clamp((entry.turnout - TURNOUT_MIN) / (TURNOUT_MAX - TURNOUT_MIN), 0, 1),
        leaderId: entry.leaderId,
        label: entry.turnout === null ? 'Явки немає для базової популярності' : `Явка ${number1.format(entry.turnout * 100)}%`,
      }));
    case 'swing': {
      const swings = options.subjectId && options.previous ? swingFor(data, options.previous, options.subjectId) : null;
      return data.map((entry) => {
        const change = swings?.get(entry.regionId) ?? null;
        return {
          regionId: entry.regionId,
          kind: 'diverging',
          t: change === null ? null : clamp(change / SWING_SATURATION, -1, 1),
          leaderId: entry.leaderId,
          label: change === null ? 'Немає з чим порівняти' : `Зміна ${signed1(change)} п. п.`,
        };
      });
    }
  }
}
