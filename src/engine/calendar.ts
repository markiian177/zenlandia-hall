import { largestRemainder } from './apportion.ts';
import { simulateElectorate } from './electorate.ts';
import { emptyGodMode } from './overrides.ts';
import type { GodMode } from './overrides.ts';
import { createRng } from './rng.ts';
import type { Party, Region } from './types.ts';

/** Календар кампанії, опитування та генератор подій кампанії (чистий TS, без DOM/Svelte/БД). */

export const DEFAULT_WORLD_DATE = '2026-01-01';

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseWorldDate(raw: string | null | undefined): Date {
  const match = raw ? ISO_DATE.exec(raw.trim()) : null;
  if (!match) return new Date(Date.UTC(2026, 0, 1));
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (Number.isNaN(dt.getTime()) || dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    return new Date(Date.UTC(2026, 0, 1));
  }
  return dt;
}

export function toIsoDate(date: Date): string {
  const y = String(date.getUTCFullYear()).padStart(4, '0');
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isValidIsoDate(raw: string): boolean {
  const match = ISO_DATE.exec(raw.trim());
  if (!match) return false;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return !Number.isNaN(dt.getTime()) && dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function addDays(isoDate: string, days: number): string {
  const dt = parseWorldDate(isoDate);
  dt.setUTCDate(dt.getUTCDate() + Math.trunc(days));
  return toIsoDate(dt);
}

export function daysBetween(fromIso: string, toIso: string): number {
  const a = parseWorldDate(fromIso).getTime();
  const b = parseWorldDate(toIso).getTime();
  return Math.round((b - a) / 86_400_000);
}

export function formatWorldDate(isoDate: string | null | undefined, locale: 'uk' | 'en' = 'uk'): string {
  const dt = parseWorldDate(isoDate);
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'uk-UA', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
}

// ---------------------------------------------------------------------------------------------
// Події календаря
// ---------------------------------------------------------------------------------------------

export type MilestoneKind = 'election' | 'poll' | 'debate' | 'event' | 'custom';

export interface CampaignMilestone {
  id: string;
  date: string;
  kind: MilestoneKind;
  title: string;
  note: string;
  done: boolean;
}

// ---------------------------------------------------------------------------------------------
// Опитування громадської думки
// ---------------------------------------------------------------------------------------------

export interface PollInput {
  id: string;
  date: string;
  seed: number;
  regions: readonly Region[];
  parties: readonly Party[];
  marginOfError?: number;
  sampleSize?: number;
  godMode?: GodMode;
  note?: string;
}

export interface PollResult {
  id: string;
  date: string;
  seed: number;
  marginOfError: number;
  sampleSize: number;
  /** Частки підтримки активних партій у відсотках (сума = 100). */
  shares: Record<string, number>;
  /** Регіональні оцінки (необов'язково, для аналізу). */
  note: string;
}

/** Проводить детерміноване соціологічне опитування поверх тієї самої моделі електорату. */
export function runOpinionPoll(input: PollInput): PollResult {
  const active = input.parties.filter((party) => party.active);
  if (active.length === 0) {
    return {
      id: input.id,
      date: input.date,
      seed: input.seed,
      marginOfError: input.marginOfError ?? 2.5,
      sampleSize: input.sampleSize ?? 2000,
      shares: {},
      note: input.note ?? '',
    };
  }
  const partyIds = active.map((p) => p.id);
  const moe = Math.max(0.5, Math.min(10, input.marginOfError ?? 2.5));
  const sampleSize = Math.max(100, Math.round(input.sampleSize ?? 2000));
  const rng = createRng(input.seed).fork('poll');
  const godMode = input.godMode ?? emptyGodMode();

  const outcome = simulateElectorate({
    regions: input.regions,
    partyIds,
    godMode,
    rng: rng.fork('electorate'),
  });

  // Агрегуємо голоси по країні й додаємо похибку вибірки ±moe.
  const totals: Record<string, number> = {};
  let validSum = 0;
  for (const region of outcome.regions) {
    validSum += region.validVotes;
    for (const id of partyIds) totals[id] = (totals[id] ?? 0) + (region.votes[id] ?? 0);
  }

  const noiseRng = rng.fork('moe');
  const rawWeights = partyIds.map((id) => {
    const base = validSum > 0 ? ((totals[id] ?? 0) / validSum) * 100 : 100 / partyIds.length;
    const jitter = (noiseRng.next() * 2 - 1) * moe;
    return Math.max(0, base + jitter);
  });

  const weightSum = rawWeights.reduce((acc, v) => acc + v, 0);
  const hundredths = weightSum > 0 ? largestRemainder(rawWeights, 10_000) : largestRemainder(partyIds.map(() => 1), 10_000);
  const shares: Record<string, number> = {};
  partyIds.forEach((id, idx) => {
    shares[id] = (hundredths[idx] ?? 0) / 100;
  });

  return {
    id: input.id,
    date: input.date,
    seed: input.seed,
    marginOfError: moe,
    sampleSize,
    shares,
    note: input.note ?? '',
  };
}

// ---------------------------------------------------------------------------------------------
// Випадкові події кампанії
// ---------------------------------------------------------------------------------------------

export interface CampaignEventTemplate {
  id: string;
  titleUk: string;
  titleEn: string;
  bodyUk: string;
  bodyEn: string;
  minDelta: number;
  maxDelta: number;
  scope: 'region' | 'national';
}

export const CAMPAIGN_EVENT_TEMPLATES: readonly CampaignEventTemplate[] = [
  {
    id: 'tv_debate',
    titleUk: 'Вдалий виступ на теледебатах',
    titleEn: 'Strong TV Debate Performance',
    bodyUk: 'Лідер партії переконливо відповів на гострі запитання та здобув симпатії невизначених виборців.',
    bodyEn: 'The party leader answered tough questions convincingly and won over undecided voters.',
    minDelta: 2,
    maxDelta: 5,
    scope: 'national',
  },
  {
    id: 'scandal_leak',
    titleUk: 'Журналістське розслідування',
    titleEn: 'Investigative Report Leak',
    bodyUk: 'У пресі оприлюднили матеріали про сумнівні тендери, що вдарило по довірі до партії.',
    bodyEn: 'Press published documents about questionable procurement contracts, hurting trust in the party.',
    minDelta: -6,
    maxDelta: -2,
    scope: 'national',
  },
  {
    id: 'regional_rally',
    titleUk: 'Масовий мітинг у регіоні',
    titleEn: 'Major Regional Rally',
    bodyUk: 'Зустріч із виборцями зібрала повну площу та мобілізувала місцевих прихильників.',
    bodyEn: 'A packed square energized local supporters ahead of voting day.',
    minDelta: 3,
    maxDelta: 8,
    scope: 'region',
  },
  {
    id: 'local_strike',
    titleUk: 'Локальний страйк і невдоволення',
    titleEn: 'Local Strike and Backlash',
    bodyUk: 'Мешканці регіону висловили обурення нерозв’язаними інфраструктурними проблемами.',
    bodyEn: 'Residents voiced frustration over unresolved local infrastructure issues.',
    minDelta: -8,
    maxDelta: -3,
    scope: 'region',
  },
  {
    id: 'grassroots_wave',
    titleUk: 'Волонтерська кампанія «від дверей до дверей»',
    titleEn: 'Grassroots Door-to-Door Drive',
    bodyUk: 'Сотні волонтерів обійшли громади, підвищивши впізнаваність програми партії.',
    bodyEn: 'Hundreds of volunteers canvassed communities, raising awareness of the platform.',
    minDelta: 2,
    maxDelta: 4,
    scope: 'region',
  },
  {
    id: 'endorsement',
    titleUk: 'Публічна підтримка лідерів думок',
    titleEn: 'Public Endorsement',
    bodyUk: 'Популярні громадські діячі закликали підтримати партію на найближчих виборах.',
    bodyEn: 'Prominent civic figures endorsed the party ahead of the upcoming election.',
    minDelta: 2,
    maxDelta: 5,
    scope: 'national',
  },
  {
    id: 'gaffe',
    titleUk: 'Невдала заява в прямому ефірі',
    titleEn: 'Live Broadcast Gaffe',
    bodyUk: 'Необережна репліка спричинила хвилю критики в соціальних мережах.',
    bodyEn: 'A careless remark sparked a wave of criticism across social media.',
    minDelta: -5,
    maxDelta: -2,
    scope: 'national',
  },
  {
    id: 'economic_promise',
    titleUk: 'Презентація економічної програми',
    titleEn: 'Economic Plan Presentation',
    bodyUk: 'Експерти позитивно оцінили план підтримки малого бізнесу й зайнятості.',
    bodyEn: 'Analysts praised the new plan supporting small businesses and jobs.',
    minDelta: 2,
    maxDelta: 4,
    scope: 'national',
  },
];

export interface CampaignEventDraw {
  templateId: string;
  titleUk: string;
  titleEn: string;
  bodyUk: string;
  bodyEn: string;
  scope: 'region' | 'national';
  partyId: string;
  regionId: string | null;
  deltaPp: number;
  seed: number;
}

export function drawCampaignEvent(
  seed: number,
  partyIds: readonly string[],
  regionIds: readonly string[],
): CampaignEventDraw {
  if (partyIds.length === 0) throw new RangeError('Немає активних партій для події кампанії');
  const rng = createRng(seed).fork('campaign-event');
  const tpl = CAMPAIGN_EVENT_TEMPLATES[rng.int(0, CAMPAIGN_EVENT_TEMPLATES.length - 1)] as CampaignEventTemplate;
  const partyId = partyIds[rng.int(0, partyIds.length - 1)] as string;
  const regionId = tpl.scope === 'region' && regionIds.length > 0 ? (regionIds[rng.int(0, regionIds.length - 1)] as string) : null;
  const deltaPp = rng.int(tpl.minDelta, tpl.maxDelta);
  return {
    templateId: tpl.id,
    titleUk: tpl.titleUk,
    titleEn: tpl.titleEn,
    bodyUk: tpl.bodyUk,
    bodyEn: tpl.bodyEn,
    scope: regionId ? 'region' : 'national',
    partyId,
    regionId,
    deltaPp,
    seed,
  };
}

/** Безпечно змінює популярність однієї партії в регіоні та нормалізує суму до рівно 100.00 %. */
export function applyShiftToPopularity(
  popularity: Readonly<Record<string, number>>,
  partyIds: readonly string[],
  targetPartyId: string,
  deltaPp: number,
): Record<string, number> {
  const weights = partyIds.map((id) => {
    const base = popularity[id] ?? 0;
    const adjusted = id === targetPartyId ? base + deltaPp : base;
    return Math.max(0.01, adjusted);
  });
  const total = weights.reduce((acc, v) => acc + v, 0);
  const hundredths = total > 0 ? largestRemainder(weights, 10_000) : largestRemainder(partyIds.map(() => 1), 10_000);
  const out: Record<string, number> = {};
  partyIds.forEach((id, idx) => {
    out[id] = (hundredths[idx] ?? 0) / 100;
  });
  return out;
}
