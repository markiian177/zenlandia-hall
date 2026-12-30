import { planConsequences } from '../engine/consequences.ts';
import type { Consequence } from '../engine/consequences.ts';
import { RegimeTransitionError } from '../engine/errors.ts';
import type { RegimeEvent } from '../engine/regime.ts';
import { isEnacted, verdictLabel } from '../engine/voting.ts';
import type { FactionVote, Initiator, Verdict } from '../engine/voting.ts';
import type { Statement } from '../lib/db-types.ts';
import { Journal } from './journal.ts';
import { num, text } from './port.ts';
import type { ServiceContext } from './port.ts';
import { RulesError, planRegimeChange, planRulesUpdate, regimeStateOf } from './world-state.ts';
import { WorldStateService } from './world-state.ts';

export type VoteKind = 'bill' | 'referendum' | 'decree' | 'impeachment' | 'no_confidence';
export type StageName = 'house' | 'senate' | 'override_house' | 'override_senate' | 'impeachment_house' | 'impeachment_senate';

/** Один етап голосування: Палата чи Сенат, підсумок і голоси фракцій. */
export interface StageRecord {
  stage: StageName;
  chamber: 'house' | 'senate';
  for: number;
  against: number;
  total: number;
  needed: number;
  factions: FactionVote[];
}

export interface VoteRecordSpec {
  kind: VoteKind;
  title: string;
  body: string;
  category: string;
  initiator: Initiator | null;
  verdict: Verdict;
  parliamentElectionId: string | null;
  presidentElectionId: string | null;
  stages: StageRecord[];
  referendum?: { yes: number; total: number; share: number } | null;
  extra?: { targetRegionId?: string | null; newThreshold?: number | null };
  /** Нова лояльність партій коаліції після голосування. */
  loyalty?: Readonly<Record<string, number>>;
  president?: { personId: string; partyId: string | null } | null;
  /** Назви партій, політиків і регіонів для тексту подій. */
  names?: Readonly<Record<string, string>>;
}

export interface VoteRecordResult {
  voteId: string;
  consequences: Consequence[];
  /** Чому очікуваний наслідок неможливий. */
  blocked: string | null;
  /** Наслідки, які не вдалося застосувати (наприклад, невідомий регіон). */
  notes: string[];
}

const EVENT_KIND: Record<VoteKind, string> = {
  bill: 'legislation',
  referendum: 'legislation',
  decree: 'decree',
  impeachment: 'constitutional',
  no_confidence: 'government',
};

/** Збереження голосувань. Результат, зміна лояльності, падіння уряду, імпічмент і наслідки закону — одна дія журналу. */
export class VoteStore {
  readonly #ctx: ServiceContext;
  readonly #journal: Journal;

  constructor(ctx: ServiceContext, journal: Journal) {
    this.#ctx = ctx;
    this.#journal = journal;
  }

  async record(spec: VoteRecordSpec): Promise<VoteRecordResult> {
    const db = this.#ctx.db;
    const now = this.#ctx.now();
    const voteId = this.#ctx.newId(now);
    const names = spec.names ?? {};
    const state = await new WorldStateService(this.#ctx, this.#journal).load();
    const plan = planConsequences({ category: spec.category, verdict: spec.verdict, regime: regimeStateOf(state), extra: spec.extra, president: spec.president });

    const forward: Statement[] = [];
    const undoParts: Statement[][] = [];
    const notes: string[] = [];
    const step = (statements: Statement[], undo: Statement[]): void => {
      forward.push(...statements);
      undoParts.push(undo);
    };

    // 1. Саме голосування.
    const label = verdictLabel(spec.verdict, state.headOfStateTitle);
    step(
      [
        {
          sql: `INSERT INTO votes (id, kind, held_at, title, body, category, initiator, verdict, parliament_election_id, president_election_id, extra_json, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          params: [
            voteId,
            spec.kind,
            now,
            spec.title,
            spec.body,
            spec.category,
            spec.initiator,
            spec.verdict,
            spec.parliamentElectionId,
            spec.presidentElectionId,
            JSON.stringify({ stages: spec.stages, referendum: spec.referendum ?? null, extra: spec.extra ?? {}, consequences: plan.consequences, blocked: plan.blocked }),
            now,
          ],
        },
        ...this.#tallies(voteId, spec.stages),
      ],
      [{ sql: 'DELETE FROM votes WHERE id = ?', params: [voteId] }],
    );

    // 2. Лояльність коаліції.
    if (spec.parliamentElectionId && spec.loyalty && Object.keys(spec.loyalty).length > 0) {
      const previous = await db.select('SELECT party_id, loyalty FROM election_party_status WHERE election_id = ?', [spec.parliamentElectionId]);
      const before = new Map(previous.map((row) => [text(row.party_id), row.loyalty === null || row.loyalty === undefined ? null : num(row.loyalty)]));
      const forwardLoyalty: Statement[] = [];
      const undoLoyalty: Statement[] = [];
      for (const [partyId, value] of Object.entries(spec.loyalty)) {
        if (!before.has(partyId)) continue;
        forwardLoyalty.push({ sql: 'UPDATE election_party_status SET loyalty = ? WHERE election_id = ? AND party_id = ?', params: [value, spec.parliamentElectionId, partyId] });
        undoLoyalty.push({ sql: 'UPDATE election_party_status SET loyalty = ? WHERE election_id = ? AND party_id = ?', params: [before.get(partyId) ?? null, spec.parliamentElectionId, partyId] });
      }
      step(forwardLoyalty, undoLoyalty);
    }

    // 3. Падіння уряду й імпічмент.
    if (spec.verdict === 'government_fell' && spec.parliamentElectionId) {
      const row = (await db.select('SELECT status, government_formed FROM elections WHERE id = ?', [spec.parliamentElectionId]))[0];
      if (row) {
        step(
          [{ sql: "UPDATE elections SET status = 'dissolved', government_formed = 0 WHERE id = ?", params: [spec.parliamentElectionId] }],
          [{ sql: 'UPDATE elections SET status = ?, government_formed = ? WHERE id = ?', params: [text(row.status), num(row.government_formed), spec.parliamentElectionId] }],
        );
      }
    }
    if (spec.verdict === 'impeached' && spec.presidentElectionId) {
      const row = (await db.select('SELECT status FROM elections WHERE id = ?', [spec.presidentElectionId]))[0];
      if (row) {
        step(
          [{ sql: "UPDATE elections SET status = 'impeached' WHERE id = ?", params: [spec.presidentElectionId] }],
          [{ sql: 'UPDATE elections SET status = ? WHERE id = ?', params: [text(row.status), spec.presidentElectionId] }],
        );
      }
    }

    // 4. Наслідки закону.
    let current = state;
    const eventSteps: { forward: Statement; undo: Statement }[] = [];
    for (const consequence of plan.consequences) {
      try {
        if (consequence.type === 'move_capital') {
          const target = (await db.select('SELECT id FROM regions WHERE id = ?', [consequence.regionId]))[0];
          if (!target) {
            notes.push(`Регіон «${consequence.regionId}» не знайдено: столицю не перенесено.`);
            continue;
          }
          const previous = (await db.select('SELECT id FROM regions WHERE is_capital = 1'))[0];
          step(
            [{ sql: 'UPDATE regions SET is_capital = 0 WHERE is_capital = 1' }, { sql: 'UPDATE regions SET is_capital = 1 WHERE id = ?', params: [consequence.regionId] }],
            [
              { sql: 'UPDATE regions SET is_capital = 0 WHERE is_capital = 1' },
              ...(previous ? [{ sql: 'UPDATE regions SET is_capital = 1 WHERE id = ?', params: [text(previous.id)] }] : []),
            ],
          );
          const eventId = this.#ctx.newId(now);
          eventSteps.push({
            forward: { sql: 'INSERT INTO events (id, occurred_at, kind, title, body, pinned, payload_json) VALUES (?, ?, ?, ?, ?, 0, ?)', params: [eventId, now, 'constitutional', 'Столицю перенесено', `Нова столиця: ${names[consequence.regionId] ?? consequence.regionId}.`, '{}'] },
            undo: { sql: 'DELETE FROM events WHERE id = ?', params: [eventId] },
          });
        } else if (consequence.type === 'set_threshold') {
          const rules = planRulesUpdate(current, { electionThreshold: consequence.value }, now, this.#ctx.newId);
          if (rules.changed) {
            step(rules.forward, rules.undo);
            current = rules.after;
          }
        } else if (consequence.type === 'annexation_pending') {
          const eventId = this.#ctx.newId(now);
          eventSteps.push({
            forward: { sql: 'INSERT INTO events (id, occurred_at, kind, title, body, pinned, payload_json) VALUES (?, ?, ?, ?, ?, 0, ?)', params: [eventId, now, 'constitutional', 'Анексію схвалено', 'Територіальні зміни потребують оновлення карти в редакторі.', '{}'] },
            undo: { sql: 'DELETE FROM events WHERE id = ?', params: [eventId] },
          });
        } else {
          const event: RegimeEvent =
            consequence.type === 'set_security'
              ? { type: 'set_security', to: consequence.to }
              : consequence.type === 'seize_power'
                ? { type: 'seize_power', leaderId: consequence.leaderId, rulingPartyId: consequence.rulingPartyId }
                : consequence.type === 'restore_democracy'
                  ? { type: 'restore_democracy' }
                  : { type: 'resistance_grows', amount: consequence.resistanceDelta };
          const regime = planRegimeChange(current, event, now, this.#ctx.newId, {
            leader: consequence.type === 'seize_power' ? names[consequence.leaderId] : undefined,
            party: consequence.type === 'seize_power' ? names[consequence.rulingPartyId] : undefined,
          });
          step(regime.forward, regime.undo);
          current = regime.after;
        }
      } catch (error) {
        if (error instanceof RegimeTransitionError || error instanceof RulesError) notes.push(error.message);
        else throw error;
      }
    }
    for (const entry of eventSteps) step([entry.forward], [entry.undo]);

    // 5. Подія в журналі подій.
    const eventId = this.#ctx.newId(now);
    const summary = spec.stages.map((stage) => `${stage.chamber === 'house' ? 'Палата' : 'Сенат'}: за ${stage.for}, проти ${stage.against}`).join('; ');
    const heading = spec.kind === 'bill' ? `Закон «${spec.title}»` : spec.kind === 'decree' ? `Указ «${spec.title}»` : spec.title;
    step(
      [
        {
          sql: 'INSERT INTO events (id, occurred_at, kind, title, body, pinned, ref_kind, ref_id, payload_json) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)',
          params: [
            eventId,
            now,
            EVENT_KIND[spec.kind],
            `${heading}: ${label}`,
            [summary, spec.referendum ? `За ${spec.referendum.share.toFixed(1).replace('.', ',')}% населення.` : '', isEnacted(spec.verdict) && plan.blocked ? plan.blocked : ''].filter(Boolean).join('. '),
            'vote',
            voteId,
            JSON.stringify({ voteId }),
          ],
        },
      ],
      [{ sql: 'DELETE FROM events WHERE id = ?', params: [eventId] }],
    );

    await this.#journal.record({
      action: `vote.${spec.kind}`,
      summary: `${heading}: ${label}`,
      forward,
      undo: undoParts.reverse().flat(),
    });
    return { voteId, consequences: plan.consequences, blocked: plan.blocked, notes };
  }

  #tallies(voteId: string, stages: readonly StageRecord[]): Statement[] {
    const out: Statement[] = [];
    const seen = new Set<string>();
    for (const stage of stages) {
      // У таблицях зберігається перший етап кожної палати; подолання вето й інші повтори лишаються в extra_json.
      if (stage.stage === 'override_house' || stage.stage === 'override_senate' || seen.has(stage.chamber)) continue;
      seen.add(stage.chamber);
      out.push({
        sql: 'INSERT INTO vote_tallies (vote_id, chamber, votes_for, votes_against, total, needed) VALUES (?, ?, ?, ?, ?, ?)',
        params: [voteId, stage.chamber, stage.for, stage.against, stage.total, stage.needed],
      });
      for (const faction of stage.factions) {
        out.push({
          sql: "INSERT INTO vote_breakdowns (vote_id, chamber, subject_kind, subject_id, seats, votes_for, votes_against) VALUES (?, ?, 'party', ?, ?, ?, ?)",
          params: [voteId, stage.chamber, faction.partyId, faction.seats, faction.for, faction.against],
        });
      }
    }
    return out;
  }

  /** Останні голосування (для списку в залі й майбутнього архіву). */
  async list(limit = 50): Promise<{ id: string; kind: VoteKind; heldAt: number; title: string; verdict: Verdict; category: string }[]> {
    const rows = await this.#ctx.db.select('SELECT id, kind, held_at, title, verdict, category FROM votes ORDER BY held_at DESC, id DESC LIMIT ?', [limit]);
    return rows.map((row) => ({
      id: text(row.id),
      kind: text(row.kind) as VoteKind,
      heldAt: num(row.held_at),
      title: text(row.title),
      verdict: text(row.verdict) as Verdict,
      category: text(row.category),
    }));
  }
}
