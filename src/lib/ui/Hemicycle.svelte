<script lang="ts">
  import { assignSeats, assignSeatsWithPending, hemicycleLayout } from '../../engine/hemicycle.ts';
  import { fmtInt } from '../format.ts';

  interface Props {
    /** Партії зліва направо. */
    order: readonly string[];
    counts: Readonly<Record<string, number>>;
    colors: Readonly<Record<string, string>>;
    names: Readonly<Record<string, string>>;
    total: number;
    /** Скільки місць потрібно для більшості (показується під лічильником). */
    majority?: number | null;
    /** Прогнозні місця (виборча ніч): малюються напівпрозорими, поки підрахунок не завершено. */
    pending?: Readonly<Record<string, number>> | null;
    /** Партія, яку підсвічено (наведення на легенду). */
    highlightId?: string | null;
    legend?: boolean;
  }

  let { order, counts, colors, names, total, majority = null, pending = null, highlightId = $bindable(null), legend = true }: Props = $props();

  const layout = $derived(hemicycleLayout(total));
  const assigned = $derived(
    pending
      ? assignSeatsWithPending(total, order, counts, pending)
      : assignSeats(total, order, counts).map((owner) => ({ owner, pending: false })),
  );
  const shown = $derived(order.filter((id) => (counts[id] ?? 0) > 0));
  const summary = $derived(shown.map((id) => `${names[id] ?? id}: ${counts[id] ?? 0}`).join(', '));
</script>

<figure class="hemi">
  <svg viewBox="-1.06 -1.06 2.12 1.14" role="img" aria-label={`Напівколо палати, ${total} місць. ${summary}`}>
    {#each layout.seats as seat, index (index)}
      {@const owner = assigned[index]?.owner ?? null}
      {@const ghost = assigned[index]?.pending ?? false}
      <circle
        cx={seat.x}
        cy={-seat.y}
        r={layout.seatRadius}
        style:fill={owner ? (colors[owner] ?? 'var(--text-3)') : 'var(--line-strong)'}
        style:stroke={ghost && owner ? (colors[owner] ?? 'var(--text-3)') : 'none'}
        class:ghost
        class:dim={highlightId !== null && owner !== highlightId}
      />
    {/each}
    <text x="0" y="-0.14" text-anchor="middle" class="total">{fmtInt(total)}</text>
    {#if majority !== null}
      <text x="0" y="-0.03" text-anchor="middle" class="majority">більшість {fmtInt(majority)}</text>
    {/if}
  </svg>

  {#if legend}
    <ul class="legend">
      {#each shown as id (id)}
        <li onpointerenter={() => (highlightId = id)} onpointerleave={() => (highlightId = null)}>
          <span class="swatch" style:background={colors[id] ?? 'var(--text-3)'}></span>
          <span class="name">{names[id] ?? id}</span>
          <span class="num count">{fmtInt(counts[id] ?? 0)}</span>
        </li>
      {/each}
    </ul>
  {/if}
</figure>

<style>
  .hemi {
    margin: 0;
  }

  svg {
    display: block;
    width: 100%;
    height: auto;
  }

  circle {
    transition: opacity var(--t-fast) var(--ease);
  }

  circle.dim {
    opacity: 0.22;
  }

  circle.ghost {
    fill-opacity: 0.3;
    stroke-width: 0.008;
  }

  .total {
    fill: var(--text);
    font-family: var(--font-mono);
    font-size: 0.3px;
    font-weight: 500;
  }

  .majority {
    fill: var(--text-2);
    font-family: var(--font-ui);
    font-size: 0.075px;
  }

  .legend {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
    gap: var(--sp-1) var(--sp-4);
    margin: var(--sp-3) 0 0;
    padding: 0;
    list-style: none;
    font-size: var(--fs-sm);
  }

  .legend li {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
    padding: 2px 0;
    border-bottom: 1px solid var(--line);
  }

  .swatch {
    flex: none;
    width: 10px;
    height: 10px;
    border-radius: 50%;
  }

  .name {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .count {
    color: var(--text-2);
  }
</style>
