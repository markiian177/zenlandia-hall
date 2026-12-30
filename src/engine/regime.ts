import { RegimeTransitionError } from './errors.ts';
import type { Regime, SecurityState } from './types.ts';

/**
 * Режим держави як скінченний автомат. Замість розкиданих булевих прапорців (isAuthoritarian, securityState)
 * є один стан і одна таблиця перевірок: що дозволено в цьому стані та які наслідки має кожен перехід.
 */
export interface RegimeState {
  regime: Regime;
  security: SecurityState;
  /** Диктатор, якщо режим авторитарний. */
  leaderId: string | null;
  /** Правляча партія диктатора. */
  rulingPartyId: string | null;
  /** Рівень опору режиму, 0–100. */
  resistance: number;
}

export type RegimeEvent =
  | { type: 'set_security'; to: SecurityState }
  | { type: 'seize_power'; leaderId: string; rulingPartyId: string }
  | { type: 'restore_democracy' }
  | { type: 'resistance_grows'; amount: number }
  | { type: 'resistance_falls'; amount: number };

export type RegimeEffect =
  | 'elections_suspended'
  | 'elections_resumed'
  | 'legislature_dissolved'
  | 'legislature_restored'
  | 'uprising_threshold_reached';

export interface TransitionResult {
  state: RegimeState;
  effects: RegimeEffect[];
}

export const RESISTANCE_MAX = 100;

export const INITIAL_REGIME: RegimeState = {
  regime: 'democracy',
  security: 'peace',
  leaderId: null,
  rulingPartyId: null,
  resistance: 0,
};

export type ElectionBlock = 'authoritarian' | 'security' | null;

/** Вибори (Палата, Сенат, президентські) проводяться лише в мирній демократії. */
export function electionBlock(state: RegimeState): ElectionBlock {
  if (state.regime === 'authoritarian') return 'authoritarian';
  if (state.security !== 'peace') return 'security';
  return null;
}

export function electionsAllowed(state: RegimeState): boolean {
  return electionBlock(state) === null;
}

/** Парламент працює, поки режим не авторитарний. */
export function legislatureActive(state: RegimeState): boolean {
  return state.regime !== 'authoritarian';
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

function effectsOfChange(before: RegimeState, after: RegimeState): RegimeEffect[] {
  const effects: RegimeEffect[] = [];
  const wasBlocked = !electionsAllowed(before);
  const isBlocked = !electionsAllowed(after);
  if (!wasBlocked && isBlocked) effects.push('elections_suspended');
  if (wasBlocked && !isBlocked) effects.push('elections_resumed');
  if (legislatureActive(before) && !legislatureActive(after)) effects.push('legislature_dissolved');
  if (!legislatureActive(before) && legislatureActive(after)) effects.push('legislature_restored');
  return effects;
}

/** Єдина точка зміни режиму. Недопустимі переходи кидають RegimeTransitionError. */
export function transition(state: RegimeState, event: RegimeEvent): TransitionResult {
  let next: RegimeState;
  switch (event.type) {
    case 'set_security':
      if (event.to === state.security) {
        throw new RegimeTransitionError('Цей стан безпеки вже діє');
      }
      next = { ...state, security: event.to };
      break;
    case 'seize_power':
      if (state.regime === 'authoritarian') {
        throw new RegimeTransitionError('Режим уже авторитарний');
      }
      if (!event.leaderId || !event.rulingPartyId) {
        throw new RegimeTransitionError('Для встановлення авторитарного режиму потрібні лідер і партія');
      }
      next = { ...state, regime: 'authoritarian', leaderId: event.leaderId, rulingPartyId: event.rulingPartyId, resistance: 0 };
      break;
    case 'restore_democracy':
      if (state.regime !== 'authoritarian') {
        throw new RegimeTransitionError('Режим уже демократичний');
      }
      next = { ...state, regime: 'democracy', leaderId: null, rulingPartyId: null, resistance: 0 };
      break;
    case 'resistance_grows':
    case 'resistance_falls': {
      if (state.regime !== 'authoritarian') {
        throw new RegimeTransitionError('Опір режиму відстежується лише за авторитаризму');
      }
      if (!Number.isFinite(event.amount) || event.amount < 0) {
        throw new RegimeTransitionError('Зміна опору має бути невід’ємним числом');
      }
      const delta = event.type === 'resistance_grows' ? event.amount : -event.amount;
      next = { ...state, resistance: clamp(state.resistance + delta, 0, RESISTANCE_MAX) };
      const effects = effectsOfChange(state, next);
      if (state.resistance < RESISTANCE_MAX && next.resistance >= RESISTANCE_MAX) effects.push('uprising_threshold_reached');
      return { state: next, effects };
    }
  }
  return { state: next, effects: effectsOfChange(state, next) };
}

export type ResistanceStage = 'calm' | 'unrest' | 'strikes' | 'revolt';

/** Словесна стадія опору для відображення. Саме повстання запускає лише гравець (Режим Бога). */
export function resistanceStage(level: number): ResistanceStage {
  if (level >= RESISTANCE_MAX) return 'revolt';
  if (level >= 66) return 'strikes';
  if (level >= 33) return 'unrest';
  return 'calm';
}
