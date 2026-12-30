import { BILL_COORDINATES, SPECIAL } from './bills.ts';
import { reportingOrder } from './parliament.ts';
import { createRng } from './rng.ts';
import { qualifiedMajority, simpleMajority } from './seats.ts';
import type { Region, RelationKind } from './types.ts';

/**
 * Рушій голосувань: підтримка закону партією з поясненням, голосування Палати й Сенату, референдум, процедура
 * (вето, подолання вето, імпічмент, вотум недовіри) як скінченний автомат. «Режим Бога» вбудований у вхідні дані:
 * кожній фракції можна примусово задати «за», «проти» або власний відсоток підтримки.
 */

export type VoteMode = 'percent' | 'for' | 'against';
export type Stance = 'coalition' | 'opposition' | null;
export type Initiator = 'coalition' | 'opposition';

export interface VoterParty {
  id: string;
  economic: number;
  social: number;
  seats: number;
  status: Stance;
  loyalty: number | null;
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/** Діагональ сітки координат: найбільша ідеологічна відстань між партією й законопроєктом. */
const MAX_DISTANCE = 28.28;

// ---------------------------------------------------------------------------------------------
// Підтримка закону партією
// ---------------------------------------------------------------------------------------------

export interface SupportContext {
  category: string | null;
  initiator: Initiator | null;
  relation: (from: string, to: string) => RelationKind;
  /** Партія глави держави (для імпічменту). */
  presidentPartyId: string | null;
  /** Правляча партія диктатора (для відновлення демократії). */
  rulingPartyId: string | null;
  /** Надзвичайний чи воєнний стан і президент від правлячої коаліції: коаліція голосує єдиним блоком. */
  crisisUnity: boolean;
}

export interface SupportStep {
  label: string;
  value: number;
  kind: 'base' | 'delta' | 'override';
}

export interface SupportExplanation {
  /** Підсумкова підтримка 0–100. */
  support: number;
  steps: SupportStep[];
  /** Істина, якщо партію зв'язано кризовою єдністю. */
  crisis: boolean;
}

export function crisisApplies(category: string | null): boolean {
  return category !== SPECIAL.noConfidence && category !== SPECIAL.impeachment;
}

export function partySupport(party: VoterParty, context: SupportContext): SupportExplanation {
  const steps: SupportStep[] = [];
  const category = context.category;
  let support = 50;

  if (category === SPECIAL.restoreDemocracy) {
    support = party.id === context.rulingPartyId ? 0 : 100;
    steps.push({ label: party.id === context.rulingPartyId ? 'Правляча партія проти відновлення демократії' : 'Опозиція за відновлення демократії', value: support, kind: 'base' });
  } else if (category === SPECIAL.noConfidence) {
    support = party.status === 'opposition' ? 100 : 100 - (party.loyalty ?? 50);
    steps.push({ label: party.status === 'opposition' ? 'Опозиція голосує за недовіру' : 'Недовіра зворотна до лояльності коаліції', value: support, kind: 'base' });
  } else if (category === SPECIAL.impeachment) {
    const link = context.presidentPartyId ? context.relation(party.id, context.presidentPartyId) : 'neutral';
    support = link === 'ally' ? 10 : link === 'competitor' ? 90 : 50;
    steps.push({ label: link === 'ally' ? 'Союзник президента' : link === 'competitor' ? 'Конкурент президента' : 'Нейтральна до президента', value: support, kind: 'base' });
    if (context.initiator === 'opposition') {
      support += 20;
      steps.push({ label: 'Імпічмент ініціює опозиція', value: 20, kind: 'delta' });
    }
  } else if (category && BILL_COORDINATES[category]) {
    const coordinates = BILL_COORDINATES[category] as { economic: number; social: number };
    const distance = Math.hypot(party.economic - coordinates.economic, party.social - coordinates.social);
    support = 95 - (distance / MAX_DISTANCE) * 100;
    steps.push({ label: 'Ідеологічна близькість до законопроєкту', value: support, kind: 'base' });
  } else {
    steps.push({ label: 'Законопроєкт без ідеологічного профілю', value: 50, kind: 'base' });
  }

  if (context.initiator && category !== SPECIAL.noConfidence && category !== SPECIAL.impeachment) {
    const delta =
      context.initiator === 'coalition' ? (party.status === 'coalition' ? 15 : -10) : party.status === 'opposition' ? 20 : -15;
    support += delta;
    steps.push({ label: context.initiator === 'coalition' ? 'Ініціатор: коаліція' : 'Ініціатор: опозиція', value: delta, kind: 'delta' });
  }

  const crisis = context.crisisUnity && party.status === 'coalition' && crisisApplies(category);
  if (crisis) {
    steps.push({ label: 'Кризова єдність: коаліція голосує єдиним блоком', value: 100, kind: 'override' });
    support = 100;
  }
  return { support: clamp(Math.round(support * 100) / 100, 0, 100), steps, crisis };
}

/** Підтримка, з якою партія реально голосує: примусовий режим перекриває відсоток. */
export function effectiveSupport(mode: VoteMode, support: number): number {
  return mode === 'for' ? 100 : mode === 'against' ? 0 : support;
}

// ---------------------------------------------------------------------------------------------
// Палата
// ---------------------------------------------------------------------------------------------

export interface Ballot {
  partyId: string;
  vote: 'for' | 'against';
}

export interface FactionVote {
  partyId: string;
  seats: number;
  for: number;
  against: number;
  mode: VoteMode;
}

export interface ChamberVoteResult {
  factions: FactionVote[];
  for: number;
  against: number;
  total: number;
  needed: number;
  passed: boolean;
  /** Окремі голоси в порядку голосування (для анімації). */
  ballots: Ballot[];
}

export interface HouseVoteInput {
  seed: number;
  /** Мітка потоку випадковості: різні етапи процедури не повторюють одне й те саме. */
  label: string;
  parties: readonly VoterParty[];
  modes: Readonly<Record<string, VoteMode>>;
  /** Підтримка партій у відсотках (з поясненням або з ручним значенням). */
  support: Readonly<Record<string, number>>;
  crisisUnity: boolean;
  needed: number;
}

export interface HouseVoteResult extends ChamberVoteResult {
  /** Нова лояльність партій коаліції після голосування (лише змінені). */
  loyalty: Record<string, number>;
}

/** Зміна лояльності партії коаліції: розбіжність з очікуваною підтримкою зменшує її, збіг додає. */
export function loyaltyChange(expectedSupport: number, actualSupport: number, mode: VoteMode): number {
  const difference = Math.abs(expectedSupport - actualSupport);
  let change = -Math.floor(difference / 10);
  if (difference < 20) change += 2;
  if (mode !== 'percent') change -= 5;
  return change;
}

export function runHouseVote(input: HouseVoteInput, updateLoyalty: boolean): HouseVoteResult {
  const rng = createRng(input.seed).fork(input.label);
  const factions: FactionVote[] = [];
  const loyalty: Record<string, number> = {};
  for (const party of input.parties) {
    if (party.seats <= 0) continue;
    const mode = input.modes[party.id] ?? 'percent';
    const expected = input.support[party.id] ?? 50;
    let votesFor: number;
    if (mode === 'for') votesFor = party.seats;
    else if (mode === 'against') votesFor = 0;
    else if (input.crisisUnity && party.status === 'coalition') votesFor = party.seats;
    else {
      const noisy = clamp(expected + (rng.fork(`faction:${party.id}`).next() - 0.5) * 20, 0, 100);
      votesFor = Math.round((party.seats * noisy) / 100);
    }
    factions.push({ partyId: party.id, seats: party.seats, for: votesFor, against: party.seats - votesFor, mode });
    if (updateLoyalty && party.status === 'coalition') {
      const actual = (votesFor / party.seats) * 100;
      loyalty[party.id] = clamp((party.loyalty ?? 100) + loyaltyChange(expected, actual, mode), 0, 100);
    }
  }
  const votesFor = factions.reduce((sum, faction) => sum + faction.for, 0);
  const total = factions.reduce((sum, faction) => sum + faction.seats, 0);
  const ballots: Ballot[] = [];
  for (const faction of factions) {
    for (let i = 0; i < faction.for; i++) ballots.push({ partyId: faction.partyId, vote: 'for' });
    for (let i = 0; i < faction.against; i++) ballots.push({ partyId: faction.partyId, vote: 'against' });
  }
  return {
    factions,
    for: votesFor,
    against: total - votesFor,
    total,
    needed: input.needed,
    passed: votesFor >= input.needed,
    ballots: rng.fork('order').shuffle(ballots),
    loyalty,
  };
}

// ---------------------------------------------------------------------------------------------
// Сенат
// ---------------------------------------------------------------------------------------------

export interface SenateVoteInput {
  seed: number;
  label: string;
  /** Партія кожного сенатора. */
  senators: readonly string[];
  statusOf: (partyId: string) => Stance;
  modes: Readonly<Record<string, VoteMode>>;
  support: Readonly<Record<string, number>>;
  crisisUnity: boolean;
  /** Подолання вето: сенатори з низькою підтримкою не голосують «за» навіть випадково. */
  override: boolean;
  needed: number;
}

export function runSenateVote(input: SenateVoteInput): ChamberVoteResult {
  const rng = createRng(input.seed).fork(input.label);
  const tally = new Map<string, { for: number; against: number }>();
  const ballots: Ballot[] = [];
  input.senators.forEach((partyId, index) => {
    const mode = input.modes[partyId] ?? 'percent';
    const support = input.support[partyId] ?? 50;
    const draw = rng.fork(`senator:${index}`);
    let votedFor: boolean;
    if (mode === 'for') votedFor = true;
    else if (mode === 'against') votedFor = false;
    else if (input.crisisUnity && input.statusOf(partyId) === 'coalition' && !input.override) votedFor = true;
    else {
      const chance = clamp(support + (draw.next() - 0.5) * 15, 0, 100);
      votedFor = draw.next() * 100 < chance;
      if (input.override && votedFor && support < 65) votedFor = false;
    }
    const entry = tally.get(partyId) ?? { for: 0, against: 0 };
    if (votedFor) entry.for += 1;
    else entry.against += 1;
    tally.set(partyId, entry);
    ballots.push({ partyId, vote: votedFor ? 'for' : 'against' });
  });
  const factions: FactionVote[] = [...tally.entries()].map(([partyId, entry]) => ({
    partyId,
    seats: entry.for + entry.against,
    for: entry.for,
    against: entry.against,
    mode: input.modes[partyId] ?? 'percent',
  }));
  const votesFor = factions.reduce((sum, faction) => sum + faction.for, 0);
  return {
    factions,
    for: votesFor,
    against: input.senators.length - votesFor,
    total: input.senators.length,
    needed: input.needed,
    passed: votesFor >= input.needed,
    ballots,
  };
}

// ---------------------------------------------------------------------------------------------
// Референдум
// ---------------------------------------------------------------------------------------------

export interface ReferendumInput {
  seed: number;
  regions: readonly Region[];
  partyIds: readonly string[];
  modes: Readonly<Record<string, VoteMode>>;
  support: Readonly<Record<string, number>>;
}

export interface ReferendumRegion {
  regionId: string;
  population: number;
  yes: number;
}

export interface ReferendumResult {
  regions: ReferendumRegion[];
  yes: number;
  total: number;
  /** Частка «за» серед усього населення, відсотки. */
  share: number;
  passed: boolean;
  /** Порядок підрахунку регіонів. */
  order: string[];
}

/** Референдум: у кожному регіоні голосує населення згідно з популярністю партій і їхньою підтримкою питання. */
export function runReferendum(input: ReferendumInput): ReferendumResult {
  const rng = createRng(input.seed).fork('referendum');
  const regions: ReferendumRegion[] = input.regions.map((region) => {
    let yes = 0;
    for (const partyId of input.partyIds) {
      const support = effectiveSupport(input.modes[partyId] ?? 'percent', input.support[partyId] ?? 50);
      const factor = 0.9 + rng.fork(`${region.id}:${partyId}`).next() * 0.2;
      yes += region.population * ((region.popularity[partyId] ?? 0) / 100) * (support / 100) * factor;
    }
    return { regionId: region.id, population: region.population, yes: Math.round(clamp(yes, 0, region.population)) };
  });
  const yes = regions.reduce((sum, region) => sum + region.yes, 0);
  const total = regions.reduce((sum, region) => sum + region.population, 0);
  return {
    regions,
    yes,
    total,
    share: total > 0 ? (yes / total) * 100 : 0,
    passed: total > 0 && yes / total > 0.5,
    order: reportingOrder(input.regions, input.seed),
  };
}

// ---------------------------------------------------------------------------------------------
// Пороги
// ---------------------------------------------------------------------------------------------

/** Звичайні закони потребують простої більшості, подолання вето й імпічмент двох третин. */
export function votesNeeded(total: number, qualified: boolean): number {
  return qualified ? qualifiedMajority(total) : simpleMajority(total);
}

// ---------------------------------------------------------------------------------------------
// Вердикти й процедура
// ---------------------------------------------------------------------------------------------

export type Verdict =
  | 'house_failed'
  | 'senate_failed'
  | 'signed'
  | 'vetoed'
  | 'veto_overridden'
  | 'veto_sustained'
  | 'decree_enacted'
  | 'referendum_passed'
  | 'referendum_failed'
  | 'impeached'
  | 'impeachment_failed'
  | 'government_fell'
  | 'government_survived';

export function verdictLabel(verdict: Verdict, headOfStateTitle: string): string {
  switch (verdict) {
    case 'house_failed':
      return 'Рішення не прийнято';
    case 'senate_failed':
      return 'Сенат відхилив закон';
    case 'signed':
      return `Підписано: ${headOfStateTitle}`;
    case 'vetoed':
      return 'Накладено вето';
    case 'veto_overridden':
      return 'Вето подолано';
    case 'veto_sustained':
      return 'Вето не подолано';
    case 'decree_enacted':
      return 'Указ прийнято';
    case 'referendum_passed':
      return 'Референдум: народ підтримав';
    case 'referendum_failed':
      return 'Референдум: народ відхилив';
    case 'impeached':
      return 'Імпічмент успішний';
    case 'impeachment_failed':
      return 'Імпічмент провалено';
    case 'government_fell':
      return 'Уряд відправлено у відставку';
    case 'government_survived':
      return 'Уряд зберіг довіру';
  }
}

/** Вердикти, після яких рішення набуває чинності (запускає наслідки закону). */
export function isEnacted(verdict: Verdict): boolean {
  return verdict === 'signed' || verdict === 'veto_overridden' || verdict === 'decree_enacted' || verdict === 'referendum_passed';
}

export class ProcedureError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProcedureError';
  }
}

export type ProcedureState =
  | 'idle'
  | 'house_passed'
  | 'house_failed'
  | 'senate_failed'
  | 'awaiting_signature'
  | 'signed'
  | 'vetoed'
  | 'override_house_passed'
  | 'veto_overridden'
  | 'veto_sustained'
  | 'decree_enacted'
  | 'referendum_passed'
  | 'referendum_failed'
  | 'government_fell'
  | 'government_survived'
  | 'impeachment_house_passed'
  | 'impeachment_failed_house'
  | 'impeachment_failed_senate'
  | 'impeached';

export type ProcedureEvent =
  | { type: 'house_result'; passed: boolean }
  | { type: 'senate_result'; passed: boolean }
  | { type: 'sign' }
  | { type: 'veto' }
  | { type: 'override_house_result'; passed: boolean }
  | { type: 'override_senate_result'; passed: boolean }
  | { type: 'referendum_result'; passed: boolean }
  | { type: 'no_confidence_result'; passed: boolean }
  | { type: 'impeachment_house_result'; passed: boolean }
  | { type: 'impeachment_senate_result'; passed: boolean };

export interface ProcedureContext {
  category: string;
  authoritarian: boolean;
}

/** Єдиний перехід процедури. Недопустимі комбінації стану, події й типу законопроєкту кидають ProcedureError. */
export function reduceProcedure(state: ProcedureState, event: ProcedureEvent, context: ProcedureContext): ProcedureState {
  const category = context.category;
  const fail = (): never => {
    throw new ProcedureError(`Недопустима дія «${event.type}» у стані «${state}» для законопроєкту «${category}»`);
  };
  switch (event.type) {
    case 'house_result':
      if (state !== 'idle' || category === SPECIAL.referendum || category === SPECIAL.noConfidence || category === SPECIAL.impeachment) return fail();
      return event.passed ? 'house_passed' : 'house_failed';
    case 'senate_result':
      if (state !== 'house_passed') return fail();
      if (!event.passed) return 'senate_failed';
      return context.authoritarian ? 'decree_enacted' : 'awaiting_signature';
    case 'sign':
      return state === 'awaiting_signature' ? 'signed' : fail();
    case 'veto':
      return state === 'awaiting_signature' ? 'vetoed' : fail();
    case 'override_house_result':
      if (state !== 'vetoed') return fail();
      return event.passed ? 'override_house_passed' : 'veto_sustained';
    case 'override_senate_result':
      if (state !== 'override_house_passed') return fail();
      return event.passed ? 'veto_overridden' : 'veto_sustained';
    case 'referendum_result':
      if (state !== 'idle' || category !== SPECIAL.referendum) return fail();
      return event.passed ? 'referendum_passed' : 'referendum_failed';
    case 'no_confidence_result':
      if (state !== 'idle' || category !== SPECIAL.noConfidence) return fail();
      return event.passed ? 'government_fell' : 'government_survived';
    case 'impeachment_house_result':
      if (state !== 'idle' || category !== SPECIAL.impeachment) return fail();
      return event.passed ? 'impeachment_house_passed' : 'impeachment_failed_house';
    case 'impeachment_senate_result':
      if (state !== 'impeachment_house_passed') return fail();
      return event.passed ? 'impeached' : 'impeachment_failed_senate';
  }
}

export type NextAction =
  | 'house_vote'
  | 'senate_vote'
  | 'referendum'
  | 'no_confidence'
  | 'impeachment_house'
  | 'impeachment_senate'
  | 'signature'
  | 'override_house'
  | 'override_senate'
  | 'finished';

/** Що очікується від користувача далі. */
export function nextAction(state: ProcedureState, context: ProcedureContext): NextAction {
  switch (state) {
    case 'idle':
      if (context.category === SPECIAL.referendum) return 'referendum';
      if (context.category === SPECIAL.noConfidence) return 'no_confidence';
      if (context.category === SPECIAL.impeachment) return 'impeachment_house';
      return 'house_vote';
    case 'house_passed':
      return 'senate_vote';
    case 'awaiting_signature':
      return 'signature';
    case 'vetoed':
      return 'override_house';
    case 'override_house_passed':
      return 'override_senate';
    case 'impeachment_house_passed':
      return 'impeachment_senate';
    default:
      return 'finished';
  }
}

/** Остаточний вердикт; null, поки процедура триває. */
export function verdictOf(state: ProcedureState): Verdict | null {
  switch (state) {
    case 'house_failed':
      return 'house_failed';
    case 'senate_failed':
      return 'senate_failed';
    case 'signed':
      return 'signed';
    case 'vetoed':
      return 'vetoed';
    case 'veto_overridden':
      return 'veto_overridden';
    case 'veto_sustained':
      return 'veto_sustained';
    case 'decree_enacted':
      return 'decree_enacted';
    case 'referendum_passed':
      return 'referendum_passed';
    case 'referendum_failed':
      return 'referendum_failed';
    case 'impeached':
      return 'impeached';
    case 'impeachment_failed_house':
    case 'impeachment_failed_senate':
      return 'impeachment_failed';
    case 'government_fell':
      return 'government_fell';
    case 'government_survived':
      return 'government_survived';
    default:
      return null;
  }
}
