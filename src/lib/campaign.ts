import { emptyGodMode, parseGodMode } from '../engine/overrides.ts';
import type { GodMode } from '../engine/overrides.ts';
import type { SystemId } from '../engine/systems.ts';

/** Налаштування кампанії, що зберігаються у світі: Передвиборчий штаб (Режим Бога) і правила виборів. */
export type CampaignKind = 'parliament' | 'senate' | 'presidential';

export const CAMPAIGN_KEY: Record<CampaignKind, string> = {
  parliament: 'campaign.parliament',
  senate: 'campaign.senate',
  presidential: 'campaign.presidential',
};

export interface ChamberCampaign {
  godMode: GodMode;
  system: SystemId;
  /** Сенат: скільки сенаторів від регіону. Для Палати не використовується. */
  seatsPerRegion: number;
}

export interface PresidentialCampaign {
  godMode: GodMode;
  /** Скільки кандидатів проходить далі після кожного туру. */
  advancement: number[];
  /** Зареєстровані кандидати (id політиків); null означає «лідери активних партій». */
  registered: string[] | null;
}

const SYSTEMS: readonly SystemId[] = ['dhondt', 'sainte_lague', 'hare', 'winner_takes_all'];

export const ADVANCEMENT_PRESETS: readonly { label: string; value: number[] }[] = [
  { label: 'Три тури: третій і другий проходять далі, у фіналі двоє', value: [3, 2] },
  { label: 'Два тури: у другий проходять двоє', value: [2] },
  { label: 'Чотири тури: 4 → 3 → 2', value: [4, 3, 2] },
];

export function defaultChamberCampaign(): ChamberCampaign {
  return { godMode: emptyGodMode(), system: 'dhondt', seatsPerRegion: 2 };
}

export function defaultPresidentialCampaign(): PresidentialCampaign {
  return { godMode: emptyGodMode(), advancement: [3, 2], registered: null };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Відновлює налаштування палати чи сенату з довільного JSON, не довіряючи його формі. */
export function parseChamberCampaign(raw: unknown): ChamberCampaign {
  const result = defaultChamberCampaign();
  if (!isRecord(raw)) return result;
  result.godMode = parseGodMode(raw.godMode);
  if (typeof raw.system === 'string' && (SYSTEMS as readonly string[]).includes(raw.system)) result.system = raw.system as SystemId;
  if (typeof raw.seatsPerRegion === 'number' && Number.isInteger(raw.seatsPerRegion) && raw.seatsPerRegion >= 1 && raw.seatsPerRegion <= 5) {
    result.seatsPerRegion = raw.seatsPerRegion;
  }
  return result;
}

export function parsePresidentialCampaign(raw: unknown): PresidentialCampaign {
  const result = defaultPresidentialCampaign();
  if (!isRecord(raw)) return result;
  result.godMode = parseGodMode(raw.godMode);
  if (Array.isArray(raw.advancement) && raw.advancement.length >= 1 && raw.advancement.length <= 3 && raw.advancement.every((value) => Number.isInteger(value) && value >= 2 && value <= 8)) {
    result.advancement = raw.advancement as number[];
  }
  if (Array.isArray(raw.registered) && raw.registered.every((value) => typeof value === 'string')) {
    result.registered = [...new Set(raw.registered as string[])];
  }
  return result;
}
