import { CAMPAIGN_KEY, defaultChamberCampaign, defaultPresidentialCampaign, parseChamberCampaign, parsePresidentialCampaign } from '../campaign.ts';
import type { CampaignKind, ChamberCampaign, PresidentialCampaign } from '../campaign.ts';
import { errorText } from '../bridge.ts';
import type { Services } from '../../services/index.ts';
import { toast } from './toast.svelte.ts';

const SAVE_DELAY_MS = 500;

/**
 * Передвиборчий штаб (Режим Бога) і правила виборів для Палати, Сенату й президента. Зберігаються у світі
 * (таблиця settings), тож налаштування переживають перезапуск програми. Запис відкладений, щоб не писати на диск
 * на кожен рух повзунка; перед закриттям світу залишок записується (`flush`).
 */
class CampaignStore {
  parliament = $state.raw<ChamberCampaign>(defaultChamberCampaign());
  senate = $state.raw<ChamberCampaign>(defaultChamberCampaign());
  presidential = $state.raw<PresidentialCampaign>(defaultPresidentialCampaign());
  #services: Services | null = null;
  #timers = new Map<CampaignKind, ReturnType<typeof setTimeout>>();

  async load(services: Services): Promise<void> {
    this.#services = services;
    const [parliament, senate, presidential] = await Promise.all([
      services.settings.get(CAMPAIGN_KEY.parliament),
      services.settings.get(CAMPAIGN_KEY.senate),
      services.settings.get(CAMPAIGN_KEY.presidential),
    ]);
    this.parliament = parseChamberCampaign(parliament);
    this.senate = parseChamberCampaign(senate);
    this.presidential = parsePresidentialCampaign(presidential);
  }

  setChamber(kind: 'parliament' | 'senate', value: ChamberCampaign): void {
    if (kind === 'parliament') this.parliament = value;
    else this.senate = value;
    this.#schedule(kind);
  }

  setPresidential(value: PresidentialCampaign): void {
    this.presidential = value;
    this.#schedule('presidential');
  }

  /** Повертає штаб одного виду виборів до початкового стану. */
  resetKind(kind: CampaignKind): void {
    if (kind === 'presidential') this.setPresidential(defaultPresidentialCampaign());
    else this.setChamber(kind, defaultChamberCampaign());
  }

  /** Негайно записує все, що ще чекає на збереження. */
  async flush(): Promise<void> {
    const pending = [...this.#timers.keys()];
    for (const kind of pending) {
      const timer = this.#timers.get(kind);
      if (timer !== undefined) clearTimeout(timer);
      await this.#save(kind);
    }
  }

  reset(): void {
    for (const timer of this.#timers.values()) clearTimeout(timer);
    this.#timers.clear();
    this.#services = null;
    this.parliament = defaultChamberCampaign();
    this.senate = defaultChamberCampaign();
    this.presidential = defaultPresidentialCampaign();
  }

  #valueOf(kind: CampaignKind): ChamberCampaign | PresidentialCampaign {
    return kind === 'parliament' ? this.parliament : kind === 'senate' ? this.senate : this.presidential;
  }

  #schedule(kind: CampaignKind): void {
    const existing = this.#timers.get(kind);
    if (existing !== undefined) clearTimeout(existing);
    this.#timers.set(kind, setTimeout(() => void this.#save(kind), SAVE_DELAY_MS));
  }

  async #save(kind: CampaignKind): Promise<void> {
    this.#timers.delete(kind);
    const services = this.#services;
    if (!services) return;
    try {
      await services.settings.set(CAMPAIGN_KEY[kind], this.#valueOf(kind));
    } catch (error) {
      toast.error(`Не вдалося зберегти налаштування штабу: ${errorText(error)}`);
    }
  }
}

export const campaign = new CampaignStore();
