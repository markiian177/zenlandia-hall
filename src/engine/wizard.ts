import { largestRemainder } from './apportion.ts';
import { DEFAULT_WORLD_DATE, isValidIsoDate } from './calendar.ts';
import { flattenPath } from './geometry.ts';
import { createRng } from './rng.ts';
import type { Regime, SecurityState } from './types.ts';
import { parseViewBox } from './viewbox.ts';

/** Чистий білдер стартового сценарію з Майстра створення власної країни (без DOM/Svelte). */

export interface WizardAssetInput {
  mime: string;
  base64: string;
  fileName?: string;
}

export interface WizardRegionDraft {
  id: string;
  name: string;
  population: number;
  description: string;
  isCapital: boolean;
  pathD: string;
}

export interface WizardPersonDraft {
  id: string;
  name: string;
  photo?: WizardAssetInput | null;
}

export interface WizardPartyDraft {
  id: string;
  name: string;
  color: string;
  economic: number;
  social: number;
  leaderId: string | null;
  flag?: WizardAssetInput | null;
}

export type InitialDistribution = 'equal' | 'random';

export interface WizardConfig {
  worldName: string;
  countryName: string;
  headOfStateTitle: string;
  regime: Regime;
  securityState: SecurityState;
  electionThreshold: number;
  populationPerSeat: number;
  worldDate: string;
  mapViewBox: string;
  regions: WizardRegionDraft[];
  people: WizardPersonDraft[];
  parties: WizardPartyDraft[];
  distribution: InitialDistribution;
  seed: number;
}

/** Проста 5-регіонна заготовка карти (0 0 800 500) для швидкого старту власної країни. */
export const STARTER_VIEW_BOX = '0 0 800 500';

export const STARTER_REGIONS: readonly WizardRegionDraft[] = [
  {
    id: 'reg-north',
    name: 'Північний округ',
    population: 1_800_000,
    description: 'Промислова північ',
    isCapital: false,
    pathD: 'M 140 60 L 420 60 L 480 180 L 220 200 L 120 140 Z',
  },
  {
    id: 'reg-capital',
    name: 'Столичний округ',
    population: 2_600_000,
    description: 'Адміністративний та фінансовий центр',
    isCapital: true,
    pathD: 'M 220 200 L 480 180 L 520 310 L 300 320 Z',
  },
  {
    id: 'reg-west',
    name: 'Західний край',
    population: 1_500_000,
    description: 'Прикордонні долини та малі міста',
    isCapital: false,
    pathD: 'M 60 160 L 120 140 L 220 200 L 300 320 L 140 360 L 60 280 Z',
  },
  {
    id: 'reg-east',
    name: 'Східний край',
    population: 1_700_000,
    description: 'Гірський та аграрний схід',
    isCapital: false,
    pathD: 'M 480 180 L 680 120 L 740 280 L 580 350 L 520 310 Z',
  },
  {
    id: 'reg-south',
    name: 'Південне узбережжя',
    population: 2_100_000,
    description: 'Порти й курортні міста',
    isCapital: false,
    pathD: 'M 140 360 L 300 320 L 520 310 L 580 350 L 500 450 L 200 450 Z',
  },
];

export const DEFAULT_WIZARD_PARTIES: readonly Omit<WizardPartyDraft, 'leaderId' | 'flag'>[] = [
  { id: 'party-civic', name: 'Громадянський альянс', color: '#2B5B84', economic: 2, social: -2 },
  { id: 'party-labor', name: 'Робітничий союз', color: '#C0392B', economic: -5, social: -1 },
  { id: 'party-trad', name: 'Народна традиція', color: '#2E7D32', economic: 3, social: 4 },
];

export interface WizardScenarioAsset {
  id: string;
  kind: 'person' | 'flag';
  mime: string;
  base64: string;
  sha256: null;
  origin: string | null;
}

export interface WizardScenarioPayload {
  format: 'zenlandia-scenario';
  version: 1;
  exportedAt: number;
  name: string;
  countryName: string;
  description: string;
  mapViewBox: string;
  rules: {
    headOfStateTitle: string;
    electionThreshold: number;
    populationPerSeat: number;
  };
  regime: Regime;
  securityState: SecurityState;
  worldDate: string;
  assets: WizardScenarioAsset[];
  people: { id: string; name: string; photoAssetId: string | null; largePhotoAssetId: string | null; sortOrder: number }[];
  parties: {
    id: string;
    name: string;
    leaderId: string | null;
    color: string;
    flagAssetId: string | null;
    economic: number;
    social: number;
    active: boolean;
    sortOrder: number;
  }[];
  relations: [];
  regions: {
    id: string;
    name: string;
    population: number;
    description: string;
    nativeLeaderId: string | null;
    isCapital: boolean;
    pathD: string;
    sortOrder: number;
    popularity: Record<string, number>;
  }[];
  shapes: [];
}

function normalizedPopularity(
  partyIds: readonly string[],
  distribution: InitialDistribution,
  rng: ReturnType<typeof createRng>,
): Record<string, number> {
  if (partyIds.length === 0) return {};
  const weights =
    distribution === 'random'
      ? partyIds.map(() => 10 + rng.next() * 45)
      : partyIds.map(() => 1);
  const hundredths = largestRemainder(weights, 10_000);
  const out: Record<string, number> = {};
  partyIds.forEach((id, idx) => {
    out[id] = (hundredths[idx] ?? 0) / 100;
  });
  return out;
}

/** Генерує валідний ScenarioFile із налаштувань Майстра створення світу. */
export function buildWizardScenario(config: WizardConfig, nowMs: number = Date.now()): WizardScenarioPayload {
  const countryName = config.countryName.trim() || config.worldName.trim();
  if (!countryName) throw new Error('Введіть назву країни або світу');
  if (config.regions.length === 0) throw new Error('Додайте щонайменше один регіон');
  if (config.parties.length === 0) throw new Error('Додайте щонайменше одну партію');

  const headOfStateTitle = config.headOfStateTitle.trim() || 'Президент';
  const threshold = Math.max(0, Math.min(100, Number(config.electionThreshold) || 5));
  const popPerSeat = Math.max(1, Math.round(Number(config.populationPerSeat) || 50_000));
  const worldDate = isValidIsoDate(config.worldDate) ? config.worldDate : DEFAULT_WORLD_DATE;

  let viewBox = config.mapViewBox.trim() || STARTER_VIEW_BOX;
  try {
    parseViewBox(viewBox);
  } catch {
    viewBox = STARTER_VIEW_BOX;
  }

  const assets: WizardScenarioAsset[] = [];
  const personIds = new Set<string>();

  const people = config.people
    .filter((p) => p.name.trim().length > 0)
    .map((person, index) => {
      const id = person.id.trim() || `person-${index + 1}`;
      personIds.add(id);
      let photoAssetId: string | null = null;
      if (person.photo && person.photo.base64) {
        photoAssetId = `person:${id}`;
        assets.push({
          id: photoAssetId,
          kind: 'person',
          mime: person.photo.mime,
          base64: person.photo.base64,
          sha256: null,
          origin: person.photo.fileName ?? null,
        });
      }
      return {
        id,
        name: person.name.trim(),
        photoAssetId,
        largePhotoAssetId: photoAssetId,
        sortOrder: index,
      };
    });

  const parties = config.parties
    .filter((p) => p.name.trim().length > 0)
    .map((party, index) => {
      const id = party.id.trim() || `party-${index + 1}`;
      const rawColor = party.color.trim().toUpperCase();
      const color = /^#[0-9A-F]{6}$/.test(rawColor) ? rawColor : '#3E6B89';
      let flagAssetId: string | null = null;
      if (party.flag && party.flag.base64) {
        flagAssetId = `flag:${id}`;
        assets.push({
          id: flagAssetId,
          kind: 'flag',
          mime: party.flag.mime,
          base64: party.flag.base64,
          sha256: null,
          origin: party.flag.fileName ?? null,
        });
      }
      return {
        id,
        name: party.name.trim(),
        leaderId: party.leaderId && personIds.has(party.leaderId) ? party.leaderId : null,
        color,
        flagAssetId,
        economic: Math.max(-10, Math.min(10, Math.round(party.economic * 100) / 100)),
        social: Math.max(-10, Math.min(10, Math.round(party.social * 100) / 100)),
        active: true,
        sortOrder: index,
      };
    });

  if (parties.length === 0) throw new Error('Додайте щонайменше одну партію з назвою');

  const partyIds = parties.map((p) => p.id);
  const rng = createRng(config.seed).fork('wizard');

  let capitalAssigned = false;
  const regions = config.regions
    .filter((r) => r.name.trim().length > 0)
    .map((region, index) => {
      const id = region.id.trim() || `region-${index + 1}`;
      let pathD = region.pathD.trim();
      if (pathD) {
        try {
          flattenPath(pathD);
        } catch {
          pathD = '';
        }
      }
      const wantCapital = region.isCapital && !capitalAssigned;
      if (wantCapital) capitalAssigned = true;
      return {
        id,
        name: region.name.trim(),
        population: Math.max(0, Math.round(Number(region.population) || 0)),
        description: region.description.trim(),
        nativeLeaderId: null,
        isCapital: wantCapital,
        pathD,
        sortOrder: index,
        popularity: normalizedPopularity(partyIds, config.distribution, rng.fork(id)),
      };
    });

  if (regions.length === 0) throw new Error('Додайте щонайменше один регіон із назвою');
  if (!capitalAssigned && regions[0]) regions[0].isCapital = true;

  return {
    format: 'zenlandia-scenario',
    version: 1,
    exportedAt: nowMs,
    name: countryName,
    countryName,
    description: `${countryName} — власний світ`,
    mapViewBox: viewBox,
    rules: {
      headOfStateTitle,
      electionThreshold: threshold,
      populationPerSeat: popPerSeat,
    },
    regime: config.regime,
    securityState: config.securityState,
    worldDate,
    assets,
    people,
    parties,
    relations: [],
    regions,
    shapes: [],
  };
}
