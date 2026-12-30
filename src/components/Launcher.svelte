<script lang="ts" module>
  import { assignSeats, hemicycleLayout, orderPartiesByIdeology } from '../engine/hemicycle.ts';
  import { estimateChamber } from '../engine/estimate.ts';
  import { seedToDomain } from '../lib/seed/to-domain.ts';
  import { ZENLANDIA_SEED } from '../lib/seed/zenlandia.ts';

  const domain = seedToDomain(ZENLANDIA_SEED);
  const estimate = estimateChamber(domain.regions, domain.parties, ZENLANDIA_SEED.rules.populationPerSeat);
  const totalSeats = estimate.totalSeats;
  const ordered = orderPartiesByIdeology(domain.parties);
  const colorById = new Map(domain.parties.map((party) => [party.id, party.color]));
  const layout = hemicycleLayout(totalSeats);
  const assigned = assignSeats(totalSeats, ordered.map((party) => party.id), estimate.seats);
  const emblem = layout.seats.map((seat, index) => ({
    cx: seat.x,
    cy: -seat.y,
    fill: colorById.get(assigned[index] ?? '') ?? '#888888',
  }));
</script>

<script lang="ts">
  import { MAX_SCENARIO_BYTES, pickFile, readFileAsText, SCENARIO_ACCEPT } from '../lib/files.ts';
  import { fmtBytes, fmtDateTime } from '../lib/format.ts';
  import { app } from '../lib/stores/app.svelte.ts';
  import { toast } from '../lib/stores/toast.svelte.ts';
  import { world } from '../lib/stores/world.svelte.ts';
  import Icon from '../lib/ui/Icon.svelte';
  import { parseScenarioJson, SCENARIO_EXTENSION } from '../services/scenario.ts';
  import type { ScenarioFile } from '../services/scenario.ts';
  import CloneWorldPanel from './CloneWorldPanel.svelte';
  import WorldWizard from './WorldWizard.svelte';

  type CreateMode = 'wizard' | 'clone' | 'preset' | 'import';

  let mode = $state<CreateMode>('wizard');
  let presetName = $state('Зенляндія');
  let pendingScenario = $state<ScenarioFile | null>(null);
  let scenarioWorldName = $state('');
  const working = $derived(world.busy !== null);

  function createPreset(event: SubmitEvent): void {
    event.preventDefault();
    void world.createZenlandia(presetName);
  }

  async function importScenarioFile(): Promise<void> {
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
      pendingScenario = parsed;
      scenarioWorldName = parsed.name;
    } catch (error) {
      pendingScenario = null;
      toast.error(error instanceof Error ? error.message : 'Не вдалося прочитати сценарій');
    }
  }

  function createFromPending(event: SubmitEvent): void {
    event.preventDefault();
    if (!pendingScenario) return;
    void world.createFromScenario(pendingScenario, scenarioWorldName);
  }
</script>

<main class="launcher">
  <section class="hero">
    <div class="brand-top">
      <div class="brand">
        <h1>{app.t('brand.name')}</h1>
        <p class="tagline">{app.t('launcher.tagline')}</p>
      </div>
      <div class="hero-controls">
        <button class="btn btn-icon" type="button" onclick={() => void app.toggleLocale()} title={app.t('nav.language')}>
          <Icon name="globe" size={16} />
        </button>
        <button class="btn btn-icon" type="button" onclick={() => void app.toggleTheme()} title={app.t('palette.toggleTheme')}>
          <Icon name={app.theme === 'night' ? 'sun' : 'moon'} size={16} />
        </button>
      </div>
    </div>

    <figure class="emblem">
      <svg viewBox="-1.06 -1.06 2.12 1.12" role="img" aria-label="Напівколо парламенту">
        {#each emblem as seat, index (index)}
          <circle cx={seat.cx} cy={seat.cy} r={layout.seatRadius} fill={seat.fill} />
        {/each}
      </svg>
      <figcaption class="faint">
        {app.t('launcher.emblemCap')} <span class="num">{totalSeats}</span> {app.t('launcher.seats')}
      </figcaption>
    </figure>
  </section>

  <section class="panel" aria-busy={working}>
    <div class="block">
      <h2>{app.t('launcher.worlds')}</h2>
      {#if world.worlds.length === 0}
        <p class="muted empty">{app.t('launcher.empty')}</p>
      {:else}
        <ul class="worlds">
          {#each world.worlds as info (info.id)}
            <li class="world" class:broken={info.error !== null}>
              <div class="who">
                <h3>{info.name}</h3>
                <p class="meta">
                  <span class="num">{fmtBytes(info.sizeBytes)}</span>
                  <span>{fmtDateTime(info.updatedAtMs)}</span>
                  <span>v<span class="num">{info.schemaVersion}</span></span>
                </p>
                {#if info.error}
                  <p class="err">{info.error}</p>
                {/if}
              </div>
              <div class="actions">
                <button class="btn btn-primary" type="button" disabled={working || info.error !== null} onclick={() => void world.open(info.id)}>
                  {app.t('launcher.open')}
                </button>
                <button
                  class="btn btn-icon"
                  type="button"
                  title={app.t('launcher.modeClone')}
                  aria-label={`${app.t('launcher.modeClone')}: ${info.name}`}
                  disabled={working || info.error !== null}
                  onclick={() => void world.cloneWorld(info)}
                >
                  <Icon name="copy" />
                </button>
                <button
                  class="btn btn-icon btn-danger"
                  type="button"
                  title="Delete world"
                  aria-label={`Delete world ${info.name}`}
                  disabled={working}
                  onclick={() => void world.removeWorld(info)}
                >
                  <Icon name="trash" />
                </button>
              </div>
            </li>
          {/each}
        </ul>
      {/if}
    </div>

    <div class="block create-section">
      <h2>{app.t('launcher.newWorld')}</h2>
      <div class="mode-tabs" role="tablist" aria-label={app.t('launcher.newWorld')} tabindex="-1">
        <button type="button" role="tab" aria-selected={mode === 'wizard'} onclick={() => (mode = 'wizard')}>
          {app.t('launcher.modeWizard')}
        </button>
        <button type="button" role="tab" aria-selected={mode === 'clone'} onclick={() => (mode = 'clone')}>
          {app.t('launcher.modeClone')}
        </button>
        <button type="button" role="tab" aria-selected={mode === 'preset'} onclick={() => (mode = 'preset')}>
          {app.t('launcher.modePreset')}
        </button>
        <button type="button" role="tab" aria-selected={mode === 'import'} onclick={() => (mode = 'import')}>
          {app.t('launcher.modeImport')}
        </button>
      </div>

      <div class="mode-panel">
        {#if mode === 'wizard'}
          <WorldWizard />
        {:else if mode === 'clone'}
          <CloneWorldPanel />
        {:else if mode === 'preset'}
          <form class="preset-form" onsubmit={createPreset}>
            <label class="field">
              <span>{app.t('launcher.worldName')}</span>
              <input class="input" type="text" bind:value={presetName} maxlength="80" required disabled={working} />
            </label>
            <button class="btn btn-primary" type="submit" disabled={working}>
              <Icon name="plus" size={18} />
              {app.t('launcher.createPreset')}
            </button>
            <p class="muted note">
              <span class="num">{ZENLANDIA_SEED.parties.length}</span> партій ·
              <span class="num">{ZENLANDIA_SEED.people.length}</span> політиків ·
              <span class="num">{ZENLANDIA_SEED.regions.length}</span> регіонів ·
              <span class="num">{totalSeats}</span> {app.t('launcher.seats')}.
            </p>
          </form>
        {:else}
          <div class="import-block">
            <p class="muted note">{app.t('launcher.importDesc')}</p>
            <button class="btn" type="button" disabled={working} onclick={() => void importScenarioFile()}>
              <Icon name="upload" size={16} />
              {app.t('launcher.chooseScenario')}
            </button>

            {#if pendingScenario}
              <form class="scenario-preview" onsubmit={createFromPending}>
                <p class="scenario-title"><strong>{pendingScenario.name}</strong></p>
                <p class="faint scenario-meta">
                  <span class="num">{pendingScenario.parties.length}</span> ·
                  <span class="num">{pendingScenario.people.length}</span> ·
                  <span class="num">{pendingScenario.regions.length}</span> ·
                  <span class="num">{pendingScenario.assets.length}</span> ({SCENARIO_EXTENSION})
                </p>
                <label class="field">
                  <span>{app.t('launcher.worldName')}</span>
                  <input class="input" type="text" bind:value={scenarioWorldName} maxlength="80" required disabled={working} />
                </label>
                <div class="scenario-actions">
                  <button class="btn" type="button" disabled={working} onclick={() => (pendingScenario = null)}>
                    {app.t('launcher.cancel')}
                  </button>
                  <button class="btn btn-primary" type="submit" disabled={working}>
                    {app.t('launcher.createWorld')}
                  </button>
                </div>
              </form>
            {/if}
          </div>
        {/if}
      </div>
    </div>

    {#if world.busy}
      <div class="busy" role="status">{world.busy}</div>
    {/if}
  </section>
</main>

<style>
  .launcher {
    display: grid;
    grid-template-columns: minmax(340px, 0.9fr) minmax(520px, 1.1fr);
    height: 100%;
  }

  .hero {
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: var(--sp-6);
    padding: var(--sp-7) var(--sp-6) var(--sp-6);
    background: var(--bg-sunk);
    border-right: 1px solid var(--line);
  }

  .brand-top {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--sp-3);
  }

  .hero-controls {
    display: flex;
    gap: var(--sp-2);
  }

  h1 {
    font-size: var(--fs-3xl);
    letter-spacing: -0.01em;
  }

  .tagline {
    margin-top: var(--sp-3);
    color: var(--text-2);
    font-size: var(--fs-lg);
  }

  .emblem {
    margin: 0;
  }

  .emblem svg {
    display: block;
    width: 100%;
    max-width: 560px;
    height: auto;
  }

  figcaption {
    margin-top: var(--sp-3);
    font-size: var(--fs-sm);
  }

  .panel {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: var(--sp-6);
    padding: var(--sp-6);
    overflow: auto;
  }

  h2 {
    margin-bottom: var(--sp-3);
    font-size: var(--fs-xl);
  }

  .empty {
    padding: var(--sp-3) 0;
  }

  .worlds {
    margin: 0;
    padding: 0;
    list-style: none;
    border-top: 1px solid var(--line-strong);
    max-height: 220px;
    overflow: auto;
  }

  .world {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sp-4);
    padding: var(--sp-3) 0;
    border-bottom: 1px solid var(--line);
  }

  .world h3 {
    font-size: var(--fs-md);
  }

  .meta {
    display: flex;
    flex-wrap: wrap;
    margin-top: 2px;
    color: var(--text-2);
    font-size: var(--fs-xs);
  }

  .meta > span + span {
    margin-left: var(--sp-3);
    padding-left: var(--sp-3);
    border-left: 1px solid var(--line-strong);
  }

  .err {
    margin-top: var(--sp-1);
    color: var(--alert);
    font-size: var(--fs-xs);
  }

  .actions {
    display: flex;
    flex: none;
    gap: var(--sp-2);
  }

  .create-section {
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
  }

  .create-section h2 {
    margin-bottom: 0;
  }

  .mode-tabs {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-1);
    border-bottom: 1px solid var(--line-strong);
  }

  .mode-tabs button {
    position: relative;
    padding: var(--sp-2) var(--sp-3);
    border: 0;
    background: transparent;
    color: var(--text-2);
    font-size: var(--fs-sm);
    font-weight: 500;
    white-space: nowrap;
  }

  .mode-tabs button:hover {
    color: var(--text);
  }

  .mode-tabs button[aria-selected='true'] {
    color: var(--text);
  }

  .mode-tabs button[aria-selected='true']::after {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    bottom: -1px;
    height: 2px;
    background: var(--accent);
  }

  .mode-panel {
    padding-top: var(--sp-2);
  }

  .preset-form,
  .import-block {
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
    max-width: 460px;
  }

  .note {
    font-size: var(--fs-sm);
  }

  .scenario-preview {
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
    padding: var(--sp-3);
    border: 1px solid var(--accent);
    border-radius: var(--r-1);
    background: var(--surface);
  }

  .scenario-title {
    font-size: var(--fs-md);
  }

  .scenario-meta {
    font-size: var(--fs-xs);
  }

  .scenario-actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--sp-2);
  }

  .busy {
    position: sticky;
    bottom: 0;
    padding: var(--sp-3) var(--sp-4);
    border: 1px solid var(--accent);
    border-radius: var(--r-1);
    background: var(--accent-soft);
    color: var(--text);
  }

  @media (max-width: 1100px) {
    .launcher {
      grid-template-columns: 1fr;
      overflow: auto;
    }

    .hero {
      padding: var(--sp-5);
    }
  }
</style>
