import { simpleMajority } from '../engine/seats.ts';
import type { Stance } from '../engine/voting.ts';
import type { Statement } from '../lib/db-types.ts';
import { Journal } from './journal.ts';
import { num, text, textOrNull } from './port.ts';
import type { ServiceContext } from './port.ts';

export class GovernmentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GovernmentError';
  }
}

export interface GovernmentParty {
  partyId: string;
  seats: number;
  status: Stance;
  loyalty: number | null;
}

export interface Government {
  /** Парламентські вибори, чия палата зараз працює. */
  electionId: string;
  heldAt: number;
  totalSeats: number;
  /** Чи сформовано коаліцію. */
  formed: boolean;
  parties: GovernmentParty[];
}

export interface PresidentInfo {
  electionId: string;
  personId: string;
  partyId: string | null;
  heldAt: number;
}

const COALITION_LOYALTY = 100;

/** Склад уряду: чинна палата, коаліція, лояльність партій і чинний президент. */
export class GovernmentService {
  readonly #ctx: ServiceContext;
  readonly #journal: Journal;

  constructor(ctx: ServiceContext, journal: Journal) {
    this.#ctx = ctx;
    this.#journal = journal;
  }

  /** Чинна палата: найновіші парламентські вибори, що не розпущені. */
  async current(): Promise<Government | null> {
    const db = this.#ctx.db;
    const rows = await db.select(
      "SELECT id, held_at, total_seats, government_formed FROM elections WHERE kind = 'parliament' AND status = 'committed' ORDER BY held_at DESC, id DESC LIMIT 1",
    );
    const row = rows[0];
    if (!row) return null;
    const id = text(row.id);
    const parties = await db.select('SELECT party_id, seats, status, loyalty FROM election_party_status WHERE election_id = ? ORDER BY seats DESC, party_id', [id]);
    return {
      electionId: id,
      heldAt: num(row.held_at),
      totalSeats: num(row.total_seats),
      formed: num(row.government_formed) === 1,
      parties: parties.map((party) => ({
        partyId: text(party.party_id),
        seats: num(party.seats),
        status: text(party.status) === 'coalition' ? 'coalition' : text(party.status) === 'opposition' ? 'opposition' : null,
        loyalty: party.loyalty === null || party.loyalty === undefined ? null : num(party.loyalty),
      })),
    };
  }

  /** Чинний президент: переможець найновіших президентських виборів, що не завершилися імпічментом. */
  async currentPresident(): Promise<PresidentInfo | null> {
    const rows = await this.#ctx.db.select(
      "SELECT id, held_at, winner_person_id, winner_party_id FROM elections WHERE kind = 'presidential' AND status = 'committed' ORDER BY held_at DESC, id DESC LIMIT 1",
    );
    const row = rows[0];
    if (!row || !row.winner_person_id) return null;
    return { electionId: text(row.id), personId: text(row.winner_person_id), partyId: textOrNull(row.winner_party_id), heldAt: num(row.held_at) };
  }

  /** Формує уряд: партії з `coalitionIds` стають коаліцією (лояльність 100), решта опозицією. Потрібна більшість місць. */
  async formCoalition(electionId: string, coalitionIds: readonly string[], names: Readonly<Record<string, string>> = {}): Promise<void> {
    const db = this.#ctx.db;
    const [election, statuses] = await Promise.all([
      db.select("SELECT id, total_seats, government_formed FROM elections WHERE id = ? AND kind = 'parliament' AND status = 'committed'", [electionId]),
      db.select('SELECT party_id, seats, status, loyalty FROM election_party_status WHERE election_id = ?', [electionId]),
    ]);
    const row = election[0];
    if (!row) throw new GovernmentError('Парламентські вибори не знайдено або палату розпущено');
    const members = new Set(coalitionIds);
    const known = new Set(statuses.map((entry) => text(entry.party_id)));
    for (const id of members) if (!known.has(id)) throw new GovernmentError(`Партії «${id}» немає в цій палаті`);
    const seats = statuses.filter((entry) => members.has(text(entry.party_id))).reduce((sum, entry) => sum + num(entry.seats), 0);
    const needed = simpleMajority(num(row.total_seats));
    if (members.size === 0 || seats < needed) throw new GovernmentError(`Коаліція має мати щонайменше ${needed} місць, а в неї ${seats}`);

    const forward: Statement[] = [];
    const undo: Statement[] = [];
    for (const entry of statuses) {
      const partyId = text(entry.party_id);
      if (num(entry.seats) <= 0) continue;
      const coalition = members.has(partyId);
      forward.push({
        sql: 'UPDATE election_party_status SET status = ?, loyalty = ? WHERE election_id = ? AND party_id = ?',
        params: [coalition ? 'coalition' : 'opposition', coalition ? COALITION_LOYALTY : null, electionId, partyId],
      });
      undo.push({
        sql: 'UPDATE election_party_status SET status = ?, loyalty = ? WHERE election_id = ? AND party_id = ?',
        params: [textOrNull(entry.status), entry.loyalty === null || entry.loyalty === undefined ? null : num(entry.loyalty), electionId, partyId],
      });
    }
    forward.push({ sql: 'UPDATE elections SET government_formed = 1 WHERE id = ?', params: [electionId] });
    undo.push({ sql: 'UPDATE elections SET government_formed = ? WHERE id = ?', params: [num(row.government_formed), electionId] });

    const now = this.#ctx.now();
    const eventId = this.#ctx.newId(now);
    const list = [...members].map((id) => `«${names[id] ?? id}»`).join(', ');
    forward.push({
      sql: 'INSERT INTO events (id, occurred_at, kind, title, body, pinned, ref_kind, ref_id, payload_json) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)',
      params: [eventId, now, 'government', 'Сформовано уряд', `Коаліція: ${list}. Мандатів: ${seats} із ${num(row.total_seats)}, для більшості потрібно ${needed}.`, 'election', electionId, '{}'],
    });
    undo.push({ sql: 'DELETE FROM events WHERE id = ?', params: [eventId] });
    await this.#journal.record({ action: 'government.form', summary: 'Формування коаліції', forward, undo: [...undo].reverse() });
  }
}
