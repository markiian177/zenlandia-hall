import type { Rng } from './rng.ts';

/**
 * «Режим Бога»: ручний оверрайд поверх будь-якої моделі електорату. Гравець завжди може підкрутити
 * вплив, рейтинг, явку, зняти партію чи кандидата з виборів або додати колоритний бафф чи дебафф.
 * Усі типи тут прості JSON-дані, тож знімок оверрайду зберігається разом із виборами для відтворення.
 */

export type ModifierKind = 'buff' | 'debuff' | 'random' | 'withdrawal';

export type ModifierId =
  | 'TURBO_MODE'
  | 'OLIGARCH_MONEY'
  | 'DEBATE_WIN'
  | 'POPULISM'
  | 'BUCKWHEAT'
  | 'ENDORSEMENT'
  | 'GRASSROOTS'
  | 'SCANDAL'
  | 'COMPROMAT'
  | 'PROTESTS'
  | 'ADMIN_PRESSURE'
  | 'GAFFE'
  | 'SPLIT'
  | 'BLACKOUT'
  | 'DARK_HORSE'
  | 'WITHDRAWAL';

export interface ModifierDef {
  id: ModifierId;
  name: string;
  description: string;
  kind: ModifierKind;
  /** Зсув у відсоткових пунктах. Для «Темної конячки» та зняття не використовується. */
  value: number;
  /** Чи це модифікатор з оригінального «Режиму Бога» (решту додано в тому ж дусі). */
  original: boolean;
}

export const MODIFIERS: readonly ModifierDef[] = [
  { id: 'TURBO_MODE', name: 'Турбо-режим', description: 'Масштабна агресивна кампанія (+20%)', kind: 'buff', value: 20, original: true },
  { id: 'OLIGARCH_MONEY', name: 'Гроші олігархів', description: 'Дорога реклама всюди (+12%)', kind: 'buff', value: 12, original: true },
  { id: 'DEBATE_WIN', name: 'Перемога на дебатах', description: 'Вдалий виступ (+8%)', kind: 'buff', value: 8, original: true },
  { id: 'POPULISM', name: 'Популізм', description: 'Обіцянки всього і всім (+5%)', kind: 'buff', value: 5, original: true },
  { id: 'BUCKWHEAT', name: 'Роздача гречки', description: 'Підкуп виборців (+3%)', kind: 'buff', value: 3, original: true },
  { id: 'ENDORSEMENT', name: 'Підтримка знаменитості', description: 'Зірка кличе голосувати за вас (+6%)', kind: 'buff', value: 6, original: false },
  { id: 'GRASSROOTS', name: 'Мобілізація волонтерів', description: 'Агітація від дверей до дверей (+4%)', kind: 'buff', value: 4, original: false },
  { id: 'SCANDAL', name: 'Корупційний скандал', description: 'Серйозний удар по репутації (-15%)', kind: 'debuff', value: -15, original: true },
  { id: 'COMPROMAT', name: 'Злив компромату', description: 'Компрометуюча інформація (-10%)', kind: 'debuff', value: -10, original: true },
  { id: 'PROTESTS', name: 'Протести', description: 'Народне невдоволення (-12%)', kind: 'debuff', value: -12, original: true },
  { id: 'ADMIN_PRESSURE', name: 'Адмінресурс', description: 'Влада заважає кампанії (-8%)', kind: 'debuff', value: -8, original: true },
  { id: 'GAFFE', name: 'Ляп в ефірі', description: 'Невдале висловлювання (-5%)', kind: 'debuff', value: -5, original: true },
  { id: 'SPLIT', name: 'Розкол у штабі', description: 'Команда публічно сваряться (-9%)', kind: 'debuff', value: -9, original: false },
  { id: 'BLACKOUT', name: 'Медіа-блекаут', description: 'Кампанію не показують на телебаченні (-6%)', kind: 'debuff', value: -6, original: false },
  { id: 'DARK_HORSE', name: 'Темна конячка', description: 'Випадковий ефект (-5% ... +25%)', kind: 'random', value: 0, original: true },
  { id: 'WITHDRAWAL', name: 'Зняття з виборів', description: 'Учасник вибуває з виборів (0%)', kind: 'withdrawal', value: 0, original: true },
];

export const MODIFIER_BY_ID: ReadonlyMap<ModifierId, ModifierDef> = new Map(MODIFIERS.map((modifier) => [modifier.id, modifier]));

/** Межі, у яких рушій утримує ручні зсуви. Достатньо широкі, щоб гравець лишався режисером. */
export const INFLUENCE_LIMIT = 100;
export const MODIFIER_LIMIT = 300;
export const NOISE_LIMIT = 3;
export const DEFAULT_RATING = 50;

export interface AppliedModifier {
  id: ModifierId;
  /** Фактично застосований зсув: для «Темної конячки» це випадкове значення. */
  applied: number;
}

/** Ручні налаштування однієї партії чи одного кандидата. */
export interface SubjectAdjust {
  /** Явний статус замість «магічного» −999 в оригіналі. */
  status: 'running' | 'withdrawn';
  /** Короткостроковий вплив повзунком, у відсоткових пунктах. */
  influence: number;
  /** Сума застосованих модифікаторів, у відсоткових пунктах. */
  modifier: number;
  log: AppliedModifier[];
}

export interface CandidateAdjust extends SubjectAdjust {
  /** Базовий рейтинг кандидата, 0–100 (за замовчуванням 50, як в оригіналі). */
  rating: number;
}

export interface GodMode {
  parties: Record<string, SubjectAdjust>;
  candidates: Record<string, CandidateAdjust>;
  turnout: {
    /** Фіксована явка по країні, 0–1, або null для моделі за замовчуванням. */
    national: number | null;
    byRegion: Record<string, number>;
  };
  /** Множник випадковості: 0 — повністю детерміновано, 1 — звичайно, до 3 — хаос. */
  noise: number;
  /** Ручний зсув популярності партії в конкретному регіоні, у відсоткових пунктах. */
  regionShift: Record<string, Record<string, number>>;
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
const finiteOr = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

export function neutralAdjust(): SubjectAdjust {
  return { status: 'running', influence: 0, modifier: 0, log: [] };
}

export function neutralCandidate(): CandidateAdjust {
  return { ...neutralAdjust(), rating: DEFAULT_RATING };
}

export function emptyGodMode(): GodMode {
  return { parties: {}, candidates: {}, turnout: { national: null, byRegion: {} }, noise: 1, regionShift: {} };
}

export function partyAdjust(godMode: GodMode, partyId: string): SubjectAdjust {
  return godMode.parties[partyId] ?? neutralAdjust();
}

export function candidateAdjust(godMode: GodMode, personId: string): CandidateAdjust {
  return godMode.candidates[personId] ?? neutralCandidate();
}

export function withPartyAdjust(godMode: GodMode, partyId: string, adjust: SubjectAdjust): GodMode {
  return { ...godMode, parties: { ...godMode.parties, [partyId]: adjust } };
}

export function withCandidateAdjust(godMode: GodMode, personId: string, adjust: CandidateAdjust): GodMode {
  return { ...godMode, candidates: { ...godMode.candidates, [personId]: adjust } };
}

/** Додає модифікатор. «Темна конячка» кидає кубик за допомогою переданого генератора. */
export function applyModifier<T extends SubjectAdjust>(adjust: T, id: ModifierId, rng: Rng): T {
  const definition = MODIFIER_BY_ID.get(id);
  if (!definition) throw new RangeError(`Невідомий модифікатор: ${id}`);
  if (definition.kind === 'withdrawal') {
    return { ...adjust, status: 'withdrawn', log: [...adjust.log, { id, applied: 0 }] };
  }
  const applied = definition.kind === 'random' ? rng.int(-5, 25) : definition.value;
  return {
    ...adjust,
    modifier: clamp(adjust.modifier + applied, -MODIFIER_LIMIT, MODIFIER_LIMIT),
    log: [...adjust.log, { id, applied }],
  };
}

export function setInfluence<T extends SubjectAdjust>(adjust: T, value: number): T {
  return { ...adjust, influence: clamp(finiteOr(value, 0), -INFLUENCE_LIMIT, INFLUENCE_LIMIT) };
}

export function setRating(adjust: CandidateAdjust, value: number): CandidateAdjust {
  return { ...adjust, rating: clamp(finiteOr(value, DEFAULT_RATING), 0, 100) };
}

export function withdraw<T extends SubjectAdjust>(adjust: T): T {
  return { ...adjust, status: 'withdrawn' };
}

export function reinstate<T extends SubjectAdjust>(adjust: T): T {
  return { ...adjust, status: 'running' };
}

/** Скидає ефекти (вплив, модифікатори, журнал), лишаючи рейтинг і статус участі. */
export function resetEffects<T extends SubjectAdjust>(adjust: T): T {
  return { ...adjust, influence: 0, modifier: 0, log: [] };
}

export function setNationalTurnout(godMode: GodMode, value: number | null): GodMode {
  return { ...godMode, turnout: { ...godMode.turnout, national: value === null ? null : clamp(finiteOr(value, 0.65), 0, 1) } };
}

export function setRegionTurnout(godMode: GodMode, regionId: string, value: number | null): GodMode {
  const byRegion = { ...godMode.turnout.byRegion };
  if (value === null) delete byRegion[regionId];
  else byRegion[regionId] = clamp(finiteOr(value, 0.65), 0, 1);
  return { ...godMode, turnout: { ...godMode.turnout, byRegion } };
}

export function setNoise(godMode: GodMode, value: number): GodMode {
  return { ...godMode, noise: clamp(finiteOr(value, 1), 0, NOISE_LIMIT) };
}

export function setRegionShift(godMode: GodMode, regionId: string, partyId: string, value: number): GodMode {
  const forRegion = { ...(godMode.regionShift[regionId] ?? {}) };
  if (value === 0) delete forRegion[partyId];
  else forRegion[partyId] = clamp(finiteOr(value, 0), -INFLUENCE_LIMIT, INFLUENCE_LIMIT);
  const regionShift = { ...godMode.regionShift };
  if (Object.keys(forRegion).length === 0) delete regionShift[regionId];
  else regionShift[regionId] = forRegion;
  return { ...godMode, regionShift };
}

// ---------------------------------------------------------------------------------------------
// Відновлення із збереженого JSON: ніколи не довіряємо формі даних і обмежуємо значення.
// ---------------------------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseAdjust(value: unknown): SubjectAdjust {
  if (!isRecord(value)) return neutralAdjust();
  const log: AppliedModifier[] = [];
  if (Array.isArray(value.log)) {
    for (const entry of value.log) {
      if (isRecord(entry) && typeof entry.id === 'string' && MODIFIER_BY_ID.has(entry.id as ModifierId)) {
        log.push({ id: entry.id as ModifierId, applied: finiteOr(entry.applied, 0) });
      }
    }
  }
  return {
    status: value.status === 'withdrawn' ? 'withdrawn' : 'running',
    influence: clamp(finiteOr(value.influence, 0), -INFLUENCE_LIMIT, INFLUENCE_LIMIT),
    modifier: clamp(finiteOr(value.modifier, 0), -MODIFIER_LIMIT, MODIFIER_LIMIT),
    log,
  };
}

/** Надійно відновлює оверрайд із довільного JSON (наприклад, зі стовпця overrides_json). */
export function parseGodMode(raw: unknown): GodMode {
  const result = emptyGodMode();
  if (!isRecord(raw)) return result;

  if (isRecord(raw.parties)) {
    for (const [id, value] of Object.entries(raw.parties)) result.parties[id] = parseAdjust(value);
  }
  if (isRecord(raw.candidates)) {
    for (const [id, value] of Object.entries(raw.candidates)) {
      const base = parseAdjust(value);
      const rating = isRecord(value) ? clamp(finiteOr(value.rating, DEFAULT_RATING), 0, 100) : DEFAULT_RATING;
      result.candidates[id] = { ...base, rating };
    }
  }
  if (isRecord(raw.turnout)) {
    const national = raw.turnout.national;
    result.turnout.national = typeof national === 'number' && Number.isFinite(national) ? clamp(national, 0, 1) : null;
    if (isRecord(raw.turnout.byRegion)) {
      for (const [id, value] of Object.entries(raw.turnout.byRegion)) {
        if (typeof value === 'number' && Number.isFinite(value)) result.turnout.byRegion[id] = clamp(value, 0, 1);
      }
    }
  }
  result.noise = clamp(finiteOr(raw.noise, 1), 0, NOISE_LIMIT);
  if (isRecord(raw.regionShift)) {
    for (const [regionId, shifts] of Object.entries(raw.regionShift)) {
      if (!isRecord(shifts)) continue;
      const bucket: Record<string, number> = {};
      for (const [partyId, value] of Object.entries(shifts)) {
        if (typeof value === 'number' && Number.isFinite(value) && value !== 0) {
          bucket[partyId] = clamp(value, -INFLUENCE_LIMIT, INFLUENCE_LIMIT);
        }
      }
      if (Object.keys(bucket).length > 0) result.regionShift[regionId] = bucket;
    }
  }
  return result;
}
