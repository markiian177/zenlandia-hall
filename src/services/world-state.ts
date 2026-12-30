import { transition } from '../engine/regime.ts';
import type { RegimeEffect, RegimeEvent, RegimeState } from '../engine/regime.ts';
import type { SecurityState, WorldState } from '../engine/types.ts';
import type { Statement } from '../lib/db-types.ts';
import { Journal } from './journal.ts';
import { num, text, textOrNull } from './port.ts';
import type { ServiceContext } from './port.ts';

export interface RulesPatch {
  electionThreshold?: number;
  populationPerSeat?: number;
  headOfStateTitle?: string;
}

export class RulesError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RulesError';
  }
}

const SECURITY_NEWS: Record<SecurityState, { title: string; body: string }> = {
  peace: { title: 'Відновлено мирний час', body: 'Надзвичайні обмеження знято, вибори можуть проводитися.' },
  emergency: { title: 'Оголошено надзвичайний стан', body: 'Вибори призупинено на час дії надзвичайного стану.' },
  martial: { title: 'Оголошено воєнний стан', body: 'Вибори призупинено на час дії воєнного стану.' },
};

const EFFECT_TEXT: Partial<Record<RegimeEffect, string>> = {
  legislature_dissolved: 'Парламент розпущено.',
  legislature_restored: 'Роботу парламенту відновлено.',
  uprising_threshold_reached: 'Опір режиму досяг критичної межі.',
};

const STATE_COLUMNS =
  'regime, security_state, leader_id, ruling_party_id, resistance_level, head_of_state_title, election_threshold, population_per_seat, world_date';

export function worldStateFromRow(row: Record<string, unknown>): WorldState {
  return {
    regime: text(row.regime) === 'authoritarian' ? 'authoritarian' : 'democracy',
    securityState: text(row.security_state) === 'emergency' ? 'emergency' : text(row.security_state) === 'martial' ? 'martial' : 'peace',
    leaderId: textOrNull(row.leader_id),
    rulingPartyId: textOrNull(row.ruling_party_id),
    resistanceLevel: num(row.resistance_level),
    headOfStateTitle: text(row.head_of_state_title),
    electionThreshold: num(row.election_threshold),
    populationPerSeat: num(row.population_per_seat),
    worldDate: textOrNull(row.world_date),
  };
}

export function regimeStateOf(state: WorldState): RegimeState {
  return {
    regime: state.regime,
    security: state.securityState,
    leaderId: state.leaderId,
    rulingPartyId: state.rulingPartyId,
    resistance: state.resistanceLevel,
  };
}

export interface RulesPlan {
  forward: Statement[];
  undo: Statement[];
  after: WorldState;
  changed: boolean;
}

function eventInsert(id: string, now: number, kind: string, title: string, body: string): Statement {
  return {
    sql: 'INSERT INTO events (id, occurred_at, kind, title, body, pinned, payload_json) VALUES (?, ?, ?, ?, ?, 0, ?)',
    params: [id, now, kind, title, body, '{}'],
  };
}

/** План зміни правил: інструкції, їхнє скасування й новий стан. Нічого не виконує. */
export function planRulesUpdate(before: WorldState, patch: RulesPatch, now: number, newId: (nowMs: number) => string): RulesPlan {
  const after: WorldState = { ...before };
  if (patch.electionThreshold !== undefined) {
    if (!Number.isFinite(patch.electionThreshold) || patch.electionThreshold < 0 || patch.electionThreshold > 100) {
      throw new RulesError('Виборчий поріг має бути від 0 до 100 відсотків');
    }
    after.electionThreshold = patch.electionThreshold;
  }
  if (patch.populationPerSeat !== undefined) {
    if (!Number.isInteger(patch.populationPerSeat) || patch.populationPerSeat <= 0) {
      throw new RulesError('Населення на одне місце має бути додатним цілим числом');
    }
    after.populationPerSeat = patch.populationPerSeat;
  }
  if (patch.headOfStateTitle !== undefined) {
    const title = patch.headOfStateTitle.trim();
    if (!title || title.length > 60) throw new RulesError('Назва посади має містити від 1 до 60 символів');
    after.headOfStateTitle = title;
  }
  if (
    after.electionThreshold === before.electionThreshold &&
    after.populationPerSeat === before.populationPerSeat &&
    after.headOfStateTitle === before.headOfStateTitle
  ) {
    return { forward: [], undo: [], after: before, changed: false };
  }
  const eventId = newId(now);
  const changes: string[] = [];
  if (after.electionThreshold !== before.electionThreshold) changes.push(`поріг ${before.electionThreshold}% → ${after.electionThreshold}%`);
  if (after.populationPerSeat !== before.populationPerSeat) changes.push(`населення на місце ${before.populationPerSeat} → ${after.populationPerSeat}`);
  if (after.headOfStateTitle !== before.headOfStateTitle) changes.push(`посада «${before.headOfStateTitle}» → «${after.headOfStateTitle}»`);
  const update = (state: WorldState): Statement => ({
    sql: 'UPDATE world_state SET election_threshold = ?, population_per_seat = ?, head_of_state_title = ?, updated_at = ? WHERE id = 1',
    params: [state.electionThreshold, state.populationPerSeat, state.headOfStateTitle, now],
  });
  return {
    forward: [update(after), eventInsert(eventId, now, 'constitutional', 'Змінено правила держави', changes.join('; '))],
    undo: [update(before), { sql: 'DELETE FROM events WHERE id = ?', params: [eventId] }],
    after,
    changed: true,
  };
}

export interface RegimePlan {
  forward: Statement[];
  undo: Statement[];
  after: WorldState;
  effects: RegimeEffect[];
  /** Заголовок події в журналі; null, якщо подію не створювали. */
  title: string | null;
}

function regimeNews(
  event: RegimeEvent,
  before: WorldState,
  effects: readonly RegimeEffect[],
  names?: { leader?: string; party?: string },
): { kind: string; title: string; body: string } | null {
  const extra = effects.map((effect) => EFFECT_TEXT[effect]).filter((line): line is string => Boolean(line));
  switch (event.type) {
    case 'set_security': {
      const base = SECURITY_NEWS[event.to];
      return { kind: 'security', title: base.title, body: [base.body, ...extra].join(' ') };
    }
    case 'seize_power':
      return {
        kind: 'regime',
        title: 'Встановлено авторитарний режим',
        body: [`Владу перебрав ${names?.leader ?? event.leaderId}${names?.party ? ` («${names.party}»)` : ''}. Вибори скасовано.`, ...extra].join(' '),
      };
    case 'restore_democracy':
      return { kind: 'regime', title: 'Демократію відновлено', body: [`Авторитарний режим повалено. Посада «${before.headOfStateTitle}» знову виборна.`, ...extra].join(' ') };
    case 'resistance_grows':
    case 'resistance_falls':
      return extra.length > 0 ? { kind: 'regime', title: 'Опір режиму', body: extra.join(' ') } : null;
  }
}

/** План зміни режиму держави через автомат; недопустимий перехід кидає RegimeTransitionError. */
export function planRegimeChange(
  before: WorldState,
  event: RegimeEvent,
  now: number,
  newId: (nowMs: number) => string,
  names?: { leader?: string; party?: string },
): RegimePlan {
  const result = transition(regimeStateOf(before), event);
  const next = result.state;
  const after: WorldState = {
    ...before,
    regime: next.regime,
    securityState: next.security,
    leaderId: next.leaderId,
    rulingPartyId: next.rulingPartyId,
    resistanceLevel: next.resistance,
  };
  const update = (state: WorldState): Statement => ({
    sql: 'UPDATE world_state SET regime = ?, security_state = ?, leader_id = ?, ruling_party_id = ?, resistance_level = ?, updated_at = ? WHERE id = 1',
    params: [state.regime, state.securityState, state.leaderId, state.rulingPartyId, state.resistanceLevel, now],
  });
  const forward: Statement[] = [update(after)];
  const undo: Statement[] = [update(before)];
  const news = regimeNews(event, before, result.effects, names);
  if (news) {
    const eventId = newId(now);
    forward.push(eventInsert(eventId, now, news.kind, news.title, news.body));
    undo.push({ sql: 'DELETE FROM events WHERE id = ?', params: [eventId] });
  }
  return { forward, undo, after, effects: result.effects, title: news?.title ?? null };
}

/** Правила держави й режим: усі зміни проходять через журнал (Undo/Redo) і лишають запис у журналі подій. */
export class WorldStateService {
  readonly #ctx: ServiceContext;
  readonly #journal: Journal;

  constructor(ctx: ServiceContext, journal: Journal) {
    this.#ctx = ctx;
    this.#journal = journal;
  }

  async load(): Promise<WorldState> {
    const rows = await this.#ctx.db.select(`SELECT ${STATE_COLUMNS} FROM world_state WHERE id = 1`);
    const row = rows[0];
    if (!row) throw new Error('У файлі світу немає рядка стану держави (world_state)');
    return worldStateFromRow(row);
  }

  /** Змінює правила: поріг, населення на одне місце, назву посади глави держави. */
  async updateRules(patch: RulesPatch): Promise<WorldState> {
    const before = await this.load();
    const plan = planRulesUpdate(before, patch, this.#ctx.now(), this.#ctx.newId);
    if (!plan.changed) return before;
    await this.#journal.record({ action: 'rules.update', summary: 'Зміна правил держави', forward: plan.forward, undo: plan.undo });
    return plan.after;
  }

  /**
   * Застосовує подію режиму (стан безпеки, захоплення влади, відновлення демократії, зміна опору).
   * Недопустимі переходи кидають RegimeTransitionError і нічого не змінюють.
   */
  async applyRegime(event: RegimeEvent, names?: { leader?: string; party?: string }): Promise<{ state: WorldState; effects: RegimeEffect[] }> {
    const before = await this.load();
    const plan = planRegimeChange(before, event, this.#ctx.now(), this.#ctx.newId, names);
    await this.#journal.record({ action: `regime.${event.type}`, summary: plan.title ?? 'Зміна рівня опору режиму', forward: plan.forward, undo: plan.undo });
    return { state: plan.after, effects: plan.effects };
  }
}
