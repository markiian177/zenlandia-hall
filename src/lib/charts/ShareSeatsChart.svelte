<script lang="ts" module>
  export interface ShareSeatsRow {
    id: string;
    name: string;
    color: string;
    /** Частка голосів, відсотки. */
    share: number;
    seats: number;
  }
</script>

<script lang="ts">
  import { fmtInt, fmtPercent } from '../format.ts';
  import { niceCeil, ticks } from './scale.ts';

  interface Props {
    rows: readonly ShareSeatsRow[];
    totalSeats: number;
    majority?: number | null;
  }

  let { rows, totalSeats, majority = null }: Props = $props();

  const seatShare = (seats: number): number => (totalSeats > 0 ? (seats / totalSeats) * 100 : 0);
  const axisMax = $derived(niceCeil(Math.max(5, ...rows.map((row) => Math.max(row.share, seatShare(row.seats))))));
  const axis = $derived(ticks(axisMax, 4));
  const majorityPercent = $derived(majority !== null && totalSeats > 0 ? seatShare(majority) : null);
  const sorted = $derived([...rows].sort((a, b) => b.seats - a.seats || b.share - a.share));
</script>

<div class="chart" role="table" aria-label="Частка голосів і частка місць за партіями">
  <div class="axis" aria-hidden="true">
    {#each axis as tick (tick)}
      <span class="num" style:left="{(tick / axisMax) * 100}%">{fmtInt(tick)}%</span>
    {/each}
  </div>
  <div class="plot">
    {#if majorityPercent !== null && majorityPercent <= axisMax}
      <div class="majority" style:left="{(majorityPercent / axisMax) * 100}%" title="Поріг більшості"></div>
    {/if}
    {#each sorted as row (row.id)}
      <div class="row" role="row">
        <span class="label" role="rowheader">{row.name}</span>
        <div class="bars">
          <span class="bar votes" style:width="{(row.share / axisMax) * 100}%" style:border-color={row.color} role="cell" aria-label={`Голоси ${fmtPercent(row.share)}`}></span>
          <span class="bar seats" style:width="{(seatShare(row.seats) / axisMax) * 100}%" style:background={row.color} role="cell" aria-label={`Місця ${fmtInt(row.seats)}`}></span>
        </div>
        <span class="value num" role="cell">{fmtPercent(row.share)} → {fmtInt(row.seats)}</span>
      </div>
    {/each}
  </div>
  <p class="key faint">
    <span class="k-votes"></span> частка голосів <span class="k-seats"></span> частка місць
  </p>
</div>

<style>
  .chart {
    display: grid;
    gap: var(--sp-2);
    font-size: var(--fs-sm);
  }

  .axis {
    position: relative;
    height: 16px;
    margin: 0 150px 0 190px;
    color: var(--text-3);
    font-size: var(--fs-xs);
  }

  .axis span {
    position: absolute;
    transform: translateX(-50%);
  }

  .plot {
    position: relative;
  }

  .majority {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    width: 0;
    margin-left: 190px;
    border-left: 1px dashed var(--text-2);
    pointer-events: none;
  }

  .row {
    display: grid;
    grid-template-columns: 190px minmax(0, 1fr) 150px;
    align-items: center;
    gap: 0;
    padding: 3px 0;
    border-bottom: 1px solid var(--line);
  }

  .label {
    overflow: hidden;
    padding-right: var(--sp-3);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .bars {
    display: grid;
    gap: 3px;
  }

  .bar {
    display: block;
    height: 6px;
    min-width: 1px;
  }

  .votes {
    height: 5px;
    border: 1px solid;
    background: transparent;
  }

  .seats {
    height: 9px;
  }

  .value {
    padding-left: var(--sp-3);
    color: var(--text-2);
    text-align: right;
  }

  .key {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
    margin-top: var(--sp-1);
    font-size: var(--fs-xs);
  }

  .k-votes,
  .k-seats {
    display: inline-block;
    width: 18px;
    height: 7px;
  }

  .k-votes {
    border: 1px solid var(--text-2);
  }

  .k-seats {
    margin-left: var(--sp-3);
    background: var(--text-2);
  }
</style>
