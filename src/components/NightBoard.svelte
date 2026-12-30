<script lang="ts">
  import { MARGIN_SATURATION } from '../engine/map-data.ts';
  import type { LayerCell } from '../engine/map-data.ts';
  import type { NightEvent, NightFrame, RegionStatus } from '../engine/counting.ts';
  import { simpleMajority } from '../engine/seats.ts';
  import type { WorldData } from '../engine/types.ts';
  import { fmtInt, fmtPercent } from '../lib/format.ts';
  import Hemicycle from '../lib/ui/Hemicycle.svelte';
  import MapView from './MapView.svelte';

  interface Props {
    data: WorldData;
    frame: NightFrame;
    frames: readonly NightFrame[];
    kind: 'parliament' | 'senate' | 'presidential';
    names: Readonly<Record<string, string>>;
    colors: Readonly<Record<string, string>>;
    /** Порядок партій у напівколі (лише для Палати й Сенату). */
    order: readonly string[];
    totalSeats: number | null;
    roundLabel: string | null;
  }

  let { data, frame, frames, kind, names, colors, order, totalSeats, roundLabel }: Props = $props();

  let hoveredId = $state<string | null>(null);
  let selectedId = $state<string | null>(null);
  let highlight = $state<string | null>(null);

  const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
  const capitalId = $derived(data.regions.find((region) => region.isCapital)?.id ?? null);
  const nameOf = (id: string): string => names[id] ?? id;
  const regionName = (id: string): string => data.regions.find((region) => region.id === id)?.name ?? id;

  const cells = $derived<LayerCell[]>(
    data.regions.map((region) => {
      const regional = frame.regions[region.id];
      if (!regional || regional.status === 'waiting') {
        return { regionId: region.id, kind: 'categorical', t: null, leaderId: null, label: 'Підрахунок ще не почався' };
      }
      const ranked = Object.entries(regional.votes).sort((a, b) => b[1] - a[1]);
      const total = ranked.reduce((sum, [, votes]) => sum + votes, 0);
      const first = ranked[0];
      const margin = total > 0 ? (((first?.[1] ?? 0) - (ranked[1]?.[1] ?? 0)) / total) * 100 : 0;
      const known = first !== undefined && first[1] > 0;
      return {
        regionId: region.id,
        kind: 'categorical',
        t: known ? clamp(margin / MARGIN_SATURATION, 0, 1) : null,
        leaderId: known ? (first?.[0] ?? null) : null,
        label: `Пораховано ${Math.round(regional.fraction * 100)}%${regional.calledId ? `, перемагає ${nameOf(regional.calledId)}` : ''}`,
      };
    }),
  );
  const statuses = $derived(Object.fromEntries(Object.entries(frame.regions).map(([id, region]) => [id, region.status])) as Record<string, RegionStatus>);

  const rows = $derived(
    Object.keys(frame.votes)
      .map((id) => ({
        id,
        votes: frame.votes[id] ?? 0,
        share: frame.shares[id] ?? 0,
        seats: frame.confirmedSeats[id] ?? 0,
        projected: frame.projectedSeats[id] ?? 0,
      }))
      .sort((a, b) => b.votes - a.votes),
  );
  const present = $derived(order.filter((id) => id in frame.votes));
  const regionsDone = $derived(Object.values(frame.regions).filter((region) => region.status === 'done').length);

  function describe(event: NightEvent): string {
    switch (event.type) {
      case 'region_called':
        return `${regionName(event.regionId)}: перемагає «${nameOf(event.id)}»`;
      case 'region_done':
        return `${regionName(event.regionId)}: підраховано повністю`;
      case 'secured':
        return kind === 'presidential' ? `«${nameOf(event.id)}» набрав понад половину голосів` : `«${nameOf(event.id)}» забезпечила більшість у залі`;
    }
  }

  const feed = $derived.by(() => {
    const out: { frame: number; text: string; kind: NightEvent['type'] }[] = [];
    for (let index = frame.index; index >= 1 && out.length < 8; index--) {
      for (const event of [...(frames[index]?.events ?? [])].reverse()) {
        out.push({ frame: index, text: describe(event), kind: event.type });
        if (out.length >= 8) break;
      }
    }
    return out;
  });
</script>

<div class="board">
  <header class="top">
    {#if roundLabel}<p class="round">{roundLabel}</p>{/if}
    <div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.round(frame.progress * 100)} aria-label="Підраховано голосів">
      <span style:width="{frame.progress * 100}%"></span>
    </div>
    <p class="muted stats">
      Пораховано <span class="num">{fmtPercent(frame.progress * 100)}</span> голосів ({fmtInt(frame.counted)} із {fmtInt(frame.totalVoters)}),
      регіонів <span class="num">{regionsDone}</span> із <span class="num">{data.regions.length}</span>
    </p>
  </header>

  <div class="grid">
    <section class="mapcol" aria-label="Карта підрахунку">
      <MapView regions={data.regions} geometry={data.geometry} {cells} {colors} viewBox={data.mapViewBox} {capitalId} {statuses} bind:selectedId bind:hoveredId />
      <p class="faint legend">Пунктир: підрахунок іде. Насиченість: відрив лідера за вже пораховане. Штриховка: регіон ще не звітував.</p>
    </section>

    <aside class="side">
      {#if totalSeats !== null && present.length > 0}
        <section aria-label="Склад залу">
          <Hemicycle
            order={present}
            counts={frame.confirmedSeats}
            pending={frame.projectedSeats}
            {names}
            {colors}
            total={totalSeats}
            majority={simpleMajority(totalSeats)}
            bind:highlightId={highlight}
            legend={false}
          />
          <p class="faint note">Напівпрозорі місця це прогноз за частковими голосами, вони стають суцільними, коли регіон підраховано.</p>
        </section>
      {/if}

      <section aria-label="Підрахунок голосів">
        <table class="ledger">
          <thead>
            <tr>
              <th scope="col">{kind === 'presidential' ? 'Кандидат' : 'Партія'}</th>
              <th scope="col" class="right">Голоси</th>
              <th scope="col" class="right">%</th>
              {#if totalSeats !== null}<th scope="col" class="right">Місця</th>{/if}
            </tr>
          </thead>
          <tbody>
            {#each rows as row (row.id)}
              <tr onpointerenter={() => (highlight = row.id)} onpointerleave={() => (highlight = null)}>
                <td><span class="dot" style:background={colors[row.id] ?? '#8a8f94'}></span>{nameOf(row.id)}</td>
                <td class="right num">{fmtInt(row.votes)}</td>
                <td class="right num">{row.share.toFixed(1)}</td>
                {#if totalSeats !== null}
                  <td class="right num">{fmtInt(row.seats)}{#if row.projected > 0}<span class="faint"> +{fmtInt(row.projected)}</span>{/if}</td>
                {/if}
              </tr>
            {/each}
          </tbody>
        </table>
      </section>

      <section aria-label="Стрічка подій" aria-live="polite">
        <h3>Стрічка</h3>
        {#if feed.length === 0}
          <p class="faint">Перші дільниці ще не звітували.</p>
        {:else}
          <ul class="feed">
            {#each feed as item (item.frame + item.text)}
              <li class:key={item.kind === 'secured'}>{item.text}</li>
            {/each}
          </ul>
        {/if}
      </section>
    </aside>
  </div>
</div>

<style>
  .top {
    margin-bottom: var(--sp-4);
  }

  .round {
    margin-bottom: var(--sp-2);
    font-family: var(--font-doc);
    font-size: var(--fs-lg);
    font-weight: 700;
  }

  .progress {
    height: 10px;
    border: 1px solid var(--line-strong);
    background: var(--bg-sunk);
  }

  .progress span {
    display: block;
    height: 100%;
    background: var(--accent);
    transition: width var(--t-mid) var(--ease);
  }

  .stats {
    margin-top: var(--sp-2);
    font-size: var(--fs-sm);
  }

  .grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 420px;
    gap: var(--sp-6);
    align-items: start;
  }

  .legend,
  .note {
    margin-top: var(--sp-2);
    font-size: var(--fs-xs);
  }

  .side {
    display: grid;
    gap: var(--sp-5);
  }

  h3 {
    margin-bottom: var(--sp-2);
    font-size: var(--fs-md);
  }

  .dot {
    display: inline-block;
    width: 10px;
    height: 10px;
    margin-right: var(--sp-2);
    border-radius: 50%;
  }

  .feed {
    margin: 0;
    padding: 0;
    list-style: none;
    border-top: 1px solid var(--line-strong);
    font-size: var(--fs-sm);
  }

  .feed li {
    padding: var(--sp-2) 0;
    border-bottom: 1px solid var(--line);
  }

  .feed li.key {
    border-left: 3px solid var(--accent);
    padding-left: var(--sp-3);
    font-weight: 600;
  }

  @media (max-width: 1200px) {
    .grid {
      grid-template-columns: 1fr;
    }
  }
</style>
