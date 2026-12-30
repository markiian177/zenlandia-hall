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

export interface ScenarioSettingEntry {
  key: string;
  valueJson: string;
  updatedAt: number;
}

export interface ScenarioWorldState {
  regime: Regime;
  securityState: SecurityState;
  leaderId: string | null;
  rulingPartyId: string | null;
  resistanceLevel: number;
  headOfStateTitle: string;
  electionThreshold: number;
  populationPerSeat: number;
  worldDate: string | null;
}

export interface ScenarioElectionRow {
  id: string;
  kind: 'parliament' | 'senate' | 'presidential';
  seed: number;
  heldAt: number;
  worldDate: string | null;
  status: 'draft' | 'committed' | 'dissolved' | 'impeached';
  totalSeats: number | null;
  governmentFormed: boolean;
  winnerPersonId: string | null;
  winnerPartyId: string | null;
  rulesetJson: string;
  overridesJson: string;
  snapshotJson: string;
  resultJson: string;
  engineVersion: number;
  createdAt: number;
}

export interface ScenarioElectionRegionalRow {
  electionId: string;
  regionId: string;
  round: number;
  subjectKind: 'party' | 'person';
  subjectId: string;
  votes: number;
  seats: number;
}

export interface ScenarioElectionPartyStatusRow {
  electionId: string;
  partyId: string;
  seats: number;
  status: 'coalition' | 'opposition' | null;
  loyalty: number | null;
}

export interface ScenarioElectionSenateSeatRow {
  electionId: string;
  regionId: string;
  seatNo: number;
  partyId: string;
}

export interface ScenarioVoteRow {
  id: string;
  kind: 'bill' | 'referendum' | 'decree' | 'impeachment' | 'no_confidence';
  heldAt: number;
  worldDate: string | null;
  title: string;
  body: string;
  category: string;
  initiator: 'coalition' | 'opposition' | null;
  verdict: string;
  parliamentElectionId: string | null;
  presidentElectionId: string | null;
  extraJson: string;
  createdAt: number;
}

export interface ScenarioVoteTallyRow {
  voteId: string;
  chamber: 'house' | 'senate' | 'judges';
  votesFor: number;
  votesAgainst: number;
  total: number;
  needed: number | null;
}

export interface ScenarioVoteBreakdownRow {
  voteId: string;
  chamber: 'house' | 'senate' | 'judges';
  subjectKind: 'party' | 'person';
  subjectId: string;
  seats: number;
  votesFor: number;
  votesAgainst: number;
}

export interface ScenarioEventRow {
  id: string;
  occurredAt: number;
  worldDate: string | null;
  kind: string;
  title: string | null;
  body: string;
  color: string | null;
  imageAssetId: string | null;
  pinned: boolean;
  refKind: string | null;
  refId: string | null;
  payloadJson: string;
}

export interface ScenarioArchive {
  elections: ScenarioElectionRow[];
  electionRegional: ScenarioElectionRegionalRow[];
  electionPartyStatus: ScenarioElectionPartyStatusRow[];
  electionSenateSeats: ScenarioElectionSenateSeatRow[];
  votes: ScenarioVoteRow[];
  voteTallies: ScenarioVoteTallyRow[];
  voteBreakdowns: ScenarioVoteBreakdownRow[];
  events: ScenarioEventRow[];
}

/** Самодостатній формат файлу сценарію (.zenscenario): один JSON із вбудованими зображеннями в base64 та повним архівом. */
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
  /** Повний стан світу (опційно для сумісності зі старими .zenscenario). */
  worldState?: ScenarioWorldState;
  /** Усі рядки таблиці settings (опційно для сумісності зі старими .zenscenario). */
  settings?: ScenarioSettingEntry[];
  /** Повний архів виборів, голосувань та журналу подій (опційно для сумісності зі старими .zenscenario). */
  archive?: ScenarioArchive;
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
const VALID_ELECTION_KINDS = new Set<string>(['parliament', 'senate', 'presidential']);
const VALID_ELECTION_STATUS = new Set<string>(['draft', 'committed', 'dissolved', 'impeached']);
const VALID_VOTE_KINDS = new Set<string>(['bill', 'referendum', 'decree', 'impeachment', 'no_confidence']);
const VALID_CHAMBERS = new Set<string>(['house', 'senate', 'judges']);
const VALID_EVENT_KINDS = new Set<string>([
  'election',
  'senate',
  'government',
  'legislation',
  'constitutional',
  'regime',
  'decree',
  'security',
  'publication',
  'system',
]);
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

function numOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function strOr(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function extractBase64(value: unknown): string | null {
  if (value !== null && typeof value === 'object' && '__blob' in value) {
    return String((value as { __blob: unknown }).__blob ?? '');
  }
  return null;
}

function safeJsonSetting(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(text(raw));
    return typeof parsed === 'string' && parsed.trim() ? parsed.trim() : null;
  } catch {
    return null;
  }
}

/** Зчитує весь світ (реєстр, налаштування, стан, зображення в base64 та весь архів) у самодостатній ScenarioFile. */
export async function exportScenario(
  db: DbPort,
  name: string,
  options: { description?: string; now?: number; includeUnderlay?: boolean } = {},
): Promise<ScenarioFile> {
  const now = options.now ?? Date.now();
  const [
    assetRows,
    peopleRows,
    partyRows,
    relationRows,
    regionRows,
    popRows,
    shapeRows,
    stateRows,
    settingsRows,
    electionRows,
    electionRegionalRows,
    electionPartyStatusRows,
    electionSenateSeatRows,
    voteRows,
    voteTallyRows,
    voteBreakdownRows,
    eventRows,
  ] = await Promise.all([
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
    db.select(
      'SELECT regime, security_state, leader_id, ruling_party_id, resistance_level, head_of_state_title, election_threshold, population_per_seat, world_date FROM world_state WHERE id = 1',
    ),
    db.select('SELECT key, value_json, updated_at FROM settings ORDER BY key'),
    db.select(
      'SELECT id, kind, seed, held_at, world_date, status, total_seats, government_formed, winner_person_id, winner_party_id, ruleset_json, overrides_json, snapshot_json, result_json, engine_version, created_at FROM elections ORDER BY held_at, id',
    ),
    db.select('SELECT election_id, region_id, round, subject_kind, subject_id, votes, seats FROM election_regional ORDER BY election_id, region_id, round, subject_kind, subject_id'),
    db.select('SELECT election_id, party_id, seats, status, loyalty FROM election_party_status ORDER BY election_id, party_id'),
    db.select('SELECT election_id, region_id, seat_no, party_id FROM election_senate_seats ORDER BY election_id, region_id, seat_no'),
    db.select(
      'SELECT id, kind, held_at, world_date, title, body, category, initiator, verdict, parliament_election_id, president_election_id, extra_json, created_at FROM votes ORDER BY held_at, id',
    ),
    db.select('SELECT vote_id, chamber, votes_for, votes_against, total, needed FROM vote_tallies ORDER BY vote_id, chamber'),
    db.select('SELECT vote_id, chamber, subject_kind, subject_id, seats, votes_for, votes_against FROM vote_breakdowns ORDER BY vote_id, chamber, subject_kind, subject_id'),
    db.select(
      'SELECT id, occurred_at, world_date, kind, title, body, color, image_asset_id, pinned, ref_kind, ref_id, payload_json FROM events ORDER BY occurred_at, id',
    ),
  ]);

  const stateRow = stateRows[0];
  if (!stateRow) throw new ScenarioError('У світі відсутній стан держави (world_state)');

  const includeUnderlay = options.includeUnderlay === true;
  const assets: ScenarioAsset[] = [];
  const exportedAssetIds = new Set<string>();
  for (const row of assetRows) {
    const base64 = extractBase64(row.bytes);
    if (base64 === null) continue;
    const rawKind = text(row.kind);
    const kind: ScenarioAssetKind = VALID_ASSET_KINDS.has(rawKind) ? (rawKind as ScenarioAssetKind) : 'other';
    if (!includeUnderlay && kind === 'map') continue;
    const id = text(row.id);
    exportedAssetIds.add(id);
    assets.push({
      id,
      kind,
      mime: text(row.mime),
      base64,
      sha256: textOrNull(row.sha256),
      origin: textOrNull(row.origin),
    });
  }

  let mapViewBox = '0 0 1920 1080';
  let countryName: string | undefined;
  const settings: ScenarioSettingEntry[] = [];
  for (const row of settingsRows) {
    const key = text(row.key);
    const valueJson = text(row.value_json);
    if (key === 'map.viewBox') {
      const parsed = safeJsonSetting(valueJson);
      if (parsed) mapViewBox = parsed;
    } else if (key === 'world.countryName') {
      const parsed = safeJsonSetting(valueJson);
      if (parsed) countryName = parsed;
    } else if (key === 'map.underlayAssetId') {
      const underlayId = safeJsonSetting(valueJson);
      if (!underlayId || !exportedAssetIds.has(underlayId)) continue;
    }
    settings.push({
      key,
      valueJson,
      updatedAt: num(row.updated_at),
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

  const rawRegime = text(stateRow.regime);
  const regime: Regime = rawRegime === 'authoritarian' ? 'authoritarian' : 'democracy';
  const rawSec = text(stateRow.security_state);
  const securityState: SecurityState = rawSec === 'emergency' || rawSec === 'martial' ? rawSec : 'peace';
  const worldState: ScenarioWorldState = {
    regime,
    securityState,
    leaderId: textOrNull(stateRow.leader_id),
    rulingPartyId: textOrNull(stateRow.ruling_party_id),
    resistanceLevel: num(stateRow.resistance_level),
    headOfStateTitle: text(stateRow.head_of_state_title),
    electionThreshold: num(stateRow.election_threshold),
    populationPerSeat: num(stateRow.population_per_seat),
    worldDate: textOrNull(stateRow.world_date),
  };

  const archive: ScenarioArchive = {
    elections: electionRows.map((row) => ({
      id: text(row.id),
      kind: (VALID_ELECTION_KINDS.has(text(row.kind)) ? text(row.kind) : 'parliament') as ScenarioElectionRow['kind'],
      seed: num(row.seed),
      heldAt: num(row.held_at),
      worldDate: textOrNull(row.world_date),
      status: (VALID_ELECTION_STATUS.has(text(row.status)) ? text(row.status) : 'committed') as ScenarioElectionRow['status'],
      totalSeats: row.total_seats === null || row.total_seats === undefined ? null : num(row.total_seats),
      governmentFormed: num(row.government_formed) === 1,
      winnerPersonId: textOrNull(row.winner_person_id),
      winnerPartyId: textOrNull(row.winner_party_id),
      rulesetJson: text(row.ruleset_json || '{}'),
      overridesJson: text(row.overrides_json || '{}'),
      snapshotJson: text(row.snapshot_json || '{}'),
      resultJson: text(row.result_json || '{}'),
      engineVersion: num(row.engine_version) || 1,
      createdAt: num(row.created_at),
    })),
    electionRegional: electionRegionalRows.map((row) => ({
      electionId: text(row.election_id),
      regionId: text(row.region_id),
      round: num(row.round) || 1,
      subjectKind: text(row.subject_kind) === 'person' ? 'person' : 'party',
      subjectId: text(row.subject_id),
      votes: num(row.votes),
      seats: num(row.seats),
    })),
    electionPartyStatus: electionPartyStatusRows.map((row) => {
      const rawStatus = textOrNull(row.status);
      return {
        electionId: text(row.election_id),
        partyId: text(row.party_id),
        seats: num(row.seats),
        status: rawStatus === 'coalition' || rawStatus === 'opposition' ? rawStatus : null,
        loyalty: row.loyalty === null || row.loyalty === undefined ? null : num(row.loyalty),
      };
    }),
    electionSenateSeats: electionSenateSeatRows.map((row) => ({
      electionId: text(row.election_id),
      regionId: text(row.region_id),
      seatNo: num(row.seat_no),
      partyId: text(row.party_id),
    })),
    votes: voteRows.map((row) => ({
      id: text(row.id),
      kind: (VALID_VOTE_KINDS.has(text(row.kind)) ? text(row.kind) : 'bill') as ScenarioVoteRow['kind'],
      heldAt: num(row.held_at),
      worldDate: textOrNull(row.world_date),
      title: text(row.title),
      body: text(row.body),
      category: text(row.category),
      initiator:
        textOrNull(row.initiator) === 'coalition'
          ? 'coalition'
          : textOrNull(row.initiator) === 'opposition'
            ? 'opposition'
            : null,
      verdict: text(row.verdict),
      parliamentElectionId: textOrNull(row.parliament_election_id),
      presidentElectionId: textOrNull(row.president_election_id),
      extraJson: text(row.extra_json || '{}'),
      createdAt: num(row.created_at),
    })),
    voteTallies: voteTallyRows.map((row) => ({
      voteId: text(row.vote_id),
      chamber: (VALID_CHAMBERS.has(text(row.chamber)) ? text(row.chamber) : 'house') as ScenarioVoteTallyRow['chamber'],
      votesFor: num(row.votes_for),
      votesAgainst: num(row.votes_against),
      total: num(row.total),
      needed: row.needed === null || row.needed === undefined ? null : num(row.needed),
    })),
    voteBreakdowns: voteBreakdownRows.map((row) => ({
      voteId: text(row.vote_id),
      chamber: (VALID_CHAMBERS.has(text(row.chamber)) ? text(row.chamber) : 'house') as ScenarioVoteBreakdownRow['chamber'],
      subjectKind: text(row.subject_kind) === 'person' ? 'person' : 'party',
      subjectId: text(row.subject_id),
      seats: num(row.seats),
      votesFor: num(row.votes_for),
      votesAgainst: num(row.votes_against),
    })),
    events: eventRows.map((row) => {
      const imageAssetId = textOrNull(row.image_asset_id);
      return {
        id: text(row.id),
        occurredAt: num(row.occurred_at),
        worldDate: textOrNull(row.world_date),
        kind: VALID_EVENT_KINDS.has(text(row.kind)) ? text(row.kind) : 'system',
        title: textOrNull(row.title),
        body: text(row.body),
        color: textOrNull(row.color),
        imageAssetId: imageAssetId && exportedAssetIds.has(imageAssetId) ? imageAssetId : null,
        pinned: num(row.pinned) === 1,
        refKind: textOrNull(row.ref_kind),
        refId: textOrNull(row.ref_id),
        payloadJson: text(row.payload_json || '{}'),
      };
    }),
  };

  return {
    format: SCENARIO_FORMAT,
    version: SCENARIO_VERSION,
    exportedAt: now,
    name: name.trim() || 'Сценарій',
    countryName,
    description: (options.description ?? '').trim(),
    mapViewBox,
    rules: {
      headOfStateTitle: worldState.headOfStateTitle,
      electionThreshold: worldState.electionThreshold,
      populationPerSeat: worldState.populationPerSeat,
    },
    regime,
    securityState,
    worldDate: worldState.worldDate,
    worldState,
    settings,
    archive,
    assets,
    people,
    parties,
    relations,
    regions,
    shapes,
  };
}

function validateArchive(
  raw: unknown,
  assetIds: ReadonlySet<string>,
  nowMs: number,
): ScenarioArchive | undefined {
  if (!isRecord(raw)) return undefined;

  const electionsRaw = Array.isArray(raw.elections) ? raw.elections : [];
  const electionIds = new Set<string>();
  const elections: ScenarioElectionRow[] = [];
  for (const entry of electionsRaw) {
    if (!isRecord(entry) || typeof entry.id !== 'string' || !entry.id.trim()) continue;
    const id = entry.id.trim();
    if (electionIds.has(id)) continue;
    electionIds.add(id);
    const kind = strOr(entry.kind, 'parliament');
    const status = strOr(entry.status, 'committed');
    elections.push({
      id,
      kind: (VALID_ELECTION_KINDS.has(kind) ? kind : 'parliament') as ScenarioElectionRow['kind'],
      seed: Math.trunc(numOr(entry.seed, 0)),
      heldAt: Math.trunc(numOr(entry.heldAt, nowMs)),
      worldDate: typeof entry.worldDate === 'string' ? entry.worldDate : null,
      status: (VALID_ELECTION_STATUS.has(status) ? status : 'committed') as ScenarioElectionRow['status'],
      totalSeats: typeof entry.totalSeats === 'number' && Number.isFinite(entry.totalSeats) ? Math.max(0, Math.round(entry.totalSeats)) : null,
      governmentFormed: entry.governmentFormed === true,
      winnerPersonId: typeof entry.winnerPersonId === 'string' ? entry.winnerPersonId : null,
      winnerPartyId: typeof entry.winnerPartyId === 'string' ? entry.winnerPartyId : null,
      rulesetJson: strOr(entry.rulesetJson, '{}'),
      overridesJson: strOr(entry.overridesJson, '{}'),
      snapshotJson: strOr(entry.snapshotJson, '{}'),
      resultJson: strOr(entry.resultJson, '{}'),
      engineVersion: Math.max(1, Math.round(numOr(entry.engineVersion, 1))),
      createdAt: Math.trunc(numOr(entry.createdAt, nowMs)),
    });
  }

  const electionRegional: ScenarioElectionRegionalRow[] = [];
  if (Array.isArray(raw.electionRegional)) {
    for (const entry of raw.electionRegional) {
      if (!isRecord(entry)) continue;
      const electionId = strOr(entry.electionId);
      const regionId = strOr(entry.regionId);
      const subjectId = strOr(entry.subjectId);
      if (!electionId || !electionIds.has(electionId) || !regionId || !subjectId) continue;
      electionRegional.push({
        electionId,
        regionId,
        round: Math.max(1, Math.round(numOr(entry.round, 1))),
        subjectKind: entry.subjectKind === 'person' ? 'person' : 'party',
        subjectId,
        votes: Math.max(0, Math.round(numOr(entry.votes, 0))),
        seats: Math.max(0, Math.round(numOr(entry.seats, 0))),
      });
    }
  }

  const electionPartyStatus: ScenarioElectionPartyStatusRow[] = [];
  if (Array.isArray(raw.electionPartyStatus)) {
    for (const entry of raw.electionPartyStatus) {
      if (!isRecord(entry)) continue;
      const electionId = strOr(entry.electionId);
      const partyId = strOr(entry.partyId);
      if (!electionId || !electionIds.has(electionId) || !partyId) continue;
      const st = entry.status === 'coalition' || entry.status === 'opposition' ? entry.status : null;
      const loyalty =
        typeof entry.loyalty === 'number' && Number.isFinite(entry.loyalty)
          ? Math.min(100, Math.max(0, entry.loyalty))
          : null;
      electionPartyStatus.push({
        electionId,
        partyId,
        seats: Math.max(0, Math.round(numOr(entry.seats, 0))),
        status: st,
        loyalty,
      });
    }
  }

  const electionSenateSeats: ScenarioElectionSenateSeatRow[] = [];
  if (Array.isArray(raw.electionSenateSeats)) {
    for (const entry of raw.electionSenateSeats) {
      if (!isRecord(entry)) continue;
      const electionId = strOr(entry.electionId);
      const regionId = strOr(entry.regionId);
      const partyId = strOr(entry.partyId);
      if (!electionId || !electionIds.has(electionId) || !regionId || !partyId) continue;
      electionSenateSeats.push({
        electionId,
        regionId,
        seatNo: Math.max(1, Math.round(numOr(entry.seatNo, 1))),
        partyId,
      });
    }
  }

  const votesRaw = Array.isArray(raw.votes) ? raw.votes : [];
  const voteIds = new Set<string>();
  const votes: ScenarioVoteRow[] = [];
  for (const entry of votesRaw) {
    if (!isRecord(entry) || typeof entry.id !== 'string' || !entry.id.trim()) continue;
    const id = entry.id.trim();
    if (voteIds.has(id)) continue;
    voteIds.add(id);
    const kind = strOr(entry.kind, 'bill');
    const parlRef = typeof entry.parliamentElectionId === 'string' && electionIds.has(entry.parliamentElectionId)
      ? entry.parliamentElectionId
      : null;
    const presRef = typeof entry.presidentElectionId === 'string' && electionIds.has(entry.presidentElectionId)
      ? entry.presidentElectionId
      : null;
    votes.push({
      id,
      kind: (VALID_VOTE_KINDS.has(kind) ? kind : 'bill') as ScenarioVoteRow['kind'],
      heldAt: Math.trunc(numOr(entry.heldAt, nowMs)),
      worldDate: typeof entry.worldDate === 'string' ? entry.worldDate : null,
      title: strOr(entry.title, 'Голосування'),
      body: strOr(entry.body, ''),
      category: strOr(entry.category, ''),
      initiator: entry.initiator === 'coalition' || entry.initiator === 'opposition' ? entry.initiator : null,
      verdict: strOr(entry.verdict, ''),
      parliamentElectionId: parlRef,
      presidentElectionId: presRef,
      extraJson: strOr(entry.extraJson, '{}'),
      createdAt: Math.trunc(numOr(entry.createdAt, nowMs)),
    });
  }

  const voteTallies: ScenarioVoteTallyRow[] = [];
  if (Array.isArray(raw.voteTallies)) {
    for (const entry of raw.voteTallies) {
      if (!isRecord(entry)) continue;
      const voteId = strOr(entry.voteId);
      const chamber = strOr(entry.chamber, 'house');
      if (!voteId || !voteIds.has(voteId) || !VALID_CHAMBERS.has(chamber)) continue;
      voteTallies.push({
        voteId,
        chamber: chamber as ScenarioVoteTallyRow['chamber'],
        votesFor: Math.max(0, Math.round(numOr(entry.votesFor, 0))),
        votesAgainst: Math.max(0, Math.round(numOr(entry.votesAgainst, 0))),
        total: Math.max(0, Math.round(numOr(entry.total, 0))),
        needed: typeof entry.needed === 'number' && Number.isFinite(entry.needed) ? Math.max(0, Math.round(entry.needed)) : null,
      });
    }
  }

  const voteBreakdowns: ScenarioVoteBreakdownRow[] = [];
  if (Array.isArray(raw.voteBreakdowns)) {
    for (const entry of raw.voteBreakdowns) {
      if (!isRecord(entry)) continue;
      const voteId = strOr(entry.voteId);
      const chamber = strOr(entry.chamber, 'house');
      const subjectId = strOr(entry.subjectId);
      if (!voteId || !voteIds.has(voteId) || !VALID_CHAMBERS.has(chamber) || !subjectId) continue;
      voteBreakdowns.push({
        voteId,
        chamber: chamber as ScenarioVoteBreakdownRow['chamber'],
        subjectKind: entry.subjectKind === 'person' ? 'person' : 'party',
        subjectId,
        seats: Math.max(0, Math.round(numOr(entry.seats, 0))),
        votesFor: Math.max(0, Math.round(numOr(entry.votesFor, 0))),
        votesAgainst: Math.max(0, Math.round(numOr(entry.votesAgainst, 0))),
      });
    }
  }

  const events: ScenarioEventRow[] = [];
  const seenEventIds = new Set<string>();
  if (Array.isArray(raw.events)) {
    for (const entry of raw.events) {
      if (!isRecord(entry) || typeof entry.id !== 'string' || !entry.id.trim()) continue;
      const id = entry.id.trim();
      if (seenEventIds.has(id)) continue;
      seenEventIds.add(id);
      const kind = strOr(entry.kind, 'system');
      const imageAssetId = typeof entry.imageAssetId === 'string' && assetIds.has(entry.imageAssetId) ? entry.imageAssetId : null;
      events.push({
        id,
        occurredAt: Math.trunc(numOr(entry.occurredAt, nowMs)),
        worldDate: typeof entry.worldDate === 'string' ? entry.worldDate : null,
        kind: VALID_EVENT_KINDS.has(kind) ? kind : 'system',
        title: typeof entry.title === 'string' ? entry.title : null,
        body: strOr(entry.body, ''),
        color: typeof entry.color === 'string' ? entry.color : null,
        imageAssetId,
        pinned: entry.pinned === true,
        refKind: typeof entry.refKind === 'string' ? entry.refKind : null,
        refId: typeof entry.refId === 'string' ? entry.refId : null,
        payloadJson: strOr(entry.payloadJson, '{}'),
      });
    }
  }

  return {
    elections,
    electionRegional,
    electionPartyStatus,
    electionSenateSeats,
    votes,
    voteTallies,
    voteBreakdowns,
    events,
  };
}

/** Перевіряє структуру, посилання та обмеження файлу .zenscenario (повна зворотна сумісність зі старими файлами). */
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

  let worldState: ScenarioWorldState | undefined;
  if (isRecord(raw.worldState)) {
    const ws = raw.worldState;
    const rawWsLeader = typeof ws.leaderId === 'string' ? ws.leaderId : null;
    const rawWsParty = typeof ws.rulingPartyId === 'string' ? ws.rulingPartyId : null;
    worldState = {
      regime: ws.regime === 'authoritarian' ? 'authoritarian' : regime ?? 'democracy',
      securityState:
        ws.securityState === 'emergency' || ws.securityState === 'martial' || ws.securityState === 'peace'
          ? ws.securityState
          : securityState ?? 'peace',
      leaderId: rawWsLeader && personIds.has(rawWsLeader) ? rawWsLeader : null,
      rulingPartyId: rawWsParty && partyIds.has(rawWsParty) ? rawWsParty : null,
      resistanceLevel: Math.min(100, Math.max(0, numOr(ws.resistanceLevel, 0))),
      headOfStateTitle: typeof ws.headOfStateTitle === 'string' && ws.headOfStateTitle.trim() ? ws.headOfStateTitle.trim() : rules.headOfStateTitle,
      electionThreshold: Math.min(100, Math.max(0, numOr(ws.electionThreshold, rules.electionThreshold))),
      populationPerSeat: Math.max(1, Math.round(numOr(ws.populationPerSeat, rules.populationPerSeat))),
      worldDate: typeof ws.worldDate === 'string' && ws.worldDate.trim() ? ws.worldDate.trim() : worldDate,
    };
  }

  let settings: ScenarioSettingEntry[] | undefined;
  if (Array.isArray(raw.settings)) {
    const seenKeys = new Set<string>();
    settings = [];
    for (const entry of raw.settings) {
      if (!isRecord(entry) || typeof entry.key !== 'string' || !entry.key.trim()) continue;
      const key = entry.key.trim();
      if (seenKeys.has(key)) continue;
      if (typeof entry.valueJson !== 'string') continue;
      if (key === 'map.underlayAssetId') {
        const underlayId = safeJsonSetting(entry.valueJson);
        if (!underlayId || !assetIds.has(underlayId)) continue;
      }
      seenKeys.add(key);
      settings.push({
        key,
        valueJson: entry.valueJson,
        updatedAt: Math.trunc(numOr(entry.updatedAt, exportedAt)),
      });
    }
  }

  const archive = validateArchive(raw.archive, assetIds, exportedAt);

  return {
    format: SCENARIO_FORMAT,
    version: SCENARIO_VERSION,
    exportedAt,
    name,
    countryName,
    description,
    mapViewBox,
    rules,
    regime: worldState?.regime ?? regime,
    securityState: worldState?.securityState ?? securityState,
    worldDate: worldState?.worldDate ?? worldDate,
    worldState,
    settings,
    archive,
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

function appendArchiveStatements(out: Statement[], archive: ScenarioArchive): void {
  const add = (sql: string, params: SqlParam[] = []): void => {
    out.push({ sql, params });
  };

  for (const e of archive.elections) {
    add(
      'INSERT INTO elections (id, kind, seed, held_at, world_date, status, total_seats, government_formed, winner_person_id, winner_party_id, ruleset_json, overrides_json, snapshot_json, result_json, engine_version, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        e.id,
        e.kind,
        e.seed,
        e.heldAt,
        e.worldDate,
        e.status,
        e.totalSeats,
        e.governmentFormed ? 1 : 0,
        e.winnerPersonId,
        e.winnerPartyId,
        e.rulesetJson,
        e.overridesJson,
        e.snapshotJson,
        e.resultJson,
        e.engineVersion,
        e.createdAt,
      ],
    );
  }

  for (const r of archive.electionRegional) {
    add(
      'INSERT INTO election_regional (election_id, region_id, round, subject_kind, subject_id, votes, seats) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [r.electionId, r.regionId, r.round, r.subjectKind, r.subjectId, r.votes, r.seats],
    );
  }

  for (const ps of archive.electionPartyStatus) {
    add(
      'INSERT INTO election_party_status (election_id, party_id, seats, status, loyalty) VALUES (?, ?, ?, ?, ?)',
      [ps.electionId, ps.partyId, ps.seats, ps.status, ps.loyalty],
    );
  }

  for (const ss of archive.electionSenateSeats) {
    add(
      'INSERT INTO election_senate_seats (election_id, region_id, seat_no, party_id) VALUES (?, ?, ?, ?)',
      [ss.electionId, ss.regionId, ss.seatNo, ss.partyId],
    );
  }

  for (const v of archive.votes) {
    add(
      'INSERT INTO votes (id, kind, held_at, world_date, title, body, category, initiator, verdict, parliament_election_id, president_election_id, extra_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        v.id,
        v.kind,
        v.heldAt,
        v.worldDate,
        v.title,
        v.body,
        v.category,
        v.initiator,
        v.verdict,
        v.parliamentElectionId,
        v.presidentElectionId,
        v.extraJson,
        v.createdAt,
      ],
    );
  }

  for (const t of archive.voteTallies) {
    add(
      'INSERT INTO vote_tallies (vote_id, chamber, votes_for, votes_against, total, needed) VALUES (?, ?, ?, ?, ?, ?)',
      [t.voteId, t.chamber, t.votesFor, t.votesAgainst, t.total, t.needed],
    );
  }

  for (const b of archive.voteBreakdowns) {
    add(
      'INSERT INTO vote_breakdowns (vote_id, chamber, subject_kind, subject_id, seats, votes_for, votes_against) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [b.voteId, b.chamber, b.subjectKind, b.subjectId, b.seats, b.votesFor, b.votesAgainst],
    );
  }

  for (const ev of archive.events) {
    add(
      'INSERT INTO events (id, occurred_at, world_date, kind, title, body, color, image_asset_id, pinned, ref_kind, ref_id, payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        ev.id,
        ev.occurredAt,
        ev.worldDate,
        ev.kind,
        ev.title,
        ev.body,
        ev.color,
        ev.imageAssetId,
        ev.pinned ? 1 : 0,
        ev.refKind,
        ev.refId,
        ev.payloadJson,
      ],
    );
  }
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

  // Відновлюємо усі налаштування зі сценарію (включно з кампанією, календарем, підкладкою тощо)
  const writtenKeys = new Set<string>();
  for (const entry of scenario.settings ?? []) {
    writtenKeys.add(entry.key);
    add(
      'INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at',
      [entry.key, entry.valueJson, entry.updatedAt || nowMs],
    );
  }
  if (!writtenKeys.has('map.viewBox')) {
    add(
      "INSERT INTO settings (key, value_json, updated_at) VALUES ('map.viewBox', ?, ?) ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
      [JSON.stringify(scenario.mapViewBox), nowMs],
    );
  }
  const resolvedCountry = (scenario.countryName ?? scenario.name).trim();
  if (resolvedCountry && !writtenKeys.has('world.countryName')) {
    add(
      "INSERT INTO settings (key, value_json, updated_at) VALUES ('world.countryName', ?, ?) ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
      [JSON.stringify(resolvedCountry), nowMs],
    );
  }

  const ws = scenario.worldState;
  add(
    'UPDATE world_state SET regime = ?, security_state = ?, leader_id = ?, ruling_party_id = ?, resistance_level = ?, head_of_state_title = ?, election_threshold = ?, population_per_seat = ?, world_date = ?, updated_at = ? WHERE id = 1',
    [
      ws?.regime ?? scenario.regime ?? 'democracy',
      ws?.securityState ?? scenario.securityState ?? 'peace',
      ws?.leaderId ?? null,
      ws?.rulingPartyId ?? null,
      ws?.resistanceLevel ?? 0,
      ws?.headOfStateTitle ?? scenario.rules.headOfStateTitle,
      ws?.electionThreshold ?? scenario.rules.electionThreshold,
      ws?.populationPerSeat ?? scenario.rules.populationPerSeat,
      ws?.worldDate ?? scenario.worldDate ?? null,
      nowMs,
    ],
  );

  if (scenario.archive) {
    appendArchiveStatements(out, scenario.archive);
  }

  if (!scenario.archive || scenario.archive.events.length === 0) {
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
  }

  return out;
}

/**
 * Замінює поточний світ вмістом сценарію однією транзакцією в журналі Undo/Redo.
 * Якщо сценарій містить архів — відновлює також вибори, голосування та журнал подій.
 * Для старих сценаріїв без поля `archive` чинний архів світу залишається без змін.
 */
export async function applyScenarioInPlace(
  db: DbPort,
  journal: Journal,
  scenario: ScenarioFile,
  nowMs: number,
  newId: (nowMs: number) => string,
): Promise<void> {
  const replaceArchive = scenario.archive !== undefined;
  const [
    prevAssets,
    prevPeople,
    prevParties,
    prevRelations,
    prevRegions,
    prevPop,
    prevShapes,
    prevStateRows,
    prevSettings,
    eventAssets,
    prevElections,
    prevElectionRegional,
    prevElectionPartyStatus,
    prevElectionSenateSeats,
    prevVotes,
    prevVoteTallies,
    prevVoteBreakdowns,
    prevEvents,
  ] = await Promise.all([
    db.select('SELECT * FROM assets'),
    db.select('SELECT * FROM people'),
    db.select('SELECT * FROM parties'),
    db.select('SELECT * FROM party_relations'),
    db.select('SELECT * FROM regions'),
    db.select('SELECT * FROM region_party_popularity'),
    db.select('SELECT * FROM map_shapes'),
    db.select('SELECT * FROM world_state WHERE id = 1'),
    db.select('SELECT * FROM settings'),
    replaceArchive
      ? Promise.resolve([] as Record<string, unknown>[])
      : db.select('SELECT DISTINCT image_asset_id AS id FROM events WHERE image_asset_id IS NOT NULL'),
    replaceArchive ? db.select('SELECT * FROM elections') : Promise.resolve([] as Record<string, unknown>[]),
    replaceArchive ? db.select('SELECT * FROM election_regional') : Promise.resolve([] as Record<string, unknown>[]),
    replaceArchive ? db.select('SELECT * FROM election_party_status') : Promise.resolve([] as Record<string, unknown>[]),
    replaceArchive ? db.select('SELECT * FROM election_senate_seats') : Promise.resolve([] as Record<string, unknown>[]),
    replaceArchive ? db.select('SELECT * FROM votes') : Promise.resolve([] as Record<string, unknown>[]),
    replaceArchive ? db.select('SELECT * FROM vote_tallies') : Promise.resolve([] as Record<string, unknown>[]),
    replaceArchive ? db.select('SELECT * FROM vote_breakdowns') : Promise.resolve([] as Record<string, unknown>[]),
    replaceArchive ? db.select('SELECT * FROM events') : Promise.resolve([] as Record<string, unknown>[]),
  ]);

  const prevState = prevStateRows[0];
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

  if (replaceArchive) {
    forward.push(
      { sql: 'DELETE FROM vote_breakdowns' },
      { sql: 'DELETE FROM vote_tallies' },
      { sql: 'DELETE FROM votes' },
      { sql: 'DELETE FROM election_senate_seats' },
      { sql: 'DELETE FROM election_party_status' },
      { sql: 'DELETE FROM election_regional' },
      { sql: 'DELETE FROM elections' },
      { sql: 'DELETE FROM events' },
    );
  }

  // Видаляємо лише ті активи, на які не посилаються збережені події журналу.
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

  if (scenario.settings && scenario.settings.length > 0) {
    forward.push({ sql: 'DELETE FROM settings' });
    const writtenKeys = new Set<string>();
    for (const entry of scenario.settings) {
      writtenKeys.add(entry.key);
      forward.push({
        sql: 'INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)',
        params: [entry.key, entry.valueJson, entry.updatedAt || nowMs],
      });
    }
    if (!writtenKeys.has('map.viewBox')) {
      forward.push({
        sql: "INSERT INTO settings (key, value_json, updated_at) VALUES ('map.viewBox', ?, ?)",
        params: [JSON.stringify(scenario.mapViewBox), nowMs],
      });
    }
    const resolvedCountry = (scenario.countryName ?? scenario.name).trim();
    if (resolvedCountry && !writtenKeys.has('world.countryName')) {
      forward.push({
        sql: "INSERT INTO settings (key, value_json, updated_at) VALUES ('world.countryName', ?, ?)",
        params: [JSON.stringify(resolvedCountry), nowMs],
      });
    }
  } else {
    forward.push({
      sql: "INSERT INTO settings (key, value_json, updated_at) VALUES ('map.viewBox', ?, ?) ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
      params: [JSON.stringify(scenario.mapViewBox), nowMs],
    });
    if (scenario.countryName) {
      forward.push({
        sql: "INSERT INTO settings (key, value_json, updated_at) VALUES ('world.countryName', ?, ?) ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
        params: [JSON.stringify(scenario.countryName), nowMs],
      });
    }
  }

  const ws = scenario.worldState;
  forward.push({
    sql: 'UPDATE world_state SET regime = ?, security_state = ?, leader_id = ?, ruling_party_id = ?, resistance_level = ?, head_of_state_title = ?, election_threshold = ?, population_per_seat = ?, world_date = ?, updated_at = ? WHERE id = 1',
    params: [
      ws?.regime ?? scenario.regime ?? (prevState ? text(prevState.regime) : 'democracy'),
      ws?.securityState ?? scenario.securityState ?? (prevState ? text(prevState.security_state) : 'peace'),
      ws?.leaderId ?? null,
      ws?.rulingPartyId ?? null,
      ws?.resistanceLevel ?? (prevState ? num(prevState.resistance_level) : 0),
      ws?.headOfStateTitle ?? scenario.rules.headOfStateTitle,
      ws?.electionThreshold ?? scenario.rules.electionThreshold,
      ws?.populationPerSeat ?? scenario.rules.populationPerSeat,
      ws?.worldDate ?? scenario.worldDate ?? (prevState ? textOrNull(prevState.world_date) : null),
      nowMs,
    ],
  });

  if (replaceArchive && scenario.archive) {
    appendArchiveStatements(forward, scenario.archive);
  }

  const eventId = newId(nowMs);
  forward.push({
    sql: "INSERT INTO events (id, occurred_at, kind, title, body, pinned, payload_json) VALUES (?, ?, 'system', ?, ?, 0, ?)",
    params: [
      eventId,
      nowMs,
      'Імпортовано сценарій',
      `Застосовано сценарій «${scenario.name}»: ${scenario.parties.length} партій, ${scenario.people.length} політиків, ${scenario.regions.length} регіонів${replaceArchive && scenario.archive ? `, ${scenario.archive.elections.length} виборів в архіві` : ''}.`,
      JSON.stringify({ scenarioName: scenario.name, version: scenario.version, hasArchive: replaceArchive }),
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
  if (replaceArchive) {
    undo.push(
      { sql: 'DELETE FROM vote_breakdowns' },
      { sql: 'DELETE FROM vote_tallies' },
      { sql: 'DELETE FROM votes' },
      { sql: 'DELETE FROM election_senate_seats' },
      { sql: 'DELETE FROM election_party_status' },
      { sql: 'DELETE FROM election_regional' },
      { sql: 'DELETE FROM elections' },
      { sql: 'DELETE FROM events' },
    );
  }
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

  undo.push({ sql: 'DELETE FROM settings' });
  for (const row of prevSettings) undo.push(insertFromRow('settings', row));

  if (prevState) {
    undo.push({
      sql: 'UPDATE world_state SET regime = ?, security_state = ?, leader_id = ?, ruling_party_id = ?, resistance_level = ?, head_of_state_title = ?, election_threshold = ?, population_per_seat = ?, world_date = ?, updated_at = ? WHERE id = 1',
      params: [
        text(prevState.regime),
        text(prevState.security_state),
        textOrNull(prevState.leader_id),
        textOrNull(prevState.ruling_party_id),
        num(prevState.resistance_level),
        text(prevState.head_of_state_title),
        num(prevState.election_threshold),
        num(prevState.population_per_seat),
        textOrNull(prevState.world_date),
        num(prevState.updated_at),
      ],
    });
  }

  if (replaceArchive) {
    for (const row of prevElections) undo.push(insertFromRow('elections', row));
    for (const row of prevElectionRegional) undo.push(insertFromRow('election_regional', row));
    for (const row of prevElectionPartyStatus) undo.push(insertFromRow('election_party_status', row));
    for (const row of prevElectionSenateSeats) undo.push(insertFromRow('election_senate_seats', row));
    for (const row of prevVotes) undo.push(insertFromRow('votes', row));
    for (const row of prevVoteTallies) undo.push(insertFromRow('vote_tallies', row));
    for (const row of prevVoteBreakdowns) undo.push(insertFromRow('vote_breakdowns', row));
    for (const row of prevEvents) undo.push(insertFromRow('events', row));
  }

  await journal.record({
    action: 'scenario.apply',
    summary: `Імпорт сценарію «${scenario.name}»`,
    forward,
    undo,
  });
}
