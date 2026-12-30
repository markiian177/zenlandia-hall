<script lang="ts">
  import { tileCartogram } from '../engine/cartogram.ts';
  import type { RegionGeometry } from '../engine/geometry.ts';
  import type { LayerCell } from '../engine/map-data.ts';
  import type { Region } from '../engine/types.ts';
  import { fitTo, formatViewBox, panBy, parseViewBox, zoomAt, zoomLevel } from '../engine/viewbox.ts';
  import type { ViewBox } from '../engine/viewbox.ts';
  import Icon from '../lib/ui/Icon.svelte';

  interface Props {
    regions: readonly Region[];
    geometry: Readonly<Record<string, RegionGeometry>>;
    /** Значення шару по регіонах. */
    cells: readonly LayerCell[];
    /** Кольори лідерів (партій чи кандидатів) для категоріального шару. */
    colors: Readonly<Record<string, string>>;
    viewBox: string;
    projection?: 'map' | 'tiles';
    /** Регіон-столиця: на карті позначається маркером. */
    capitalId?: string | null;
    /** Стан підрахунку регіонів (виборча ніч): регіони, де підрахунок іде, обводяться пунктиром. */
    statuses?: Readonly<Record<string, 'waiting' | 'counting' | 'done'>> | null;
    selectedId?: string | null;
    hoveredId?: string | null;
  }

  let {
    regions,
    geometry,
    cells,
    colors,
    viewBox,
    projection = 'map',
    capitalId = null,
    statuses = null,
    selectedId = $bindable(null),
    hoveredId = $bindable(null),
  }: Props = $props();

  const base = $derived(parseViewBox(viewBox));
  let view = $state<ViewBox>({ x: 0, y: 0, w: 1, h: 1 });
  let svg = $state<SVGSVGElement>();
  let dragging = false;
  let moved = false;

  // Вікно скидається, коли змінюється базовий вигляд світу.
  $effect(() => {
    view = { ...base };
  });

  const cellById = $derived(new Map(cells.map((cell) => [cell.regionId, cell])));

  const TILE = 100;
  const GAP = 8;
  const tiles = $derived(
    tileCartogram(
      regions
        .filter((region) => geometry[region.id])
        .map((region) => ({ id: region.id, x: geometry[region.id]?.centroid.x ?? 0, y: geometry[region.id]?.centroid.y ?? 0, weight: region.population })),
    ),
  );
  const tileView = $derived(`0 0 ${Math.max(tiles.columns, 1) * (TILE + GAP) + GAP} ${Math.max(tiles.rows, 1) * (TILE + GAP) + GAP}`);
  const svgViewBox = $derived(projection === 'tiles' ? tileView : formatViewBox(view));

  interface Paint {
    fill: string;
    opacity: number;
    nodata: boolean;
  }

  function paintOf(cell: LayerCell | undefined): Paint {
    if (!cell || cell.t === null) return { fill: 'var(--nodata)', opacity: 1, nodata: true };
    if (cell.kind === 'categorical') {
      const color = cell.leaderId ? (colors[cell.leaderId] ?? '#777777') : '#777777';
      return { fill: color, opacity: 0.38 + cell.t * 0.58, nodata: false };
    }
    if (cell.kind === 'sequential') return { fill: 'var(--accent)', opacity: 0.14 + cell.t * 0.86, nodata: false };
    return { fill: cell.t >= 0 ? 'var(--div-pos)' : 'var(--div-neg)', opacity: 0.14 + Math.abs(cell.t) * 0.86, nodata: false };
  }

  function short(name: string): string {
    return name.length > 13 ? `${name.slice(0, 12)}…` : name;
  }

  function toggle(id: string): void {
    if (moved) return;
    selectedId = selectedId === id ? null : id;
  }

  function onKey(event: KeyboardEvent, id: string): void {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      selectedId = selectedId === id ? null : id;
    }
  }

  function toViewBox(clientX: number, clientY: number): { x: number; y: number } {
    const matrix = svg?.getScreenCTM();
    if (!svg || !matrix) return { x: view.x + view.w / 2, y: view.y + view.h / 2 };
    const point = new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse());
    return { x: point.x, y: point.y };
  }

  // Колесо миші: потрібен не пасивний обробник, щоб сторінка не прокручувалась під картою.
  $effect(() => {
    const element = svg;
    if (!element || projection !== 'map') return;
    const handler = (event: WheelEvent): void => {
      event.preventDefault();
      view = zoomAt(view, event.deltaY < 0 ? 1.2 : 1 / 1.2, toViewBox(event.clientX, event.clientY), base);
    };
    element.addEventListener('wheel', handler, { passive: false });
    return () => element.removeEventListener('wheel', handler);
  });

  let startX = 0;
  let startY = 0;
  let lastX = 0;
  let lastY = 0;

  function onPointerDown(event: PointerEvent): void {
    if (projection !== 'map' || event.button !== 0) return;
    dragging = true;
    moved = false;
    startX = lastX = event.clientX;
    startY = lastY = event.clientY;
  }

  function onPointerMove(event: PointerEvent): void {
    if (!dragging || !svg) return;
    if (!moved) {
      // Невеликий дрейф при кліку не вважається перетягуванням. Захоплення вказівника вмикається лише для справжнього
      // перетягування, інакше клік не дійшов би до контуру регіону.
      if (Math.hypot(event.clientX - startX, event.clientY - startY) < 5) return;
      moved = true;
      svg.setPointerCapture(event.pointerId);
    }
    const rect = svg.getBoundingClientRect();
    view = panBy(view, (-(event.clientX - lastX) * view.w) / rect.width, (-(event.clientY - lastY) * view.h) / rect.height, base);
    lastX = event.clientX;
    lastY = event.clientY;
  }

  function onPointerUp(event: PointerEvent): void {
    dragging = false;
    if (svg?.hasPointerCapture(event.pointerId)) svg.releasePointerCapture(event.pointerId);
    // Прапорець `moved` скидається після обробки click, що надходить слідом.
    setTimeout(() => {
      moved = false;
    }, 0);
  }

  function zoomButton(factor: number): void {
    view = zoomAt(view, factor, { x: view.x + view.w / 2, y: view.y + view.h / 2 }, base);
  }

  function fitSelected(): void {
    const box = selectedId ? geometry[selectedId]?.bbox : null;
    view = box ? fitTo(box, base) : { ...base };
  }

  const zoomed = $derived(zoomLevel(view, base));
  const capital = $derived(capitalId ? geometry[capitalId] : undefined);
</script>

<div class="wrap">
  <svg
    bind:this={svg}
    class="map"
    class:grab={projection === 'map'}
    viewBox={svgViewBox}
    role="group"
    aria-label={projection === 'tiles' ? 'Картограма регіонів' : 'Карта регіонів'}
    onpointerdown={onPointerDown}
    onpointermove={onPointerMove}
    onpointerup={onPointerUp}
    onpointercancel={onPointerUp}
  >
    <defs>
      <pattern id="nodata-hatch" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="10" height="10" style:fill="var(--nodata)" />
        <line x1="0" y1="0" x2="0" y2="10" style:stroke="var(--line-strong)" stroke-width="3" />
      </pattern>
    </defs>

    {#if projection === 'map'}
      {#each regions as region (region.id)}
        {@const paint = paintOf(cellById.get(region.id))}
        {@const cell = cellById.get(region.id)}
        <path
          d={region.pathD}
          style:fill={paint.nodata ? 'url(#nodata-hatch)' : paint.fill}
          fill-opacity={paint.opacity}
          class:hot={hoveredId === region.id}
          class:picked={selectedId === region.id}
          class:counting={statuses?.[region.id] === 'counting'}
          role="button"
          tabindex="0"
          aria-label={`${region.name}. ${cell?.label ?? ''}`}
          aria-pressed={selectedId === region.id}
          onpointerenter={() => (hoveredId = region.id)}
          onpointerleave={() => (hoveredId = null)}
          onfocus={() => (hoveredId = region.id)}
          onblur={() => (hoveredId = null)}
          onclick={() => toggle(region.id)}
          onkeydown={(event) => onKey(event, region.id)}
        />
      {/each}
      {#if capital}
        <rect x={capital.label.x - 7} y={capital.label.y - 7} width="14" height="14" class="capital" transform={`rotate(45 ${capital.label.x} ${capital.label.y})`}>
          <title>Столиця</title>
        </rect>
      {/if}
    {:else}
      {#each regions as region (region.id)}
        {@const cell = cellById.get(region.id)}
        {@const paint = paintOf(cell)}
        {@const place = tiles.cells[region.id]}
        {#if place}
          {@const left = GAP + place.col * (TILE + GAP)}
          {@const top = GAP + place.row * (TILE + GAP)}
          <g
            class="tile"
            class:hot={hoveredId === region.id}
            class:picked={selectedId === region.id}
            role="button"
            tabindex="0"
            aria-label={`${region.name}. ${cell?.label ?? ''}`}
            aria-pressed={selectedId === region.id}
            onpointerenter={() => (hoveredId = region.id)}
            onpointerleave={() => (hoveredId = null)}
            onfocus={() => (hoveredId = region.id)}
            onblur={() => (hoveredId = null)}
            onclick={() => toggle(region.id)}
            onkeydown={(event) => onKey(event, region.id)}
          >
            <rect x={left} y={top} width={TILE} height={TILE} style:fill={paint.nodata ? 'url(#nodata-hatch)' : paint.fill} fill-opacity={paint.opacity} />
            <text x={left + TILE / 2} y={top + TILE / 2 + 5} text-anchor="middle" class="tile-name">{short(region.name)}</text>
          </g>
        {/if}
      {/each}
    {/if}
  </svg>

  {#if projection === 'map'}
    <div class="controls" role="group" aria-label="Керування картою">
      <button class="btn btn-icon" type="button" aria-label="Наблизити" onclick={() => zoomButton(1.5)}><Icon name="plus" size={18} /></button>
      <button class="btn btn-icon" type="button" aria-label="Віддалити" onclick={() => zoomButton(1 / 1.5)}>
        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14" fill="none" stroke="currentColor" stroke-width="1.5" /></svg>
      </button>
      <button class="btn" type="button" onclick={fitSelected} disabled={!selectedId && zoomed === 1}>{selectedId ? 'До регіону' : 'Скинути'}</button>
    </div>
  {/if}
</div>

<style>
  .wrap {
    position: relative;
  }

  .map {
    display: block;
    width: 100%;
    height: auto;
    background: var(--bg-sunk);
    border: 1px solid var(--line);
    touch-action: none;
  }

  .map.grab {
    cursor: grab;
  }

  .map.grab:active {
    cursor: grabbing;
  }

  path {
    stroke: var(--bg-sunk);
    stroke-width: 2;
    stroke-linejoin: round;
    cursor: pointer;
    transition: fill-opacity var(--t-fast) var(--ease);
  }

  path.hot,
  .tile.hot rect {
    stroke: var(--text);
    stroke-width: 3;
    fill-opacity: 1;
  }

  path.picked,
  .tile.picked rect {
    stroke: var(--accent);
    stroke-width: 5;
    fill-opacity: 1;
  }

  path.counting {
    stroke: var(--accent);
    stroke-width: 4;
    stroke-dasharray: 10 6;
  }

  path:focus-visible,
  .tile:focus-visible rect {
    outline: none;
    stroke: var(--accent);
    stroke-width: 5;
  }

  .tile {
    cursor: pointer;
  }

  .tile rect {
    stroke: var(--bg-sunk);
    stroke-width: 2;
  }

  .tile-name {
    fill: var(--text);
    font-family: var(--font-ui);
    font-size: 14px;
    font-weight: 600;
    paint-order: stroke;
    stroke: var(--bg-sunk);
    stroke-width: 3px;
    pointer-events: none;
  }

  .capital {
    fill: var(--accent);
    stroke: var(--bg);
    stroke-width: 2;
    pointer-events: none;
  }

  .controls {
    position: absolute;
    top: var(--sp-3);
    right: var(--sp-3);
    display: flex;
    gap: var(--sp-1);
  }

  .controls .btn {
    background: var(--surface);
  }
</style>
