import {
  DEFAULT_WORLD_DATE,
  addDays,
  applyShiftToPopularity,
  isValidIsoDate,
} from '../engine/calendar.ts';
import type { CampaignEventDraw, CampaignMilestone, MilestoneKind, PollResult } from '../engine/calendar.ts';
import type { Statement } from '../lib/db-types.ts';
import { insertFromRow } from './election-store.ts';
import { Journal } from './journal.ts';
import { num, text, textOrNull } from './port.ts';
import type { ServiceContext } from './port.ts';

export const CALENDAR_KEY = 'campaign.calendar';
export const POLLS_KEY = 'campaign.polls';

export interface CalendarState {
  worldDate: string;
  milestones: CampaignMilestone[];
  polls: PollResult[];
}

export class CalendarError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CalendarError';
  }
}

function parseMilestones(raw: string | null): CampaignMilestone[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((entry): entry is Record<string, unknown> => typeof entry === 'object' && entry !== null)
      .map((entry) => ({
        id: String(entry.id ?? ''),
        date: String(entry.date ?? DEFAULT_WORLD_DATE),
        kind: (['election', 'poll', 'debate', 'event', 'custom'].includes(String(entry.kind))
          ? String(entry.kind)
          : 'custom') as MilestoneKind,
        title: String(entry.title ?? ''),
        note: String(entry.note ?? ''),
        done: entry.done === true,
      }))
      .filter((m) => m.id && m.title)
      .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  } catch {
    return [];
  }
}

function parsePolls(raw: string | null): PollResult[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((entry): entry is Record<string, unknown> => typeof entry === 'object' && entry !== null)
      .map((entry) => ({
        id: String(entry.id ?? ''),
        date: String(entry.date ?? DEFAULT_WORLD_DATE),
        seed: Number(entry.seed ?? 0),
        marginOfError: Number(entry.marginOfError ?? 2.5),
        sampleSize: Number(entry.sampleSize ?? 2000),
        shares: typeof entry.shares === 'object' && entry.shares !== null ? (entry.shares as Record<string, number>) : {},
        note: String(entry.note ?? ''),
      }))
      .filter((p) => p.id)
      .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  } catch {
    return [];
  }
}

function settingStatement(key: string, value: unknown, now: number): Statement {
  return {
    sql: 'INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at',
    params: [key, JSON.stringify(value), now],
  };
}

/**
 * Сервіс кампанії: ігрова дата (world_state.world_date), події календаря, опитування та події кампанії.
 * Усі зміни записуються в журнал дій (Undo/Redo).
 */
export class CalendarService {
  readonly #ctx: ServiceContext;
  readonly #journal: Journal;

  constructor(ctx: ServiceContext, journal: Journal) {
    this.#ctx = ctx;
    this.#journal = journal;
  }

  async load(): Promise<CalendarState> {
    const db = this.#ctx.db;
    const [stateRows, calRows, pollRows] = await Promise.all([
      db.select('SELECT world_date FROM world_state WHERE id = 1'),
      db.select('SELECT value_json FROM settings WHERE key = ?', [CALENDAR_KEY]),
      db.select('SELECT value_json FROM settings WHERE key = ?', [POLLS_KEY]),
    ]);
    const rawDate = stateRows[0] ? textOrNull(stateRows[0].world_date) : null;
    return {
      worldDate: rawDate && isValidIsoDate(rawDate) ? rawDate : DEFAULT_WORLD_DATE,
      milestones: parseMilestones(calRows[0] ? text(calRows[0].value_json) : null),
      polls: parsePolls(pollRows[0] ? text(pollRows[0].value_json) : null),
    };
  }

  async #rawSetting(key: string): Promise<string | null> {
    const rows = await this.#ctx.db.select('SELECT value_json FROM settings WHERE key = ?', [key]);
    return rows[0] ? text(rows[0].value_json) : null;
  }

  async setWorldDate(nextDate: string): Promise<string> {
    if (!isValidIsoDate(nextDate)) throw new CalendarError('Некоректна дата (очікується РРРР-ММ-ДД)');
    const prevRows = await this.#ctx.db.select('SELECT world_date FROM world_state WHERE id = 1');
    const prev = prevRows[0] ? textOrNull(prevRows[0].world_date) : null;
    const now = this.#ctx.now();
    await this.#journal.record({
      action: 'calendar.date',
      summary: `Дата світу: ${nextDate}`,
      forward: [{ sql: 'UPDATE world_state SET world_date = ?, updated_at = ? WHERE id = 1', params: [nextDate, now] }],
      undo: [{ sql: 'UPDATE world_state SET world_date = ?, updated_at = ? WHERE id = 1', params: [prev, now] }],
    });
    return nextDate;
  }

  async advanceDays(days: number): Promise<string> {
    if (!Number.isInteger(days) || days === 0) throw new CalendarError('Кількість днів має бути ненульовим цілим числом');
    const current = await this.load();
    const nextDate = addDays(current.worldDate, days);
    return this.setWorldDate(nextDate);
  }

  async addMilestone(input: { date: string; kind: MilestoneKind; title: string; note?: string }): Promise<string> {
    const title = input.title.trim();
    if (!title) throw new CalendarError('Введіть назву події календаря');
    if (!isValidIsoDate(input.date)) throw new CalendarError('Некоректна дата події');

    const now = this.#ctx.now();
    const id = this.#ctx.newId(now);
    const prevRaw = await this.#rawSetting(CALENDAR_KEY);
    const prevList = parseMilestones(prevRaw);
    const nextList: CampaignMilestone[] = [
      ...prevList,
      { id, date: input.date, kind: input.kind, title, note: (input.note ?? '').trim(), done: false },
    ].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));

    await this.#journal.record({
      action: 'calendar.milestone_add',
      summary: `Подія календаря: «${title}»`,
      forward: [settingStatement(CALENDAR_KEY, nextList, now)],
      undo: [
        prevRaw === null
          ? { sql: 'DELETE FROM settings WHERE key = ?', params: [CALENDAR_KEY] }
          : settingStatement(CALENDAR_KEY, prevList, now),
      ],
    });
    return id;
  }

  async toggleMilestone(id: string): Promise<void> {
    const now = this.#ctx.now();
    const prevRaw = await this.#rawSetting(CALENDAR_KEY);
    const prevList = parseMilestones(prevRaw);
    const target = prevList.find((m) => m.id === id);
    if (!target) throw new CalendarError('Подію календаря не знайдено');
    const nextList = prevList.map((m) => (m.id === id ? { ...m, done: !m.done } : m));

    await this.#journal.record({
      action: 'calendar.milestone_toggle',
      summary: `${target.done ? 'Відкрито' : 'Виконано'}: «${target.title}»`,
      forward: [settingStatement(CALENDAR_KEY, nextList, now)],
      undo: [settingStatement(CALENDAR_KEY, prevList, now)],
    });
  }

  async removeMilestone(id: string): Promise<void> {
    const now = this.#ctx.now();
    const prevRaw = await this.#rawSetting(CALENDAR_KEY);
    const prevList = parseMilestones(prevRaw);
    const target = prevList.find((m) => m.id === id);
    if (!target) throw new CalendarError('Подію календаря не знайдено');
    const nextList = prevList.filter((m) => m.id !== id);

    await this.#journal.record({
      action: 'calendar.milestone_remove',
      summary: `Видалено подію календаря: «${target.title}»`,
      forward: [settingStatement(CALENDAR_KEY, nextList, now)],
      undo: [settingStatement(CALENDAR_KEY, prevList, now)],
    });
  }

  async recordPoll(poll: PollResult, partyNames: Readonly<Record<string, string>> = {}): Promise<void> {
    const now = this.#ctx.now();
    const prevRaw = await this.#rawSetting(POLLS_KEY);
    const prevList = parsePolls(prevRaw);
    const nextList = [...prevList, poll].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));

    const top = Object.entries(poll.shares)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([id, val]) => `${partyNames[id] ?? id}: ${val.toFixed(1)}%`)
      .join(', ');
    const eventId = this.#ctx.newId(now);

    await this.#journal.record({
      action: 'campaign.poll',
      summary: `Опитування (${poll.date})`,
      forward: [
        settingStatement(POLLS_KEY, nextList, now),
        {
          sql: "INSERT INTO events (id, occurred_at, world_date, kind, title, body, pinned, payload_json) VALUES (?, ?, ?, 'publication', ?, ?, 0, ?)",
          params: [
            eventId,
            now,
            poll.date,
            `Опитування громадської думки (${poll.date})`,
            `Вибірка: ${poll.sampleSize}, похибка ±${poll.marginOfError.toFixed(1)} п. п. Лідери: ${top || '—'}.${poll.note ? ` ${poll.note}` : ''}`,
            JSON.stringify({ pollId: poll.id }),
          ],
        },
      ],
      undo: [
        prevRaw === null
          ? { sql: 'DELETE FROM settings WHERE key = ?', params: [POLLS_KEY] }
          : settingStatement(POLLS_KEY, prevList, now),
        { sql: 'DELETE FROM events WHERE id = ?', params: [eventId] },
      ],
    });
  }

  async removePoll(id: string): Promise<void> {
    const now = this.#ctx.now();
    const prevRaw = await this.#rawSetting(POLLS_KEY);
    const prevList = parsePolls(prevRaw);
    const target = prevList.find((p) => p.id === id);
    if (!target) throw new CalendarError('Опитування не знайдено');
    const nextList = prevList.filter((p) => p.id !== id);

    await this.#journal.record({
      action: 'campaign.poll_remove',
      summary: `Видалено опитування (${target.date})`,
      forward: [settingStatement(POLLS_KEY, nextList, now)],
      undo: [settingStatement(POLLS_KEY, prevList, now)],
    });
  }

  /**
   * Застосовує подію кампанії: або лише записує в журнал, або також коригує популярність партії
   * (в одному регіоні чи по всій країні) з повним Undo/Redo.
   */
  async applyCampaignEvent(
    draw: CampaignEventDraw,
    options: { applyToPopularity: boolean; worldDate: string; partyName: string; regionName?: string | null; title?: string; body?: string },
  ): Promise<void> {
    const db = this.#ctx.db;
    const now = this.#ctx.now();
    const eventId = this.#ctx.newId(now);
    const forward: Statement[] = [];
    const undo: Statement[] = [];

    if (options.applyToPopularity) {
      const partyRows = await db.select('SELECT id FROM parties WHERE active = 1 ORDER BY sort_order, id');
      const partyIds = partyRows.map((row) => text(row.id));
      const targetRegionIds =
        draw.scope === 'region' && draw.regionId
          ? [draw.regionId]
          : (await db.select('SELECT id FROM regions ORDER BY id')).map((row) => text(row.id));

      for (const regionId of targetRegionIds) {
        const prevRows = await db.select('SELECT * FROM region_party_popularity WHERE region_id = ?', [regionId]);
        const currentPop: Record<string, number> = {};
        for (const row of prevRows) currentPop[text(row.party_id)] = num(row.popularity);
        const nextPop = applyShiftToPopularity(currentPop, partyIds, draw.partyId, draw.deltaPp);

        forward.push({ sql: 'DELETE FROM region_party_popularity WHERE region_id = ?', params: [regionId] });
        for (const [partyId, value] of Object.entries(nextPop)) {
          forward.push({
            sql: 'INSERT INTO region_party_popularity (region_id, party_id, popularity) VALUES (?, ?, ?)',
            params: [regionId, partyId, value],
          });
        }
        undo.push({ sql: 'DELETE FROM region_party_popularity WHERE region_id = ?', params: [regionId] });
        for (const row of prevRows) undo.push(insertFromRow('region_party_popularity', row));
      }
    }

    const title = options.title ?? draw.titleUk;
    const signed = `${draw.deltaPp > 0 ? '+' : ''}${draw.deltaPp} п. п.`;
    const scopeText = draw.scope === 'region' && options.regionName ? ` (${options.regionName})` : ' (уся країна)';
    const effectNote = options.applyToPopularity ? ` Ефект: ${options.partyName} ${signed}${scopeText}.` : ' (Без зміни рейтингів.)';
    forward.push({
      sql: "INSERT INTO events (id, occurred_at, world_date, kind, title, body, pinned, payload_json) VALUES (?, ?, ?, 'publication', ?, ?, 0, ?)",
      params: [eventId, now, options.worldDate, title, `${options.body ?? draw.bodyUk}${effectNote}`, JSON.stringify({ templateId: draw.templateId, partyId: draw.partyId, deltaPp: draw.deltaPp })],
    });
    undo.push({ sql: 'DELETE FROM events WHERE id = ?', params: [eventId] });

    await this.#journal.record({
      action: 'campaign.event',
      summary: `Подія кампанії: «${title}»`,
      forward,
      undo,
    });
  }
}
