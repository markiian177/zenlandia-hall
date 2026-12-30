import type { SqlParam, Statement } from '../db-types.ts';
import { bytesToBase64 } from '../base64.ts';
import { computeRegionGeometry } from '../../engine/geometry.ts';
import { geometryInsert } from '../../services/geometry.ts';
import { ulid } from '../ids.ts';
import { flagAssetId, personAssetId } from './seed-types.ts';
import type { SeedAsset, SeedWorld } from './seed-types.ts';

/**
 * Перетворює сід на послідовність SQL-інструкцій для одного транзакційного запису у свіжий світ.
 * Функція чиста: однакові вхідні дані дають однакові інструкції (крім ULID першої події журналу).
 * Порядок інструкцій важливий для зовнішніх ключів: активи → люди → партії → регіони.
 */
export function buildSeedStatements(seed: SeedWorld, assets: readonly SeedAsset[], nowMs: number): Statement[] {
  const out: Statement[] = [];
  const add = (sql: string, params: SqlParam[] = []): void => {
    out.push({ sql, params });
  };
  const have = new Set(assets.map((asset) => asset.id));
  const assetOrNull = (id: string): string | null => (have.has(id) ? id : null);

  add('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [
    'seed_id',
    seed.seedId,
  ]);
  add('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [
    'seed_version',
    String(seed.seedVersion),
  ]);

  for (const asset of assets) {
    add('INSERT INTO assets (id, kind, mime, bytes, sha256, origin, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [
      asset.id,
      asset.kind,
      asset.mime,
      { __blob: bytesToBase64(asset.bytes) },
      asset.sha256,
      asset.origin,
      nowMs,
    ]);
  }

  seed.people.forEach((person, index) => {
    const photo = assetOrNull(personAssetId(person.id));
    add(
      'INSERT INTO people (id, name, photo_asset_id, large_photo_asset_id, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [person.id, person.name, photo, photo, index, nowMs],
    );
  });

  seed.parties.forEach((party, index) => {
    add(
      'INSERT INTO parties (id, name, leader_id, color, flag_asset_id, economic, social, active, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)',
      [
        party.id,
        party.name,
        party.leaderId,
        party.color,
        assetOrNull(flagAssetId(party.id)),
        party.economic,
        party.social,
        index,
        nowMs,
      ],
    );
  });

  for (const relation of seed.relations) {
    add('INSERT INTO party_relations (from_party_id, to_party_id, relation) VALUES (?, ?, ?)', [
      relation.fromPartyId,
      relation.toPartyId,
      relation.relation,
    ]);
  }

  seed.regions.forEach((region, index) => {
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
        index,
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

  for (const entry of computeRegionGeometry(seed.regions.map((region) => ({ id: region.id, pathD: region.pathD })))) {
    const statement = geometryInsert(entry);
    add(statement.sql, statement.params ?? []);
  }

  seed.shapes.forEach((shape, index) => {
    add("INSERT INTO map_shapes (id, path_d, role, sort_order) VALUES (?, ?, 'unassigned', ?)", [
      shape.id,
      shape.pathD,
      index,
    ]);
  });

  add('INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)', [
    'map.viewBox',
    JSON.stringify(seed.mapViewBox),
    nowMs,
  ]);

  add(
    'UPDATE world_state SET head_of_state_title = ?, election_threshold = ?, population_per_seat = ?, updated_at = ? WHERE id = 1',
    [seed.rules.headOfStateTitle, seed.rules.electionThreshold, seed.rules.populationPerSeat, nowMs],
  );

  add(
    "INSERT INTO events (id, occurred_at, kind, title, body, pinned, payload_json) VALUES (?, ?, 'system', ?, ?, 0, ?)",
    [
      ulid(nowMs),
      nowMs,
      'Світ створено',
      `Створено світ «${seed.name}» зі стандартного сценарію: ${seed.parties.length} партій, ${seed.people.length} політиків, ${seed.regions.length} регіонів.`,
      JSON.stringify({ seedId: seed.seedId, seedVersion: seed.seedVersion, imagesImported: assets.length }),
    ],
  );

  return out;
}

/** Файли сіда, для яких не знайдено зображення (для повідомлення користувачеві). */
export function missingSeedImages(seed: SeedWorld, assets: readonly SeedAsset[]): string[] {
  const have = new Set(assets.map((asset) => asset.id));
  const missing: string[] = [];
  for (const person of seed.people) {
    if (!have.has(personAssetId(person.id))) missing.push(person.imageFile);
  }
  for (const party of seed.parties) {
    if (!have.has(flagAssetId(party.id))) missing.push(party.flagFile);
  }
  return missing;
}
