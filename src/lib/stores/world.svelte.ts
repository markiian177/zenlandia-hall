import { bridge, errorText } from '../bridge.ts';
import type { BackupInfo, WorldInfo } from '../bridge.ts';
import { tauriDb } from '../db-tauri.ts';
import { newWorldId } from '../ids.ts';
import { loadAssetUrls, loadWorldData, revokeAssetUrls } from '../repo.ts';
import { buildSeedStatements, missingSeedImages } from '../seed/build-seed.ts';
import { loadSeedAssets } from '../seed/images.ts';
import { ZENLANDIA_SEED } from '../seed/zenlandia.ts';
import type { RegimeEvent } from '../../engine/regime.ts';
import type { WorldData } from '../../engine/types.ts';
import { BackupScheduler } from '../../services/backup-scheduler.ts';
import type { BackupTrigger } from '../../services/backup-scheduler.ts';
import { applyScenarioInPlace, buildScenarioStatements, createServices, defaultContext, exportScenario } from '../../services/index.ts';
import type { ElectionSummary, IntegrityReport, IssueCode, JournalState, RulesPatch, ScenarioFile, Services } from '../../services/index.ts';
import { ulid } from '../ids.ts';
import { app } from './app.svelte.ts';
import { campaign } from './campaign.svelte.ts';
import { dialog } from './dialog.svelte.ts';
import { toast } from './toast.svelte.ts';

export type Phase = 'boot' | 'launcher' | 'opening' | 'ready';

const LAST_WORLD_KEY = 'lastWorldId';

const NO_JOURNAL: JournalState = { canUndo: false, canRedo: false, undoLabel: null, redoLabel: null };

/** Список світів, відкритий світ і його завантажений реєстр. Єдине місце, де інтерфейс змінює файли світів. */
class WorldStore {
  phase = $state<Phase>('boot');
  worlds = $state.raw<WorldInfo[]>([]);
  active = $state.raw<WorldInfo | null>(null);
  data = $state.raw<WorldData | null>(null);
  assetUrls = $state.raw<Record<string, string>>({});
  lastBackupAt = $state<number | null>(null);
  /** Повідомлення про поточну тривалу операцію; null, коли нічого не відбувається. */
  busy = $state<string | null>(null);
  /** Усі вибори з архіву (від новіших до старіших): для карти, історії та аналітики. */
  elections = $state.raw<ElectionSummary[]>([]);
  /** Стан журналу дій: що можна скасувати чи повторити. */
  journal = $state.raw<JournalState>(NO_JOURNAL);
  maintenanceOpen = $state(false);
  backups = $state.raw<BackupInfo[]>([]);
  integrity = $state.raw<IntegrityReport | null>(null);
  #services: Services | null = null;
  #scheduler: BackupScheduler | null = null;

  /** Сервіси відкритого світу (null, якщо світ не відкрито). */
  get services(): Services | null {
    return this.#services;
  }

  /** Динамічна назва країни активного світу (фолбек — назва файлу світу). */
  get countryName(): string {
    return this.data?.countryName?.trim() || this.active?.name?.trim() || '';
  }

  assetUrl(assetId: string | null): string | null {
    return assetId ? (this.assetUrls[assetId] ?? null) : null;
  }

  /** Запуск: знаходить світи й за можливості відкриває той, з яким працювали востаннє. */
  async start(): Promise<void> {
    await this.refresh();
    const lastId = app.getSetting<string>(LAST_WORLD_KEY);
    const known = lastId ? this.worlds.find((world) => world.id === lastId && !world.error) : undefined;
    if (known) {
      await this.open(known.id);
    } else {
      this.phase = 'launcher';
    }
  }

  async refresh(): Promise<void> {
    try {
      this.worlds = await bridge.listWorlds();
    } catch (error) {
      toast.error(`Не вдалося прочитати список світів: ${errorText(error)}`);
    }
  }

  async open(id: string): Promise<void> {
    this.phase = 'opening';
    this.busy = 'Відкриваю світ…';
    try {
      const info = await bridge.openWorld(id);
      await this.#load(info);
      await app.saveSetting(LAST_WORLD_KEY, id);
      this.phase = 'ready';
    } catch (error) {
      toast.error(`Не вдалося відкрити світ: ${errorText(error)}`);
      await this.#closeQuietly();
      this.phase = 'launcher';
    } finally {
      this.busy = null;
    }
  }

  /** Створює світ зі стандартного сценарію Зенляндії. */
  async createZenlandia(rawName: string): Promise<void> {
    const name = rawName.trim();
    if (!name) {
      toast.error('Введіть назву світу');
      return;
    }
    const id = newWorldId();
    this.phase = 'opening';
    let created = false;
    try {
      this.busy = 'Створюю файл світу…';
      await bridge.createWorld(id, name);
      created = true;

      this.busy = 'Зчитую зображення сценарію…';
      const assets = await loadSeedAssets(ZENLANDIA_SEED);

      this.busy = 'Записую сценарій у базу даних…';
      await bridge.transaction(buildSeedStatements(ZENLANDIA_SEED, assets, Date.now()));

      this.busy = 'Створюю першу резервну копію…';
      await bridge.backupActive('seed');

      this.busy = 'Завантажую світ…';
      const info = await bridge.activeWorld();
      if (!info) throw new Error('Світ створено, але не відкрито');
      await this.#load(info);
      await app.saveSetting(LAST_WORLD_KEY, id);
      this.phase = 'ready';
      app.maybeInviteTour();

      const missing = missingSeedImages(ZENLANDIA_SEED, assets).length;
      if (missing > 0) {
        toast.info(
          `Не знайдено зображень: ${missing}. Замість них показано запасні портрети й прапори. Файли додаються в src/lib/seed/images.`,
        );
      }
    } catch (error) {
      toast.error(`Не вдалося створити світ: ${errorText(error)}`);
      if (created) {
        try {
          await bridge.deleteWorld(id);
        } catch {
          // Недобудований файл світу лишається на диску, але не відкривається: список покаже його як пошкоджений.
        }
      }
      await this.#closeQuietly();
      this.phase = 'launcher';
    } finally {
      this.busy = null;
      await this.refresh();
    }
  }

  /** Створює новий світ із файлу сценарію .zenscenario. */
  async createFromScenario(scenario: ScenarioFile, rawName?: string): Promise<void> {
    const name = (rawName ?? scenario.name).trim();
    if (!name) {
      toast.error('Введіть назву світу');
      return;
    }
    const id = newWorldId();
    this.phase = 'opening';
    let created = false;
    try {
      this.busy = 'Створюю файл світу…';
      await bridge.createWorld(id, name);
      created = true;

      this.busy = 'Записую сценарій у базу даних…';
      await bridge.transaction(buildScenarioStatements(scenario, Date.now()));

      this.busy = 'Створюю першу резервну копію…';
      await bridge.backupActive('seed');

      this.busy = 'Завантажую світ…';
      const info = await bridge.activeWorld();
      if (!info) throw new Error('Світ створено, але не відкрито');
      await this.#load(info);
      await app.saveSetting(LAST_WORLD_KEY, id);
      this.phase = 'ready';
      toast.ok(`Світ «${name}» створено зі сценарію «${scenario.name}»`);
      app.maybeInviteTour();
    } catch (error) {
      toast.error(`Не вдалося створити світ зі сценарію: ${errorText(error)}`);
      if (created) {
        try {
          await bridge.deleteWorld(id);
        } catch {
          // Недобудований файл світу лишається на диску.
        }
      }
      await this.#closeQuietly();
      this.phase = 'launcher';
    } finally {
      this.busy = null;
      await this.refresh();
    }
  }

  /** Експортує весь світ (реєстр, налаштування, стан, зображення та архів) у самодостатній об’єкт ScenarioFile. */
  async buildScenarioExport(rawName?: string, description?: string, options?: { includeUnderlay?: boolean }): Promise<ScenarioFile | null> {
    if (!this.active) return null;
    try {
      await campaign.flush();
      const name = (rawName ?? this.active.name).trim() || this.active.name;
      return await exportScenario(tauriDb, name, { description, includeUnderlay: options?.includeUnderlay });
    } catch (error) {
      toast.error(`Не вдалося експортувати сценарій: ${errorText(error)}`);
      return null;
    }
  }

  /** Повертає кількість записів в архіві поточного світу (вибори, голосування, події). */
  async getArchiveCounts(): Promise<{ elections: number; votes: number; events: number }> {
    if (!this.active) return { elections: 0, votes: 0, events: 0 };
    try {
      const [eRows, vRows, evRows] = await Promise.all([
        bridge.select('SELECT COUNT(*) AS cnt FROM elections'),
        bridge.select('SELECT COUNT(*) AS cnt FROM votes'),
        bridge.select('SELECT COUNT(*) AS cnt FROM events'),
      ]);
      return {
        elections: Number(eRows[0]?.cnt ?? 0),
        votes: Number(vRows[0]?.cnt ?? 0),
        events: Number(evRows[0]?.cnt ?? 0),
      };
    } catch {
      return { elections: this.elections.length, votes: 0, events: 0 };
    }
  }

  /** Замінює поточний світ вмістом сценарію .zenscenario (з резервною копією та Undo). */
  async applyScenario(scenario: ScenarioFile): Promise<boolean> {
    const services = this.#services;
    if (!services) return false;
    const hasArchive = scenario.archive !== undefined;
    const confirmed = await dialog.confirm({
      title: `Імпортувати сценарій «${scenario.name}»?`,
      message: hasArchive
        ? 'Поточні партії, політики, регіони, стосунки, контури карти, налаштування, стан світу та архів (вибори, голосування, події) будуть замінені даними зі сценарію. Перед імпортом буде створено резервну копію, а саму дію можна скасувати (Ctrl+Z).'
        : 'Поточні партії, політики, регіони, стосунки й контури карти будуть замінені даними зі сценарію. Архів виборів і голосувань залишиться без змін. Перед імпортом буде створено резервну копію, а саму дію можна скасувати (Ctrl+Z).',
      confirmLabel: 'Імпортувати',
      danger: true,
    });
    if (!confirmed) return false;
    const done = await this.act(
      async (srv) => {
        await applyScenarioInPlace(tauriDb, srv.journal, scenario, Date.now(), (ms) => ulid(ms));
        return true;
      },
      'pre-destructive',
      { reloadAssets: true, ensureGeometry: true, reloadCampaign: true },
    );
    if (done) toast.ok(`Сценарій «${scenario.name}» імпортовано`);
    return done === true;
  }

  async cloneWorld(info: WorldInfo): Promise<void> {
    this.busy = 'Копіюю світ…';
    try {
      const copy = await bridge.cloneWorld(info.id, newWorldId(), `${info.name} (копія)`);
      toast.ok(`Створено копію «${copy.name}»`);
    } catch (error) {
      toast.error(`Не вдалося скопіювати світ: ${errorText(error)}`);
    } finally {
      this.busy = null;
      await this.refresh();
    }
  }

  /** Копіює існуючий світ (чиста або повна копія) з опційною новою назвою країни та відкриває його. */
  async cloneWorldWithOptions(
    sourceId: string,
    options: { newName: string; countryName?: string; clean: boolean; openAfter?: boolean },
  ): Promise<WorldInfo | null> {
    const newName = options.newName.trim();
    if (!newName) {
      toast.error('Введіть назву нового світу');
      return null;
    }
    this.busy = options.clean ? 'Створюю чисту копію світу…' : 'Створюю повну копію світу…';
    try {
      const copy = await bridge.cloneWorld(sourceId, newWorldId(), newName, {
        clean: options.clean,
        countryName: options.countryName?.trim() || undefined,
      });
      await this.refresh();
      toast.ok(`Створено копію «${copy.name}»`);
      if (options.openAfter) {
        await this.open(copy.id);
        app.maybeInviteTour();
      }
      return copy;
    } catch (error) {
      toast.error(`Не вдалося скопіювати світ: ${errorText(error)}`);
      return null;
    } finally {
      this.busy = null;
    }
  }

  async removeWorld(info: WorldInfo): Promise<void> {
    const confirmed = await dialog.confirm({
      title: `Видалити світ «${info.name}»?`,
      message:
        'Файл світу буде видалено з диска. Резервні копії цього світу залишаться в папці backups, і з них світ можна відновити.',
      confirmLabel: 'Видалити світ',
      danger: true,
    });
    if (!confirmed) return;
    try {
      if (this.active?.id === info.id) await this.#closeQuietly();
      await bridge.deleteWorld(info.id);
      toast.ok(`Світ «${info.name}» видалено`);
    } catch (error) {
      toast.error(`Не вдалося видалити світ: ${errorText(error)}`);
    } finally {
      await this.refresh();
    }
  }

  /** Повертає до списку світів, закриваючи поточний. */
  async leave(): Promise<void> {
    this.maintenanceOpen = false;
    await this.#closeQuietly();
    this.phase = 'launcher';
    await this.refresh();
  }

  async backupNow(): Promise<void> {
    try {
      const backup = await bridge.backupActive('manual');
      this.lastBackupAt = backup.createdAtMs;
      this.#scheduler?.notifyChange();
      if (this.maintenanceOpen) await this.refreshBackups();
      toast.ok('Резервну копію створено');
    } catch (error) {
      toast.error(`Не вдалося створити резервну копію: ${errorText(error)}`);
    }
  }

  /**
   * Виконує дію сервісу: помилки показуються сповіщенням, після успіху оновлюються дані світу, журнал дій
   * і планувальник резервних копій. `checkpoint` робить примусову копію перед руйнівною дією.
   */
  async act<T>(
    action: (services: Services) => Promise<T>,
    checkpoint?: BackupTrigger,
    options?: { reloadAssets?: boolean; ensureGeometry?: boolean; reloadCampaign?: boolean },
  ): Promise<T | undefined> {
    const services = this.#services;
    if (!services) return undefined;
    try {
      if (checkpoint) await this.#scheduler?.checkpoint(checkpoint, true);
      const result = await action(services);
      if (options?.ensureGeometry) await services.geometry.ensure();
      this.#scheduler?.notifyChange();
      const [data, journal, elections] = await Promise.all([
        loadWorldData(),
        services.journal.state(),
        services.elections.list(),
      ]);
      if (options?.reloadCampaign) {
        await campaign.load(services);
      }
      if (options?.reloadAssets) {
        const nextUrls = await loadAssetUrls();
        const prevUrls = this.assetUrls;
        this.assetUrls = nextUrls;
        setTimeout(() => revokeAssetUrls(prevUrls), 5000);
      }
      this.data = data;
      this.journal = journal;
      this.elections = elections;
      return result;
    } catch (error) {
      toast.error(errorText(error));
      return undefined;
    }
  }

  async undo(): Promise<void> {
    const label = await this.act((services) => services.journal.undo(), undefined, {
      reloadAssets: true,
      ensureGeometry: true,
      reloadCampaign: true,
    });
    if (label) toast.info(`Скасовано: ${label}`);
  }

  async redo(): Promise<void> {
    const label = await this.act((services) => services.journal.redo(), undefined, {
      reloadAssets: true,
      ensureGeometry: true,
      reloadCampaign: true,
    });
    if (label) toast.info(`Повторено: ${label}`);
  }

  async updateRules(patch: RulesPatch): Promise<boolean> {
    const done = await this.act((services) => services.state.updateRules(patch));
    if (done) toast.ok('Правила збережено');
    return done !== undefined;
  }

  async applyRegime(event: RegimeEvent, names?: { leader?: string; party?: string }): Promise<boolean> {
    const done = await this.act((services) => services.state.applyRegime(event, names));
    return done !== undefined;
  }

  // -------------------------------------------------------------------------------------------
  // Обслуговування світу: резервні копії та перевірка цілісності
  // -------------------------------------------------------------------------------------------

  async openMaintenance(): Promise<void> {
    this.maintenanceOpen = true;
    this.integrity = null;
    await this.refreshBackups();
    await this.runIntegrity();
  }

  async refreshBackups(): Promise<void> {
    if (!this.active) return;
    try {
      this.backups = await bridge.listBackups(this.active.id);
      this.lastBackupAt = this.backups[0]?.createdAtMs ?? this.lastBackupAt;
    } catch (error) {
      toast.error(`Не вдалося прочитати список копій: ${errorText(error)}`);
    }
  }

  async runIntegrity(): Promise<void> {
    if (!this.#services) return;
    try {
      this.integrity = await this.#services.integrity.check();
    } catch (error) {
      toast.error(`Не вдалося перевірити світ: ${errorText(error)}`);
    }
  }

  async repair(code: IssueCode): Promise<void> {
    const fixed = await this.act((services) => services.integrity.repair(code), 'pre-destructive');
    if (fixed !== undefined) toast.ok(`Виправлено: ${fixed}`);
    await this.runIntegrity();
    if (this.maintenanceOpen) await this.refreshBackups();
  }

  /** Відновлює світ із резервної копії. Поточний стан зберігається як копія «pre-restore». */
  async restoreBackup(backup: BackupInfo): Promise<void> {
    const info = this.active;
    if (!info) return;
    const confirmed = await dialog.confirm({
      title: 'Відновити світ із цієї копії?',
      message: 'Поточний стан світу буде замінено станом із копії. Перед цим програма збереже його як окрему резервну копію.',
      confirmLabel: 'Відновити',
      danger: true,
    });
    if (!confirmed) return;
    this.busy = 'Відновлюю світ із копії…';
    try {
      await this.#detach();
      const restored = await bridge.restoreBackup(info.id, backup.file);
      await this.#load(restored);
      toast.ok('Світ відновлено з резервної копії');
      if (this.maintenanceOpen) {
        await this.refreshBackups();
        await this.runIntegrity();
      }
    } catch (error) {
      toast.error(`Не вдалося відновити світ: ${errorText(error)}`);
      await this.#closeQuietly();
      this.phase = 'launcher';
      await this.refresh();
    } finally {
      this.busy = null;
    }
  }

  async #load(info: WorldInfo): Promise<void> {
    await this.#attach();
    // Геометрія регіонів — кеш: у світах, створених старішими версіями, вона обчислюється при першому відкритті.
    await this.#services?.geometry.ensure();
    const [data, urls, backups, elections] = await Promise.all([
      loadWorldData(),
      loadAssetUrls(),
      bridge.listBackups(info.id),
      this.#services ? this.#services.elections.list() : Promise.resolve([]),
    ]);
    revokeAssetUrls(this.assetUrls);
    this.active = info;
    this.data = data;
    this.assetUrls = urls;
    this.lastBackupAt = backups[0]?.createdAtMs ?? null;
    this.elections = elections;
  }

  /** Підключає сервіси й планувальник резервних копій до щойно відкритого світу. */
  async #attach(): Promise<void> {
    await this.#detach();
    const services = createServices(defaultContext(tauriDb));
    this.#services = services;
    this.#scheduler = new BackupScheduler({
      backup: async (label) => {
        const backup = await bridge.backupActive(label);
        this.lastBackupAt = backup.createdAtMs;
      },
      onError: (error) => toast.error(`Автоматична резервна копія не вдалася: ${errorText(error)}`),
    });
    this.journal = await services.journal.state();
    await campaign.load(services);
  }

  /** Зупиняє планувальник (з останньою копією, якщо були зміни) і відключає сервіси. */
  async #detach(): Promise<void> {
    const scheduler = this.#scheduler;
    try {
      await campaign.flush();
    } catch {
      // Незбережені налаштування штабу не повинні заважати закриттю світу.
    }
    campaign.reset();
    this.#scheduler = null;
    this.#services = null;
    this.journal = NO_JOURNAL;
    if (scheduler) await scheduler.dispose('close');
  }

  async #closeQuietly(): Promise<void> {
    try {
      await this.#detach();
    } catch {
      // Остання копія не обов'язкова для закриття світу.
    }
    try {
      await bridge.closeWorld();
    } catch {
      // Закриття без відкритого світу не є помилкою.
    }
    revokeAssetUrls(this.assetUrls);
    this.assetUrls = {};
    this.data = null;
    this.elections = [];
    this.active = null;
    this.lastBackupAt = null;
  }
}

export const world = new WorldStore();
