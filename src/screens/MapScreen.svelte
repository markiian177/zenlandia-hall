<script lang="ts">
  import MapView from '../components/MapView.svelte';
  import {
    LAYER_LABEL,
    MARGIN_SATURATION,
    SWING_SATURATION,
    TURNOUT_MAX,
    TURNOUT_MIN,
    baseData,
    estimateChamber,
    layerCells,
    orderPartiesByIdeology,
    parliamentData,
    presidentialData,
    randomSeed,
    rankParties,
    regionSeats,
    runParliamentElection,
    senateData,
    simpleMajority,
  } from '../engine/index.ts';
  import type { LayerId, ParliamentResult, PresidentialResult, RegionDatum, SenateResult } from '../engine/index.ts';
  import type { WorldData } from '../engine/types.ts';
  import LineChart from '../lib/charts/LineChart.svelte';
  import type { LineSeries } from '../lib/charts/LineChart.svelte';
  import ShareSeatsChart from '../lib/charts/ShareSeatsChart.svelte';
  import { fmtDateTime, fmtInt, fmtPercent } from '../lib/format.ts';
  import { app } from '../lib/stores/app.svelte.ts';
  import { world } from '../lib/stores/world.svelte.ts';
  import Hemicycle from '../lib/ui/Hemicycle.svelte';
  import { registrySnapshot } from '../services/index.ts';
  import type { ElectionKind, StoredElection } from '../services/index.ts';

  interface Props {
    data: WorldData;
  }

  let { data }: Props = $props();

  type AnyResult = ParliamentResult | SenateResult | PresidentialResult;
  type Stored = StoredElection<AnyResult>;

  let source = $state<string>(app.mapSource ?? 'base');
  let previewSeed = $state(randomSeed());
  let layer = $state<LayerId>('leader');
  let projection = $state<'map' | 'tiles'>('map');
  let subjectId = $state('');
  let hoveredId = $state<string | null>(null);
  let selectedId = $state<string | null>(null);
  let highlightParty = $state<string | null>(null);
  let current = $state.raw<Stored | null>(null);
  let previous = $state.raw<Stored | null>(null);
  let history = $state.raw<{ labels: string[]; series: LineSeries[] } | null>(null);
  let committing = $state(false);
  let loadToken = 0;
  let historyToken = 0;
  // Джерело, передане з екрана виборів, використовується один раз.
  app.mapSource = null;

  const KIND_LABEL: Record<ElectionKind, string> = { parliament: 'Палата', senate: 'Сенат', presidential: 'Глава держави' };
  const NEUTRAL = '#8a8f94';

  const partyById = $derived(new Map(data.parties.map((party) => [party.id, party])));
  const personById = $derived(new Map(data.people.map((person) => [person.id, person])));
  const capitalId = $derived(data.regions.find((region) => region.isCapital)?.id ?? null);

  function nameOf(id: string): string {
    return (
      partyById.get(id)?.name ?? personById.get(id)?.name ?? current?.snapshot.parties[id]?.name ?? current?.snapshot.people[id]?.name ?? id
    );
  }

  function colorOf(id: string): string {
    const direct = partyById.get(id)?.color;
    if (direct) return direct;
    const led = data.parties.find((party) => party.leaderId === id);
    return led?.color ?? current?.snapshot.parties[id]?.color ?? NEUTRAL;
  }

  // ---------------------------------------------------------------------------------------------
  // Джерело даних
  // ---------------------------------------------------------------------------------------------

  async function loadStored(id: string): Promise<Stored | null> {
    const services = world.services;
    if (!services) return null;
    return (await services.elections.load<AnyResult>(id)) as Stored | null;
  }

  // Завантаження вибраних виборів і попередніх для порівняння: застарілі відповіді відкидаються за токеном.
  $effect(() => {
    const id = source;
    const archive = world.elections;
    const token = ++loadToken;
    if (id === 'base') {
      current = null;
      previous = null;
      return;
    }
    void (async () => {
      let older: string | null = null;
      if (id === 'preview') {
        current = null;
        older = archive.find((entry) => entry.kind === 'parliament')?.id ?? null;
      } else {
        const stored = await loadStored(id);
        if (token !== loadToken) return;
        current = stored;
        if (stored) {
          const sameKind = archive.filter((entry) => entry.kind === stored.summary.kind);
          const index = sameKind.findIndex((entry) => entry.id === id);
          older = sameKind[index + 1]?.id ?? null;
        }
      }
      const prior = older ? await loadStored(older) : null;
      if (token === loadToken) previous = prior;
    })();
  });

  const preview = $derived.by<ParliamentResult | null>(() => {
    if (source !== 'preview') return null;
    try {
      return runParliamentElection({
        seed: previewSeed,
        regions: data.regions,
        parties: data.parties,
        rules: { threshold: data.state.electionThreshold, populationPerSeat: data.state.populationPerSeat, system: 'dhondt' },
      });
    } catch {
      return null;
    }
  });

  function datumsOf(stored: Stored): RegionDatum[] {
    switch (stored.summary.kind) {
      case 'parliament':
        return parliamentData(stored.result as ParliamentResult);
      case 'senate':
        return senateData(stored.result as SenateResult);
      case 'presidential':
        return presidentialData(stored.result as PresidentialResult);
    }
  }

  const kind = $derived<'base' | ElectionKind | null>(source === 'base' ? 'base' : source === 'preview' ? 'parliament' : (current?.summary.kind ?? null));

  const datums = $derived.by<RegionDatum[]>(() => {
    if (source === 'base') return baseData(data.regions);
    if (source === 'preview') return preview ? parliamentData(preview) : [];
    return current ? datumsOf(current) : [];
  });
  const previousDatums = $derived(previous ? datumsOf(previous) : null);
  const canSwing = $derived(previousDatums !== null && source !== 'base');

  const subjectOptions = $derived(Object.keys(datums[0]?.shares ?? {}));
  $effect(() => {
    if (!subjectOptions.includes(subjectId)) subjectId = subjectOptions[0] ?? '';
  });
  $effect(() => {
    if (layer === 'swing' && !canSwing) layer = 'leader';
    if (layer === 'turnout' && source === 'base') layer = 'leader';
  });

  const cells = $derived(layerCells(layer, datums, { subjectId, previous: previousDatums }));
  const colors = $derived.by(() => {
    const out: Record<string, string> = {};
    for (const entry of datums) if (entry.leaderId) out[entry.leaderId] = colorOf(entry.leaderId);
    return out;
  });
  const legendIds = $derived([...new Set(datums.map((entry) => entry.leaderId).filter((id): id is string => id !== null))]);

  // ---------------------------------------------------------------------------------------------
  // Палата, Сенат, раунди президента
  // ---------------------------------------------------------------------------------------------

  interface Chamber {
    title: string;
    total: number;
    majority: number;
    order: string[];
    counts: Record<string, number>;
    shares: Record<string, number>;
  }

  function ideologyOrder(ids: readonly string[]): string[] {
    const known = ids.filter((id) => partyById.has(id));
    const unknown = ids.filter((id) => !partyById.has(id));
    return [
      ...orderPartiesByIdeology(known.map((id) => ({ id, economic: partyById.get(id)?.economic ?? 0, social: partyById.get(id)?.social ?? 0 }))).map((entry) => entry.id),
      ...unknown,
    ];
  }

  const chamber = $derived.by<Chamber | null>(() => {
    if (source === 'base') {
      const estimate = estimateChamber(data.regions, data.parties, data.state.populationPerSeat);
      const population = data.regions.reduce((sum, region) => sum + region.population, 0);
      const shares: Record<string, number> = {};
      for (const party of data.parties) {
        shares[party.id] = population > 0 ? data.regions.reduce((sum, region) => sum + (region.population * (region.popularity[party.id] ?? 0)) / 100, 0) / population * 100 : 0;
      }
      return { title: 'Орієнтовний склад палати за базовою популярністю', total: estimate.totalSeats, majority: simpleMajority(estimate.totalSeats), order: ideologyOrder(data.parties.map((party) => party.id)), counts: estimate.seats, shares };
    }
    const result = source === 'preview' ? preview : current && current.summary.kind === 'parliament' ? (current.result as ParliamentResult) : null;
    if (result) {
      return { title: 'Склад палати', total: result.totalSeats, majority: simpleMajority(result.totalSeats), order: ideologyOrder(result.partyOrder), counts: result.national.seats, shares: result.national.shares };
    }
    if (current && current.summary.kind === 'senate') {
      const senate = current.result as SenateResult;
      const voters = senate.regions.reduce((sum, region) => sum + region.voters, 0);
      const shares: Record<string, number> = {};
      for (const id of senate.partyOrder) {
        shares[id] = voters > 0 ? (senate.regions.reduce((sum, region) => sum + (region.votes[id] ?? 0), 0) / voters) * 100 : 0;
      }
      return { title: 'Склад Сенату', total: senate.totalSeats, majority: simpleMajority(senate.totalSeats), order: ideologyOrder(senate.partyOrder), counts: senate.seats, shares };
    }
    return null;
  });

  const chamberNames = $derived(Object.fromEntries((chamber?.order ?? []).map((id) => [id, nameOf(id)])));
  const chamberColors = $derived(Object.fromEntries((chamber?.order ?? []).map((id) => [id, colorOf(id)])));
  const chartRows = $derived(
    (chamber?.order ?? []).map((id) => ({ id, name: nameOf(id), color: colorOf(id), share: chamber?.shares[id] ?? 0, seats: chamber?.counts[id] ?? 0 })),
  );
  const rounds = $derived(current && current.summary.kind === 'presidential' ? (current.result as PresidentialResult).rounds : []);
  const winnerId = $derived(current && current.summary.kind === 'presidential' ? (current.result as PresidentialResult).winnerId : null);

  // ---------------------------------------------------------------------------------------------
  // Історія голосів партій за архівом парламентських виборів
  // ---------------------------------------------------------------------------------------------

  $effect(() => {
    const list = world.elections.filter((entry) => entry.kind === 'parliament').slice(0, 12).reverse();
    const token = ++historyToken;
    if (list.length < 2) {
      history = null;
      return;
    }
    void (async () => {
      const loaded: Stored[] = [];
      for (const entry of list) {
        const stored = await loadStored(entry.id);
        if (stored) loaded.push(stored);
      }
      if (token !== historyToken || loaded.length < 2) return;
      const ids: string[] = [];
      for (const stored of loaded) {
        for (const id of (stored.result as ParliamentResult).partyOrder) if (!ids.includes(id)) ids.push(id);
      }
      const latest = loaded[loaded.length - 1];
      history = {
        labels: loaded.map((stored) => new Intl.DateTimeFormat('uk-UA', { day: '2-digit', month: '2-digit' }).format(new Date(stored.summary.heldAt))),
        series: ids.map((id) => ({
          id,
          name: partyById.get(id)?.name ?? latest?.snapshot.parties[id]?.name ?? id,
          color: partyById.get(id)?.color ?? latest?.snapshot.parties[id]?.color ?? NEUTRAL,
          points: loaded.map((stored, index) => ({ x: index, y: (stored.result as ParliamentResult).national.shares[id] ?? null })),
        })),
      };
    })();
  });

  // ---------------------------------------------------------------------------------------------
  // Керування
  // ---------------------------------------------------------------------------------------------

  const sameKind = $derived(kind && kind !== 'base' && source !== 'preview' ? world.elections.filter((entry) => entry.kind === kind) : []);
  const position = $derived(sameKind.findIndex((entry) => entry.id === source));
  const olderId = $derived(position >= 0 ? (sameKind[position + 1]?.id ?? null) : null);
  const newerId = $derived(position > 0 ? (sameKind[position - 1]?.id ?? null) : null);

  async function commitPreview(): Promise<void> {
    if (!preview) return;
    committing = true;
    const snapshot = registrySnapshot(data.parties, data.people, data.regions, data.state.headOfStateTitle);
    const id = await world.act((services) => services.elections.commitParliament(preview, snapshot), 'pre-election');
    committing = false;
    if (id) source = id;
  }

  const shownId = $derived(hoveredId ?? selectedId);
  const shownRegion = $derived(shownId ? (data.regions.find((region) => region.id === shownId) ?? null) : null);
  const shownDatum = $derived(shownId ? (datums.find((entry) => entry.regionId === shownId) ?? null) : null);
  const shownCell = $derived(shownId ? (cells.find((cell) => cell.regionId === shownId) ?? null) : null);
  const shownRanked = $derived(shownDatum ? rankParties(shownDatum.shares).slice(0, 4) : []);

  const LAYERS: LayerId[] = ['leader', 'margin', 'turnout', 'swing'];
  const layerDisabled = (id: LayerId): boolean => (id === 'swing' && !canSwing) || (id === 'turnout' && source === 'base');
</script>

<div class="screen">
  <header class="head">
    <h1>Карта</h1>
    <p class="muted">Результати по регіонах: базова популярність, передпоказ виборів або збережені вибори з архіву.</p>
  </header>

  <div class="toolbar">
    <label class="field source">
      <span>Джерело</span>
      <select class="input" bind:value={source}>
        <option value="base">Базова популярність партій</option>
        <option value="preview">Передпоказ виборів до Палати</option>
        {#if world.elections.length > 0}
          <optgroup label="Архів виборів">
            {#each world.elections as entry (entry.id)}
              <option value={entry.id}>{KIND_LABEL[entry.kind]}, {fmtDateTime(entry.heldAt)}</option>
            {/each}
          </optgroup>
        {/if}
      </select>
    </label>

    {#if source === 'preview'}
      <div class="row">
        <button class="btn" type="button" onclick={() => (previewSeed = randomSeed())}>Інший сід</button>
        <span class="faint seed">сід <span class="num">{previewSeed}</span></span>
        <button class="btn btn-primary" type="button" disabled={!preview || committing} onclick={() => void commitPreview()}>Записати в архів</button>
      </div>
    {:else if kind && kind !== 'base'}
      <div class="row">
        <button class="btn" type="button" disabled={!olderId} onclick={() => olderId && (source = olderId)}>Раніші</button>
        <button class="btn" type="button" disabled={!newerId} onclick={() => newerId && (source = newerId)}>Пізніші</button>
      </div>
    {/if}
  </div>

  <div class="toolbar">
    <div class="segments" role="group" aria-label="Шар карти">
      {#each LAYERS as id (id)}
        <button type="button" class="segment" aria-pressed={layer === id} disabled={layerDisabled(id)} onclick={() => (layer = id)}>{LAYER_LABEL[id]}</button>
      {/each}
    </div>
    <div class="segments" role="group" aria-label="Вигляд">
      <button type="button" class="segment" aria-pressed={projection === 'map'} onclick={() => (projection = 'map')}>Карта</button>
      <button type="button" class="segment" aria-pressed={projection === 'tiles'} onclick={() => (projection = 'tiles')}>Картограма</button>
    </div>
    {#if layer === 'swing' && canSwing}
      <label class="field">
        <span>Зміна частки</span>
        <select class="input" bind:value={subjectId}>
          {#each subjectOptions as id (id)}<option value={id}>{nameOf(id)}</option>{/each}
        </select>
      </label>
    {/if}
  </div>

  <div class="grid">
    <section class="mapcol" aria-label="Карта регіонів">
      {#if datums.length === 0}
        <p class="muted empty">Для цього джерела даних поки немає.</p>
      {:else}
        <MapView regions={data.regions} geometry={data.geometry} {cells} {colors} viewBox={data.mapViewBox} {projection} {capitalId} bind:selectedId bind:hoveredId />

        <div class="legend" aria-label="Легенда">
          {#if layer === 'leader'}
            <ul class="swatches">
              {#each legendIds as id (id)}
                <li><span class="dot" style:background={colorOf(id)}></span>{nameOf(id)}</li>
              {/each}
            </ul>
            <p class="faint note">Насиченість кольору показує відрив лідера: від 0 до {MARGIN_SATURATION} п. п.</p>
          {:else if layer === 'margin'}
            <div class="ramp seq"></div>
            <p class="ends faint"><span>0 п. п.</span><span>{MARGIN_SATURATION} п. п. і більше</span></p>
          {:else if layer === 'turnout'}
            <div class="ramp seq"></div>
            <p class="ends faint"><span>{fmtPercent(TURNOUT_MIN * 100)}</span><span>{fmtPercent(TURNOUT_MAX * 100)}</span></p>
          {:else}
            <div class="ramp div"></div>
            <p class="ends faint"><span>−{SWING_SATURATION} п. п.</span><span>0</span><span>+{SWING_SATURATION} п. п.</span></p>
          {/if}
        </div>

        <div class="readout" aria-live="polite">
          {#if shownRegion && shownDatum}
            <div class="readout-head">
              <h2>{shownRegion.name}</h2>
              {#if shownRegion.isCapital}<span class="tag">столиця</span>{/if}
              {#if shownDatum.split}<span class="tag">місця розділено</span>{/if}
            </div>
            <p class="facts muted">
              <span>населення <span class="num">{fmtInt(shownRegion.population)}</span></span>
              <span>місць <span class="num">{fmtInt(shownDatum.seats ?? regionSeats(shownRegion.population, data.state.populationPerSeat))}</span></span>
              {#if shownDatum.turnout !== null}<span>явка <span class="num">{fmtPercent(shownDatum.turnout * 100)}</span></span>{/if}
              {#if shownCell}<span>{shownCell.label}</span>{/if}
            </p>
            <ul class="bars">
              {#each shownRanked as entry (entry.partyId)}
                <li>
                  <span class="bar-name">{nameOf(entry.partyId)}</span>
                  <span class="bar-track"><span class="bar-fill" style:width="{entry.popularity}%" style:background={colorOf(entry.partyId)}></span></span>
                  <span class="num bar-value">{fmtPercent(entry.popularity)}</span>
                </li>
              {/each}
            </ul>
          {:else}
            <p class="faint">Наведіть курсор на регіон або клацніть по ньому. Колесо миші наближає карту, перетягування рухає її.</p>
          {/if}
        </div>
      {/if}
    </section>

    <aside class="side">
      {#if chamber}
        <section aria-labelledby="chamber-title">
          <h2 id="chamber-title">{chamber.title}</h2>
          <Hemicycle order={chamber.order} counts={chamber.counts} names={chamberNames} colors={chamberColors} total={chamber.total} majority={chamber.majority} bind:highlightId={highlightParty} />
        </section>
        <section aria-labelledby="share-title">
          <h2 id="share-title">Голоси й місця</h2>
          <ShareSeatsChart rows={chartRows} totalSeats={chamber.total} majority={chamber.majority} />
        </section>
      {:else if rounds.length > 0}
        <section aria-labelledby="rounds-title">
          <h2 id="rounds-title">Тури виборів: {data.state.headOfStateTitle}</h2>
          {#each rounds as round (round.round)}
            <div class="round">
              <p class="round-head">Тур <span class="num">{round.round}</span>, явка <span class="num">{fmtPercent(round.turnout * 100)}</span></p>
              <ul class="bars">
                {#each [...round.candidateIds].sort((a, b) => (round.votes[b] ?? 0) - (round.votes[a] ?? 0)) as id (id)}
                  <li class:win={round.winnerId === id}>
                    <span class="bar-name">{nameOf(id)}</span>
                    <span class="bar-track"><span class="bar-fill" style:width="{round.shares[id] ?? 0}%" style:background={colorOf(id)}></span></span>
                    <span class="num bar-value">{fmtPercent(round.shares[id] ?? 0)}</span>
                  </li>
                {/each}
              </ul>
            </div>
          {/each}
          {#if winnerId}<p class="winner">Переможець: <strong>{nameOf(winnerId)}</strong></p>{/if}
        </section>
      {/if}
    </aside>
  </div>

  {#if history}
    <section class="history" aria-labelledby="history-title">
      <h2 id="history-title">Історія голосів партій на виборах до Палати</h2>
      <LineChart series={history.series} labels={history.labels} title="Частка голосів партій на парламентських виборах за датами" />
    </section>
  {/if}
</div>

<style>
  .screen {
    padding: var(--sp-6) var(--sp-6) var(--sp-7);
  }

  .head {
    margin-bottom: var(--sp-4);
  }

  h1 {
    font-size: var(--fs-2xl);
  }

  .head p {
    margin-top: var(--sp-2);
    max-width: 720px;
  }

  h2 {
    margin-bottom: var(--sp-3);
    font-size: var(--fs-lg);
  }

  .toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: var(--sp-4);
    margin-bottom: var(--sp-3);
  }

  .source {
    min-width: 320px;
  }

  .row {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
  }

  .seed {
    font-size: var(--fs-sm);
  }

  .segments {
    display: flex;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
  }

  .segment {
    min-height: 34px;
    padding: 0 var(--sp-4);
    border: 0;
    background: transparent;
    color: var(--text-2);
    font-size: var(--fs-sm);
  }

  .segment + .segment {
    border-left: 1px solid var(--line-strong);
  }

  .segment:hover:not(:disabled) {
    background: var(--raised-2);
  }

  .segment:disabled {
    color: var(--text-3);
    opacity: 0.5;
  }

  .segment[aria-pressed='true'] {
    background: var(--accent);
    color: var(--accent-ink);
    font-weight: 600;
  }

  .grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 400px;
    gap: var(--sp-6);
    align-items: start;
    margin-top: var(--sp-4);
  }

  .empty {
    padding: var(--sp-6) 0;
  }

  .legend {
    margin-top: var(--sp-3);
    font-size: var(--fs-sm);
  }

  .swatches {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-1) var(--sp-4);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .dot {
    display: inline-block;
    width: 10px;
    height: 10px;
    margin-right: var(--sp-2);
    border-radius: 50%;
  }

  .note {
    margin-top: var(--sp-2);
    font-size: var(--fs-xs);
  }

  .ramp {
    width: 280px;
    height: 10px;
    border: 1px solid var(--line-strong);
  }

  .ramp.seq {
    background: linear-gradient(90deg, transparent, var(--accent));
  }

  .ramp.div {
    background: linear-gradient(90deg, var(--div-neg), var(--bg-sunk), var(--div-pos));
  }

  .ends {
    display: flex;
    justify-content: space-between;
    width: 280px;
    margin-top: var(--sp-1);
    font-size: var(--fs-xs);
  }

  .readout {
    min-height: 150px;
    margin-top: var(--sp-4);
    padding-top: var(--sp-4);
    border-top: 1px solid var(--line-strong);
  }

  .readout-head {
    display: flex;
    align-items: baseline;
    gap: var(--sp-3);
  }

  .readout-head h2 {
    margin: 0;
  }

  .tag {
    padding: 0 var(--sp-2);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    color: var(--text-2);
    font-size: var(--fs-xs);
  }

  .facts {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-4);
    margin-top: var(--sp-1);
    font-size: var(--fs-sm);
  }

  .bars {
    display: grid;
    gap: var(--sp-2);
    margin: var(--sp-3) 0 0;
    padding: 0;
    list-style: none;
  }

  .bars li {
    display: grid;
    grid-template-columns: 190px minmax(0, 1fr) 64px;
    align-items: center;
    gap: var(--sp-3);
    font-size: var(--fs-sm);
  }

  .bars li.win .bar-name {
    font-weight: 600;
  }

  .bar-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .bar-track {
    height: 8px;
    border: 1px solid var(--line);
    background: var(--bg-sunk);
  }

  .bar-fill {
    display: block;
    height: 100%;
  }

  .bar-value {
    text-align: right;
  }

  .side {
    display: grid;
    gap: var(--sp-6);
  }

  .round {
    margin-bottom: var(--sp-4);
  }

  .round-head {
    color: var(--text-2);
    font-size: var(--fs-sm);
  }

  .winner {
    padding-top: var(--sp-3);
    border-top: 1px solid var(--line-strong);
  }

  .history {
    margin-top: var(--sp-7);
    padding-top: var(--sp-5);
    border-top: 1px solid var(--line-strong);
    max-width: 760px;
  }

  @media (max-width: 1200px) {
    .grid {
      grid-template-columns: 1fr;
    }
  }
</style>
