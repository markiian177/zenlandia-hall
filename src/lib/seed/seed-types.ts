export interface SeedPerson {
  id: string;
  name: string;
  /** Шлях до зображення відносно папки seed/images, наприклад «tymo.png». */
  imageFile: string;
}

export interface SeedParty {
  id: string;
  name: string;
  leaderId: string | null;
  color: string;
  /** Шлях до прапора відносно seed/images, наприклад «flags/united_republic.png». */
  flagFile: string;
  economic: number;
  social: number;
}

export interface SeedRelation {
  fromPartyId: string;
  toPartyId: string;
  relation: 'ally' | 'competitor' | 'neutral';
}

export interface SeedRegion {
  id: string;
  name: string;
  population: number;
  description: string;
  nativeLeaderId: string | null;
  isCapital: boolean;
  pathD: string;
  /** Нормалізована популярність партій, сума = 100. */
  popularity: Record<string, number>;
}

export interface SeedShape {
  id: string;
  pathD: string;
}

export interface SeedWorld {
  seedId: string;
  seedVersion: number;
  name: string;
  mapViewBox: string;
  rules: {
    headOfStateTitle: string;
    electionThreshold: number;
    populationPerSeat: number;
  };
  people: SeedPerson[];
  parties: SeedParty[];
  relations: SeedRelation[];
  regions: SeedRegion[];
  shapes: SeedShape[];
}

/** Зображення, яке реально знайдено серед файлів сіда й буде записане в таблицю assets. */
export interface SeedAsset {
  /** Ідентифікатор активу: «person:<id>» або «flag:<id>». */
  id: string;
  kind: 'person' | 'flag';
  mime: string;
  bytes: Uint8Array;
  sha256: string | null;
  /** Вихідний шлях файлу в seed/images. */
  origin: string;
}

export function personAssetId(personId: string): string {
  return `person:${personId}`;
}

export function flagAssetId(partyId: string): string {
  return `flag:${partyId}`;
}
