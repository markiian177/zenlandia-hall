import { computeRegionGeometry, flattenPath } from '../engine/geometry.ts';
import type { MapShape, PartyRelation, Regime, RelationKind, SecurityState } from '../engine/types.ts';
import { parseViewBox } from '../engine/viewbox.ts';
import { base64ToBytes } from '../lib/base64.ts';
import type { SqlParam, Statement } from '../lib/db-types.ts';
import { ulid } from '../lib/ids.ts';
import { insertFromRow } from './election-store.ts';
import { geometryInsert } from './geometry.ts';
import type { Journal } from './journal.ts';
import { num, text, textOrNull } from './port.ts';
import type { DbPort } from './port.ts';

export const SCENARIO_FORMAT = 'zenlandia-scenario';
export const SCENARIO_VERSION = 1;
export const SCENARIO_EXTENSION = '.zenscenario';

export type ScenarioAssetKind = 'person' | 'flag' | 'news' | 'map' | 'other';

export interface ScenarioAsset {
  id: string;
  kind: ScenarioAssetKind;
  mime: string;
  /** Вміст зображення у форматі base64 (без префікса data:). */
  base64: string;
  sha256: string | null;
  origin: string | null;
}

export interface ScenarioPerson {
  id: string;
  name: string;
  photoAssetId: string | null;
  largePhotoAssetId: string | null;
  sortOrder: number;
}

export interface ScenarioParty {
  id: string;
  name: string;
  leaderId: string | null;
  color: string;
  flagAssetId: string | null;
  economic: number;
  social: number;
  active: boolean;
  sortOrder: number;
}

export interface ScenarioRegion {
  id: string;
  name: string;
  population: number;
  description: string;
  nativeLeaderId: string | null;
  isCapital: boolean;
  pathD: string;
  sortOrder: number;
  popularity: Record<string, number>;
}

export interface ScenarioRules {
  headOfStateTitle: string;
  electionThreshold: number;
  populationPerSeat: number;
}

/** Самодостатній формат файлу сценарію (.zenscenario): один JSON із вбудованими зображеннями в base64. */
export interface ScenarioFile {
  format: typeof SCENARIO_FORMAT;
  version: typeof SCENARIO_VERSION;
  exportedAt: number;
  name: string;
  /** Динамічна назва країни (опційно для сумісності зі старими .zenscenario). */
  countryName?: string;
  description: string;
  mapViewBox: string;
  rules: ScenarioRules;
  regime?: Regime;
  securityState?: SecurityState;
  worldDate?: string | null;
  assets: ScenarioAsset[];
  people: ScenarioPerson[];
  parties: ScenarioParty[];
  relations: PartyRelation[];
  regions: ScenarioRegion[];
  shapes: MapShape[];
}

export class ScenarioError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ScenarioError';
  }
}

const VALID_ASSET_KINDS = new Set<string>(['person', 'flag', 'news', 'map', 'other']);
const VALID_RELATIONS = new Set<string>(['ally', 'competitor', 'neutral']);
const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function reqString(obj: Record<string, unknown>, key: string, ctx: string): string {
  const value = obj[key];
  if (typeof value !== 'string' || !value.trim()) throw new ScenarioError(`${ctx}: поле «${key}» має бути непорожнім рядком`);
  return value.trim();
}

function optStringOrNull(obj: Record<string, unknown>, key: string): string | null {
  const value = obj[key];
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string') throw new ScenarioError(`Поле «${key}» має бути рядком або null`);
  return value;
}

function reqNumber(obj: Record<string, unknown>, key: string, ctx: string, min?: number, max?: number): number {
  const value = obj[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new ScenarioError(`${ctx}: поле «${key}» має бути числом`);
  if (min !== undefined && value < min) throw new ScenarioError(`${ctx}: поле «${key}» не може бути меншим за ${min}`);
  if (max !== undefined && value > max) throw new ScenarioError(`${ctx}: поле «${key}» не може бути більшим за ${max}`);
  return value;
}

function extractBase64(value: unknown): string | null {
  if (value !== null && typeof value === 'object' && '__blob' in value) {
    return String((value as { __blob: unknown }).__blob ?? '');
  }
  return null;
}

/** Зчитує поточний реєстр світу з БД та формує самодостатній об'єкт сценарію. */
export async function exportScenario(
  db: DbPort,
  name: string,
  options: { description?: string; now?: number; includeUnderlay?: boolean } = {},
): Promise<ScenarioFile> {
  const now = options.now ?? Date.now();
  const exportResults =
    await Promise.all([
      db.select('SELECT id, kind, mime, bytes, sha256, origin FROM assets ORDER BY id'),
      db.select('SELECT id, name, photo_asset_id, large_photo_asset_id, sort_order FROM people ORDER BY sort_order, name'),
      db.select(
        'SELECT id, name, leader_id, color, flag_asset_id, economic, social, active, sort_order FROM parties ORDER BY sort_order, name',
      ),
      db.select('SELECT from_party_id, to_party_id, relation FROM party_relations ORDER BY from_party_id, to_party_id'),
      db.select(
        'SELECT id, name, population, description, native_leader_id, is_capital, path_d, sort_order FROM regions ORDER BY sort_order, name',
      ),
      db.select('SELECT region_id, party_id, popularity FROM region_party_popularity ORDER BY region_id, party_id'),
      db.select('SELECT id, path_d, role, sort_order FROM map_shapes ORDER BY sort_order'),
      db.select('SELECT head_of_state_title, election_threshold, population_per_seat, regime, security_state, world_date FROM world_state WHERE id = 1'),
      db.select("SELECT value_json FROM settings WHERE key = 'map.viewBox'"),
      db.select("SELECT value_json FROM settings WHERE key = 'world.countryName'"),
    ]);

  const [assetRows, peopleRows, partyRows, relationRows, regionRows, popRows, shapeRows, stateRows, viewBoxRows, countryRows] =
    exportResults;

  const stateRow = stateRows[0];
  if (!stateRow) throw new ScenarioError('У світі відсутній стан держави (world_state)');

  let mapViewBox = '0 0 1920 1080';
  if (viewBoxRows[0]) {
    try {
      const parsed: unknown = JSON.parse(text(viewBoxRows[0].value_json));
      if (typeof parsed === 'string' && parsed.trim()) mapViewBox = parsed.trim();
    } catch {
      mapViewBox = '0 0 1920 1080';
    }
  }

  const includeUnderlay = options.includeUnderlay === true;
  const assets: ScenarioAsset[] = [];
  for (const row of assetRows) {
    const base64 = extractBase64(row.bytes);
    if (base64 === null) continue;
    const rawKind = text(row.kind);
    const kind: ScenarioAssetKind = VALID_ASSET_KINDS.has(rawKind) ? (rawKind as ScenarioAssetKind) : 'other';
    if (!includeUnderlay && kind === 'map') continue;
    assets.push({
      id: text(row.id),
      kind,
      mime: text(row.mime),
      base64,
      sha256: textOrNull(row.sha256),
      origin: textOrNull(row.origin),
    });
  }

  const people: ScenarioPerson[] = peopleRows.map((row) => ({
    id: text(row.id),
    name: text(row.name),
    photoAssetId: textOrNull(row.photo_asset_id),
    largePhotoAssetId: textOrNull(row.large_photo_asset_id),
    sortOrder: num(row.sort_order),
  }));

  const parties: ScenarioParty[] = partyRows.map((row) => ({
    id: text(row.id),
    name: text(row.name),
    leaderId: textOrNull(row.leader_id),
    color: text(row.color),
    flagAssetId: textOrNull(row.flag_asset_id),
    economic: num(row.economic),
    social: num(row.social),
    active: num(row.active) === 1,
    sortOrder: num(row.sort_order),
  }));

  const relations: PartyRelation[] = relationRows.map((row) => {
    const rel = text(row.relation);
    return {
      fromPartyId: text(row.from_party_id),
      toPartyId: text(row.to_party_id),
      relation: rel === 'ally' || rel === 'competitor' ? rel : 'neutral',
    };
  });

  const popByRegion = new Map<string, Record<string, number>>();
  for (const row of popRows) {
    const regionId = text(row.region_id);
    const bucket = popByRegion.get(regionId) ?? {};
    bucket[text(row.party_id)] = num(row.popularity);
    popByRegion.set(regionId, bucket);
  }

  const regions: ScenarioRegion[] = regionRows.map((row) => ({
    id: text(row.id),
    name: text(row.name),
    population: num(row.population),
    description: text(row.description),
    nativeLeaderId: textOrNull(row.native_leader_id),
    isCapital: num(row.is_capital) === 1,
    pathD: text(row.path_d),
    sortOrder: num(row.sort_order),
    popularity: popByRegion.get(text(row.id)) ?? {},
  }));

  const shapes: MapShape[] = shapeRows.map((row) => ({
    id: text(row.id),
    pathD: text(row.path_d),
    role: text(row.role) === 'decor' ? 'decor' : 'unassigned',
  }));

  let countryName: string | undefined;
  if (countryRows[0]) {
    try {
      const parsed: unknown = JSON.parse(text(countryRows[0].value_json));
      if (typeof parsed === 'string' && parsed.trim()) countryName = parsed.trim();
    } catch {
      countryName = undefined;
    }
  }
  const rawRegime = text(stateRow.regime);
  const regime: Regime = rawRegime === 'authoritarian' ? 'authoritarian' : 'democracy';
  const rawSec = text(stateRow.security_state);
  const securityState: SecurityState = rawSec === 'emergency' || rawSec === 'martial' ? rawSec : 'peace';

  return {
    format: SCENARIO_FORMAT,
    version: SCENARIO_VERSION,
    exportedAt: now,
    name: name.trim() || 'Сценарій',
    countryName,
    description: (options.description ?? '').trim(),
    mapViewBox,
    rules: {
      headOfStateTitle: text(stateRow.head_of_state_title),
      electionThreshold: num(stateRow.election_threshold),
      populationPerSeat: num(stateRow.population_per_seat),
    },
    regime,
    securityState,
    worldDate: textOrNull(stateRow.world_date),
    assets,
    people,
    parties,
    relations,
    regions,
    shapes,
  };
}

/** Перевіряє структуру, посилання та обмеження файлу .zenscenario. */
export function validateScenario(raw: unknown): ScenarioFile {
  if (!isRecord(raw)) throw new ScenarioError('Файл сценарію має бути JSON-об’єктом');
  if (raw.format !== SCENARIO_FORMAT) {
    throw new ScenarioError(`Невідомий формат файлу. Очікувався «${SCENARIO_FORMAT}».`);
  }
  if (raw.version !== SCENARIO_VERSION) {
    throw new ScenarioError(`Непідтримувана версія сценарію: ${String(raw.version)}. Підтримується версія ${SCENARIO_VERSION}.`);
  }

  const name = reqString(raw, 'name', 'Сценарій');
  const description = typeof raw.description === 'string' ? raw.description.trim() : '';
  const exportedAt = typeof raw.exportedAt === 'number' && Number.isFinite(raw.exportedAt) ? raw.exportedAt : Date.now();
  const mapViewBox = reqString(raw, 'mapViewBox', 'Сценарій');
  try {
    parseViewBox(mapViewBox);
  } catch {
    throw new ScenarioError(`Некоректний mapViewBox: «${mapViewBox}»`);
  }

  if (!isRecord(raw.rules)) throw new ScenarioError('Відсутній розділ rules');
  const rules: ScenarioRules = {
    headOfStateTitle: reqString(raw.rules, 'headOfStateTitle', 'Правила'),
    electionThreshold: reqNumber(raw.rules, 'electionThreshold', 'Правила', 0, 100),
    populationPerSeat: Math.round(reqNumber(raw.rules, 'populationPerSeat', 'Правила', 1)),
  };

  const assetsRaw = Array.isArray(raw.assets) ? raw.assets : [];
  const assetIds = new Set<string>();
  const assets: ScenarioAsset[] = assetsRaw.map((entry, idx) => {
    const ctx = `Зображення #${idx + 1}`;
    if (!isRecord(entry)) throw new ScenarioError(`${ctx} має бути об’єктом`);
    const id = reqString(entry, 'id', ctx);
    if (assetIds.has(id)) throw new ScenarioError(`${ctx}: дубльований id «${id}»`);
    assetIds.add(id);
    const kindRaw = reqString(entry, 'kind', ctx);
    if (!VALID_ASSET_KINDS.has(kindRaw)) throw new ScenarioError(`${ctx}: невідомий тип «${kindRaw}»`);
    const mime = reqString(entry, 'mime', ctx);
    const base64 = typeof entry.base64 === 'string' ? entry.base64.trim() : '';
    if (!base64) throw new ScenarioError(`${ctx}: порожні base64-дані`);
    try {
      base64ToBytes(base64);
    } catch {
      throw new ScenarioError(`${ctx}: пошкоджене кодування base64`);
    }
    return {
      id,
      kind: kindRaw as ScenarioAssetKind,
      mime,
      base64,
      sha256: optStringOrNull(entry, 'sha256'),
      origin: optStringOrNull(entry, 'origin'),
    };
  });

  if (!Array.isArray(raw.people)) throw new ScenarioError('Відсутній масив people');
  const personIds = new Set<string>();
  const people: ScenarioPerson[] = raw.people.map((entry, idx) => {
    const ctx = `Політик #${idx + 1}`;
    if (!isRecord(entry)) throw new ScenarioError(`${ctx} має бути об’єктом`);
    const id = reqString(entry, 'id', ctx);
    if (personIds.has(id)) throw new ScenarioError(`${ctx}: дубльований id «${id}»`);
    personIds.add(id);
    const photoAssetId = optStringOrNull(entry, 'photoAssetId');
    const largePhotoAssetId = optStringOrNull(entry, 'largePhotoAssetId');
    return {
      id,
      name: reqString(entry, 'name', ctx),
      photoAssetId: photoAssetId && assetIds.has(photoAssetId) ? photoAssetId : null,
      largePhotoAssetId: largePhotoAssetId && assetIds.has(largePhotoAssetId) ? largePhotoAssetId : null,
      sortOrder: typeof entry.sortOrder === 'number' && Number.isFinite(entry.sortOrder) ? entry.sortOrder : idx,
    };
  });

  if (!Array.isArray(raw.parties)) throw new ScenarioError('Відсутній масив parties');
  const partyIds = new Set<string>();
  const parties: ScenarioParty[] = raw.parties.map((entry, idx) => {
    const ctx = `Партія #${idx + 1}`;
    if (!isRecord(entry)) throw new ScenarioError(`${ctx} має бути об’єктом`);
    const id = reqString(entry, 'id', ctx);
    if (partyIds.has(id)) throw new ScenarioError(`${ctx}: дубльований id «${id}»`);
    partyIds.add(id);
    const color = reqString(entry, 'color', ctx).toUpperCase();
    if (!HEX_COLOR.test(color)) throw new ScenarioError(`${ctx}: некоректний колір «${color}»`);
    const leaderId = optStringOrNull(entry, 'leaderId');
    const flagAssetId = optStringOrNull(entry, 'flagAssetId');
    return {
      id,
      name: reqString(entry, 'name', ctx),
      leaderId: leaderId && personIds.has(leaderId) ? leaderId : null,
      color,
      flagAssetId: flagAssetId && assetIds.has(flagAssetId) ? flagAssetId : null,
      economic: reqNumber(entry, 'economic', ctx, -10, 10),
      social: reqNumber(entry, 'social', ctx, -10, 10),
      active: entry.active !== false,
      sortOrder: typeof entry.sortOrder === 'number' && Number.isFinite(entry.sortOrder) ? entry.sortOrder : idx,
    };
  });

  const relationsRaw = Array.isArray(raw.relations) ? raw.relations : [];
  const relationKeys = new Set<string>();
  const relations: PartyRelation[] = [];
  relationsRaw.forEach((entry, idx) => {
    const ctx = `Стосунок #${idx + 1}`;
    if (!isRecord(entry)) throw new ScenarioError(`${ctx} має бути об’єктом`);
    const fromPartyId = reqString(entry, 'fromPartyId', ctx);
    const toPartyId = reqString(entry, 'toPartyId', ctx);
    if (fromPartyId === toPartyId) return;
    if (!partyIds.has(fromPartyId) || !partyIds.has(toPartyId)) return;
    const relRaw = reqString(entry, 'relation', ctx);
    if (!VALID_RELATIONS.has(relRaw)) throw new ScenarioError(`${ctx}: невідомий тип стосунку «${relRaw}»`);
    if (relRaw === 'neutral') return;
    const key = `${fromPartyId}>${toPartyId}`;
    if (relationKeys.has(key)) return;
    relationKeys.add(key);
    relations.push({ fromPartyId, toPartyId, relation: relRaw as RelationKind });
  });

  if (!Array.isArray(raw.regions)) throw new ScenarioError('Відсутній масив regions');
  const regionIds = new Set<string>();
  let capitalSeen = false;
  const regions: ScenarioRegion[] = raw.regions.map((entry, idx) => {
    const ctx = `Регіон #${idx + 1}`;
    if (!isRecord(entry)) throw new ScenarioError(`${ctx} має бути об’єктом`);
    const id = reqString(entry, 'id', ctx);
    if (regionIds.has(id)) throw new ScenarioError(`${ctx}: дубльований id «${id}»`);
    regionIds.add(id);
    const population = Math.round(reqNumber(entry, 'population', ctx, 0));
    const isCapital = entry.isCapital === true;
    if (isCapital) {
      if (capitalSeen) throw new ScenarioError('У сценарії не може бути більше однієї столиці');
      capitalSeen = true;
    }
    const pathD = typeof entry.pathD === 'string' ? entry.pathD.trim() : '';
    if (pathD) {
      try {
        flattenPath(pathD);
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'невідома помилка';
        throw new ScenarioError(`${ctx}: некоректний SVG-контур (${msg})`);
      }
    }
    const nativeLeaderId = optStringOrNull(entry, 'nativeLeaderId');
    const popularity: Record<string, number> = {};
    if (isRecord(entry.popularity)) {
      for (const [partyId, value] of Object.entries(entry.popularity)) {
        if (!partyIds.has(partyId)) continue;
        if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) {
          throw new ScenarioError(`${ctx}: некоректна популярність для партії «${partyId}»`);
        }
        popularity[partyId] = value;
      }
    }
    return {
      id,
      name: reqString(entry, 'name', ctx),
      population,
      description: typeof entry.description === 'string' ? entry.description : '',
      nativeLeaderId: nativeLeaderId && personIds.has(nativeLeaderId) ? nativeLeaderId : null,
      isCapital,
      pathD,
      sortOrder: typeof entry.sortOrder === 'number' && Number.isFinite(entry.sortOrder) ? entry.sortOrder : idx,
      popularity,
    };
  });

  const shapesRaw = Array.isArray(raw.shapes) ? raw.shapes : [];
  const shapeIds = new Set<string>();
  const shapes: MapShape[] = shapesRaw.map((entry, idx) => {
    const ctx = `Контур #${idx + 1}`;
    if (!isRecord(entry)) throw new ScenarioError(`${ctx} має бути об’єктом`);
    const id = reqString(entry, 'id', ctx);
    if (shapeIds.has(id)) throw new ScenarioError(`${ctx}: дубльований id «${id}»`);
    shapeIds.add(id);
    const pathD = reqString(entry, 'pathD', ctx);
    try {
      flattenPath(pathD);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'невідома помилка';
      throw new ScenarioError(`${ctx}: некоректний SVG-контур (${msg})`);
    }
    return {
      id,
      pathD,
      role: entry.role === 'decor' ? 'decor' : 'unassigned',
    };
  });

  const countryName = typeof raw.countryName === 'string' && raw.countryName.trim() ? raw.countryName.trim() : undefined;
  const regime: Regime | undefined =
    raw.regime === 'authoritarian' ? 'authoritarian' : raw.regime === 'democracy' ? 'democracy' : undefined;
  const securityState: SecurityState | undefined =
    raw.securityState === 'emergency' || raw.securityState === 'martial' || raw.securityState === 'peace'
      ? raw.securityState
      : undefined;
  const worldDate = typeof raw.worldDate === 'string' && raw.worldDate.trim() ? raw.worldDate.trim() : null;

  return {
    format: SCENARIO_FORMAT,
    version: SCENARIO_VERSION,
    exportedAt,
    name,
    countryName,
    description,
    mapViewBox,
    rules,
    regime,
    securityState,
    worldDate,
    assets,
    people,
    parties,
    relations,
    regions,
    shapes,
  };
}

export function parseScenarioJson(rawText: string): ScenarioFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new ScenarioError('Файл не є коректним JSON');
  }
  return validateScenario(parsed);
}

/** Генерує SQL-інструкції для заповнення щойно створеної бази світу зі сценарію .zenscenario. */
export function buildScenarioStatements(scenario: ScenarioFile, nowMs: number): Statement[] {
  const out: Statement[] = [];
  const add = (sql: string, params: SqlParam[] = []): void => {
    out.push({ sql, params });
  };

  add('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [
    'seed_id',
    `scenario:${scenario.name}`,
  ]);
  add('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [
    'seed_version',
    String(scenario.version),
  ]);

  for (const asset of scenario.assets) {
    add('INSERT INTO assets (id, kind, mime, bytes, sha256, origin, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [
      asset.id,
      asset.kind,
      asset.mime,
      { __blob: asset.base64 },
      asset.sha256,
      asset.origin,
      nowMs,
    ]);
  }

  scenario.people.forEach((person, index) => {
    add(
      'INSERT INTO people (id, name, photo_asset_id, large_photo_asset_id, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [person.id, person.name, person.photoAssetId, person.largePhotoAssetId, person.sortOrder ?? index, nowMs],
    );
  });

  scenario.parties.forEach((party, index) => {
    add(
      'INSERT INTO parties (id, name, leader_id, color, flag_asset_id, economic, social, active, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        party.id,
        party.name,
        party.leaderId,
        party.color,
        party.flagAssetId,
        party.economic,
        party.social,
        party.active ? 1 : 0,
        party.sortOrder ?? index,
        nowMs,
      ],
    );
  });

  for (const relation of scenario.relations) {
    if (relation.relation === 'neutral') continue;
    add('INSERT INTO party_relations (from_party_id, to_party_id, relation) VALUES (?, ?, ?)', [
      relation.fromPartyId,
      relation.toPartyId,
      relation.relation,
    ]);
  }

  scenario.regions.forEach((region, index) => {
    add(
      'INSERT INTO regions (id, name, population, description, native_leader_id, is_capital, path_d, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        region.id,
        region.name,
        region.population,
        region.description,
        region.nativeLeaderId,
        region.isCapital ? 1 : 0,
        region.pathD,
        region.sortOrder ?? index,
        nowMs,
      ],
    );
    for (const [partyId, popularity] of Object.entries(region.popularity)) {
      add('INSERT INTO region_party_popularity (region_id, party_id, popularity) VALUES (?, ?, ?)', [
        region.id,
        partyId,
        popularity,
      ]);
    }
  });

  for (const entry of computeRegionGeometry(scenario.regions.map((region) => ({ id: region.id, pathD: region.pathD })))) {
    const stmt = geometryInsert(entry);
    add(stmt.sql, stmt.params ?? []);
  }

  scenario.shapes.forEach((shape, index) => {
    add('INSERT INTO map_shapes (id, path_d, role, sort_order) VALUES (?, ?, ?, ?)', [
      shape.id,
      shape.pathD,
      shape.role,
      index,
    ]);
  });

  add(
    "INSERT INTO settings (key, value_json, updated_at) VALUES ('map.viewBox', ?, ?) ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
    [JSON.stringify(scenario.mapViewBox), nowMs],
  );
  const resolvedCountry = (scenario.countryName ?? scenario.name).trim();
  if (resolvedCountry) {
    add(
      "INSERT INTO settings (key, value_json, updated_at) VALUES ('world.countryName', ?, ?) ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
      [JSON.stringify(resolvedCountry), nowMs],
    );
  }

  add(
    'UPDATE world_state SET head_of_state_title = ?, election_threshold = ?, population_per_seat = ?, regime = ?, security_state = ?, world_date = ?, updated_at = ? WHERE id = 1',
    [
      scenario.rules.headOfStateTitle,
      scenario.rules.electionThreshold,
      scenario.rules.populationPerSeat,
      scenario.regime ?? 'democracy',
      scenario.securityState ?? 'peace',
      scenario.worldDate ?? null,
      nowMs,
    ],
  );

  add(
    "INSERT INTO events (id, occurred_at, kind, title, body, pinned, payload_json) VALUES (?, ?, 'system', ?, ?, 0, ?)",
    [
      ulid(nowMs),
      nowMs,
      'Світ створено зі сценарію',
      `Створено світ зі сценарію «${scenario.name}»: ${scenario.parties.length} партій, ${scenario.people.length} політиків, ${scenario.regions.length} регіонів.`,
      JSON.stringify({ scenarioName: scenario.name, version: scenario.version, assets: scenario.assets.length }),
    ],
  );

  return out;
}

/**
 * Замінює реєстр поточного світу вмістом сценарію однією транзакцією в журналі Undo/Redo.
 * Архів виборів і голосувань не чіпається (у них немає зовнішніх ключів на реєстр).
 */
export async function applyScenarioInPlace(
  db: DbPort,
  journal: Journal,
  scenario: ScenarioFile,
  nowMs: number,
  newId: (nowMs: number) => string,
): Promise<void> {
  const [
    prevAssets,
    prevPeople,
    prevParties,
    prevRelations,
    prevRegions,
    prevPop,
    prevShapes,
    prevStateRows,
    prevViewBoxRows,
    eventAssets,
  ] = await Promise.all([
    db.select('SELECT * FROM assets'),
    db.select('SELECT * FROM people'),
    db.select('SELECT * FROM parties'),
    db.select('SELECT * FROM party_relations'),
    db.select('SELECT * FROM regions'),
    db.select('SELECT * FROM region_party_popularity'),
    db.select('SELECT * FROM map_shapes'),
    db.select('SELECT * FROM world_state WHERE id = 1'),
    db.select("SELECT * FROM settings WHERE key = 'map.viewBox'"),
    db.select('SELECT DISTINCT image_asset_id AS id FROM events WHERE image_asset_id IS NOT NULL'),
  ]);

  const prevState = prevStateRows[0];
  const prevViewBox = prevViewBoxRows[0];
  const keepAssetIds = new Set(eventAssets.map((row) => text(row.id)));
  const incomingAssetIds = new Set(scenario.assets.map((asset) => asset.id));

  const forward: Statement[] = [
    { sql: 'UPDATE world_state SET leader_id = NULL, ruling_party_id = NULL WHERE id = 1' },
    { sql: 'DELETE FROM region_party_popularity' },
    { sql: 'DELETE FROM party_relations' },
    { sql: 'DELETE FROM regions' },
    { sql: 'DELETE FROM parties' },
    { sql: 'DELETE FROM people' },
    { sql: 'DELETE FROM map_shapes' },
  ];

  // Видаляємо лише ті активи, на які не посилаються події журналу (інакше ON DELETE SET NULL зітре image_asset_id).
  for (const row of prevAssets) {
    const id = text(row.id);
    if (!keepAssetIds.has(id)) forward.push({ sql: 'DELETE FROM assets WHERE id = ?', params: [id] });
  }

  for (const asset of scenario.assets) {
    forward.push({
      sql: 'INSERT INTO assets (id, kind, mime, bytes, sha256, origin, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET kind = excluded.kind, mime = excluded.mime, bytes = excluded.bytes, sha256 = excluded.sha256, origin = excluded.origin',
      params: [asset.id, asset.kind, asset.mime, { __blob: asset.base64 }, asset.sha256, asset.origin, nowMs],
    });
  }

  scenario.people.forEach((person, index) => {
    forward.push({
      sql: 'INSERT INTO people (id, name, photo_asset_id, large_photo_asset_id, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      params: [person.id, person.name, person.photoAssetId, person.largePhotoAssetId, person.sortOrder ?? index, nowMs],
    });
  });

  scenario.parties.forEach((party, index) => {
    forward.push({
      sql: 'INSERT INTO parties (id, name, leader_id, color, flag_asset_id, economic, social, active, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      params: [
        party.id,
        party.name,
        party.leaderId,
        party.color,
        party.flagAssetId,
        party.economic,
        party.social,
        party.active ? 1 : 0,
        party.sortOrder ?? index,
        nowMs,
      ],
    });
  });

  for (const rel of scenario.relations) {
    if (rel.relation === 'neutral') continue;
    forward.push({
      sql: 'INSERT INTO party_relations (from_party_id, to_party_id, relation) VALUES (?, ?, ?)',
      params: [rel.fromPartyId, rel.toPartyId, rel.relation],
    });
  }

  scenario.regions.forEach((region, index) => {
    forward.push({
      sql: 'INSERT INTO regions (id, name, population, description, native_leader_id, is_capital, path_d, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      params: [
        region.id,
        region.name,
        region.population,
        region.description,
        region.nativeLeaderId,
        region.isCapital ? 1 : 0,
        region.pathD,
        region.sortOrder ?? index,
        nowMs,
      ],
    });
    for (const [partyId, value] of Object.entries(region.popularity)) {
      forward.push({
        sql: 'INSERT INTO region_party_popularity (region_id, party_id, popularity) VALUES (?, ?, ?)',
        params: [region.id, partyId, value],
      });
    }
  });

  scenario.shapes.forEach((shape, index) => {
    forward.push({
      sql: 'INSERT INTO map_shapes (id, path_d, role, sort_order) VALUES (?, ?, ?, ?)',
      params: [shape.id, shape.pathD, shape.role, index],
    });
  });

  forward.push({
    sql: "INSERT INTO settings (key, value_json, updated_at) VALUES ('map.viewBox', ?, ?) ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
    params: [JSON.stringify(scenario.mapViewBox), nowMs],
  });
  forward.push({
    sql: 'UPDATE world_state SET head_of_state_title = ?, election_threshold = ?, population_per_seat = ?, updated_at = ? WHERE id = 1',
    params: [scenario.rules.headOfStateTitle, scenario.rules.electionThreshold, scenario.rules.populationPerSeat, nowMs],
  });

  const eventId = newId(nowMs);
  forward.push({
    sql: "INSERT INTO events (id, occurred_at, kind, title, body, pinned, payload_json) VALUES (?, ?, 'system', ?, ?, 0, ?)",
    params: [
      eventId,
      nowMs,
      'Імпортовано сценарій',
      `Застосовано сценарій «${scenario.name}»: ${scenario.parties.length} партій, ${scenario.people.length} політиків, ${scenario.regions.length} регіонів.`,
      JSON.stringify({ scenarioName: scenario.name, version: scenario.version }),
    ],
  });

  // План скасування (Undo)
  const undo: Statement[] = [
    { sql: 'UPDATE world_state SET leader_id = NULL, ruling_party_id = NULL WHERE id = 1' },
    { sql: 'DELETE FROM region_party_popularity' },
    { sql: 'DELETE FROM party_relations' },
    { sql: 'DELETE FROM regions' },
    { sql: 'DELETE FROM parties' },
    { sql: 'DELETE FROM people' },
    { sql: 'DELETE FROM map_shapes' },
    { sql: 'DELETE FROM events WHERE id = ?', params: [eventId] },
  ];
  for (const id of incomingAssetIds) {
    if (!keepAssetIds.has(id)) undo.push({ sql: 'DELETE FROM assets WHERE id = ?', params: [id] });
  }
  for (const row of prevAssets) {
    const id = text(row.id);
    if (!keepAssetIds.has(id)) undo.push(insertFromRow('assets', row));
  }
  for (const row of prevPeople) undo.push(insertFromRow('people', row));
  for (const row of prevParties) undo.push(insertFromRow('parties', row));
  for (const row of prevRelations) undo.push(insertFromRow('party_relations', row));
  for (const row of prevRegions) undo.push(insertFromRow('regions', row));
  for (const row of prevPop) undo.push(insertFromRow('region_party_popularity', row));
  for (const row of prevShapes) undo.push(insertFromRow('map_shapes', row));
  if (prevViewBox) {
    undo.push({
      sql: "INSERT INTO settings (key, value_json, updated_at) VALUES ('map.viewBox', ?, ?) ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
      params: [text(prevViewBox.value_json), num(prevViewBox.updated_at)],
    });
  } else {
    undo.push({ sql: "DELETE FROM settings WHERE key = 'map.viewBox'" });
  }
  if (prevState) {
    undo.push({
      sql: 'UPDATE world_state SET leader_id = ?, ruling_party_id = ?, head_of_state_title = ?, election_threshold = ?, population_per_seat = ?, updated_at = ? WHERE id = 1',
      params: [
        textOrNull(prevState.leader_id),
        textOrNull(prevState.ruling_party_id),
        text(prevState.head_of_state_title),
        num(prevState.election_threshold),
        num(prevState.population_per_seat),
        num(prevState.updated_at),
      ],
    });
  }

  await journal.record({
    action: 'scenario.apply',
    summary: `Імпорт сценарію «${scenario.name}»`,
    forward,
    undo,
  });
}
