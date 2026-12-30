<script lang="ts">
  import {
    computeCycleComparison,
    computeGovernmentLifecycles,
    computeParliamentTrends,
    computeRegionalSwings,
    computeSenateTrends,
    extractParliamentCycleData,
    extractSenateCycleData,
    regionsOfParliament,
    regionsOfSenate,
    toCsv,
  } from '../engine/analytics.ts';
  import type { GovernmentLifecycleStatus } from '../engine/analytics.ts';
  import type { ParliamentResult, SenateResult } from '../engine/index.ts';
  import type { WorldData } from '../engine/types.ts';
  import LineChart from '../lib/charts/LineChart.svelte';
  import type { LineSeries } from '../lib/charts/LineChart.svelte';
  import { downloadBlob, slugifyFileName } from '../lib/files.ts';
  import { fmtDateTime, fmtDecimal, fmtInt, fmtPercent, fmtSigned } from '../lib/format.ts';
  import { downloadSvgElement } from '../lib/protocol.ts';
  import { toast } from '../lib/stores/toast.svelte.ts';
  import { world } from '../lib/stores/world.svelte.ts';
  import Icon from '../lib/ui/Icon.svelte';
  import type { ArchiveParliamentMeta } from '../services/archive.ts';
  import type { StoredElection } from '../services/election-store.ts';

  interface Props {
    data: WorldData;
  }

  let { data }: Props = $props();

  type Tab = 'trends' | 'swings' | 'compare' | 'governments';
  type Chamber = 'parliament' | 'senate';
  type Metric = 'shares' | 'seats';

  const STATUS_LABEL: Record<GovernmentLifecycleStatus, string> = {
    active: 'Чинний',
    unformed: 'Не сформовано',
    dissolved: 'Розпущено',
    superseded: 'Замінено виборами',
  };

  let tab = $state<Tab>('trends');
  let chamber = $state<Chamber>('parliament');
  let metric = $state<Metric>('shares');
  let chartWrap = $state<HTMLDivElement>();

  let parliamentRecords = $state.raw<StoredElection<ParliamentResult>[]>([]);
  let senateRecords = $state.raw<StoredElection<SenateResult>[]>([]);
  let lifecyclesMeta = $state.raw<ArchiveParliamentMeta[]>([]);
  let voteLinks = $state.raw<{ id: string; kind: string; heldAt: number; verdict: string; parliamentElectionId: string | null }[]>([]);
  let loading = $state(false);
  let loadToken = 0;

  let baseElectionId = $state('');
  let currElectionId = $state('');
  let swingPartyId = $state('');
  let onlyFlipped = $state(false);

  const partyById = $derived(new Map(data.parties.map((p) => [p.id, p])));
  const regionById = $derived(new Map(data.regions.map((r) => [r.id, r])));

  function partyName(id: string): string {
    return (
      partyById.get(id)?.name ??
      parliamentRecords.find((r) => r.snapshot.parties[id])?.snapshot.parties[id]?.name ??
      senateRecords.find((r) => r.snapshot.parties[id])?.snapshot.parties[id]?.name ??
      id
    );
  }

  function partyColor(id: string): string {
    return (
      partyById.get(id)?.color ??
      parliamentRecords.find((r) => r.snapshot.parties[id])?.snapshot.parties[id]?.color ??
      senateRecords.find((r) => r.snapshot.parties[id])?.snapshot.parties[id]?.color ??
      '#888888'
    );
  }

  function regionName(id: string): string {
    return (
      regionById.get(id)?.name ??
      parliamentRecords.find((r) => r.snapshot.regions[id])?.snapshot.regions[id]?.name ??
      senateRecords.find((r) => r.snapshot.regions[id])?.snapshot.regions[id]?.name ??
      id
    );
  }

  function shortLabel(heldAt: number, index: number): string {
    const d = new Date(heldAt);
    const day = String(d.getDate()).padStart(2, '0');
    const mon = String(d.getMonth() + 1).padStart(2, '0');
    return `#${index + 1} (${day}.${mon})`;
  }

  function fmtSignedDecimal(value: number): string {
    if (Math.abs(value) < 0.05) return '0,0';
    const body = fmtDecimal(Math.abs(value));
    return value > 0 ? `+${body}` : `−${body}`;
  }

  // Завантаження усіх виборів (Палата + Сенат) та даних урядів.
  $effect(() => {
    const services = world.services;
    void world.elections;
    void world.journal;
    const token = ++loadToken;
    if (!services) return;
    loading = true;
    void (async () => {
      try {
        const parlSummaries = world.elections.filter((e) => e.kind === 'parliament').slice().reverse();
        const senSummaries = world.elections.filter((e) => e.kind === 'senate').slice().reverse();
        const [parlLoaded, senLoaded, meta, votes] = await Promise.all([
          Promise.all(parlSummaries.map((s) => services.elections.load<ParliamentResult>(s.id))),
          Promise.all(senSummaries.map((s) => services.elections.load<SenateResult>(s.id))),
          services.archive.listParliamentLifecycles(),
          services.archive.listVotes({ limit: 500 }),
        ]);
        if (token !== loadToken) return;
        parliamentRecords = parlLoaded.filter((x): x is StoredElection<ParliamentResult> => x !== null);
        senateRecords = senLoaded.filter((x): x is StoredElection<SenateResult> => x !== null);
        lifecyclesMeta = meta;
        voteLinks = votes.map((v) => ({
          id: v.id,
          kind: v.kind,
          heldAt: v.heldAt,
          verdict: v.verdict,
          parliamentElectionId: v.parliamentElectionId,
        }));
      } finally {
        if (token === loadToken) loading = false;
      }
    })();
  });

  const activeRecords = $derived(chamber === 'parliament' ? parliamentRecords : senateRecords);

  // Автоматично обираємо передостанні та останні вибори для порівняння.
  $effect(() => {
    const list = activeRecords;
    if (list.length === 0) {
      baseElectionId = '';
      currElectionId = '';
      return;
    }
    const ids = new Set(list.map((r) => r.summary.id));
    if (!ids.has(currElectionId)) currElectionId = list[list.length - 1]?.summary.id ?? '';
    if (!ids.has(baseElectionId)) baseElectionId = list[Math.max(0, list.length - 2)]?.summary.id ?? currElectionId;
  });

  const trends = $derived.by(() => {
    if (chamber === 'parliament') {
      return computeParliamentTrends(
        parliamentRecords.map((r, i) => ({
          id: r.summary.id,
          heldAt: r.summary.heldAt,
          label: shortLabel(r.summary.heldAt, i),
          result: r.result,
        })),
      );
    }
    return computeSenateTrends(
      senateRecords.map((r, i) => ({
        id: r.summary.id,
        heldAt: r.summary.heldAt,
        label: shortLabel(r.summary.heldAt, i),
        result: r.result,
      })),
    );
  });

  const lineSeries = $derived<LineSeries[]>(
    trends.parties.map((entry) => ({
      id: entry.partyId,
      name: partyName(entry.partyId),
      color: partyColor(entry.partyId),
      points: (metric === 'shares' ? entry.shares : entry.seats).map((y, x) => ({ x, y })),
    })),
  );

  const pair = $derived.by(() => {
    const prev = activeRecords.find((r) => r.summary.id === baseElectionId) ?? null;
    const curr = activeRecords.find((r) => r.summary.id === currElectionId) ?? null;
    if (!prev || !curr) return null;
    if (chamber === 'parliament') {
      const pData = extractParliamentCycleData(prev.result as ParliamentResult);
      const cData = extractParliamentCycleData(curr.result as ParliamentResult);
      return {
        prev,
        curr,
        swings: computeRegionalSwings(regionsOfParliament(prev.result as ParliamentResult), regionsOfParliament(curr.result as ParliamentResult)),
        comparison: computeCycleComparison(pData, cData),
      };
    }
    const pData = extractSenateCycleData(prev.result as SenateResult);
    const cData = extractSenateCycleData(curr.result as SenateResult);
    return {
      prev,
      curr,
      swings: computeRegionalSwings(regionsOfSenate(prev.result as SenateResult), regionsOfSenate(curr.result as SenateResult)),
      comparison: computeCycleComparison(pData, cData),
    };
  });

  const displayedSwings = $derived.by(() => {
    if (!pair) return [];
    return onlyFlipped ? pair.swings.filter((row) => row.flipped) : pair.swings;
  });

  const lifecycles = $derived(computeGovernmentLifecycles(lifecyclesMeta, voteLinks));

  function exportTrendsCsv(): void {
    const headers = ['Партія', ...trends.labels];
    const rows = trends.parties.map((p) => {
      const values = metric === 'shares' ? p.shares : p.seats;
      return [partyName(p.partyId), ...values.map((v) => (v === null ? '' : metric === 'shares' ? v.toFixed(2) : v))];
    });
    const csv = toCsv(headers, rows);
    const name = `${slugifyFileName(`trends-${chamber}-${metric}`)}.csv`;
    downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), name);
    toast.ok(`CSV експортовано: ${name}`);
  }

  function exportTrendsSvg(): void {
    const svg = chartWrap?.querySelector('svg');
    if (!svg) return;
    const name = `${slugifyFileName(`trends-${chamber}-${metric}`)}.svg`;
    downloadSvgElement(svg, name);
    toast.ok(`Графік збережено у ${name}`);
  }

  function exportSwingsCsv(): void {
    if (!pair) return;
    const headers = ['Регіон', 'Попередній лідер', 'Новий лідер', 'Своп', 'Явка (база), %', 'Явка (нові), %', 'Δ Явки, п. п.'];
    if (swingPartyId) headers.push(`Δ ${partyName(swingPartyId)}, п. п.`);
    const rows = pair.swings.map((row) => {
      const out: (string | number | null)[] = [
        regionName(row.regionId),
        row.prevLeaderId ? partyName(row.prevLeaderId) : '',
        row.currLeaderId ? partyName(row.currLeaderId) : '',
        row.flipped ? 'так' : 'ні',
        row.prevTurnout !== null ? row.prevTurnout.toFixed(2) : '',
        row.currTurnout !== null ? row.currTurnout.toFixed(2) : '',
        row.turnoutDelta !== null ? row.turnoutDelta.toFixed(2) : '',
      ];
      if (swingPartyId) {
        const d = row.shareDeltas[swingPartyId];
        out.push(d !== null && d !== undefined ? d.toFixed(2) : '');
      }
      return out;
    });
    const name = `${slugifyFileName(`regional-swings-${chamber}`)}.csv`;
    downloadBlob(new Blob([toCsv(headers, rows)], { type: 'text/csv;charset=utf-8' }), name);
    toast.ok(`CSV експортовано: ${name}`);
  }

  function exportComparisonCsv(): void {
    if (!pair) return;
    const headers = ['Партія', 'Голоси (база)', 'Голоси (нові)', 'Δ Голоси', 'Частка (база), %', 'Частка (нові), %', 'Δ Частка, п. п.', 'Місця (база)', 'Місця (нові)', 'Δ Місця'];
    const rows = pair.comparison.parties.map((p) => [
      partyName(p.partyId),
      p.prevVotes,
      p.currVotes,
      p.votesDelta,
      p.prevShare.toFixed(2),
      p.currShare.toFixed(2),
      p.shareDelta.toFixed(2),
      p.prevSeats,
      p.currSeats,
      p.seatsDelta,
    ]);
    const name = `${slugifyFileName(`cycle-comparison-${chamber}`)}.csv`;
    downloadBlob(new Blob([toCsv(headers, rows)], { type: 'text/csv;charset=utf-8' }), name);
    toast.ok(`CSV експортовано: ${name}`);
  }

  function onTabKey(event: KeyboardEvent): void {
    const order: Tab[] = ['trends', 'swings', 'compare', 'governments'];
    const idx = order.indexOf(tab);
    if (event.key === 'ArrowRight') tab = order[(idx + 1) % order.length] ?? tab;
    else if (event.key === 'ArrowLeft') tab = order[(idx - 1 + order.length) % order.length] ?? tab;
    else return;
    event.preventDefault();
  }
</script>

<div class="analytics">
  <header class="head">
    <h1>Аналітика та тренди</h1>
    <p class="muted">
      Динаміка партій між виборами, регіональні свопи, індекс волатильності Педерсена, порівняння циклів і життєвий цикл
      урядів. Підтримується експорт CSV та SVG-графіків.
    </p>
  </header>

  <div class="tabs" role="tablist" aria-label="Розділи аналітики" tabindex="-1" onkeydown={onTabKey}>
    <button type="button" role="tab" aria-selected={tab === 'trends'} onclick={() => (tab = 'trends')}>Тренди партій</button>
    <button type="button" role="tab" aria-selected={tab === 'swings'} onclick={() => (tab = 'swings')}>Регіональний своп</button>
    <button type="button" role="tab" aria-selected={tab === 'compare'} onclick={() => (tab = 'compare')}>Порівняння циклів</button>
    <button type="button" role="tab" aria-selected={tab === 'governments'} onclick={() => (tab = 'governments')}>Життєвий цикл урядів</button>
  </div>

  {#if tab !== 'governments'}
    <div class="toolbar">
      <div class="seg" role="group" aria-label="Палата">
        <button class="btn btn-sm" class:btn-primary={chamber === 'parliament'} type="button" onclick={() => (chamber = 'parliament')}>
          Палата ({parliamentRecords.length})
        </button>
        <button class="btn btn-sm" class:btn-primary={chamber === 'senate'} type="button" onclick={() => (chamber = 'senate')}>
          Сенат ({senateRecords.length})
        </button>
      </div>

      {#if tab === 'trends'}
        <div class="seg" role="group" aria-label="Показник">
          <button class="btn btn-sm" class:btn-primary={metric === 'shares'} type="button" onclick={() => (metric = 'shares')}>
            Частка (%)
          </button>
          <button class="btn btn-sm" class:btn-primary={metric === 'seats'} type="button" onclick={() => (metric = 'seats')}>
            Місця
          </button>
        </div>
        <div class="export-btns">
          <button class="btn btn-sm" type="button" disabled={activeRecords.length === 0} onclick={exportTrendsSvg}>
            <Icon name="download" size={14} /> SVG
          </button>
          <button class="btn btn-sm" type="button" disabled={activeRecords.length === 0} onclick={exportTrendsCsv}>
            <Icon name="download" size={14} /> CSV
          </button>
        </div>
      {:else if activeRecords.length >= 1}
        <div class="pair-selectors">
          <label class="inline-field">
            <span>Базові</span>
            <select class="input sel-sm" bind:value={baseElectionId}>
              {#each activeRecords as rec, i (rec.summary.id)}
                <option value={rec.summary.id}>{shortLabel(rec.summary.heldAt, i)} · сід {rec.summary.seed}</option>
              {/each}
            </select>
          </label>
          <label class="inline-field">
            <span>Поточні</span>
            <select class="input sel-sm" bind:value={currElectionId}>
              {#each activeRecords as rec, i (rec.summary.id)}
                <option value={rec.summary.id}>{shortLabel(rec.summary.heldAt, i)} · сід {rec.summary.seed}</option>
              {/each}
            </select>
          </label>
          {#if tab === 'swings'}
            <button class="btn btn-sm" type="button" onclick={exportSwingsCsv}>
              <Icon name="download" size={14} /> CSV
            </button>
          {:else}
            <button class="btn btn-sm" type="button" onclick={exportComparisonCsv}>
              <Icon name="download" size={14} /> CSV
            </button>
          {/if}
        </div>
      {/if}
    </div>
  {/if}

  <div class="panel">
    {#if loading && parliamentRecords.length === 0 && senateRecords.length === 0}
      <p class="muted">Завантаження даних архіву…</p>
    {:else if tab === 'trends'}
      {#if activeRecords.length === 0}
        <div class="empty muted">
          Поки що немає збережених виборів ({chamber === 'parliament' ? 'Палата' : 'Сенат'}). Проведіть вибори й збережіть
          результат, щоб побачити тренди.
        </div>
      {:else}
        <div class="chart-card" bind:this={chartWrap}>
          <LineChart
            series={lineSeries}
            labels={trends.labels}
            title={metric === 'shares' ? 'Тренди часток голосів партій' : 'Тренди кількості місць партій'}
            unit={metric === 'shares' ? '%' : ''}
          />
        </div>

        <table class="ledger">
          <thead>
            <tr>
              <th scope="col">Партія</th>
              {#each trends.labels as label, idx (idx)}
                <th scope="col" class="right">{label}</th>
              {/each}
              {#if trends.labels.length >= 2}
                <th scope="col" class="right">Δ (перші → останні)</th>
              {/if}
            </tr>
          </thead>
          <tbody>
            {#each trends.parties as party (party.partyId)}
              {@const values = metric === 'shares' ? party.shares : party.seats}
              {@const first = values.find((v) => v !== null) ?? null}
              {@const last = [...values].reverse().find((v) => v !== null) ?? null}
              <tr>
                <td><span class="swatch" style:background={partyColor(party.partyId)}></span>{partyName(party.partyId)}</td>
                {#each values as val, idx (idx)}
                  <td class="right num">
                    {val === null ? '—' : metric === 'shares' ? fmtPercent(val) : fmtInt(val)}
                  </td>
                {/each}
                {#if trends.labels.length >= 2}
                  {@const delta = first !== null && last !== null ? last - first : null}
                  <td class="right num" class:pos={delta !== null && delta > 0.05} class:neg={delta !== null && delta < -0.05}>
                    {delta === null ? '—' : metric === 'shares' ? `${fmtSignedDecimal(delta)} п. п.` : fmtSigned(delta)}
                  </td>
                {/if}
              </tr>
            {/each}
          </tbody>
        </table>
      {/if}
    {:else if tab === 'swings'}
      {#if !pair}
        <div class="empty muted">Недостатньо збережених виборів для регіонального порівняння.</div>
      {:else}
        <div class="kpi-row">
          <div class="kpi"><span class="k-label">Зміна лідера (свопи)</span><strong class="num k-val">{pair.comparison.flippedRegions}</strong></div>
          <div class="kpi"><span class="k-label">Волатильність Педерсена</span><strong class="num k-val">{fmtDecimal(pair.comparison.volatility)} п. п.</strong></div>
          <div class="kpi"><span class="k-label">Явка (зміна)</span><strong class="num k-val">{fmtSignedDecimal(pair.comparison.turnoutDelta)} п. п.</strong></div>
        </div>

        <div class="sub-filter">
          <label class="inline-field">
            <span>Партія для Δ частки</span>
            <select class="input sel-sm" bind:value={swingPartyId}>
              <option value="">— Не обрано —</option>
              {#each pair.comparison.parties as p (p.partyId)}
                <option value={p.partyId}>{partyName(p.partyId)}</option>
              {/each}
            </select>
          </label>
          <label class="check-inline">
            <input type="checkbox" bind:checked={onlyFlipped} />
            <span>Лише регіони зі зміною лідера</span>
          </label>
        </div>

        <table class="ledger">
          <thead>
            <tr>
              <th scope="col">Регіон</th>
              <th scope="col">Лідер (базові → поточні)</th>
              <th scope="col" class="right">Відрив</th>
              <th scope="col" class="right">Явка Δ</th>
              {#if swingPartyId}
                <th scope="col" class="right">Δ {partyName(swingPartyId)}</th>
              {/if}
            </tr>
          </thead>
          <tbody>
            {#each displayedSwings as row (row.regionId)}
              <tr class:flipped-row={row.flipped}>
                <td>
                  {regionName(row.regionId)}
                  {#if row.flipped}<span class="swap-tag">СВОП</span>{/if}
                </td>
                <td>
                  {#if row.prevLeaderId}
                    <span class="swatch" style:background={partyColor(row.prevLeaderId)}></span>{partyName(row.prevLeaderId)}
                  {:else}—{/if}
                  <span class="faint arrow">→</span>
                  {#if row.currLeaderId}
                    <span class="swatch" style:background={partyColor(row.currLeaderId)}></span>{partyName(row.currLeaderId)}
                  {:else}—{/if}
                </td>
                <td class="right num">{fmtDecimal(row.currMargin)} п. п.</td>
                <td class="right num" class:pos={row.turnoutDelta !== null && row.turnoutDelta > 0.05} class:neg={row.turnoutDelta !== null && row.turnoutDelta < -0.05}>
                  {row.turnoutDelta === null ? '—' : `${fmtSignedDecimal(row.turnoutDelta)} п. п.`}
                </td>
                {#if swingPartyId}
                  {@const d = row.shareDeltas[swingPartyId] ?? null}
                  <td class="right num" class:pos={d !== null && d > 0.05} class:neg={d !== null && d < -0.05}>
                    {d === null ? '—' : `${fmtSignedDecimal(d)} п. п.`}
                  </td>
                {/if}
              </tr>
            {:else}
              <tr><td colspan={swingPartyId ? 5 : 4} class="muted empty-cell">У жодному регіоні лідер не змінився.</td></tr>
            {/each}
          </tbody>
        </table>
      {/if}
    {:else if tab === 'compare'}
      {#if !pair}
        <div class="empty muted">Недостатньо збережених виборів для порівняння циклів.</div>
      {:else}
        {@const maxAbs = Math.max(1, ...pair.comparison.parties.map((p) => Math.abs(p.shareDelta)))}
        <div class="kpi-row">
          <div class="kpi"><span class="k-label">Явка (база → нові)</span><strong class="num k-val">{fmtPercent(pair.comparison.prevTurnout)} → {fmtPercent(pair.comparison.currTurnout)}</strong></div>
          <div class="kpi"><span class="k-label">Усього місць</span><strong class="num k-val">{pair.comparison.prevTotalSeats} → {pair.comparison.currTotalSeats}</strong></div>
          <div class="kpi"><span class="k-label">Волатильність</span><strong class="num k-val">{fmtDecimal(pair.comparison.volatility)} п. п.</strong></div>
        </div>

        <table class="ledger">
          <thead>
            <tr>
              <th scope="col">Партія</th>
              <th scope="col" class="right">Голоси (Δ)</th>
              <th scope="col" class="right">Частка (база → нові)</th>
              <th scope="col">Δ частки</th>
              <th scope="col" class="right">Місця (база → нові)</th>
              <th scope="col" class="right">Δ місць</th>
            </tr>
          </thead>
          <tbody>
            {#each pair.comparison.parties as p (p.partyId)}
              {@const barPct = (Math.abs(p.shareDelta) / maxAbs) * 50}
              <tr>
                <td><span class="swatch" style:background={partyColor(p.partyId)}></span>{partyName(p.partyId)}</td>
                <td class="right num" class:pos={p.votesDelta > 0} class:neg={p.votesDelta < 0}>
                  {fmtSigned(p.votesDelta)}
                </td>
                <td class="right num">{fmtPercent(p.prevShare)} → {fmtPercent(p.currShare)}</td>
                <td>
                  <div class="div-bar" aria-label={`Зміна частки ${fmtSignedDecimal(p.shareDelta)} п. п.`}>
                    <span class="midline"></span>
                    {#if p.shareDelta >= 0}
                      <span class="fill pos-fill" style:left="50%" style:width="{barPct}%"></span>
                    {:else}
                      <span class="fill neg-fill" style:right="50%" style:width="{barPct}%"></span>
                    {/if}
                    <span class="bar-label num">{fmtSignedDecimal(p.shareDelta)}</span>
                  </div>
                </td>
                <td class="right num">{p.prevSeats} → {p.currSeats}</td>
                <td class="right num" class:pos={p.seatsDelta > 0} class:neg={p.seatsDelta < 0}>
                  {fmtSigned(p.seatsDelta)}
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      {/if}
    {:else}
      {#if lifecycles.length === 0}
        <div class="empty muted">
          Ще немає жодних парламентських виборів, тому життєвий цикл урядів порожній.
        </div>
      {:else}
        <table class="ledger">
          <thead>
            <tr>
              <th scope="col">Скликання</th>
              <th scope="col">Початок</th>
              <th scope="col">Завершення</th>
              <th scope="col">Статус</th>
              <th scope="col">Коаліція</th>
              <th scope="col" class="right">Мандати</th>
              <th scope="col" class="right">Голосувань (ухвалено)</th>
            </tr>
          </thead>
          <tbody>
            {#each lifecycles as gov (gov.electionId)}
              <tr>
                <td class="num"><strong>#{gov.index}</strong></td>
                <td class="num">{fmtDateTime(gov.startedAt)}</td>
                <td class="num">
                  {#if gov.endedAt}
                    {fmtDateTime(gov.endedAt)}
                    {#if gov.endReason}<div class="faint tiny">{gov.endReason}</div>{/if}
                  {:else}—{/if}
                </td>
                <td>
                  <span class="gov-badge" class:active={gov.lifecycleStatus === 'active'} class:dissolved={gov.lifecycleStatus === 'dissolved'}>
                    {STATUS_LABEL[gov.lifecycleStatus]}
                  </span>
                </td>
                <td>
                  {#if gov.coalitionParties.length > 0}
                    <div class="coalition-tags">
                      {#each gov.coalitionParties as id (id)}
                        <span class="c-tag"><span class="swatch" style:background={partyColor(id)}></span>{partyName(id)}</span>
                      {/each}
                    </div>
                  {:else}
                    <span class="faint">—</span>
                  {/if}
                </td>
                <td class="right num">
                  {gov.coalitionSeats} / {gov.totalSeats}
                  <div class="faint tiny">потрібно {gov.majorityNeeded}</div>
                </td>
                <td class="right num">{gov.votesCount} ({gov.enactedCount})</td>
              </tr>
            {/each}
          </tbody>
        </table>
      {/if}
    {/if}
  </div>
</div>

<style>
  .analytics {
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
    max-width: 780px;
  }

  .tabs {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-1);
    border-bottom: 1px solid var(--line-strong);
  }

  .tabs button {
    position: relative;
    padding: var(--sp-2) var(--sp-4);
    border: 0;
    background: transparent;
    color: var(--text-2);
    font-weight: 500;
    white-space: nowrap;
  }

  .tabs button:hover {
    color: var(--text);
  }

  .tabs button[aria-selected='true'] {
    color: var(--text);
  }

  .tabs button[aria-selected='true']::after {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    bottom: -1px;
    height: 2px;
    background: var(--accent);
  }

  .toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--sp-3);
    padding: var(--sp-4) 0 0;
  }

  .seg,
  .export-btns,
  .pair-selectors {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sp-2);
  }

  .btn-sm {
    min-height: 30px;
    padding: 0 var(--sp-3);
    font-size: var(--fs-xs);
  }

  .sel-sm {
    min-height: 30px;
    padding: 0 var(--sp-2);
    font-size: var(--fs-xs);
  }

  .inline-field {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-2);
    color: var(--text-2);
    font-size: var(--fs-xs);
  }

  .check-inline {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-2);
    font-size: var(--fs-sm);
    color: var(--text-2);
    cursor: pointer;
  }

  .panel {
    display: flex;
    flex-direction: column;
    gap: var(--sp-4);
    padding-top: var(--sp-4);
  }

  .chart-card {
    padding: var(--sp-4);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    background: var(--surface);
  }

  .kpi-row {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
    gap: var(--sp-3);
  }

  .kpi {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: var(--sp-3) var(--sp-4);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    background: var(--surface);
  }

  .k-label {
    color: var(--text-3);
    font-size: var(--fs-xs);
  }

  .k-val {
    font-size: var(--fs-lg);
  }

  .sub-filter {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sp-4);
  }

  .swatch {
    display: inline-block;
    width: 10px;
    height: 10px;
    margin-right: var(--sp-2);
    border-radius: var(--r-1);
    vertical-align: -1px;
  }

  .pos {
    color: var(--ok);
  }

  .neg {
    color: var(--alert);
  }

  .flipped-row td {
    background: var(--accent-soft);
  }

  .swap-tag {
    margin-left: var(--sp-2);
    padding: 0 var(--sp-2);
    border: 1px solid var(--accent);
    border-radius: var(--r-1);
    color: var(--accent);
    font-size: var(--fs-xs);
    font-weight: 600;
  }

  .arrow {
    margin: 0 var(--sp-2);
  }

  .div-bar {
    position: relative;
    display: flex;
    align-items: center;
    width: 180px;
    height: 18px;
    background: var(--bg-sunk);
    border: 1px solid var(--line);
  }

  .midline {
    position: absolute;
    left: 50%;
    top: 0;
    bottom: 0;
    width: 1px;
    background: var(--line-strong);
  }

  .fill {
    position: absolute;
    top: 2px;
    bottom: 2px;
  }

  .pos-fill {
    background: var(--div-pos);
  }

  .neg-fill {
    background: var(--div-neg);
  }

  .bar-label {
    position: relative;
    z-index: 1;
    width: 100%;
    padding: 0 4px;
    font-size: var(--fs-xs);
    text-align: center;
    text-shadow: 0 0 3px var(--bg);
  }

  .gov-badge {
    padding: 1px var(--sp-2);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    color: var(--text-2);
    font-size: var(--fs-xs);
    white-space: nowrap;
  }

  .gov-badge.active {
    border-color: var(--ok);
    color: var(--ok);
  }

  .gov-badge.dissolved {
    border-color: var(--alert);
    color: var(--alert);
  }

  .coalition-tags {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-1) var(--sp-3);
  }

  .c-tag {
    font-size: var(--fs-xs);
    white-space: nowrap;
  }

  .tiny {
    font-size: var(--fs-xs);
  }

  .empty {
    padding: var(--sp-5);
    border: 1px dashed var(--line-strong);
    border-radius: var(--r-1);
  }

  .empty-cell {
    padding: var(--sp-4) 0;
  }
</style>
