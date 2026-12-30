<script lang="ts" module>
  import type { SeriesPoint } from './scale.ts';

  export interface LineSeries {
    id: string;
    name: string;
    color: string;
    points: readonly SeriesPoint[];
  }
</script>

<script lang="ts">
  import { fmtPercent } from '../format.ts';
  import { lineSegments, linearScale, niceCeil, ticks } from './scale.ts';

  interface Props {
    series: readonly LineSeries[];
    /** Підписи по осі X: для кожного індексу точок. */
    labels: readonly string[];
    /** Опис графіка для читачів з екранними програмами. */
    title: string;
    unit?: string;
  }

  let { series, labels, title, unit = '%' }: Props = $props();

  const WIDTH = 640;
  const HEIGHT = 260;
  const PAD = { top: 12, right: 16, bottom: 30, left: 44 };

  const yMax = $derived(niceCeil(Math.max(5, ...series.flatMap((entry) => entry.points.map((point) => point.y ?? 0)))));
  const x = $derived(linearScale([0, Math.max(labels.length - 1, 1)], [PAD.left, WIDTH - PAD.right]));
  const y = $derived(linearScale([0, yMax], [HEIGHT - PAD.bottom, PAD.top]));
  const grid = $derived(ticks(yMax, 4));
  let highlight = $state<string | null>(null);
</script>

<figure class="line">
  <svg viewBox="0 0 {WIDTH} {HEIGHT}" role="img" aria-label={title}>
    {#each grid as tick (tick)}
      <line x1={PAD.left} x2={WIDTH - PAD.right} y1={y(tick)} y2={y(tick)} class="grid" />
      <text x={PAD.left - 8} y={y(tick) + 4} text-anchor="end" class="axis">{tick}{unit}</text>
    {/each}
    {#each labels as label, index (index)}
      <text x={x(index)} y={HEIGHT - 8} text-anchor="middle" class="axis">{label}</text>
    {/each}
    {#each series as entry (entry.id)}
      <g class:dim={highlight !== null && highlight !== entry.id}>
        {#each lineSegments(entry.points, x, y) as d, index (index)}
          <path {d} style:stroke={entry.color} class="path" />
        {/each}
        {#each entry.points as point, index (index)}
          {#if point.y !== null}
            <circle cx={x(point.x)} cy={y(point.y)} r="3.5" style:fill={entry.color}>
              <title>{entry.name}, {labels[index] ?? ''}: {fmtPercent(point.y)}</title>
            </circle>
          {/if}
        {/each}
      </g>
    {/each}
  </svg>

  <ul class="legend">
    {#each series as entry (entry.id)}
      <li onpointerenter={() => (highlight = entry.id)} onpointerleave={() => (highlight = null)}>
        <span class="swatch" style:background={entry.color}></span>{entry.name}
      </li>
    {/each}
  </ul>

  <table class="sr-only">
    <caption>{title}</caption>
    <thead>
      <tr>
        <th scope="col">Партія</th>
        {#each labels as label (label)}<th scope="col">{label}</th>{/each}
      </tr>
    </thead>
    <tbody>
      {#each series as entry (entry.id)}
        <tr>
          <th scope="row">{entry.name}</th>
          {#each entry.points as point, index (index)}<td>{point.y === null ? '—' : fmtPercent(point.y)}</td>{/each}
        </tr>
      {/each}
    </tbody>
  </table>
</figure>

<style>
  .line {
    margin: 0;
  }

  svg {
    display: block;
    width: 100%;
    height: auto;
  }

  .grid {
    stroke: var(--line);
    stroke-width: 1;
  }

  .axis {
    fill: var(--text-3);
    font-family: var(--font-mono);
    font-size: 11px;
  }

  .path {
    fill: none;
    stroke-width: 2;
    stroke-linejoin: round;
  }

  g {
    transition: opacity var(--t-fast) var(--ease);
  }

  g.dim {
    opacity: 0.2;
  }

  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-1) var(--sp-4);
    margin: var(--sp-2) 0 0;
    padding: 0;
    list-style: none;
    font-size: var(--fs-sm);
  }

  .swatch {
    display: inline-block;
    width: 10px;
    height: 10px;
    margin-right: var(--sp-2);
    border-radius: 50%;
  }
</style>
