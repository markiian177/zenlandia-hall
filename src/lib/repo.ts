import { bridge } from './bridge.ts';
import { base64ToBytes } from './base64.ts';
import type { RegionGeometry } from '../engine/geometry.ts';
import type {
  MapShape,
  Party,
  PartyRelation,
  Person,
  Region,
  WorldData,
  WorldEvent,
  WorldState,
} from '../engine/types.ts';

type Row = Record<string, unknown>;

const text = (value: unknown): string => String(value ?? '');
const textOrNull = (value: unknown): string | null => (value === null || value === undefined ? null : String(value));
const num = (value: unknown): number => Number(value ?? 0);
const flag = (value: unknown): boolean => Number(value ?? 0) === 1;

const DEFAULT_VIEW_BOX = '0 0 1920 1080';

function parseViewBox(rows: Row[]): string {
  const first = rows[0];
  if (!first) return DEFAULT_VIEW_BOX;
  try {
    const parsed: unknown = JSON.parse(text(first.value_json));
    return typeof parsed === 'string' && parsed.trim() ? parsed : DEFAULT_VIEW_BOX;
  } catch {
    return DEFAULT_VIEW_BOX;
  }
}

function parseState(rows: Row[]): WorldState {
  const row = rows[0];
  if (!row) throw new Error('У файлі світу немає рядка стану держави (world_state)');
  const regime = text(row.regime);
  const security = text(row.security_state);
  return {
    regime: regime === 'authoritarian' ? 'authoritarian' : 'democracy',
    securityState: security === 'emergency' || security === 'martial' ? security : 'peace',
    leaderId: textOrNull(row.leader_id),
    rulingPartyId: textOrNull(row.ruling_party_id),
    resistanceLevel: num(row.resistance_level),
    headOfStateTitle: text(row.head_of_state_title),
    electionThreshold: num(row.election_threshold),
    populationPerSeat: num(row.population_per_seat),
    worldDate: textOrNull(row.world_date),
  };
}

/** Зчитує весь реєстр світу одним проходом. Дані невеликі, тому тримаємо їх у пам'яті незмінними. */
export async function loadWorldData(): Promise<WorldData> {
  const [peopleRows, partyRows, relationRows, regionRows, popularityRows, shapeRows, stateRows, viewBoxRows, countryRows, underlayRows, eventRows, geometryRows] =
    await Promise.all([
      bridge.select(
        'SELECT id, name, photo_asset_id, large_photo_asset_id, sort_order FROM people ORDER BY sort_order, name',
      ),
      bridge.select(
        'SELECT id, name, leader_id, color, flag_asset_id, economic, social, active, sort_order FROM parties ORDER BY sort_order, name',
      ),
      bridge.select('SELECT from_party_id, to_party_id, relation FROM party_relations ORDER BY from_party_id, to_party_id'),
      bridge.select(
        'SELECT id, name, population, description, native_leader_id, is_capital, path_d, sort_order FROM regions ORDER BY sort_order, name',
      ),
      bridge.select('SELECT region_id, party_id, popularity FROM region_party_popularity'),
      bridge.select('SELECT id, path_d, role FROM map_shapes ORDER BY sort_order'),
      bridge.select('SELECT * FROM world_state WHERE id = 1'),
      bridge.select("SELECT value_json FROM settings WHERE key = 'map.viewBox'"),
      bridge.select("SELECT value_json FROM settings WHERE key = 'world.countryName'"),
      bridge.select("SELECT value_json FROM settings WHERE key = 'map.underlayAssetId'"),
      bridge.select('SELECT id, occurred_at, kind, title, body FROM events ORDER BY occurred_at DESC, id DESC LIMIT 8'),
      bridge.select('SELECT * FROM region_geometry'),
    ]);

  const people: Person[] = peopleRows.map((row) => ({
    id: text(row.id),
    name: text(row.name),
    photoAssetId: textOrNull(row.photo_asset_id),
    largePhotoAssetId: textOrNull(row.large_photo_asset_id),
    sortOrder: num(row.sort_order),
  }));

  const parties: Party[] = partyRows.map((row) => ({
    id: text(row.id),
    name: text(row.name),
    leaderId: textOrNull(row.leader_id),
    color: text(row.color),
    flagAssetId: textOrNull(row.flag_asset_id),
    economic: num(row.economic),
    social: num(row.social),
    active: flag(row.active),
    sortOrder: num(row.sort_order),
  }));

  const relations: PartyRelation[] = relationRows.map((row) => {
    const relation = text(row.relation);
    return {
      fromPartyId: text(row.from_party_id),
      toPartyId: text(row.to_party_id),
      relation: relation === 'ally' || relation === 'competitor' ? relation : 'neutral',
    };
  });

  const popularityByRegion = new Map<string, Record<string, number>>();
  for (const row of popularityRows) {
    const regionId = text(row.region_id);
    const bucket = popularityByRegion.get(regionId) ?? {};
    bucket[text(row.party_id)] = num(row.popularity);
    popularityByRegion.set(regionId, bucket);
  }

  const regions: Region[] = regionRows.map((row) => ({
    id: text(row.id),
    name: text(row.name),
    population: num(row.population),
    description: text(row.description),
    nativeLeaderId: textOrNull(row.native_leader_id),
    isCapital: flag(row.is_capital),
    pathD: text(row.path_d),
    sortOrder: num(row.sort_order),
    popularity: popularityByRegion.get(text(row.id)) ?? {},
  }));

  const shapes: MapShape[] = shapeRows.map((row) => ({
    id: text(row.id),
    pathD: text(row.path_d),
    role: text(row.role) === 'decor' ? 'decor' : 'unassigned',
  }));

  const recentEvents: WorldEvent[] = eventRows.map((row) => ({
    id: text(row.id),
    occurredAt: num(row.occurred_at),
    kind: text(row.kind),
    title: textOrNull(row.title),
    body: text(row.body),
  }));

  const geometry: Record<string, RegionGeometry> = {};
  for (const row of geometryRows) {
    let neighbors: string[] = [];
    try {
      const parsed: unknown = JSON.parse(text(row.neighbors_json));
      if (Array.isArray(parsed)) neighbors = parsed.map((entry) => String(entry));
    } catch {
      neighbors = [];
    }
    const id = text(row.region_id);
    geometry[id] = {
      regionId: id,
      bbox: { x: num(row.bbox_x), y: num(row.bbox_y), w: num(row.bbox_w), h: num(row.bbox_h) },
      centroid: { x: num(row.centroid_x), y: num(row.centroid_y) },
      label: { x: num(row.label_x), y: num(row.label_y) },
      area: num(row.area),
      neighbors,
      pathHash: text(row.path_hash),
    };
  }

  let countryName: string | undefined;
  if (countryRows[0]) {
    try {
      const parsed: unknown = JSON.parse(text(countryRows[0].value_json));
      if (typeof parsed === 'string' && parsed.trim()) countryName = parsed.trim();
    } catch {
      countryName = undefined;
    }
  }

  let mapUnderlayAssetId: string | null = null;
  if (underlayRows[0]) {
    try {
      const parsed: unknown = JSON.parse(text(underlayRows[0].value_json));
      if (typeof parsed === 'string' && parsed.trim()) mapUnderlayAssetId = parsed.trim();
    } catch {
      mapUnderlayAssetId = null;
    }
  }

  return {
    countryName,
    mapUnderlayAssetId,
    people,
    geometry,
    parties,
    relations,
    regions,
    shapes,
    state: parseState(stateRows),
    mapViewBox: parseViewBox(viewBoxRows),
    recentEvents,
  };
}

/** Перетворює всі активи світу на blob-адреси для <img>. Повертає id → URL. */
export async function loadAssetUrls(): Promise<Record<string, string>> {
  const rows = await bridge.select('SELECT id, mime, bytes FROM assets');
  const urls: Record<string, string> = {};
  for (const row of rows) {
    const blob = row.bytes;
    if (blob === null || typeof blob !== 'object' || !('__blob' in blob)) continue;
    const bytes = base64ToBytes(String((blob as { __blob: string }).__blob));
    urls[text(row.id)] = URL.createObjectURL(new Blob([bytes as BlobPart], { type: text(row.mime) }));
  }
  return urls;
}

export function revokeAssetUrls(urls: Record<string, string>): void {
  for (const url of Object.values(urls)) URL.revokeObjectURL(url);
}
