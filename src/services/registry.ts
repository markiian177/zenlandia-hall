import { largestRemainder } from '../engine/apportion.ts';
import { flattenPath } from '../engine/geometry.ts';
import type { RelationKind } from '../engine/types.ts';
import { parseViewBox } from '../engine/viewbox.ts';
import { bytesToBase64 } from '../lib/base64.ts';
import type { Statement } from '../lib/db-types.ts';
import { insertFromRow } from './election-store.ts';
import { Journal } from './journal.ts';
import { num, text, textOrNull } from './port.ts';
import type { ServiceContext } from './port.ts';

export class RegistryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RegistryError';
  }
}

export interface AssetPayload {
  mime: string;
  bytes: Uint8Array;
  origin?: string;
}

export interface PartyInput {
  name: string;
  leaderId: string | null;
  color: string;
  economic: number;
  social: number;
  active?: boolean;
  flag?: AssetPayload | null;
  clearFlag?: boolean;
}

export interface PersonInput {
  name: string;
  photo?: AssetPayload | null;
  clearPhoto?: boolean;
}

export interface RegionInput {
  name: string;
  population: number;
  description: string;
  nativeLeaderId: string | null;
  isCapital: boolean;
  pathD: string;
  popularity?: Record<string, number>;
  normalizePopularity?: boolean;
}

const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;

function cleanName(raw: string, label: string): string {
  const name = raw.trim();
  if (!name) throw new RegistryError(`${label}: назва не може бути порожньою`);
  if (name.length > 120) throw new RegistryError(`${label}: назва задовга (максимум 120 символів)`);
  return name;
}

function validateColor(raw: string): string {
  const color = raw.trim().toUpperCase();
  if (!HEX_COLOR.test(color)) throw new RegistryError('Колір партії має бути у форматі #RRGGBB');
  return color;
}

function validateAxis(value: number, label: string): number {
  if (!Number.isFinite(value) || value < -10 || value > 10) {
    throw new RegistryError(`${label}: значення має бути в межах від −10 до +10`);
  }
  return Math.round(value * 100) / 100;
}

function validatePopulation(value: number): number {
  if (!Number.isFinite(value) || value < 0 || !Number.isInteger(value)) {
    throw new RegistryError('Населення має бути невід’ємним цілим числом');
  }
  return value;
}

function validatePathD(raw: string): string {
  const d = raw.trim();
  if (!d) return '';
  try {
    flattenPath(d);
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'невідома помилка';
    throw new RegistryError(`Некоректний SVG-контур: ${reason}`);
  }
  return d;
}

function assetInsert(id: string, kind: 'person' | 'flag' | 'news' | 'map' | 'other', payload: AssetPayload, now: number): Statement {
  return {
    sql: 'INSERT INTO assets (id, kind, mime, bytes, sha256, origin, created_at) VALUES (?, ?, ?, ?, NULL, ?, ?)',
    params: [id, kind, payload.mime, { __blob: bytesToBase64(payload.bytes) }, payload.origin ?? null, now],
  };
}

function normalizeMap(popularity: Readonly<Record<string, number>>): Record<string, number> {
  const entries = Object.entries(popularity).map(([partyId, value]) => {
    if (!Number.isFinite(value) || value < 0 || value > 100) {
      throw new RegistryError('Популярність партії має бути від 0 до 100 %');
    }
    return { partyId, value };
  });
  const positive = entries.filter((entry) => entry.value > 0);
  if (positive.length === 0) return Object.fromEntries(entries.map((entry) => [entry.partyId, 0]));
  const hundredths = largestRemainder(positive.map((entry) => entry.value), 10_000);
  const out: Record<string, number> = Object.fromEntries(entries.map((entry) => [entry.partyId, 0]));
  positive.forEach((entry, index) => {
    out[entry.partyId] = (hundredths[index] ?? 0) / 100;
  });
  return out;
}

function rawMap(popularity: Readonly<Record<string, number>>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [partyId, value] of Object.entries(popularity)) {
    if (!Number.isFinite(value) || value < 0 || value > 100) {
      throw new RegistryError('Популярність партії має бути від 0 до 100 %');
    }
    out[partyId] = Math.round(value * 100) / 100;
  }
  return out;
}

/**
 * Сервіс редагування реєстру світу: партії, політики, регіони, стосунки, контури карти та зображення.
 * Усі зміни записуються через журнал дій (повне Undo/Redo однією транзакцією).
 */
export class RegistryService {
  readonly #ctx: ServiceContext;
  readonly #journal: Journal;

  constructor(ctx: ServiceContext, journal: Journal) {
    this.#ctx = ctx;
    this.#journal = journal;
  }

  // -------------------------------------------------------------------------------------------
  // Партії
  // -------------------------------------------------------------------------------------------

  async createParty(input: PartyInput): Promise<string> {
    const db = this.#ctx.db;
    const now = this.#ctx.now();
    const id = this.#ctx.newId(now);
    const name = cleanName(input.name, 'Партія');
    const color = validateColor(input.color);
    const economic = validateAxis(input.economic, 'Економічна вісь');
    const social = validateAxis(input.social, 'Соціальна вісь');
    const active = input.active === false ? 0 : 1;

    const maxOrder = num((await db.select('SELECT COALESCE(MAX(sort_order), -1) AS m FROM parties'))[0]?.m);
    const forward: Statement[] = [];
    const undo: Statement[] = [];

    let flagAssetId: string | null = null;
    if (input.flag) {
      flagAssetId = `flag:${id}:${this.#ctx.newId(now)}`;
      forward.push(assetInsert(flagAssetId, 'flag', input.flag, now));
    }

    forward.push({
      sql: 'INSERT INTO parties (id, name, leader_id, color, flag_asset_id, economic, social, active, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      params: [id, name, input.leaderId ?? null, color, flagAssetId, economic, social, active, maxOrder + 1, now],
    });
    undo.push({ sql: 'DELETE FROM parties WHERE id = ?', params: [id] });
    if (flagAssetId) undo.push({ sql: 'DELETE FROM assets WHERE id = ?', params: [flagAssetId] });

    await this.#journal.record({
      action: 'party.create',
      summary: `Створено партію «${name}»`,
      forward,
      undo,
    });
    return id;
  }

  async updateParty(id: string, patch: Partial<PartyInput>): Promise<void> {
    const db = this.#ctx.db;
    const rows = await db.select('SELECT * FROM parties WHERE id = ?', [id]);
    const before = rows[0];
    if (!before) throw new RegistryError('Партію не знайдено');

    const now = this.#ctx.now();
    const name = patch.name !== undefined ? cleanName(patch.name, 'Партія') : text(before.name);
    const leaderId = patch.leaderId !== undefined ? patch.leaderId : textOrNull(before.leader_id);
    const color = patch.color !== undefined ? validateColor(patch.color) : text(before.color);
    const economic = patch.economic !== undefined ? validateAxis(patch.economic, 'Економічна вісь') : num(before.economic);
    const social = patch.social !== undefined ? validateAxis(patch.social, 'Соціальна вісь') : num(before.social);
    const active = patch.active !== undefined ? (patch.active ? 1 : 0) : num(before.active);

    const prevFlagAssetId = textOrNull(before.flag_asset_id);
    let nextFlagAssetId = prevFlagAssetId;
    let newAssetId: string | null = null;

    const forward: Statement[] = [];
    const undo: Statement[] = [];

    if (patch.flag) {
      newAssetId = `flag:${id}:${this.#ctx.newId(now)}`;
      nextFlagAssetId = newAssetId;
      forward.push(assetInsert(newAssetId, 'flag', patch.flag, now));
    } else if (patch.clearFlag) {
      nextFlagAssetId = null;
    }

    forward.push({
      sql: 'UPDATE parties SET name = ?, leader_id = ?, color = ?, flag_asset_id = ?, economic = ?, social = ?, active = ? WHERE id = ?',
      params: [name, leaderId, color, nextFlagAssetId, economic, social, active, id],
    });
    undo.push({
      sql: 'UPDATE parties SET name = ?, leader_id = ?, color = ?, flag_asset_id = ?, economic = ?, social = ?, active = ? WHERE id = ?',
      params: [
        text(before.name),
        textOrNull(before.leader_id),
        text(before.color),
        prevFlagAssetId,
        num(before.economic),
        num(before.social),
        num(before.active),
        id,
      ],
    });
    if (newAssetId) undo.push({ sql: 'DELETE FROM assets WHERE id = ?', params: [newAssetId] });

    await this.#journal.record({
      action: 'party.update',
      summary: `Змінено партію «${name}»`,
      forward,
      undo,
    });
  }

  async deleteParty(id: string): Promise<void> {
    const db = this.#ctx.db;
    const rows = await db.select('SELECT * FROM parties WHERE id = ?', [id]);
    const before = rows[0];
    if (!before) throw new RegistryError('Партію не знайдено');

    const [relations, popularity, stateRows] = await Promise.all([
      db.select('SELECT * FROM party_relations WHERE from_party_id = ? OR to_party_id = ?', [id, id]),
      db.select('SELECT * FROM region_party_popularity WHERE party_id = ?', [id]),
      db.select('SELECT ruling_party_id FROM world_state WHERE id = 1'),
    ]);

    const affectedRegions = [...new Set(popularity.map((row) => text(row.region_id)))];
    const forward: Statement[] = [{ sql: 'DELETE FROM parties WHERE id = ?', params: [id] }];
    const undo: Statement[] = [insertFromRow('parties', before)];

    // Нормалізуємо залишкову популярність у зачеплених регіонах, якщо там лишились інші партії.
    for (const regionId of affectedRegions) {
      const regionRows = await db.select(
        'SELECT party_id, popularity FROM region_party_popularity WHERE region_id = ? AND party_id <> ? ORDER BY party_id',
        [regionId, id],
      );
      const sum = regionRows.reduce((acc, row) => acc + num(row.popularity), 0);
      if (sum > 0 && Math.abs(sum - 100) > 0.01) {
        const hundredths = largestRemainder(regionRows.map((row) => num(row.popularity)), 10_000);
        regionRows.forEach((row, index) => {
          forward.push({
            sql: 'UPDATE region_party_popularity SET popularity = ? WHERE region_id = ? AND party_id = ?',
            params: [(hundredths[index] ?? 0) / 100, regionId, text(row.party_id)],
          });
          undo.push({
            sql: 'UPDATE region_party_popularity SET popularity = ? WHERE region_id = ? AND party_id = ?',
            params: [num(row.popularity), regionId, text(row.party_id)],
          });
        });
      }
    }

    for (const rel of relations) undo.push(insertFromRow('party_relations', rel));
    for (const pop of popularity) undo.push(insertFromRow('region_party_popularity', pop));

    if (stateRows[0] && textOrNull(stateRows[0].ruling_party_id) === id) {
      undo.push({ sql: 'UPDATE world_state SET ruling_party_id = ? WHERE id = 1', params: [id] });
    }

    await this.#journal.record({
      action: 'party.delete',
      summary: `Видалено партію «${text(before.name)}»`,
      forward,
      undo,
    });
  }

  // -------------------------------------------------------------------------------------------
  // Політики
  // -------------------------------------------------------------------------------------------

  async createPerson(input: PersonInput): Promise<string> {
    const db = this.#ctx.db;
    const now = this.#ctx.now();
    const id = this.#ctx.newId(now);
    const name = cleanName(input.name, 'Політик');
    const maxOrder = num((await db.select('SELECT COALESCE(MAX(sort_order), -1) AS m FROM people'))[0]?.m);

    const forward: Statement[] = [];
    const undo: Statement[] = [];
    let photoAssetId: string | null = null;
    if (input.photo) {
      photoAssetId = `person:${id}:${this.#ctx.newId(now)}`;
      forward.push(assetInsert(photoAssetId, 'person', input.photo, now));
    }

    forward.push({
      sql: 'INSERT INTO people (id, name, photo_asset_id, large_photo_asset_id, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      params: [id, name, photoAssetId, photoAssetId, maxOrder + 1, now],
    });
    undo.push({ sql: 'DELETE FROM people WHERE id = ?', params: [id] });
    if (photoAssetId) undo.push({ sql: 'DELETE FROM assets WHERE id = ?', params: [photoAssetId] });

    await this.#journal.record({
      action: 'person.create',
      summary: `Додано політика «${name}»`,
      forward,
      undo,
    });
    return id;
  }

  async updatePerson(id: string, patch: Partial<PersonInput>): Promise<void> {
    const db = this.#ctx.db;
    const rows = await db.select('SELECT * FROM people WHERE id = ?', [id]);
    const before = rows[0];
    if (!before) throw new RegistryError('Політика не знайдено');

    const now = this.#ctx.now();
    const name = patch.name !== undefined ? cleanName(patch.name, 'Політик') : text(before.name);
    const prevPhoto = textOrNull(before.photo_asset_id);
    const prevLarge = textOrNull(before.large_photo_asset_id);
    let nextPhoto = prevPhoto;
    let nextLarge = prevLarge;
    let newAssetId: string | null = null;

    const forward: Statement[] = [];
    const undo: Statement[] = [];

    if (patch.photo) {
      newAssetId = `person:${id}:${this.#ctx.newId(now)}`;
      nextPhoto = newAssetId;
      nextLarge = newAssetId;
      forward.push(assetInsert(newAssetId, 'person', patch.photo, now));
    } else if (patch.clearPhoto) {
      nextPhoto = null;
      nextLarge = null;
    }

    forward.push({
      sql: 'UPDATE people SET name = ?, photo_asset_id = ?, large_photo_asset_id = ? WHERE id = ?',
      params: [name, nextPhoto, nextLarge, id],
    });
    undo.push({
      sql: 'UPDATE people SET name = ?, photo_asset_id = ?, large_photo_asset_id = ? WHERE id = ?',
      params: [text(before.name), prevPhoto, prevLarge, id],
    });
    if (newAssetId) undo.push({ sql: 'DELETE FROM assets WHERE id = ?', params: [newAssetId] });

    await this.#journal.record({
      action: 'person.update',
      summary: `Змінено політика «${name}»`,
      forward,
      undo,
    });
  }

  async deletePerson(id: string): Promise<void> {
    const db = this.#ctx.db;
    const rows = await db.select('SELECT * FROM people WHERE id = ?', [id]);
    const before = rows[0];
    if (!before) throw new RegistryError('Політика не знайдено');

    const [ledParties, nativeRegions, stateRows] = await Promise.all([
      db.select('SELECT id FROM parties WHERE leader_id = ?', [id]),
      db.select('SELECT id FROM regions WHERE native_leader_id = ?', [id]),
      db.select('SELECT leader_id FROM world_state WHERE id = 1'),
    ]);

    const forward: Statement[] = [{ sql: 'DELETE FROM people WHERE id = ?', params: [id] }];
    const undo: Statement[] = [insertFromRow('people', before)];
    for (const party of ledParties) {
      undo.push({ sql: 'UPDATE parties SET leader_id = ? WHERE id = ?', params: [id, text(party.id)] });
    }
    for (const region of nativeRegions) {
      undo.push({ sql: 'UPDATE regions SET native_leader_id = ? WHERE id = ?', params: [id, text(region.id)] });
    }
    if (stateRows[0] && textOrNull(stateRows[0].leader_id) === id) {
      undo.push({ sql: 'UPDATE world_state SET leader_id = ? WHERE id = 1', params: [id] });
    }

    await this.#journal.record({
      action: 'person.delete',
      summary: `Видалено політика «${text(before.name)}»`,
      forward,
      undo,
    });
  }

  // -------------------------------------------------------------------------------------------
  // Регіони та популярність
  // -------------------------------------------------------------------------------------------

  async createRegion(input: RegionInput): Promise<string> {
    const db = this.#ctx.db;
    const now = this.#ctx.now();
    const id = this.#ctx.newId(now);
    const name = cleanName(input.name, 'Регіон');
    const population = validatePopulation(input.population);
    const description = input.description.trim();
    const pathD = validatePathD(input.pathD);
    const isCapital = input.isCapital ? 1 : 0;
    const maxOrder = num((await db.select('SELECT COALESCE(MAX(sort_order), -1) AS m FROM regions'))[0]?.m);

    const forward: Statement[] = [];
    const undo: Statement[] = [];

    if (isCapital === 1) {
      const prevCaps = await db.select('SELECT id FROM regions WHERE is_capital = 1');
      for (const cap of prevCaps) {
        const capId = text(cap.id);
        forward.push({ sql: 'UPDATE regions SET is_capital = 0 WHERE id = ?', params: [capId] });
        undo.push({ sql: 'UPDATE regions SET is_capital = 1 WHERE id = ?', params: [capId] });
      }
    }

    forward.push({
      sql: 'INSERT INTO regions (id, name, population, description, native_leader_id, is_capital, path_d, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      params: [id, name, population, description, input.nativeLeaderId ?? null, isCapital, pathD, maxOrder + 1, now],
    });
    // Undo вставляє попередню столицю ПІСЛЯ видалення нової, щоб не порушити regions_single_capital.
    const capRestoreUndo = undo.splice(0, undo.length);
    undo.push({ sql: 'DELETE FROM regions WHERE id = ?', params: [id] });
    undo.push(...capRestoreUndo);

    if (input.popularity) {
      const popMap = input.normalizePopularity === false ? rawMap(input.popularity) : normalizeMap(input.popularity);
      for (const [partyId, value] of Object.entries(popMap)) {
        if (value <= 0) continue;
        forward.push({
          sql: 'INSERT INTO region_party_popularity (region_id, party_id, popularity) VALUES (?, ?, ?)',
          params: [id, partyId, value],
        });
      }
    }

    await this.#journal.record({
      action: 'region.create',
      summary: `Створено регіон «${name}»`,
      forward,
      undo,
    });
    return id;
  }

  async updateRegion(id: string, patch: Partial<RegionInput>): Promise<void> {
    const db = this.#ctx.db;
    const rows = await db.select('SELECT * FROM regions WHERE id = ?', [id]);
    const before = rows[0];
    if (!before) throw new RegistryError('Регіон не знайдено');

    const name = patch.name !== undefined ? cleanName(patch.name, 'Регіон') : text(before.name);
    const population = patch.population !== undefined ? validatePopulation(patch.population) : num(before.population);
    const description = patch.description !== undefined ? patch.description.trim() : text(before.description);
    const nativeLeaderId = patch.nativeLeaderId !== undefined ? patch.nativeLeaderId : textOrNull(before.native_leader_id);
    const isCapital = patch.isCapital !== undefined ? (patch.isCapital ? 1 : 0) : num(before.is_capital);
    const pathD = patch.pathD !== undefined ? validatePathD(patch.pathD) : text(before.path_d);

    const forward: Statement[] = [];
    const undo: Statement[] = [];
    const prevCapsToRestore: string[] = [];

    if (isCapital === 1 && num(before.is_capital) === 0) {
      const prevCaps = await db.select('SELECT id FROM regions WHERE is_capital = 1 AND id <> ?', [id]);
      for (const cap of prevCaps) {
        const capId = text(cap.id);
        forward.push({ sql: 'UPDATE regions SET is_capital = 0 WHERE id = ?', params: [capId] });
        prevCapsToRestore.push(capId);
      }
    }

    forward.push({
      sql: 'UPDATE regions SET name = ?, population = ?, description = ?, native_leader_id = ?, is_capital = ?, path_d = ? WHERE id = ?',
      params: [name, population, description, nativeLeaderId, isCapital, pathD, id],
    });

    // Спершу знімаємо is_capital з поточного регіону в undo, потім повертаємо попередній столиці.
    undo.push({
      sql: 'UPDATE regions SET name = ?, population = ?, description = ?, native_leader_id = ?, is_capital = ?, path_d = ? WHERE id = ?',
      params: [
        text(before.name),
        num(before.population),
        text(before.description),
        textOrNull(before.native_leader_id),
        num(before.is_capital),
        text(before.path_d),
        id,
      ],
    });
    for (const capId of prevCapsToRestore) {
      undo.push({ sql: 'UPDATE regions SET is_capital = 1 WHERE id = ?', params: [capId] });
    }

    if (patch.popularity !== undefined) {
      const prevPop = await db.select('SELECT * FROM region_party_popularity WHERE region_id = ?', [id]);
      const popMap = patch.normalizePopularity === false ? rawMap(patch.popularity) : normalizeMap(patch.popularity);
      forward.push({ sql: 'DELETE FROM region_party_popularity WHERE region_id = ?', params: [id] });
      for (const [partyId, value] of Object.entries(popMap)) {
        forward.push({
          sql: 'INSERT INTO region_party_popularity (region_id, party_id, popularity) VALUES (?, ?, ?)',
          params: [id, partyId, value],
        });
      }
      undo.push({ sql: 'DELETE FROM region_party_popularity WHERE region_id = ?', params: [id] });
      for (const row of prevPop) undo.push(insertFromRow('region_party_popularity', row));
    }

    await this.#journal.record({
      action: 'region.update',
      summary: `Змінено регіон «${name}»`,
      forward,
      undo,
    });
  }

  async deleteRegion(id: string): Promise<void> {
    const db = this.#ctx.db;
    const rows = await db.select('SELECT * FROM regions WHERE id = ?', [id]);
    const before = rows[0];
    if (!before) throw new RegistryError('Регіон не знайдено');

    const popularity = await db.select('SELECT * FROM region_party_popularity WHERE region_id = ?', [id]);
    const forward: Statement[] = [{ sql: 'DELETE FROM regions WHERE id = ?', params: [id] }];
    const undo: Statement[] = [insertFromRow('regions', before)];
    for (const row of popularity) undo.push(insertFromRow('region_party_popularity', row));

    await this.#journal.record({
      action: 'region.delete',
      summary: `Видалено регіон «${text(before.name)}»`,
      forward,
      undo,
    });
  }

  async setRegionPopularity(regionId: string, popularity: Record<string, number>, normalize = true): Promise<void> {
    const db = this.#ctx.db;
    const rows = await db.select('SELECT id, name FROM regions WHERE id = ?', [regionId]);
    const region = rows[0];
    if (!region) throw new RegistryError('Регіон не знайдено');

    const prevPop = await db.select('SELECT * FROM region_party_popularity WHERE region_id = ?', [regionId]);
    const popMap = normalize ? normalizeMap(popularity) : rawMap(popularity);

    const forward: Statement[] = [{ sql: 'DELETE FROM region_party_popularity WHERE region_id = ?', params: [regionId] }];
    for (const [partyId, value] of Object.entries(popMap)) {
      forward.push({
        sql: 'INSERT INTO region_party_popularity (region_id, party_id, popularity) VALUES (?, ?, ?)',
        params: [regionId, partyId, value],
      });
    }
    const undo: Statement[] = [{ sql: 'DELETE FROM region_party_popularity WHERE region_id = ?', params: [regionId] }];
    for (const row of prevPop) undo.push(insertFromRow('region_party_popularity', row));

    await this.#journal.record({
      action: 'region.popularity',
      summary: `Оновлено популярність у регіоні «${text(region.name)}»`,
      forward,
      undo,
    });
  }

  // -------------------------------------------------------------------------------------------
  // Стосунки партій
  // -------------------------------------------------------------------------------------------

  async setRelation(fromPartyId: string, toPartyId: string, relation: RelationKind): Promise<void> {
    if (fromPartyId === toPartyId) throw new RegistryError('Партія не може мати стосунки із самою собою');
    const db = this.#ctx.db;
    const [fromRows, toRows, prevRows] = await Promise.all([
      db.select('SELECT name FROM parties WHERE id = ?', [fromPartyId]),
      db.select('SELECT name FROM parties WHERE id = ?', [toPartyId]),
      db.select('SELECT relation FROM party_relations WHERE from_party_id = ? AND to_party_id = ?', [fromPartyId, toPartyId]),
    ]);
    if (!fromRows[0] || !toRows[0]) throw new RegistryError('Одну з партій не знайдено');

    const prev = prevRows[0] ? text(prevRows[0].relation) : 'neutral';
    if (prev === relation) return;

    const forward: Statement[] =
      relation === 'neutral'
        ? [{ sql: 'DELETE FROM party_relations WHERE from_party_id = ? AND to_party_id = ?', params: [fromPartyId, toPartyId] }]
        : [
            {
              sql: 'INSERT INTO party_relations (from_party_id, to_party_id, relation) VALUES (?, ?, ?) ON CONFLICT (from_party_id, to_party_id) DO UPDATE SET relation = excluded.relation',
              params: [fromPartyId, toPartyId, relation],
            },
          ];

    const undo: Statement[] =
      prev === 'neutral'
        ? [{ sql: 'DELETE FROM party_relations WHERE from_party_id = ? AND to_party_id = ?', params: [fromPartyId, toPartyId] }]
        : [
            {
              sql: 'INSERT INTO party_relations (from_party_id, to_party_id, relation) VALUES (?, ?, ?) ON CONFLICT (from_party_id, to_party_id) DO UPDATE SET relation = excluded.relation',
              params: [fromPartyId, toPartyId, prev],
            },
          ];

    await this.#journal.record({
      action: 'relation.set',
      summary: `Стосунок «${text(fromRows[0].name)}» → «${text(toRows[0].name)}»`,
      forward,
      undo,
    });
  }

  async setMutualRelation(a: string, b: string, relation: RelationKind): Promise<void> {
    if (a === b) throw new RegistryError('Партія не може мати стосунки із самою собою');
    const db = this.#ctx.db;
    const [aRows, bRows, prevRows] = await Promise.all([
      db.select('SELECT name FROM parties WHERE id = ?', [a]),
      db.select('SELECT name FROM parties WHERE id = ?', [b]),
      db.select('SELECT from_party_id, to_party_id, relation FROM party_relations WHERE (from_party_id = ? AND to_party_id = ?) OR (from_party_id = ? AND to_party_id = ?)', [a, b, b, a]),
    ]);
    if (!aRows[0] || !bRows[0]) throw new RegistryError('Одну з партій не знайдено');

    const prevMap = new Map(prevRows.map((row) => [`${text(row.from_party_id)}>${text(row.to_party_id)}`, text(row.relation)]));
    const pairs: [string, string][] = [
      [a, b],
      [b, a],
    ];
    const forward: Statement[] = [];
    const undo: Statement[] = [];
    for (const [from, to] of pairs) {
      const prev = prevMap.get(`${from}>${to}`) ?? 'neutral';
      if (relation === 'neutral') {
        forward.push({ sql: 'DELETE FROM party_relations WHERE from_party_id = ? AND to_party_id = ?', params: [from, to] });
      } else {
        forward.push({
          sql: 'INSERT INTO party_relations (from_party_id, to_party_id, relation) VALUES (?, ?, ?) ON CONFLICT (from_party_id, to_party_id) DO UPDATE SET relation = excluded.relation',
          params: [from, to, relation],
        });
      }
      if (prev === 'neutral') {
        undo.push({ sql: 'DELETE FROM party_relations WHERE from_party_id = ? AND to_party_id = ?', params: [from, to] });
      } else {
        undo.push({
          sql: 'INSERT INTO party_relations (from_party_id, to_party_id, relation) VALUES (?, ?, ?) ON CONFLICT (from_party_id, to_party_id) DO UPDATE SET relation = excluded.relation',
          params: [from, to, prev],
        });
      }
    }

    await this.#journal.record({
      action: 'relation.set_mutual',
      summary: `Взаємні стосунки «${text(aRows[0].name)}» ↔ «${text(bRows[0].name)}»`,
      forward,
      undo,
    });
  }

  // -------------------------------------------------------------------------------------------
  // Редактор карти: контури (map_shapes), шляхи регіонів та viewBox
  // -------------------------------------------------------------------------------------------

  async assignShapeToRegion(shapeId: string, regionId: string): Promise<void> {
    const db = this.#ctx.db;
    const [shapeRows, regionRows] = await Promise.all([
      db.select('SELECT * FROM map_shapes WHERE id = ?', [shapeId]),
      db.select('SELECT * FROM regions WHERE id = ?', [regionId]),
    ]);
    const shape = shapeRows[0];
    const region = regionRows[0];
    if (!shape) throw new RegistryError('Контур не знайдено');
    if (!region) throw new RegistryError('Регіон не знайдено');

    const prevPath = text(region.path_d);
    const shapePath = text(shape.path_d).trim();
    const nextPath = validatePathD(prevPath.trim() ? `${prevPath.trim()} ${shapePath}` : shapePath);

    await this.#journal.record({
      action: 'map.assign_shape',
      summary: `Призначено контур регіону «${text(region.name)}»`,
      forward: [
        { sql: 'UPDATE regions SET path_d = ? WHERE id = ?', params: [nextPath, regionId] },
        { sql: 'DELETE FROM map_shapes WHERE id = ?', params: [shapeId] },
      ],
      undo: [
        { sql: 'UPDATE regions SET path_d = ? WHERE id = ?', params: [prevPath, regionId] },
        insertFromRow('map_shapes', shape),
      ],
    });
  }

  async createRegionFromShape(
    shapeId: string,
    input: { name: string; population: number; description?: string; nativeLeaderId?: string | null; isCapital?: boolean },
  ): Promise<string> {
    const db = this.#ctx.db;
    const rows = await db.select('SELECT * FROM map_shapes WHERE id = ?', [shapeId]);
    const shape = rows[0];
    if (!shape) throw new RegistryError('Контур не знайдено');

    const now = this.#ctx.now();
    const id = this.#ctx.newId(now);
    const name = cleanName(input.name, 'Регіон');
    const population = validatePopulation(input.population);
    const pathD = validatePathD(text(shape.path_d));
    const isCapital = input.isCapital ? 1 : 0;
    const maxOrder = num((await db.select('SELECT COALESCE(MAX(sort_order), -1) AS m FROM regions'))[0]?.m);

    const forward: Statement[] = [];
    const undo: Statement[] = [];
    const capRestore: Statement[] = [];

    if (isCapital === 1) {
      const prevCaps = await db.select('SELECT id FROM regions WHERE is_capital = 1');
      for (const cap of prevCaps) {
        const capId = text(cap.id);
        forward.push({ sql: 'UPDATE regions SET is_capital = 0 WHERE id = ?', params: [capId] });
        capRestore.push({ sql: 'UPDATE regions SET is_capital = 1 WHERE id = ?', params: [capId] });
      }
    }

    forward.push(
      {
        sql: 'INSERT INTO regions (id, name, population, description, native_leader_id, is_capital, path_d, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        params: [id, name, population, (input.description ?? '').trim(), input.nativeLeaderId ?? null, isCapital, pathD, maxOrder + 1, now],
      },
      { sql: 'DELETE FROM map_shapes WHERE id = ?', params: [shapeId] },
    );

    undo.push(
      { sql: 'DELETE FROM regions WHERE id = ?', params: [id] },
      ...capRestore,
      insertFromRow('map_shapes', shape),
    );

    await this.#journal.record({
      action: 'map.create_region_from_shape',
      summary: `Створено регіон «${name}» із контуру`,
      forward,
      undo,
    });
    return id;
  }

  async addShape(pathD: string, role: 'unassigned' | 'decor' = 'unassigned'): Promise<string> {
    const db = this.#ctx.db;
    const cleaned = validatePathD(pathD);
    if (!cleaned) throw new RegistryError('SVG-шлях не може бути порожнім');
    const id = `shape-${this.#ctx.newId(this.#ctx.now())}`;
    const maxOrder = num((await db.select('SELECT COALESCE(MAX(sort_order), -1) AS m FROM map_shapes'))[0]?.m);

    await this.#journal.record({
      action: 'map.add_shape',
      summary: 'Додано контур карти',
      forward: [
        { sql: 'INSERT INTO map_shapes (id, path_d, role, sort_order) VALUES (?, ?, ?, ?)', params: [id, cleaned, role, maxOrder + 1] },
      ],
      undo: [{ sql: 'DELETE FROM map_shapes WHERE id = ?', params: [id] }],
    });
    return id;
  }

  async updateShapeRole(shapeId: string, role: 'unassigned' | 'decor'): Promise<void> {
    const db = this.#ctx.db;
    const rows = await db.select('SELECT * FROM map_shapes WHERE id = ?', [shapeId]);
    const before = rows[0];
    if (!before) throw new RegistryError('Контур не знайдено');
    const prevRole = text(before.role);
    if (prevRole === role) return;

    await this.#journal.record({
      action: 'map.shape_role',
      summary: role === 'decor' ? 'Контур позначено як декор' : 'Контур повернуто у нерозподілені',
      forward: [{ sql: 'UPDATE map_shapes SET role = ? WHERE id = ?', params: [role, shapeId] }],
      undo: [{ sql: 'UPDATE map_shapes SET role = ? WHERE id = ?', params: [prevRole, shapeId] }],
    });
  }

  async updateShapePath(shapeId: string, pathD: string): Promise<void> {
    const db = this.#ctx.db;
    const rows = await db.select('SELECT id, path_d FROM map_shapes WHERE id = ?', [shapeId]);
    const before = rows[0];
    if (!before) throw new RegistryError('Контур не знайдено');
    const cleaned = validatePathD(pathD);
    if (!cleaned) throw new RegistryError('SVG-шлях не може бути порожнім');
    const prev = text(before.path_d);
    if (cleaned === prev) return;

    await this.#journal.record({
      action: 'map.shape_path',
      summary: 'Оновлено вершини контуру карти',
      forward: [{ sql: 'UPDATE map_shapes SET path_d = ? WHERE id = ?', params: [cleaned, shapeId] }],
      undo: [{ sql: 'UPDATE map_shapes SET path_d = ? WHERE id = ?', params: [prev, shapeId] }],
    });
  }

  async deleteShape(shapeId: string): Promise<void> {
    const db = this.#ctx.db;
    const rows = await db.select('SELECT * FROM map_shapes WHERE id = ?', [shapeId]);
    const before = rows[0];
    if (!before) throw new RegistryError('Контур не знайдено');

    await this.#journal.record({
      action: 'map.delete_shape',
      summary: 'Видалено контур карти',
      forward: [{ sql: 'DELETE FROM map_shapes WHERE id = ?', params: [shapeId] }],
      undo: [insertFromRow('map_shapes', before)],
    });
  }

  async updateRegionPath(regionId: string, pathD: string): Promise<void> {
    const db = this.#ctx.db;
    const rows = await db.select('SELECT id, name, path_d FROM regions WHERE id = ?', [regionId]);
    const before = rows[0];
    if (!before) throw new RegistryError('Регіон не знайдено');
    const cleaned = validatePathD(pathD);
    const prev = text(before.path_d);
    if (cleaned === prev) return;

    await this.#journal.record({
      action: 'map.region_path',
      summary: `Оновлено контур регіону «${text(before.name)}»`,
      forward: [{ sql: 'UPDATE regions SET path_d = ? WHERE id = ?', params: [cleaned, regionId] }],
      undo: [{ sql: 'UPDATE regions SET path_d = ? WHERE id = ?', params: [prev, regionId] }],
    });
  }

  async updateMapViewBox(rawViewBox: string): Promise<void> {
    const trimmed = rawViewBox.trim();
    try {
      parseViewBox(trimmed);
    } catch {
      throw new RegistryError('Некоректний viewBox: очікуються 4 числа (наприклад, «0 0 1920 1080»)');
    }

    const db = this.#ctx.db;
    const now = this.#ctx.now();
    const prevRows = await db.select("SELECT value_json, updated_at FROM settings WHERE key = 'map.viewBox'");
    const prev = prevRows[0];
    const nextJson = JSON.stringify(trimmed);

    const undo: Statement[] = prev
      ? [{ sql: "UPDATE settings SET value_json = ?, updated_at = ? WHERE key = 'map.viewBox'", params: [text(prev.value_json), num(prev.updated_at)] }]
      : [{ sql: "DELETE FROM settings WHERE key = 'map.viewBox'" }];

    await this.#journal.record({
      action: 'map.viewbox',
      summary: `Оновлено межі карти (${trimmed})`,
      forward: [
        {
          sql: "INSERT INTO settings (key, value_json, updated_at) VALUES ('map.viewBox', ?, ?) ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
          params: [nextJson, now],
        },
      ],
      undo,
    });
  }

  async updateCountryName(rawName: string): Promise<string> {
    const name = cleanName(rawName, 'Країна');
    const db = this.#ctx.db;
    const now = this.#ctx.now();
    const prevRows = await db.select("SELECT value_json, updated_at FROM settings WHERE key = 'world.countryName'");
    const prev = prevRows[0];
    const nextJson = JSON.stringify(name);

    const undo: Statement[] = prev
      ? [
          {
            sql: "UPDATE settings SET value_json = ?, updated_at = ? WHERE key = 'world.countryName'",
            params: [text(prev.value_json), num(prev.updated_at)],
          },
        ]
      : [{ sql: "DELETE FROM settings WHERE key = 'world.countryName'" }];

    await this.#journal.record({
      action: 'world.country_name',
      summary: `Назва країни: «${name}»`,
      forward: [
        {
          sql: "INSERT INTO settings (key, value_json, updated_at) VALUES ('world.countryName', ?, ?) ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
          params: [nextJson, now],
        },
      ],
      undo,
    });
    return name;
  }

  /** Зберігає або видаляє PNG-підкладку карти в таблиці assets (kind='map') та settings['map.underlayAssetId']. */
  async setMapUnderlay(payload: AssetPayload | null): Promise<string | null> {
    const db = this.#ctx.db;
    const now = this.#ctx.now();
    const prevRows = await db.select("SELECT value_json, updated_at FROM settings WHERE key = 'map.underlayAssetId'");
    const prev = prevRows[0];

    const forward: Statement[] = [];
    const undo: Statement[] = [];
    let newAssetId: string | null = null;

    if (payload) {
      newAssetId = `map:underlay:${this.#ctx.newId(now)}`;
      forward.push(assetInsert(newAssetId, 'map', payload, now));
      forward.push({
        sql: "INSERT INTO settings (key, value_json, updated_at) VALUES ('map.underlayAssetId', ?, ?) ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
        params: [JSON.stringify(newAssetId), now],
      });
    } else {
      forward.push({ sql: "DELETE FROM settings WHERE key = 'map.underlayAssetId'" });
    }

    if (prev) {
      undo.push({
        sql: "INSERT INTO settings (key, value_json, updated_at) VALUES ('map.underlayAssetId', ?, ?) ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
        params: [text(prev.value_json), num(prev.updated_at)],
      });
    } else {
      undo.push({ sql: "DELETE FROM settings WHERE key = 'map.underlayAssetId'" });
    }
    if (newAssetId) {
      undo.push({ sql: 'DELETE FROM assets WHERE id = ?', params: [newAssetId] });
    }

    await this.#journal.record({
      action: payload ? 'map.underlay_set' : 'map.underlay_clear',
      summary: payload ? 'Завантажено PNG-підкладку карти' : 'Прибрано PNG-підкладку карти',
      forward,
      undo,
    });
    return newAssetId;
  }
}
