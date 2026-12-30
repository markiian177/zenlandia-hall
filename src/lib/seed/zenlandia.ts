import type { SeedWorld } from './seed-types.ts';
import raw from './zenlandia.seed.json';

/** Стандартний сценарій Зенляндії: оригінальний ростер, партії, координати, регіони й контури карти 1:1. */
export const ZENLANDIA_SEED: SeedWorld = raw as SeedWorld;
