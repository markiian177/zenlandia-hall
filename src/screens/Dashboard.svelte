<script lang="ts">
  import MapView from '../components/MapView.svelte';
  import StatePanel from './StatePanel.svelte';
  import { baseData, layerCells } from '../engine/map-data.ts';
  import { estimateChamber } from '../engine/estimate.ts';
  import { orderPartiesByIdeology } from '../engine/hemicycle.ts';
  import { chamberSeats, qualifiedMajority, rankParties, regionLead, regionSeats, senateSeats, simpleMajority } from '../engine/seats.ts';
  import type { WorldData } from '../engine/types.ts';
  import { fmtDateTime, fmtInt, fmtPercent } from '../lib/format.ts';
  import { REGIME_LABEL, SECURITY_LABEL } from '../lib/labels.ts';
  import FlagMark from '../lib/ui/FlagMark.svelte';
  import Hemicycle from '../lib/ui/Hemicycle.svelte';
  import { world } from '../lib/stores/world.svelte.ts';

  interface Props {
    data: WorldData;
  }

  let { data }: Props = $props();

  let hoveredId = $state<string | null>(null);
  let selectedId = $state<string | null>(null);

  let highlightParty = $state<string | null>(null);

  const perSeat = $derived(data.state.populationPerSeat);
  const cells = $derived(layerCells('leader', baseData(data.regions)));
  const colors = $derived(Object.fromEntries(data.parties.map((party) => [party.id, party.color])));
  const names = $derived(Object.fromEntries(data.parties.map((party) => [party.id, party.name])));
  const capitalId = $derived(data.regions.find((region) => region.isCapital)?.id ?? null);
  const estimate = $derived(estimateChamber(data.regions, data.parties, perSeat));
  const chamberOrder = $derived(orderPartiesByIdeology(data.parties.filter((party) => party.active)).map((party) => party.id));
  const totalSeats = $derived(chamberSeats(data.regions, perSeat));
  const totalPopulation = $derived(data.regions.reduce((sum, region) => sum + region.population, 0));
  const partyById = $derived(new Map(data.parties.map((party) => [party.id, party])));
  const personById = $derived(new Map(data.people.map((person) => [person.id, person])));

  const shownId = $derived(hoveredId ?? selectedId);
  const shown = $derived(shownId ? (data.regions.find((region) => region.id === shownId) ?? null) : null);
  const shownRanked = $derived(shown ? rankParties(shown.popularity).slice(0, 4) : []);

  const leadCounts = $derived.by(() => {
    const counts = new Map<string, number>();
    for (const region of data.regions) {
      const lead = regionLead(region.popularity);
      if (lead.partyId) counts.set(lead.partyId, (counts.get(lead.partyId) ?? 0) + 1);
    }
    return counts;
  });

  interface Row {
    label: string;
    value: string;
    mono: boolean;
  }

  const rows = $derived<Row[]>([
    { label: 'Населення', value: fmtInt(totalPopulation), mono: true },
    { label: 'Регіонів', value: fmtInt(data.regions.length), mono: true },
    { label: 'Місць у палаті', value: fmtInt(totalSeats), mono: true },
    { label: 'Проста більшість', value: fmtInt(simpleMajority(totalSeats)), mono: true },
    { label: 'Кваліфікована більшість', value: fmtInt(qualifiedMajority(totalSeats)), mono: true },
    { label: 'Місць у Сенаті', value: fmtInt(senateSeats(data.regions.length)), mono: true },
    { label: 'Населення на одне місце', value: fmtInt(perSeat), mono: true },
    { label: 'Виборчий поріг', value: fmtPercent(data.state.electionThreshold), mono: true },
    { label: 'Глава держави', value: data.state.headOfStateTitle, mono: false },
    { label: 'Режим', value: REGIME_LABEL[data.state.regime], mono: false },
    { label: 'Стан безпеки', value: SECURITY_LABEL[data.state.securityState], mono: false },
  ]);
</script>

<div class="dash">
  <header class="head">
    <h1>{world.active?.name}</h1>
    <p class="muted">Паспорт світу: базова популярність партій за регіонами, правила палати й поточний стан держави.</p>
  </header>

  <div class="grid">
    <section class="mapcol" aria-label="Карта">
      <MapView regions={data.regions} geometry={data.geometry} {cells} {colors} viewBox={data.mapViewBox} {capitalId} bind:hoveredId bind:selectedId />

      <div class="readout" aria-live="polite">
        {#if shown}
          <div class="readout-head">
            <h2>{shown.name}</h2>
            {#if shown.isCapital}<span class="tag">столиця</span>{/if}
            {#if shown.id === selectedId}<span class="tag">закріплено</span>{/if}
          </div>
          <p class="facts muted">
            <span>населення <span class="num">{fmtInt(shown.population)}</span></span>
            <span>місць <span class="num">{fmtInt(regionSeats(shown.population, perSeat))}</span></span>
            {#if shown.nativeLeaderId}
              <span>земляк: {personById.get(shown.nativeLeaderId)?.name ?? '—'}</span>
            {/if}
          </p>
          <ul class="bars">
            {#each shownRanked as entry (entry.partyId)}
              {@const party = partyById.get(entry.partyId)}
              <li>
                <span class="bar-name">{party?.name ?? entry.partyId}</span>
                <span class="bar-track"><span class="bar-fill" style:width="{entry.popularity}%" style:background={party?.color ?? '#888'}></span></span>
                <span class="num bar-value">{fmtPercent(entry.popularity)}</span>
              </li>
            {/each}
          </ul>
        {:else}
          <p class="faint">Наведіть курсор на регіон або клацніть по ньому, щоб закріпити.</p>
        {/if}
      </div>
    </section>

    <aside class="side">
      <section aria-labelledby="passport-title">
        <h2 id="passport-title">Паспорт</h2>
        <dl class="passport">
          {#each rows as row (row.label)}
            <div>
              <dt>{row.label}</dt>
              <dd class:num={row.mono}>{row.value}</dd>
            </div>
          {/each}
        </dl>
      </section>

      <section aria-labelledby="chamber-title">
        <h2 id="chamber-title">Палата, орієнтовний склад</h2>
        <Hemicycle
          order={chamberOrder}
          counts={estimate.seats}
          {names}
          {colors}
          total={estimate.totalSeats}
          majority={simpleMajority(estimate.totalSeats)}
          bind:highlightId={highlightParty}
        />
      </section>

      <StatePanel {data} />

      <section aria-labelledby="parties-title">
        <h2 id="parties-title">Партії</h2>
        <ul class="parties">
          {#each data.parties as party (party.id)}
            <li>
              <FlagMark name={party.name} color={party.color} assetId={party.flagAssetId} width={30} />
              <span class="party-name">
                {party.name}
                <span class="faint">{party.leaderId ? (personById.get(party.leaderId)?.name ?? '') : 'без лідера'}</span>
              </span>
              <span class="num lead-count" title="Регіонів, де партія лідирує за базовою популярністю">{leadCounts.get(party.id) ?? 0}</span>
            </li>
          {/each}
        </ul>
      </section>

      <section aria-labelledby="events-title">
        <h2 id="events-title">Журнал</h2>
        <ul class="events">
          {#each data.recentEvents as event (event.id)}
            <li>
              <span class="num faint">{fmtDateTime(event.occurredAt)}</span>
              {#if event.title}<strong>{event.title}</strong>{/if}
              <span class="muted">{event.body}</span>
            </li>
          {/each}
        </ul>
      </section>
    </aside>
  </div>
</div>

<style>
  .dash {
    padding: var(--sp-6) var(--sp-6) var(--sp-7);
  }

  .head {
    margin-bottom: var(--sp-5);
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

  .grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 380px;
    gap: var(--sp-6);
    align-items: start;
  }

  .readout {
    min-height: 168px;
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
    grid-template-columns: 200px minmax(0, 1fr) 64px;
    align-items: center;
    gap: var(--sp-3);
    font-size: var(--fs-sm);
  }

  .bar-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .bar-track {
    height: 8px;
    background: var(--bg-sunk);
    border: 1px solid var(--line);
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

  .passport {
    margin: 0;
    border-top: 1px solid var(--line-strong);
  }

  .passport > div {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--sp-3);
    padding: var(--sp-2) 0;
    border-bottom: 1px solid var(--line);
  }

  dt {
    color: var(--text-2);
    font-size: var(--fs-sm);
  }

  dd {
    margin: 0;
    text-align: right;
    font-weight: 500;
  }

  .parties,
  .events {
    margin: 0;
    padding: 0;
    list-style: none;
    border-top: 1px solid var(--line-strong);
  }

  .parties li {
    display: flex;
    align-items: center;
    gap: var(--sp-3);
    padding: var(--sp-2) 0;
    border-bottom: 1px solid var(--line);
  }

  .party-name {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    line-height: 1.25;
  }

  .party-name .faint {
    font-size: var(--fs-xs);
  }

  .lead-count {
    min-width: 28px;
    text-align: right;
    color: var(--text-2);
  }

  .events li {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: var(--sp-3) 0;
    border-bottom: 1px solid var(--line);
    font-size: var(--fs-sm);
  }

  @media (max-width: 1200px) {
    .grid {
      grid-template-columns: 1fr;
    }
  }
</style>
