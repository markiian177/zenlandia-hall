import { readFileSync } from 'node:fs';
import { seedToDomain } from '../src/lib/seed/to-domain.ts';
import type { SeedDomain } from '../src/lib/seed/to-domain.ts';
import type { SeedWorld } from '../src/lib/seed/seed-types.ts';

export const seed = JSON.parse(readFileSync(new URL('../src/lib/seed/zenlandia.seed.json', import.meta.url), 'utf8')) as SeedWorld;

export function world(): SeedDomain {
  return seedToDomain(seed);
}
