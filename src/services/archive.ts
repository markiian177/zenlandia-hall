import type { FactionVote, Initiator, Verdict } from '../engine/voting.ts';
import type { Statement } from '../lib/db-types.ts';
import { insertFromRow } from './election-store.ts';
import { Journal } from './journal.ts';
import { num, text, textOrNull } from './port.ts';
import type { ServiceContext } from './port.ts';
import type { StageRecord, VoteKind } from './vote-store.ts';

export type EventKind =
  | 'election'
  | 'senate'
  | 'government'
  | 'legislation'
  | 'constitutional'
  | 'regime'
  | 'decree'
  | 'security'
  | 'publication'
  | 'system';

export const EVENT_KIND_LABEL: Record<EventKind, string> = {
  election: 'Вибори',
  senate: 'Сенат',
  government: 'Уряд',
  legislation: 'Закони',
  constitutional: 'Конституція',
  regime: 'Режим',
  decree: 'Укази',
  security: 'Безпека',
  publication: 'Публікація',
  system: 'Система',
};

export const VOTE_KIND_LABEL: Record<VoteKind, string> = {
  bill: 'Закон',
  referendum: 'Референдум',
  decree: 'Указ',
  impeachment: 'Імпічмент',
  no_confidence: 'Вотум недовіри',
};

export interface ArchiveEvent {
  id: string;
  occurredAt: number;
  worldDate: string | null;
  kind: EventKind;
  title: string | null;
  body: string;
  color: string | null;
  pinned: boolean;
  refKind: string | null;
  refId: string | null;
  payloadJson: string;
}

export interface EventFilter {
  kinds?: readonly EventKind[];
  search?: string;
  pinnedOnly?: boolean;
  limit?: number;
}

export interface ArchiveVoteSummary {
  id: string;
  kind: VoteKind;
  heldAt: number;
  title: string;
  body: string;
  category: string;
  initiator: Initiator | null;
  verdict: Verdict;
  parliamentElectionId: string | null;
  presidentElectionId: string | null;
}

export interface VoteTallyRow {
  chamber: 'house' | 'senate' | 'judges';
  votesFor: number;
  votesAgainst: number;
  total: number;
  needed: number | null;
}

export interface VoteBreakdownRow {
  chamber: 'house' | 'senate' | 'judges';
  subjectKind: 'party' | 'person';
  subjectId: string;
  seats: number;
  votesFor: number;
  votesAgainst: number;
}

export interface ArchiveVoteDetail extends ArchiveVoteSummary {
  tallies: VoteTallyRow[];
  breakdowns: VoteBreakdownRow[];
  stages: StageRecord[];
  referendum: { yes: number; total: number; share: number } | null;
  consequences: { type: string; [key: string]: unknown }[];
  blocked: string | null;
}

export interface ArchiveParliamentMeta {
  id: string;
  heldAt: number;
  totalSeats: number;
  status: string;
  governmentFormed: boolean;
  parties: { partyId: string; seats: number; status: 'coalition' | 'opposition' | null; loyalty: number | null }[];
}

export class ArchiveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ArchiveError';
  }
}

const VALID_EVENT_KINDS = new Set<string>(Object.keys(EVENT_KIND_LABEL));

function parseEventRow(row: Record<string, unknown>): ArchiveEvent {
  const rawKind = text(row.kind);
  return {
    id: text(row.id),
    occurredAt: num(row.occurred_at),
    worldDate: textOrNull(row.world_date),
    kind: VALID_EVENT_KINDS.has(rawKind) ? (rawKind as EventKind) : 'system',
    title: textOrNull(row.title),
    body: text(row.body),
    color: textOrNull(row.color),
    pinned: num(row.pinned) === 1,
    refKind: textOrNull(row.ref_kind),
    refId: textOrNull(row.ref_id),
    payloadJson: text(row.payload_json || '{}'),
  };
}

/**
 * Сервіс єдиного журналу подій та архіву голосувань.
 * Усі зміни (закріплення, публікації, видалення) проходять через Journal з повним Undo/Redo.
 */
export class ArchiveService {
  readonly #ctx: ServiceContext;
  readonly #journal: Journal;

  constructor(ctx: ServiceContext, journal: Journal) {
    this.#ctx = ctx;
    this.#journal = journal;
  }

  async listEvents(filter: EventFilter = {}): Promise<ArchiveEvent[]> {
    const limit = Math.max(1, Math.min(2000, filter.limit ?? 500));
    const where: string[] = [];
    const params: (string | number)[] = [];

    if (filter.pinnedOnly) {
      where.push('pinned = 1');
    }
    if (filter.kinds && filter.kinds.length > 0) {
      where.push(`kind IN (${filter.kinds.map(() => '?').join(', ')})`);
      params.push(...filter.kinds);
    }

    const sql = `SELECT id, occurred_at, world_date, kind, title, body, color, pinned, ref_kind, ref_id, payload_json
                 FROM events
                 ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''}
                 ORDER BY pinned DESC, occurred_at DESC, id DESC
                 LIMIT ?`;
    params.push(limit);

    const rows = await this.#ctx.db.select(sql, params);
    const items = rows.map(parseEventRow);
    const q = filter.search?.trim().toLowerCase() ?? '';
    if (!q) return items;
    return items.filter((item) => {
      const title = (item.title ?? '').toLowerCase();
      const body = item.body.toLowerCase();
      const kindLabel = EVENT_KIND_LABEL[item.kind].toLowerCase();
      return title.includes(q) || body.includes(q) || kindLabel.includes(q);
    });
  }

  async setPinned(id: string, pinned: boolean): Promise<void> {
    const rows = await this.#ctx.db.select('SELECT id, pinned, title FROM events WHERE id = ?', [id]);
    const row = rows[0];
    if (!row) throw new ArchiveError('Запис журналу не знайдено');
    const prev = num(row.pinned) === 1;
    if (prev === pinned) return;

    const label = textOrNull(row.title) ?? 'запис';
    await this.#journal.record({
      action: pinned ? 'event.pin' : 'event.unpin',
      summary: `${pinned ? 'Закріплено' : 'Відкріплено'}: ${label}`,
      forward: [{ sql: 'UPDATE events SET pinned = ? WHERE id = ?', params: [pinned ? 1 : 0, id] }],
      undo: [{ sql: 'UPDATE events SET pinned = ? WHERE id = ?', params: [prev ? 1 : 0, id] }],
    });
  }

  async addPublication(rawTitle: string, rawBody: string, color: string | null = null): Promise<string> {
    const title = rawTitle.trim();
    const body = rawBody.trim();
    if (!title) throw new ArchiveError('Введіть заголовок публікації');
    if (!body) throw new ArchiveError('Введіть текст публікації');

    const now = this.#ctx.now();
    const id = this.#ctx.newId(now);
    await this.#journal.record({
      action: 'event.publication',
      summary: `Публікація «${title}»`,
      forward: [
        {
          sql: "INSERT INTO events (id, occurred_at, kind, title, body, color, pinned, payload_json) VALUES (?, ?, 'publication', ?, ?, ?, 0, '{}')",
          params: [id, now, title, body, color],
        },
      ],
      undo: [{ sql: 'DELETE FROM events WHERE id = ?', params: [id] }],
    });
    return id;
  }

  async deleteEvent(id: string): Promise<void> {
    const rows = await this.#ctx.db.select('SELECT * FROM events WHERE id = ?', [id]);
    const row = rows[0];
    if (!row) throw new ArchiveError('Запис журналу не знайдено');
    const label = textOrNull(row.title) ?? 'подія';
    await this.#journal.record({
      action: 'event.delete',
      summary: `Видалено запис журналу «${label}»`,
      forward: [{ sql: 'DELETE FROM events WHERE id = ?', params: [id] }],
      undo: [insertFromRow('events', row)],
    });
  }

  async listVotes(filter: { kinds?: readonly VoteKind[]; search?: string; limit?: number } = {}): Promise<ArchiveVoteSummary[]> {
    const limit = Math.max(1, Math.min(1000, filter.limit ?? 300));
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (filter.kinds && filter.kinds.length > 0) {
      where.push(`kind IN (${filter.kinds.map(() => '?').join(', ')})`);
      params.push(...filter.kinds);
    }
    const sql = `SELECT id, kind, held_at, title, body, category, initiator, verdict, parliament_election_id, president_election_id
                 FROM votes
                 ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''}
                 ORDER BY held_at DESC, id DESC
                 LIMIT ?`;
    params.push(limit);

    const rows = await this.#ctx.db.select(sql, params);
    const items: ArchiveVoteSummary[] = rows.map((row) => ({
      id: text(row.id),
      kind: text(row.kind) as VoteKind,
      heldAt: num(row.held_at),
      title: text(row.title),
      body: text(row.body),
      category: text(row.category),
      initiator: text(row.initiator) === 'coalition' ? 'coalition' : text(row.initiator) === 'opposition' ? 'opposition' : null,
      verdict: text(row.verdict) as Verdict,
      parliamentElectionId: textOrNull(row.parliament_election_id),
      presidentElectionId: textOrNull(row.president_election_id),
    }));

    const q = filter.search?.trim().toLowerCase() ?? '';
    if (!q) return items;
    return items.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.body.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        VOTE_KIND_LABEL[item.kind].toLowerCase().includes(q),
    );
  }

  async loadVote(id: string): Promise<ArchiveVoteDetail | null> {
    const db = this.#ctx.db;
    const [voteRows, tallyRows, breakdownRows] = await Promise.all([
      db.select('SELECT * FROM votes WHERE id = ?', [id]),
      db.select('SELECT * FROM vote_tallies WHERE vote_id = ? ORDER BY chamber', [id]),
      db.select('SELECT * FROM vote_breakdowns WHERE vote_id = ? ORDER BY chamber, seats DESC, subject_id', [id]),
    ]);
    const row = voteRows[0];
    if (!row) return null;

    let stages: StageRecord[] = [];
    let referendum: { yes: number; total: number; share: number } | null = null;
    let consequences: { type: string; [key: string]: unknown }[] = [];
    let blocked: string | null = null;
    try {
      const extra = JSON.parse(text(row.extra_json || '{}')) as {
        stages?: StageRecord[];
        referendum?: { yes: number; total: number; share: number } | null;
        consequences?: { type: string; [key: string]: unknown }[];
        blocked?: string | null;
      };
      if (Array.isArray(extra.stages)) stages = extra.stages;
      if (extra.referendum) referendum = extra.referendum;
      if (Array.isArray(extra.consequences)) consequences = extra.consequences;
      if (typeof extra.blocked === 'string') blocked = extra.blocked;
    } catch {
      // Якщо extra_json пошкоджено, лишаємо нормалізовані рядки з vote_tallies / vote_breakdowns.
    }

    return {
      id: text(row.id),
      kind: text(row.kind) as VoteKind,
      heldAt: num(row.held_at),
      title: text(row.title),
      body: text(row.body),
      category: text(row.category),
      initiator: text(row.initiator) === 'coalition' ? 'coalition' : text(row.initiator) === 'opposition' ? 'opposition' : null,
      verdict: text(row.verdict) as Verdict,
      parliamentElectionId: textOrNull(row.parliament_election_id),
      presidentElectionId: textOrNull(row.president_election_id),
      tallies: tallyRows.map((t) => ({
        chamber: text(t.chamber) as 'house' | 'senate' | 'judges',
        votesFor: num(t.votes_for),
        votesAgainst: num(t.votes_against),
        total: num(t.total),
        needed: t.needed === null || t.needed === undefined ? null : num(t.needed),
      })),
      breakdowns: breakdownRows.map((b) => ({
        chamber: text(b.chamber) as 'house' | 'senate' | 'judges',
        subjectKind: text(b.subject_kind) === 'person' ? 'person' : 'party',
        subjectId: text(b.subject_id),
        seats: num(b.seats),
        votesFor: num(b.votes_for),
        votesAgainst: num(b.votes_against),
      })),
      stages: stages.map((stage) => ({
        ...stage,
        factions: Array.isArray(stage.factions) ? (stage.factions as FactionVote[]) : [],
      })),
      referendum,
      consequences,
      blocked,
    };
  }

  async deleteVote(id: string): Promise<boolean> {
    const db = this.#ctx.db;
    const [voteRows, tallyRows, breakdownRows] = await Promise.all([
      db.select('SELECT * FROM votes WHERE id = ?', [id]),
      db.select('SELECT * FROM vote_tallies WHERE vote_id = ?', [id]),
      db.select('SELECT * FROM vote_breakdowns WHERE vote_id = ?', [id]),
    ]);
    const row = voteRows[0];
    if (!row) return false;
    const undo: Statement[] = [insertFromRow('votes', row)];
    for (const t of tallyRows) undo.push(insertFromRow('vote_tallies', t));
    for (const b of breakdownRows) undo.push(insertFromRow('vote_breakdowns', b));

    await this.#journal.record({
      action: 'vote.delete',
      summary: `Видалено протокол голосування «${text(row.title)}»`,
      forward: [{ sql: 'DELETE FROM votes WHERE id = ?', params: [id] }],
      undo,
    });
    return true;
  }

  /** Метадані парламентських виборів разом зі статусом коаліції для аналітики урядів. */
  async listParliamentLifecycles(): Promise<ArchiveParliamentMeta[]> {
    const db = this.#ctx.db;
    const [elections, statuses] = await Promise.all([
      db.select(
        "SELECT id, held_at, total_seats, status, government_formed FROM elections WHERE kind = 'parliament' ORDER BY held_at ASC, id ASC",
      ),
      db.select('SELECT election_id, party_id, seats, status, loyalty FROM election_party_status ORDER BY seats DESC, party_id'),
    ]);

    const byElection = new Map<string, ArchiveParliamentMeta['parties']>();
    for (const row of statuses) {
      const electionId = text(row.election_id);
      const list = byElection.get(electionId) ?? [];
      const rawStatus = text(row.status);
      list.push({
        partyId: text(row.party_id),
        seats: num(row.seats),
        status: rawStatus === 'coalition' ? 'coalition' : rawStatus === 'opposition' ? 'opposition' : null,
        loyalty: row.loyalty === null || row.loyalty === undefined ? null : num(row.loyalty),
      });
      byElection.set(electionId, list);
    }

    return elections.map((row) => ({
      id: text(row.id),
      heldAt: num(row.held_at),
      totalSeats: num(row.total_seats),
      status: text(row.status),
      governmentFormed: num(row.government_formed) === 1,
      parties: byElection.get(text(row.id)) ?? [],
    }));
  }

  /** Повертає чинний overrides_json для перевірки використання Режиму Бога у протоколі. */
  async loadElectionMeta(id: string): Promise<{ overridesJson: string; rulesetJson: string; status: string } | null> {
    const rows = await this.#ctx.db.select('SELECT overrides_json, ruleset_json, status FROM elections WHERE id = ?', [id]);
    const row = rows[0];
    if (!row) return null;
    return {
      overridesJson: text(row.overrides_json || '{}'),
      rulesetJson: text(row.ruleset_json || '{}'),
      status: text(row.status),
    };
  }
}
