import type { Party, Person, Region } from '../../engine/types.ts';
import type { SeedWorld } from './seed-types.ts';

export interface SeedDomain {
  people: Person[];
  parties: Party[];
  regions: Region[];
}

/** Сід у доменні типи рушія (без зображень). Використовується тестами й скриптом симуляції. */
export function seedToDomain(seed: SeedWorld): SeedDomain {
  return {
    people: seed.people.map((person, index) => ({
      id: person.id,
      name: person.name,
      photoAssetId: null,
      largePhotoAssetId: null,
      sortOrder: index,
    })),
    parties: seed.parties.map((party, index) => ({
      id: party.id,
      name: party.name,
      leaderId: party.leaderId,
      color: party.color,
      flagAssetId: null,
      economic: party.economic,
      social: party.social,
      active: true,
      sortOrder: index,
    })),
    regions: seed.regions.map((region, index) => ({
      id: region.id,
      name: region.name,
      population: region.population,
      description: region.description,
      nativeLeaderId: region.nativeLeaderId,
      isCapital: region.isCapital,
      pathD: region.pathD,
      sortOrder: index,
      popularity: { ...region.popularity },
    })),
  };
}
