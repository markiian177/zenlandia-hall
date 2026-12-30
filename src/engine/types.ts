// Доменні типи світу Зенляндії. Файл не залежить ні від Svelte, ні від DOM, ні від Tauri:
// саме тут живе «чисте ядро», яке на Етапі 2 доповниться рушієм симуляції.

import type { RegionGeometry } from './geometry.ts';

export type RelationKind = 'ally' | 'competitor' | 'neutral';
export type Regime = 'democracy' | 'authoritarian';
export type SecurityState = 'peace' | 'emergency' | 'martial';

/** Стан для оформлення інтерфейсу (data-regime): авторитаризм має пріоритет над режимом безпеки. */
export type RegimeMood = 'democracy' | 'emergency' | 'martial' | 'authoritarian';

export interface Person {
  id: string;
  name: string;
  photoAssetId: string | null;
  largePhotoAssetId: string | null;
  sortOrder: number;
}

export interface Party {
  id: string;
  name: string;
  leaderId: string | null;
  color: string;
  flagAssetId: string | null;
  /** Ліворуч (−10) — праворуч (+10). */
  economic: number;
  /** Лібертаріанство (−10) — авторитарність (+10). */
  social: number;
  active: boolean;
  sortOrder: number;
}

export interface PartyRelation {
  fromPartyId: string;
  toPartyId: string;
  relation: RelationKind;
}

export interface Region {
  id: string;
  name: string;
  population: number;
  description: string;
  nativeLeaderId: string | null;
  isCapital: boolean;
  pathD: string;
  sortOrder: number;
  /** Базова популярність партій у відсотках (сума = 100). */
  popularity: Record<string, number>;
}

export interface MapShape {
  id: string;
  pathD: string;
  role: 'unassigned' | 'decor';
}

export interface WorldState {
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

export interface WorldEvent {
  id: string;
  occurredAt: number;
  kind: string;
  title: string | null;
  body: string;
}

export interface WorldData {
  /** Динамічна назва країни (з settings['world.countryName'] або назва світу як фолбек). */
  countryName?: string;
  /** Необов'язковий ідентифікатор PNG-підкладки карти в таблиці assets. */
  mapUnderlayAssetId?: string | null;
  people: Person[];
  /** Обчислена геометрія регіонів за id (межі, центроїд, точка підпису, сусіди). */
  geometry: Record<string, RegionGeometry>;
  parties: Party[];
  relations: PartyRelation[];
  regions: Region[];
  shapes: MapShape[];
  state: WorldState;
  mapViewBox: string;
  recentEvents: WorldEvent[];
}
