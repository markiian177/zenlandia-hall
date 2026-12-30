import { SPECIAL } from './bills.ts';
import { isEnacted } from './voting.ts';
import type { Verdict } from './voting.ts';
import type { RegimeState } from './regime.ts';
import type { SecurityState } from './types.ts';

/** Наслідки прийнятого закону для держави (перенос столиці, поріг, стан безпеки, режим). */
export type Consequence =
  | { type: 'move_capital'; regionId: string }
  | { type: 'set_threshold'; value: number }
  | { type: 'set_security'; to: SecurityState }
  | { type: 'seize_power'; leaderId: string; rulingPartyId: string }
  | { type: 'restore_democracy' }
  | { type: 'decree'; resistanceDelta: number }
  | { type: 'annexation_pending' };

export interface ConsequenceInput {
  category: string;
  verdict: Verdict;
  regime: RegimeState;
  extra?: { targetRegionId?: string | null; newThreshold?: number | null };
  /** Переможець президентських виборів (для захоплення влади). */
  president?: { personId: string; partyId: string | null } | null;
}

export interface ConsequencePlan {
  consequences: Consequence[];
  /** Пояснення, чому очікуваний наслідок неможливий. */
  blocked: string | null;
}

/** Опір режиму росте на стільки пунктів після кожного указу диктатора. */
export const DECREE_RESISTANCE = 5;

/**
 * Які наслідки має рішення. Правила оригіналу: закон має наслідки лише після набрання чинності; захоплення влади
 * потребує президента з партією; воєнний стан не знімається скасуванням надзвичайного; указ диктатора підвищує опір.
 */
export function planConsequences(input: ConsequenceInput): ConsequencePlan {
  const none: ConsequencePlan = { consequences: [], blocked: null };
  if (!isEnacted(input.verdict)) return none;
  const { category, regime, extra } = input;
  const out: Consequence[] = [];

  if (category === SPECIAL.powerGrab) {
    if (!input.president || !input.president.partyId) {
      return { consequences: [], blocked: 'Захопити владу може лише чинний глава держави, який представляє партію.' };
    }
    if (regime.regime === 'authoritarian') return { consequences: [], blocked: 'Режим уже авторитарний.' };
    return { consequences: [{ type: 'seize_power', leaderId: input.president.personId, rulingPartyId: input.president.partyId }], blocked: null };
  }

  if (category === SPECIAL.moveCapital && extra?.targetRegionId) out.push({ type: 'move_capital', regionId: extra.targetRegionId });
  if ((category === SPECIAL.electoralSystem || category === SPECIAL.constitutionalReform) && extra?.newThreshold !== undefined && extra.newThreshold !== null) {
    out.push({ type: 'set_threshold', value: extra.newThreshold });
  }
  if (category === SPECIAL.martialLaw && regime.security !== 'martial') out.push({ type: 'set_security', to: 'martial' });
  else if (category === SPECIAL.cancelMartialLaw && regime.security !== 'peace') out.push({ type: 'set_security', to: 'peace' });
  else if (category === SPECIAL.stateOfEmergency && regime.security === 'peace') out.push({ type: 'set_security', to: 'emergency' });
  else if (category === SPECIAL.cancelStateOfEmergency && regime.security === 'emergency') out.push({ type: 'set_security', to: 'peace' });
  if (category === SPECIAL.annexation) out.push({ type: 'annexation_pending' });

  if (regime.regime === 'authoritarian') {
    if (category === SPECIAL.restoreDemocracy) out.push({ type: 'restore_democracy' });
    else out.push({ type: 'decree', resistanceDelta: DECREE_RESISTANCE });
  }
  return { consequences: out, blocked: null };
}
