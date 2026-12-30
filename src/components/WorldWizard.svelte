<script lang="ts">
  import { DEFAULT_WORLD_DATE } from '../engine/calendar.ts';
  import { randomSeed } from '../engine/rng.ts';
  import { chamberSeats } from '../engine/seats.ts';
  import type { Regime, SecurityState } from '../engine/types.ts';
  import {
    DEFAULT_WIZARD_PARTIES,
    STARTER_REGIONS,
    STARTER_VIEW_BOX,
    buildWizardScenario,
  } from '../engine/wizard.ts';
  import type {
    InitialDistribution,
    WizardPartyDraft,
    WizardPersonDraft,
    WizardRegionDraft,
  } from '../engine/wizard.ts';
  import { bytesToBase64 } from '../lib/base64.ts';
  import { SVG_ACCEPT, extractSvgPaths, pickFile, pickImageFile, readFileAsText } from '../lib/files.ts';
  import type { PickedImage } from '../lib/files.ts';
  import { fmtInt, fmtSigned } from '../lib/format.ts';
  import { app } from '../lib/stores/app.svelte.ts';
  import { toast } from '../lib/stores/toast.svelte.ts';
  import { world } from '../lib/stores/world.svelte.ts';
  import Icon from '../lib/ui/Icon.svelte';
  import { validateScenario } from '../services/scenario.ts';
  import MapTracer from './MapTracer.svelte';
  import type { TracerItem } from './MapTracer.svelte';

  const working = $derived(world.busy !== null);

  let step = $state<1 | 2 | 3 | 4 | 5>(1);

  // Крок 1: Країна й правила
  let worldName = $state('');
  let countryName = $state('');
  let headOfStateTitle = $state('Президент');
  let regime = $state<Regime>('democracy');
  let securityState = $state<SecurityState>('peace');
  let electionThreshold = $state(5);
  let populationPerSeat = $state(50_000);
  let worldDate = $state(DEFAULT_WORLD_DATE);

  // Крок 2: Карта й регіони
  let mapMode = $state<'starter' | 'svg' | 'trace' | 'list'>('starter');
  let mapViewBox = $state(STARTER_VIEW_BOX);
  let regions = $state<WizardRegionDraft[]>(STARTER_REGIONS.map((r) => ({ ...r })));
  let svgInfo = $state<string | null>(null);
  let newRegionName = $state('');
  let newRegionPop = $state(1_000_000);
  let underlayDraft = $state<PickedImage | null>(null);
  let underlayBlobUrl = $state<string | null>(null);
  let keepUnderlayInWorld = $state(true);
  let tracerSelected = $state<{ kind: 'region' | 'shape'; id: string } | null>(null);

  $effect(() => {
    if (!underlayDraft) {
      underlayBlobUrl = null;
      return;
    }
    const url = URL.createObjectURL(new Blob([underlayDraft.bytes as BlobPart], { type: underlayDraft.mime }));
    underlayBlobUrl = url;
    return () => {
      URL.revokeObjectURL(url);
    };
  });

  const tracerItems = $derived<TracerItem[]>(
    regions.map((r) => ({ id: r.id, kind: 'region' as const, label: r.name, pathD: r.pathD })),
  );

  // Крок 3: Політики
  let people = $state<WizardPersonDraft[]>([]);
  let newPersonName = $state('');

  // Крок 4: Партії та початковий розподіл
  let parties = $state<WizardPartyDraft[]>(
    DEFAULT_WIZARD_PARTIES.map((p) => ({ ...p, leaderId: null, flag: null })),
  );
  let newPartyName = $state('');
  let newPartyColor = $state('#7A4B94');
  let distribution = $state<InitialDistribution>('equal');
  let seed = $state(randomSeed());

  let seq = 1;
  const nextId = (prefix: string): string => `${prefix}-${Date.now().toString(36)}-${seq++}`;

  const steps = $derived([
    { n: 1 as const, label: app.t('wizard.step1') },
    { n: 2 as const, label: app.t('wizard.step2') },
    { n: 3 as const, label: app.t('wizard.step3') },
    { n: 4 as const, label: app.t('wizard.step4') },
    { n: 5 as const, label: app.t('wizard.step5') },
  ]);

  const totalSeats = $derived(
    regions.length > 0 ? chamberSeats(regions, Math.max(1, Math.round(Number(populationPerSeat) || 50_000))) : 0,
  );
  const pathsCount = $derived(regions.filter((r) => r.pathD.trim().length > 0).length);

  function switchMapMode(mode: 'starter' | 'svg' | 'trace' | 'list'): void {
    mapMode = mode;
    if (mode === 'starter') {
      mapViewBox = STARTER_VIEW_BOX;
      regions = STARTER_REGIONS.map((r) => ({ ...r }));
      svgInfo = null;
      tracerSelected = null;
    } else if (mode === 'list') {
      mapViewBox = '0 0 1000 600';
      regions = regions.map((r) => ({ ...r, pathD: '' }));
      svgInfo = null;
      tracerSelected = null;
    } else if (mode === 'trace') {
      svgInfo = null;
      // Якщо стартова заготовка ще стоїть, дозволяємо малювати поверх або очистити вручну.
    }
  }

  function onTraceComplete(pathD: string): void {
    const id = nextId('reg');
    const name = `${app.locale === 'en' ? 'Region' : 'Регіон'} ${regions.length + 1}`;
    regions = [
      ...regions,
      { id, name, population: 1_000_000, description: '', isCapital: regions.length === 0, pathD },
    ];
    tracerSelected = { kind: 'region', id };
    toast.ok(app.locale === 'en' ? `Added region: ${name}` : `Додано регіон: ${name}`);
  }

  function onTraceUpdate(target: { kind: 'region' | 'shape'; id: string }, pathD: string): void {
    if (target.kind !== 'region') return;
    regions = regions.map((r) => (r.id === target.id ? { ...r, pathD } : r));
  }

  function onTraceUploadUnderlay(picked: PickedImage, size: { width: number; height: number } | null): void {
    underlayDraft = picked;
    if (size && size.width > 0 && size.height > 0 && regions.every((r) => !r.pathD.trim())) {
      mapViewBox = `0 0 ${Math.round(size.width)} ${Math.round(size.height)}`;
    }
  }

  async function uploadSvg(): Promise<void> {
    try {
      const file = await pickFile(SVG_ACCEPT);
      if (!file) return;
      const text = await readFileAsText(file);
      const parsed = extractSvgPaths(text);
      if (parsed.paths.length === 0) {
        toast.error('У файлі SVG не знайдено жодного елемента <path d="...">');
        return;
      }
      mapMode = 'svg';
      mapViewBox = parsed.viewBox;
      regions = parsed.paths.map((p, idx) => ({
        id: nextId('reg'),
        name: p.label || `Регіон ${idx + 1}`,
        population: 1_000_000,
        description: '',
        isCapital: idx === 0,
        pathD: p.pathD,
      }));
      svgInfo = `${file.name} (${parsed.paths.length})`;
      toast.ok(`${app.t('wizard.svgFound')} ${parsed.paths.length}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не вдалося прочитати SVG');
    }
  }

  function addRegion(): void {
    const name = newRegionName.trim();
    if (!name) return;
    regions = [
      ...regions,
      {
        id: nextId('reg'),
        name,
        population: Math.max(0, Math.round(Number(newRegionPop) || 1_000_000)),
        description: '',
        isCapital: regions.length === 0,
        pathD: '',
      },
    ];
    newRegionName = '';
  }

  function setCapital(targetId: string): void {
    regions = regions.map((r) => ({ ...r, isCapital: r.id === targetId }));
  }

  function removeRegion(targetId: string): void {
    const next = regions.filter((r) => r.id !== targetId);
    if (next.length > 0 && !next.some((r) => r.isCapital)) {
      next[0] = { ...next[0]!, isCapital: true };
    }
    regions = next;
  }

  function addPerson(): void {
    const name = newPersonName.trim();
    if (!name) return;
    people = [...people, { id: nextId('person'), name, photo: null }];
    newPersonName = '';
  }

  async function uploadPersonPhoto(personId: string): Promise<void> {
    try {
      const picked = await pickImageFile();
      if (!picked) return;
      const base64 = bytesToBase64(picked.bytes);
      people = people.map((p) =>
        p.id === personId ? { ...p, photo: { mime: picked.mime, base64, fileName: picked.fileName } } : p,
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не вдалося завантажити фото');
    }
  }

  function removePerson(personId: string): void {
    people = people.filter((p) => p.id !== personId);
    parties = parties.map((party) => (party.leaderId === personId ? { ...party, leaderId: null } : party));
  }

  function addParty(): void {
    const name = newPartyName.trim();
    if (!name) return;
    parties = [
      ...parties,
      { id: nextId('party'), name, color: newPartyColor, economic: 0, social: 0, leaderId: null, flag: null },
    ];
    newPartyName = '';
  }

  async function uploadPartyFlag(partyId: string): Promise<void> {
    try {
      const picked = await pickImageFile();
      if (!picked) return;
      const base64 = bytesToBase64(picked.bytes);
      parties = parties.map((p) =>
        p.id === partyId ? { ...p, flag: { mime: picked.mime, base64, fileName: picked.fileName } } : p,
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не вдалося завантажити прапор');
    }
  }

  function removeParty(partyId: string): void {
    parties = parties.filter((p) => p.id !== partyId);
  }

  function canAdvance(): boolean {
    if (step === 1) return Boolean(countryName.trim() || worldName.trim());
    if (step === 2) return regions.filter((r) => r.name.trim()).length > 0;
    if (step === 4) return parties.filter((p) => p.name.trim()).length > 0;
    return true;
  }

  function goNext(): void {
    if (!canAdvance()) {
      toast.error(
        step === 1
          ? 'Введіть назву країни або світу'
          : step === 2
            ? 'Додайте щонайменше один регіон'
            : 'Додайте щонайменше одну партію',
      );
      return;
    }
    if (step < 5) step = (step + 1) as 1 | 2 | 3 | 4 | 5;
  }

  function goBack(): void {
    if (step > 1) step = (step - 1) as 1 | 2 | 3 | 4 | 5;
  }

  async function createWorld(): Promise<void> {
    try {
      const rawName = worldName.trim() || countryName.trim();
      const rawCountry = countryName.trim() || worldName.trim();
      const draft = buildWizardScenario({
        worldName: rawName,
        countryName: rawCountry,
        headOfStateTitle,
        regime,
        securityState,
        electionThreshold: Number(electionThreshold),
        populationPerSeat: Number(populationPerSeat),
        worldDate,
        mapViewBox,
        regions,
        people,
        parties,
        distribution,
        seed,
      });
      const validated = validateScenario(draft);
      await world.createFromScenario(validated, rawName);
      if (underlayDraft && keepUnderlayInWorld && world.services) {
        const picked = underlayDraft;
        await world.act(
          (services) =>
            services.registry.setMapUnderlay({
              mime: picked.mime,
              bytes: picked.bytes,
              origin: picked.fileName,
            }),
          undefined,
          { reloadAssets: true },
        );
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не вдалося створити світ');
    }
  }
</script>

<div class="wizard">
  <ol class="stepper" aria-label="Кроки майстра">
    {#each steps as s (s.n)}
      <li class:active={step === s.n} class:done={step > s.n}>
        <button type="button" onclick={() => (step = s.n)} disabled={s.n > step && !canAdvance()}>
          <span class="num badge">{s.n}</span>
          <span>{s.label}</span>
        </button>
      </li>
    {/each}
  </ol>

  <div class="step-body">
    {#if step === 1}
      <div class="grid-2">
        <label class="field">
          <span>{app.t('wizard.countryName')}</span>
          <input class="input" type="text" bind:value={countryName} maxlength="80" placeholder="Напр. Нова Республіка" />
        </label>
        <label class="field">
          <span>{app.t('launcher.worldName')}</span>
          <input class="input" type="text" bind:value={worldName} maxlength="80" placeholder={countryName || 'Кампанія 2026'} />
        </label>
        <label class="field">
          <span>{app.t('wizard.headTitle')}</span>
          <input class="input" type="text" bind:value={headOfStateTitle} maxlength="60" placeholder="Президент / Король / Канцлер" />
        </label>
        <label class="field">
          <span>{app.t('wizard.startDate')}</span>
          <input class="input num" type="date" bind:value={worldDate} />
        </label>
        <label class="field">
          <span>{app.t('wizard.regime')}</span>
          <select class="input" bind:value={regime}>
            <option value="democracy">{app.t('status.regime.democracy')}</option>
            <option value="authoritarian">{app.t('status.regime.authoritarian')}</option>
          </select>
        </label>
        <label class="field">
          <span>{app.t('wizard.security')}</span>
          <select class="input" bind:value={securityState}>
            <option value="peace">{app.t('status.security.peace')}</option>
            <option value="emergency">{app.t('status.security.emergency')}</option>
            <option value="martial">{app.t('status.security.martial')}</option>
          </select>
        </label>
        <label class="field">
          <span>{app.t('wizard.threshold')}</span>
          <input class="input num" type="number" min="0" max="100" step="0.5" bind:value={electionThreshold} />
        </label>
        <label class="field">
          <span>{app.t('wizard.popPerSeat')}</span>
          <input class="input num" type="number" min="1000" step="1000" bind:value={populationPerSeat} />
        </label>
      </div>
    {:else if step === 2}
      <div class="mode-row">
        <button class="btn btn-sm" class:btn-primary={mapMode === 'starter'} type="button" onclick={() => switchMapMode('starter')}>
          {app.t('wizard.mapStarter')}
        </button>
        <button class="btn btn-sm" class:btn-primary={mapMode === 'trace'} type="button" onclick={() => switchMapMode('trace')}>
          <Icon name="pen" size={14} />
          {app.t('wizard.mapTrace')}
        </button>
        <button class="btn btn-sm" class:btn-primary={mapMode === 'svg'} type="button" onclick={() => void uploadSvg()}>
          <Icon name="upload" size={14} />
          {app.t('wizard.mapSvg')}
        </button>
        <button class="btn btn-sm" class:btn-primary={mapMode === 'list'} type="button" onclick={() => switchMapMode('list')}>
          {app.t('wizard.mapList')}
        </button>
      </div>

      {#if mapMode === 'trace'}
        <MapTracer
          items={tracerItems}
          viewBox={mapViewBox}
          underlayUrl={underlayBlobUrl}
          selectedKey={tracerSelected}
          onSelect={(sel) => (tracerSelected = sel)}
          onCompletePath={onTraceComplete}
          onUpdatePath={onTraceUpdate}
          onUploadUnderlay={onTraceUploadUnderlay}
          onRemoveUnderlay={() => (underlayDraft = null)}
          onFitViewBox={(next) => (mapViewBox = next)}
          height="320px"
        />
        {#if underlayDraft}
          <label class="keep-underlay">
            <input type="checkbox" bind:checked={keepUnderlayInWorld} />
            <span class="tiny muted">
              {app.locale === 'en' ? 'Keep PNG underlay in the new world (to continue editing later)' : 'Зберегти PNG-підкладку у новому світі (щоб доробити карту пізніше)'}
            </span>
          </label>
        {/if}
      {/if}

      {#if svgInfo}
        <p class="faint tiny">{app.t('wizard.svgFound')} <strong>{svgInfo}</strong></p>
      {/if}

      <div class="add-row">
        <input class="input" type="text" placeholder={app.t('wizard.regionName')} bind:value={newRegionName} />
        <input class="input num" type="number" min="0" step="50000" bind:value={newRegionPop} aria-label={app.t('wizard.population')} />
        <button class="btn" type="button" onclick={addRegion}>{app.t('wizard.addRegion')}</button>
      </div>

      <div class="scroll-list">
        <table class="ledger">
          <thead>
            <tr>
              <th scope="col">{app.t('wizard.regionName')}</th>
              <th scope="col">{app.t('wizard.population')}</th>
              <th scope="col">{app.t('wizard.capital')}</th>
              <th scope="col"><span class="sr-only">Delete</span></th>
            </tr>
          </thead>
          <tbody>
            {#each regions as reg (reg.id)}
              <tr>
                <td><input class="input inp-sm" type="text" bind:value={reg.name} aria-label={app.t('wizard.regionName')} /></td>
                <td><input class="input inp-sm num" type="number" min="0" step="10000" bind:value={reg.population} aria-label={app.t('wizard.population')} /></td>
                <td>
                  <input type="radio" name="wizard-capital" checked={reg.isCapital} onchange={() => setCapital(reg.id)} aria-label={app.t('wizard.capital')} />
                </td>
                <td class="right">
                  <button class="btn btn-icon btn-quiet btn-danger" type="button" onclick={() => removeRegion(reg.id)} aria-label="Remove region">
                    <Icon name="trash" size={14} />
                  </button>
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {:else if step === 3}
      <p class="muted tiny">{app.t('wizard.peopleHint')}</p>
      <div class="add-row single">
        <input class="input" type="text" placeholder={app.t('wizard.personName')} bind:value={newPersonName} onkeydown={(e) => e.key === 'Enter' && (e.preventDefault(), addPerson())} />
        <button class="btn" type="button" onclick={addPerson}>{app.t('wizard.addPerson')}</button>
      </div>

      {#if people.length > 0}
        <ul class="mini-list">
          {#each people as person (person.id)}
            <li>
              <input class="input inp-sm" type="text" bind:value={person.name} aria-label={app.t('wizard.personName')} />
              <button class="btn btn-sm" type="button" onclick={() => void uploadPersonPhoto(person.id)}>
                <Icon name="upload" size={14} />
                {person.photo ? person.photo.fileName ?? 'OK' : app.t('wizard.photo')}
              </button>
              <button class="btn btn-icon btn-quiet btn-danger" type="button" onclick={() => removePerson(person.id)} aria-label="Remove person">
                <Icon name="trash" size={14} />
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    {:else if step === 4}
      <p class="muted tiny">{app.t('wizard.partiesHint')}</p>

      <div class="add-row party-add">
        <input class="input" type="text" placeholder={app.t('wizard.partyName')} bind:value={newPartyName} />
        <input class="color-in" type="color" bind:value={newPartyColor} aria-label={app.t('wizard.color')} />
        <button class="btn" type="button" onclick={addParty}>{app.t('wizard.addParty')}</button>
      </div>

      <div class="scroll-list">
        {#each parties as party (party.id)}
          <div class="party-card">
            <div class="party-top">
              <input class="color-in" type="color" bind:value={party.color} aria-label={app.t('wizard.color')} />
              <input class="input inp-sm" type="text" bind:value={party.name} aria-label={app.t('wizard.partyName')} />
              <select class="input inp-sm" bind:value={party.leaderId} aria-label={app.t('wizard.leader')}>
                <option value={null}>{app.t('wizard.noLeader')}</option>
                {#each people as person (person.id)}
                  <option value={person.id}>{person.name}</option>
                {/each}
              </select>
              <button class="btn btn-sm" type="button" onclick={() => void uploadPartyFlag(party.id)}>
                <Icon name="upload" size={13} />
                {party.flag ? 'OK' : app.t('wizard.flag')}
              </button>
              <button class="btn btn-icon btn-quiet btn-danger" type="button" onclick={() => removeParty(party.id)} aria-label="Remove party">
                <Icon name="trash" size={14} />
              </button>
            </div>
            <div class="axes">
              <label>
                <span class="faint tiny">{app.t('wizard.economic')}: <strong class="num">{fmtSigned(party.economic)}</strong></span>
                <input type="range" min="-10" max="10" step="0.5" bind:value={party.economic} />
              </label>
              <label>
                <span class="faint tiny">{app.t('wizard.social')}: <strong class="num">{fmtSigned(party.social)}</strong></span>
                <input type="range" min="-10" max="10" step="0.5" bind:value={party.social} />
              </label>
            </div>
          </div>
        {/each}
      </div>

      <div class="dist-row">
        <span class="faint tiny">{app.t('wizard.distLabel')}:</span>
        <button class="btn btn-sm" class:btn-primary={distribution === 'equal'} type="button" onclick={() => (distribution = 'equal')}>
          {app.t('wizard.distEqual')}
        </button>
        <button
          class="btn btn-sm"
          class:btn-primary={distribution === 'random'}
          type="button"
          onclick={() => {
            distribution = 'random';
            seed = randomSeed();
          }}
        >
          {app.t('wizard.distRandom')}
        </button>
      </div>
    {:else}
      <div class="summary-card">
        <h3>{countryName.trim() || worldName.trim() || '—'}</h3>
        <p class="faint tiny">{app.t('wizard.summaryTitle')}</p>
        <dl class="summary-grid">
          <div><dt>{app.t('launcher.worldName')}</dt><dd>{worldName.trim() || countryName.trim() || '—'}</dd></div>
          <div><dt>{app.t('wizard.headTitle')}</dt><dd>{headOfStateTitle}</dd></div>
          <div><dt>{app.t('wizard.startDate')}</dt><dd class="num">{worldDate}</dd></div>
          <div><dt>{app.t('wizard.regionsCount')}</dt><dd class="num">{regions.length}</dd></div>
          <div><dt>{app.t('wizard.mapAttached')}</dt><dd class="num">{pathsCount}</dd></div>
          <div><dt>{app.t('wizard.estSeats')}</dt><dd class="num">{fmtInt(totalSeats)}</dd></div>
          <div><dt>{app.t('wizard.peopleCount')}</dt><dd class="num">{people.length}</dd></div>
          <div><dt>{app.t('wizard.partiesCount')}</dt><dd class="num">{parties.length}</dd></div>
          <div><dt>{app.t('wizard.distLabel')}</dt><dd>{distribution === 'random' ? app.t('wizard.distRandom') : app.t('wizard.distEqual')}</dd></div>
        </dl>
      </div>
    {/if}
  </div>

  <footer class="wiz-foot">
    <button class="btn" type="button" disabled={step === 1 || working} onclick={goBack}>
      <Icon name="back" size={16} />
      {app.t('wizard.back')}
    </button>
    {#if step < 5}
      <button class="btn btn-primary" type="button" disabled={working} onclick={goNext}>
        {app.t('wizard.next')}
      </button>
    {:else}
      <button class="btn btn-primary" type="button" disabled={working} onclick={() => void createWorld()}>
        <Icon name="check" size={16} />
        {app.t('wizard.create')}
      </button>
    {/if}
  </footer>
</div>

<style>
  .wizard {
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
  }

  .stepper {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-1);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .stepper button {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-1);
    padding: 4px var(--sp-2);
    border: 1px solid var(--line);
    border-radius: var(--r-1);
    background: transparent;
    color: var(--text-3);
    font-size: var(--fs-xs);
  }

  .stepper li.active button {
    border-color: var(--accent);
    background: var(--accent-soft);
    color: var(--text);
    font-weight: 600;
  }

  .stepper li.done button {
    color: var(--text-2);
    border-color: var(--line-strong);
  }

  .badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 16px;
    height: 16px;
    border-radius: 50%;
    background: var(--bg-sunk);
    font-size: 0.7rem;
  }

  .step-body {
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
    min-height: 220px;
  }

  .grid-2 {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--sp-3);
  }

  .mode-row,
  .dist-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sp-2);
  }

  .add-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 120px auto;
    gap: var(--sp-2);
  }

  .add-row.single {
    grid-template-columns: minmax(0, 1fr) auto;
  }

  .add-row.party-add {
    grid-template-columns: minmax(0, 1fr) 44px auto;
  }

  .scroll-list {
    max-height: 240px;
    overflow: auto;
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
  }

  .mini-list {
    margin: 0;
    padding: 0;
    list-style: none;
    max-height: 220px;
    overflow: auto;
  }

  .mini-list li {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto;
    gap: var(--sp-2);
    align-items: center;
    padding: var(--sp-1) 0;
    border-bottom: 1px solid var(--line);
  }

  .party-card {
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
    padding: var(--sp-2);
    border: 1px solid var(--line);
    border-radius: var(--r-1);
    background: var(--bg-sunk);
  }

  .party-top {
    display: grid;
    grid-template-columns: 38px minmax(0, 1fr) 120px auto auto;
    gap: var(--sp-2);
    align-items: center;
  }

  .axes {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--sp-3);
  }

  .axes label {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .axes input[type='range'] {
    accent-color: var(--accent);
  }

  .inp-sm {
    min-height: 30px;
    padding: 0 var(--sp-2);
    font-size: var(--fs-xs);
  }

  .color-in {
    width: 100%;
    height: 30px;
    padding: 1px;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    background: var(--bg-sunk);
  }

  .btn-sm {
    min-height: 30px;
    padding: 0 var(--sp-2);
    font-size: var(--fs-xs);
  }

  .tiny {
    font-size: var(--fs-xs);
  }

  .keep-underlay {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-2);
    cursor: pointer;
  }

  .summary-card {
    padding: var(--sp-4);
    border: 1px solid var(--accent);
    border-radius: var(--r-1);
    background: var(--surface);
  }

  .summary-card h3 {
    font-size: var(--fs-xl);
    margin-bottom: 2px;
  }

  .summary-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: var(--sp-2) var(--sp-3);
    margin: var(--sp-3) 0 0;
  }

  .summary-grid dt {
    color: var(--text-3);
    font-size: var(--fs-xs);
  }

  .summary-grid dd {
    margin: 2px 0 0;
    font-weight: 600;
    font-size: var(--fs-sm);
  }

  .wiz-foot {
    display: flex;
    justify-content: space-between;
    padding-top: var(--sp-2);
    border-top: 1px solid var(--line);
  }

  @media (max-width: 720px) {
    .grid-2,
    .party-top,
    .axes,
    .summary-grid {
      grid-template-columns: 1fr;
    }
  }
</style>
