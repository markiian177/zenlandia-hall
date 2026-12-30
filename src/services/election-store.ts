import { ENGINE_VERSION, seatLeaders, simpleMajority } from '../engine/index.ts';
import type { ParliamentResult, PresidentialResult, SenateResult } from '../engine/index.ts';
import type { Party, Person, Region } from '../engine/types.ts';
import type { Statement } from '../lib/db-types.ts';
import { Journal } from './journal.ts';
import { num, text, textOrNull } from './port.ts';
import type { ServiceContext } from './port.ts';

export type ElectionKind = 'parliament' | 'senate' | 'presidential';

/** Назви й кольори на момент виборів: архів показується правильно навіть після змін реєстру. */
export interface RegistrySnapshot {
  parties: Record<string, { name: string; color: string }>;
  people: Record<string, { name: string }>;
  regions: Record<string, { name: string; population: number }>;
  headOfStateTitle: string;
}

export function registrySnapshot(parties: readonly Party[], people: readonly Person[], regions: readonly Region[], headOfStateTitle: string): RegistrySnapshot {
  return {
    parties: Object.fromEntries(parties.map((party) => [party.id, { name: party.name, color: party.color }])),
    people: Object.fromEntries(people.map((person) => [person.id, { name: person.name }])),
    regions: Object.fromEntries(regions.map((region) => [region.id, { name: region.name, population: region.population }])),
    headOfStateTitle,
  };
}

export interface ElectionSummary {
  id: string;
  kind: ElectionKind;
  seed: number;
  heldAt: number;
  status: string;
  totalSeats: number | null;
  winnerPersonId: string | null;
  winnerPartyId: string | null;
  engineVersion: number;
}

export interface StoredElection<T> {
  summary: ElectionSummary;
  snapshot: RegistrySnapshot;
  result: T;
}

const fmt = new Intl.NumberFormat('uk-UA', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

function partyName(snapshot: RegistrySnapshot, id: string): string {
  return snapshot.parties[id]?.name ?? id;
}

function personName(snapshot: RegistrySnapshot, id: string): string {
  return snapshot.people[id]?.name ?? id;
}

/** Текст журналу подій про парламентські вибори. */
export function parliamentNews(result: ParliamentResult, snapshot: RegistrySnapshot): { title: string; body: string } {
  const leader = seatLeaders(result)[0];
  const majority = simpleMajority(result.totalSeats);
  const turnout = fmt.format(result.national.turnout * 100);
  if (!leader || leader.seats === 0) {
    return { title: 'Вибори до Палати Делегацій', body: `Місця не розподілено: жодна партія не отримала голосів. Явка ${turnout} %.` };
  }
  const control =
    leader.seats >= majority
      ? `має абсолютну більшість (потрібно ${majority})`
      : `не має власної більшості (потрібно ${majority}), потрібна коаліція`;
  return {
    title: 'Вибори до Палати Делегацій',
    body: `Найбільше місць отримала «${partyName(snapshot, leader.partyId)}»: ${leader.seats} із ${result.totalSeats}, вона ${control}. Явка ${turnout} %.`,
  };
}

export function senateNews(result: SenateResult, snapshot: RegistrySnapshot): { title: string; body: string } {
  const leaders = result.partyOrder
    .map((partyId) => ({ partyId, seats: result.seats[partyId] ?? 0 }))
    .sort((a, b) => b.seats - a.seats);
  const top = leaders[0];
  const split = result.regions.filter((region) => region.split).length;
  return {
    title: 'Вибори до Сенату Рівних',
    body: top
      ? `Сенат із ${result.totalSeats} місць сформовано. Найбільша фракція «${partyName(snapshot, top.partyId)}» має ${top.seats}. Регіонів, де місця розділили різні партії: ${split}.`
      : `Сенат із ${result.totalSeats} місць сформовано.`,
  };
}

export function presidentialNews(result: PresidentialResult, snapshot: RegistrySnapshot): { title: string; body: string } {
  const last = result.rounds[result.rounds.length - 1];
  const share = last ? fmt.format(last.shares[result.winnerId] ?? 0) : '0,0';
  const party = result.winnerPartyId ? ` («${partyName(snapshot, result.winnerPartyId)}»)` : '';
  return {
    title: `Вибори: ${snapshot.headOfStateTitle}`,
    body: `Переможець виборів на посаду «${snapshot.headOfStateTitle}»: ${personName(snapshot, result.winnerId)}${party}. Турів: ${result.rounds.length}, у вирішальному ${share} % голосів.`,
  };
}

interface Built {
  statements: Statement[];
  undo: Statement[];
  id: string;
}

export class ElectionStore {
  readonly #ctx: ServiceContext;
  readonly #journal: Journal;

  constructor(ctx: ServiceContext, journal: Journal) {
    this.#ctx = ctx;
    this.#journal = journal;
  }

  async commitParliament(result: ParliamentResult, snapshot: RegistrySnapshot): Promise<string> {
    const now = this.#ctx.now();
    const id = this.#ctx.newId(now);
    const statements: Statement[] = [
      this.#insertElection(id, 'parliament', result.seed, now, result.totalSeats, null, null, JSON.stringify(result.rules), JSON.stringify(result.godMode), snapshot, result),
    ];
    for (const region of result.regions) {
      for (const partyId of result.partyOrder) {
        statements.push({
          sql: "INSERT INTO election_regional (election_id, region_id, round, subject_kind, subject_id, votes, seats) VALUES (?, ?, 1, 'party', ?, ?, ?)",
          params: [id, region.regionId, partyId, region.votes[partyId] ?? 0, region.seats[partyId] ?? 0],
        });
      }
    }
    for (const partyId of result.partyOrder) {
      statements.push({
        sql: 'INSERT INTO election_party_status (election_id, party_id, seats, status, loyalty) VALUES (?, ?, ?, NULL, NULL)',
        params: [id, partyId, result.national.seats[partyId] ?? 0],
      });
    }
    const news = parliamentNews(result, snapshot);
    return this.#finish({ statements, undo: [], id }, 'election.parliament', 'Вибори до Палати Делегацій', news, 'election', now);
  }

  async commitSenate(result: SenateResult, snapshot: RegistrySnapshot): Promise<string> {
    const now = this.#ctx.now();
    const id = this.#ctx.newId(now);
    const statements: Statement[] = [
      this.#insertElection(id, 'senate', result.seed, now, result.totalSeats, null, null, JSON.stringify(result.rules), JSON.stringify(result.godMode), snapshot, result),
    ];
    for (const region of result.regions) {
      for (const partyId of result.partyOrder) {
        statements.push({
          sql: "INSERT INTO election_regional (election_id, region_id, round, subject_kind, subject_id, votes, seats) VALUES (?, ?, 1, 'party', ?, ?, ?)",
          params: [id, region.regionId, partyId, region.votes[partyId] ?? 0, region.seats[partyId] ?? 0],
        });
      }
      region.senators.forEach((partyId, index) => {
        statements.push({
          sql: 'INSERT INTO election_senate_seats (election_id, region_id, seat_no, party_id) VALUES (?, ?, ?, ?)',
          params: [id, region.regionId, index + 1, partyId],
        });
      });
    }
    return this.#finish({ statements, undo: [], id }, 'election.senate', 'Вибори до Сенату Рівних', senateNews(result, snapshot), 'senate', now);
  }

  async commitPresidential(result: PresidentialResult, snapshot: RegistrySnapshot): Promise<string> {
    const now = this.#ctx.now();
    const id = this.#ctx.newId(now);
    const statements: Statement[] = [
      this.#insertElection(id, 'presidential', result.seed, now, null, result.winnerId, result.winnerPartyId, JSON.stringify(result.rules), JSON.stringify(result.godMode), snapshot, result),
    ];
    for (const round of result.rounds) {
      for (const [regionId, regional] of Object.entries(round.regions)) {
        for (const personId of round.candidateIds) {
          statements.push({
            sql: "INSERT INTO election_regional (election_id, region_id, round, subject_kind, subject_id, votes, seats) VALUES (?, ?, ?, 'person', ?, ?, 0)",
            params: [id, regionId, round.round, personId, regional.votes[personId] ?? 0],
          });
        }
      }
    }
    return this.#finish({ statements, undo: [], id }, 'election.presidential', `Вибори: ${snapshot.headOfStateTitle}`, presidentialNews(result, snapshot), 'election', now);
  }

  #insertElection(
    id: string,
    kind: ElectionKind,
    seed: number,
    now: number,
    totalSeats: number | null,
    winnerPersonId: string | null,
    winnerPartyId: string | null,
    rulesJson: string,
    overridesJson: string,
    snapshot: RegistrySnapshot,
    result: unknown,
  ): Statement {
    return {
      sql: `INSERT INTO elections (id, kind, seed, held_at, status, total_seats, government_formed, winner_person_id, winner_party_id,
              ruleset_json, overrides_json, snapshot_json, created_at, result_json, engine_version)
            VALUES (?, ?, ?, ?, 'committed', ?, 0, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [id, kind, seed, now, totalSeats, winnerPersonId, winnerPartyId, rulesJson, overridesJson, JSON.stringify(snapshot), now, JSON.stringify(result), ENGINE_VERSION],
    };
  }

  async #finish(built: Built, action: string, summary: string, news: { title: string; body: string }, eventKind: string, now: number): Promise<string> {
    const eventId = this.#ctx.newId(now);
    const forward: Statement[] = [
      ...built.statements,
      {
        sql: 'INSERT INTO events (id, occurred_at, kind, title, body, pinned, ref_kind, ref_id, payload_json) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)',
        params: [eventId, now, eventKind, news.title, news.body, 'election', built.id, JSON.stringify({ electionId: built.id })],
      },
    ];
    const undo: Statement[] = [
      { sql: 'DELETE FROM events WHERE id = ?', params: [eventId] },
      { sql: 'DELETE FROM elections WHERE id = ?', params: [built.id] },
    ];
    await this.#journal.record({ action, summary, forward, undo });
    return built.id;
  }

  async list(kind?: ElectionKind): Promise<ElectionSummary[]> {
    const rows = kind
      ? await this.#ctx.db.select('SELECT * FROM elections WHERE kind = ? ORDER BY held_at DESC, id DESC', [kind])
      : await this.#ctx.db.select('SELECT * FROM elections ORDER BY held_at DESC, id DESC');
    return rows.map((row) => ({
      id: text(row.id),
      kind: text(row.kind) as ElectionKind,
      seed: num(row.seed),
      heldAt: num(row.held_at),
      status: text(row.status),
      totalSeats: row.total_seats === null ? null : num(row.total_seats),
      winnerPersonId: textOrNull(row.winner_person_id),
      winnerPartyId: textOrNull(row.winner_party_id),
      engineVersion: num(row.engine_version),
    }));
  }

  async latest(kind: ElectionKind): Promise<ElectionSummary | null> {
    return (await this.list(kind))[0] ?? null;
  }

  async load<T extends ParliamentResult | SenateResult | PresidentialResult>(id: string): Promise<StoredElection<T> | null> {
    const rows = await this.#ctx.db.select('SELECT * FROM elections WHERE id = ?', [id]);
    const row = rows[0];
    if (!row) return null;
    const summary = (await this.list()).find((entry) => entry.id === id);
    if (!summary) return null;
    return { summary, snapshot: JSON.parse(text(row.snapshot_json)) as RegistrySnapshot, result: JSON.parse(text(row.result_json)) as T };
  }

  /** Видаляє вибори з можливістю скасування: усі дочірні рядки й посилання з голосувань відновлюються. */
  async remove(id: string): Promise<boolean> {
    const election = await this.#ctx.db.select('SELECT * FROM elections WHERE id = ?', [id]);
    if (election.length === 0) return false;
    const undo = await this.#captureElection(id);
    const kind = text(election[0]?.kind);
    await this.#journal.record({
      action: 'election.remove',
      summary: `Видалення виборів (${kind})`,
      forward: [{ sql: 'DELETE FROM elections WHERE id = ?', params: [id] }],
      undo,
    });
    return true;
  }

  /** Видаляє всі вибори одного виду. Повертає кількість видалених. */
  async clear(kind: ElectionKind): Promise<number> {
    const ids = (await this.list(kind)).map((entry) => entry.id);
    if (ids.length === 0) return 0;
    const undo: Statement[] = [];
    for (const id of ids) undo.push(...(await this.#captureElection(id)));
    await this.#journal.record({
      action: 'election.clear',
      summary: `Очищення архіву виборів (${kind}): ${ids.length}`,
      forward: ids.map((id) => ({ sql: 'DELETE FROM elections WHERE id = ?', params: [id] })),
      undo,
    });
    return ids.length;
  }

  async #captureElection(id: string): Promise<Statement[]> {
    const db = this.#ctx.db;
    const [election, regional, status, senate, linkedVotes] = await Promise.all([
      db.select('SELECT * FROM elections WHERE id = ?', [id]),
      db.select('SELECT * FROM election_regional WHERE election_id = ?', [id]),
      db.select('SELECT * FROM election_party_status WHERE election_id = ?', [id]),
      db.select('SELECT * FROM election_senate_seats WHERE election_id = ?', [id]),
      db.select('SELECT id, parliament_election_id, president_election_id FROM votes WHERE parliament_election_id = ? OR president_election_id = ?', [id, id]),
    ]);
    const statements: Statement[] = [];
    for (const row of election) statements.push(insertFromRow('elections', row));
    for (const row of regional) statements.push(insertFromRow('election_regional', row));
    for (const row of status) statements.push(insertFromRow('election_party_status', row));
    for (const row of senate) statements.push(insertFromRow('election_senate_seats', row));
    for (const row of linkedVotes) {
      statements.push({
        sql: 'UPDATE votes SET parliament_election_id = ?, president_election_id = ? WHERE id = ?',
        params: [textOrNull(row.parliament_election_id), textOrNull(row.president_election_id), text(row.id)],
      });
    }
    return statements;
  }
}

/** INSERT, що точно відтворює прочитаний рядок (для Undo видалення). */
export function insertFromRow(table: string, row: Record<string, unknown>): Statement {
  const columns = Object.keys(row);
  return {
    sql: `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
    params: columns.map((column) => {
      const value = row[column];
      if (value === null || value === undefined) return null;
      if (typeof value === 'number' || typeof value === 'string') return value;
      if (typeof value === 'object' && '__blob' in (value as object)) return value as { __blob: string };
      return String(value);
    }),
  };
}

