<script lang="ts">
  import type { WorldData } from '../engine/types.ts';
  import { MAX_SCENARIO_BYTES, pickFile, readFileAsText, saveJsonWithDialog, SCENARIO_ACCEPT, slugifyFileName } from '../lib/files.ts';
  import { fmtBytes, fmtInt } from '../lib/format.ts';
  import { app } from '../lib/stores/app.svelte.ts';
  import { toast } from '../lib/stores/toast.svelte.ts';
  import { world } from '../lib/stores/world.svelte.ts';
  import Icon from '../lib/ui/Icon.svelte';
  import { parseScenarioJson, SCENARIO_EXTENSION } from '../services/scenario.ts';
  import type { ScenarioFile } from '../services/scenario.ts';

  interface Props {
    data: WorldData;
  }

  let { data }: Props = $props();

  let exportName = $state('');
  let exportDescription = $state('');
  let includeUnderlay = $state(false);
  let exporting = $state(false);
  let imported = $state<ScenarioFile | null>(null);
  let importedFileName = $state('');
  let importedSize = $state(0);
  let newWorldName = $state('');
  let importing = $state(false);

  // Редагування назви країни та базових правил світу
  let countryDraft = $state('');
  let titleDraft = $state('');
  let thresholdDraft = $state(5);
  let popPerSeatDraft = $state(50_000);
  let savingWorld = $state(false);

  $effect(() => {
    countryDraft = world.countryName;
    titleDraft = data.state.headOfStateTitle;
    thresholdDraft = data.state.electionThreshold;
    popPerSeatDraft = data.state.populationPerSeat;
  });

  $effect(() => {
    if (!exportName && (world.countryName || world.active?.name)) {
      exportName = world.countryName || world.active?.name || '';
    }
  });

  async function saveWorldSettings(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    savingWorld = true;
    try {
      const nextCountry = countryDraft.trim();
      const countryChanged = Boolean(nextCountry && nextCountry !== world.countryName);
      if (countryChanged) {
        await world.act((services) => services.registry.updateCountryName(nextCountry));
      }
      const rulesChanged =
        titleDraft.trim() !== data.state.headOfStateTitle ||
        Number(thresholdDraft) !== data.state.electionThreshold ||
        Math.round(Number(popPerSeatDraft)) !== data.state.populationPerSeat;
      if (rulesChanged) {
        await world.updateRules({
          headOfStateTitle: titleDraft.trim(),
          electionThreshold: Number(thresholdDraft),
          populationPerSeat: Math.round(Number(popPerSeatDraft)),
        });
      } else if (countryChanged) {
        toast.ok(`Назву країни оновлено: «${nextCountry}»`);
      }
    } finally {
      savingWorld = false;
    }
  }

  const assetCount = $derived(Object.keys(world.assetUrls).length);
  let archiveCounts = $state({ elections: 0, votes: 0, events: 0 });

  $effect(() => {
    // Оновлюємо лічильники архіву, коли змінюються вибори або активний світ.
    void world.elections.length;
    void world.active?.id;
    void world.getArchiveCounts().then((counts) => {
      archiveCounts = counts;
    });
  });

  async function doExport(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    exporting = true;
    try {
      const name = exportName.trim() || world.active?.name || 'Сценарій';
      const scenario = await world.buildScenarioExport(name, exportDescription, { includeUnderlay });
      if (!scenario) return;
      const defaultFile = `${slugifyFileName(name)}${SCENARIO_EXTENSION}`;
      const saved = await saveJsonWithDialog(scenario, defaultFile, {
        title: app.t('scenario.exportDialogTitle'),
        filterName: app.t('scenario.exportFilterName'),
        extensions: ['zenscenario', 'json'],
      });
      if (!saved.saved) return;
      toast.ok(`${app.t('scenario.exportSaved')} ${saved.path ?? saved.fileName ?? defaultFile}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не вдалося зберегти сценарій');
    } finally {
      exporting = false;
    }
  }

  async function chooseScenarioFile(): Promise<void> {
    try {
      const file = await pickFile(SCENARIO_ACCEPT);
      if (!file) return;
      if (file.size === 0) {
        toast.error('Вибраний файл порожній');
        return;
      }
      if (file.size > MAX_SCENARIO_BYTES) {
        toast.error(`Файл сценарію завеликий (${fmtBytes(file.size)}). Максимум — 40 МБ.`);
        return;
      }
      const raw = await readFileAsText(file);
      const parsed = parseScenarioJson(raw);
      imported = parsed;
      importedFileName = file.name;
      importedSize = file.size;
      newWorldName = parsed.name;
      toast.info(`Сценарій «${parsed.name}» перевірено та готовий до імпорту`);
    } catch (error) {
      imported = null;
      toast.error(error instanceof Error ? error.message : 'Не вдалося прочитати сценарій');
    }
  }

  async function applyToCurrent(): Promise<void> {
    if (!imported) return;
    importing = true;
    try {
      const ok = await world.applyScenario(imported);
      if (ok) imported = null;
    } finally {
      importing = false;
    }
  }

  async function createNewWorld(): Promise<void> {
    if (!imported) return;
    const targetName = newWorldName.trim() || imported.name;
    await world.createFromScenario(imported, targetName);
  }

  async function rebuildGeometry(): Promise<void> {
    const updated = await world.act(async (services) => services.geometry.ensure());
    if (updated === true) toast.ok('Геометрію регіонів перераховано');
    else if (updated === false) toast.info('Геометрія карти вже актуальна');
  }
</script>

<div class="scenario-panel">
  <section class="card">
    <h2>Країна та правила світу</h2>
    <p class="muted desc">
      Назва країни показується в навігації, рядку стану та протоколах ЦВК. Усі зміни підтримують Undo/Redo (Ctrl+Z).
    </p>
    <form class="form" onsubmit={saveWorldSettings}>
      <label class="field">
        <span>Назва країни</span>
        <input class="input" type="text" bind:value={countryDraft} maxlength="120" required />
      </label>
      <label class="field">
        <span>Назва посади глави держави</span>
        <input class="input" type="text" bind:value={titleDraft} maxlength="60" required />
      </label>
      <div class="rules-grid">
        <label class="field">
          <span>Виборчий поріг (%)</span>
          <input class="input num" type="number" min="0" max="100" step="0.5" bind:value={thresholdDraft} required />
        </label>
        <label class="field">
          <span>Населення на 1 мандат</span>
          <input class="input num" type="number" min="1" step="1000" bind:value={popPerSeatDraft} required />
        </label>
      </div>
      <div>
        <button class="btn btn-primary" type="submit" disabled={savingWorld}>Зберегти параметри</button>
      </div>
    </form>
  </section>

  <section class="card">
    <h2>Поточний сценарій</h2>
    <p class="muted desc">
      {app.t('scenario.currentDesc')} <code>{SCENARIO_EXTENSION}</code>
    </p>

    <dl class="passport">
      <div><dt>Партій</dt><dd class="num">{fmtInt(data.parties.length)}</dd></div>
      <div><dt>Політиків</dt><dd class="num">{fmtInt(data.people.length)}</dd></div>
      <div><dt>Регіонів</dt><dd class="num">{fmtInt(data.regions.length)}</dd></div>
      <div><dt>Стосунків</dt><dd class="num">{fmtInt(data.relations.length)}</dd></div>
      <div><dt>Контурів без регіону</dt><dd class="num">{fmtInt(data.shapes.length)}</dd></div>
      <div><dt>Зображень</dt><dd class="num">{fmtInt(assetCount)}</dd></div>
      <div><dt>{app.t('scenario.statElections')}</dt><dd class="num">{fmtInt(archiveCounts.elections)}</dd></div>
      <div><dt>{app.t('scenario.statVotes')}</dt><dd class="num">{fmtInt(archiveCounts.votes)}</dd></div>
      <div><dt>{app.t('scenario.statEvents')}</dt><dd class="num">{fmtInt(archiveCounts.events)}</dd></div>
    </dl>

    <div class="maint-row">
      <button class="btn" type="button" onclick={() => void rebuildGeometry()}>Перерахувати геометрію карти</button>
    </div>
  </section>

  <section class="card">
    <h2>Експорт сценарію</h2>
    <form class="form" onsubmit={doExport}>
      <label class="field">
        <span>Назва сценарію</span>
        <input class="input" type="text" bind:value={exportName} maxlength="120" required />
      </label>
      <label class="field">
        <span>Опис (необов’язково)</span>
        <textarea class="input textarea" rows="2" bind:value={exportDescription} placeholder="Короткий опис сценарію…"></textarea>
      </label>
      <label class="check-inline">
        <input type="checkbox" bind:checked={includeUnderlay} />
        <span>Включити PNG-підкладку карти (збільшить розмір файлу)</span>
      </label>
      <div>
        <button class="btn btn-primary" type="submit" disabled={exporting}>
          <Icon name="download" size={16} />
          Експортувати {SCENARIO_EXTENSION}
        </button>
      </div>
    </form>
  </section>

  <section class="card">
    <h2>Імпорт сценарію</h2>
    <p class="muted desc">
      Виберіть файл <code>{SCENARIO_EXTENSION}</code> або <code>.json</code>. Імпорт перевіряє структуру,
      посилання й SVG-контури перед записом.
    </p>
    <div>
      <button class="btn" type="button" onclick={() => void chooseScenarioFile()} disabled={importing}>
        <Icon name="upload" size={16} />
        Обрати файл {SCENARIO_EXTENSION}
      </button>
    </div>

    {#if imported}
      <div class="preview">
        <div class="preview-head">
          <h3>{imported.name}</h3>
          <span class="faint num">{importedFileName} ({fmtBytes(importedSize)})</span>
        </div>
        {#if imported.description}
          <p class="muted desc">{imported.description}</p>
        {/if}
        <dl class="passport compact">
          <div><dt>Партій</dt><dd class="num">{imported.parties.length}</dd></div>
          <div><dt>Політиків</dt><dd class="num">{imported.people.length}</dd></div>
          <div><dt>Регіонів</dt><dd class="num">{imported.regions.length}</dd></div>
          <div><dt>Стосунків</dt><dd class="num">{imported.relations.length}</dd></div>
          <div><dt>Контурів</dt><dd class="num">{imported.shapes.length}</dd></div>
          <div><dt>Зображень</dt><dd class="num">{imported.assets.length}</dd></div>
          {#if imported.archive}
            <div><dt>{app.t('scenario.statElections')}</dt><dd class="num">{imported.archive.elections.length}</dd></div>
            <div><dt>{app.t('scenario.statVotes')}</dt><dd class="num">{imported.archive.votes.length}</dd></div>
            <div><dt>{app.t('scenario.statEvents')}</dt><dd class="num">{imported.archive.events.length}</dd></div>
          {/if}
        </dl>
        {#if imported.archive}
          <p class="muted desc">{app.t('scenario.importArchiveNote')}</p>
        {/if}

        <div class="import-actions">
          <div class="new-world-row">
            <input class="input" type="text" bind:value={newWorldName} maxlength="80" aria-label="Назва нового світу" />
            <button class="btn btn-primary" type="button" disabled={importing} onclick={() => void createNewWorld()}>
              Створити новий світ
            </button>
          </div>
          <div class="alt-row">
            <button class="btn btn-danger" type="button" disabled={importing} onclick={() => void applyToCurrent()}>
              Замінити реєстр поточного світу
            </button>
            <button class="btn btn-quiet" type="button" onclick={() => (imported = null)}>Скасувати</button>
          </div>
        </div>
      </div>
    {/if}
  </section>
</div>

<style>
  .scenario-panel {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(360px, 1fr));
    gap: var(--sp-5);
    align-items: start;
  }

  .card {
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
    padding: var(--sp-4);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    background: var(--surface);
  }

  h2 {
    font-size: var(--fs-lg);
  }

  h3 {
    font-size: var(--fs-md);
  }

  .desc {
    font-size: var(--fs-sm);
  }

  code {
    font-family: var(--font-mono);
    font-size: var(--fs-xs);
    padding: 0 4px;
    background: var(--bg-sunk);
    border: 1px solid var(--line);
    border-radius: var(--r-1);
  }

  .passport {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: var(--sp-2) var(--sp-3);
    margin: 0;
    padding: var(--sp-3);
    background: var(--bg-sunk);
    border: 1px solid var(--line);
    border-radius: var(--r-1);
  }

  .passport.compact {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }

  .passport dt {
    color: var(--text-3);
    font-size: var(--fs-xs);
  }

  .passport dd {
    margin: 0;
    font-size: var(--fs-md);
    font-weight: 600;
  }

  .maint-row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-2);
  }

  .form {
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
  }

  .rules-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--sp-3);
  }

  .check-inline {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-2);
    font-size: var(--fs-sm);
    color: var(--text-2);
    cursor: pointer;
  }

  .textarea {
    padding: var(--sp-2) var(--sp-3);
    resize: vertical;
  }

  .preview {
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
    margin-top: var(--sp-2);
    padding: var(--sp-3);
    border: 1px solid var(--accent);
    border-radius: var(--r-1);
    background: var(--bg);
  }

  .preview-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--sp-2);
  }

  .import-actions {
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
  }

  .new-world-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: var(--sp-2);
  }

  .alt-row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-2);
  }
</style>
