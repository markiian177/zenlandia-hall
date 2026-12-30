import { flagAssetId, personAssetId } from './seed-types.ts';
import type { SeedAsset, SeedWorld } from './seed-types.ts';

// Усі зображення сценарію лежать у src/lib/seed/images/ (структура старої папки images збережена 1:1).
// Якщо папка порожня, glob поверне порожній об'єкт і світ створиться із запасними портретами й прапорами.
const modules = import.meta.glob('./images/**/*.{png,jpg,jpeg,webp,svg}', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;

const MIME_BY_EXTENSION: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  svg: 'image/svg+xml',
};

function mimeFor(file: string): string {
  const extension = file.split('.').pop()?.toLowerCase() ?? '';
  return MIME_BY_EXTENSION[extension] ?? 'application/octet-stream';
}

async function sha256Hex(bytes: Uint8Array): Promise<string | null> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  const copy = new Uint8Array(bytes);
  const digest = await subtle.digest('SHA-256', copy);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function loadOne(file: string, id: string, kind: SeedAsset['kind']): Promise<SeedAsset | null> {
  const url = modules[`./images/${file}`];
  if (!url) return null;
  const response = await fetch(url);
  if (!response.ok) return null;
  const bytes = new Uint8Array(await response.arrayBuffer());
  return { id, kind, mime: mimeFor(file), bytes, sha256: await sha256Hex(bytes), origin: `seed/images/${file}` };
}

/** Зчитує наявні зображення сіда. Відсутні файли просто пропускаються. */
export async function loadSeedAssets(seed: SeedWorld): Promise<SeedAsset[]> {
  const jobs: Promise<SeedAsset | null>[] = [];
  for (const person of seed.people) {
    jobs.push(loadOne(person.imageFile, personAssetId(person.id), 'person'));
  }
  for (const party of seed.parties) {
    jobs.push(loadOne(party.flagFile, flagAssetId(party.id), 'flag'));
  }
  const loaded = await Promise.all(jobs);
  return loaded.filter((asset): asset is SeedAsset => asset !== null);
}
