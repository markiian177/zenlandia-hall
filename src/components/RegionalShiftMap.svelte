<script lang="ts">
  import type { RegionLeaderPreview } from '../engine/regional-preview.ts';
  import type { MapShape, Region } from '../engine/types.ts';
  import { formatViewBox, panBy, parseViewBox, zoomAt, zoomLevel } from '../engine/viewbox.ts';
  import type { ViewBox } from '../engine/viewbox.ts';
  import { fmtPercent } from '../lib/format.ts';
  import { app } from '../lib/stores/app.svelte.ts';
  import Icon from '../lib/ui/Icon.svelte';

  interface Props {
    regions: readonly Region[];
    shapes?: readonly MapShape[];
    viewBox: string;
    previews: Readonly<Record<string, RegionLeaderPreview>>;
    selectedId?: string;
    capitalId?: string | null;
  }

  let {
    regions,
    shapes = [],
    viewBox,
    previews,
    selectedId = $bindable(''),
    capitalId = null,
  }: Props = $props();

  const hasMapContours = $derived(regions.some((region) => region.pathD.trim().length > 0));
  const decorShapes = $derived(shapes.filter((shape) => shape.role === 'decor' && shape.pathD.trim().length > 0));
  const base = $derived(parseViewBox(viewBox));

  let view = $state<ViewBox>({ x: 0, y: 0, w: 1, h: 1 });
  let hoveredId = $state<string | null>(null);
  let tooltipPos = $state({ x: 0, y: 0 });
  let expanded = $state(false);

  let inlineSvg = $state<SVGSVGElement>();
  let modalSvg = $state<SVGSVGElement>();
  let dialogEl = $state<HTMLDialogElement>();

  let dragging = false;
  let moved = false;
  let startX = 0;
  let startY = 0;
  let lastX = 0;
  let lastY = 0;

  $effect(() => {
    view = { ...base };
  });

  $effect(() => {
    if (!dialogEl) return;
    if (expanded && !dialogEl.open) dialogEl.showModal();
    if (!expanded && dialogEl.open) dialogEl.close();
  });

  const zoomed = $derived(zoomLevel(view, base));
  const selectedRegion = $derived(regions.find((region) => region.id === selectedId) ?? null);
  const selectedPreview = $derived(selectedId ? (previews[selectedId] ?? null) : null);
  const hoveredRegion = $derived(hoveredId ? (regions.find((region) => region.id === hoveredId) ?? null) : null);
  const hoveredPreview = $derived(hoveredId ? (previews[hoveredId] ?? null) : null);

  function fillOpacityOf(preview: RegionLeaderPreview | undefined): number {
    if (!preview || !preview.leaderId) return 0.35;
    const t = Math.min(1, Math.max(0, preview.margin / 30));
    return 0.42 + t * 0.54;
  }

  function toViewBox(svgEl: SVGSVGElement | undefined, clientX: number, clientY: number): { x: number; y: number } {
    const matrix = svgEl?.getScreenCTM();
    if (!svgEl || !matrix) return { x: view.x + view.w / 2, y: view.y + view.h / 2 };
    const pt = new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse());
    return { x: pt.x, y: pt.y };
  }

  function attachWheel(node: SVGSVGElement) {
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault();
      view = zoomAt(view, event.deltaY < 0 ? 1.25 : 1 / 1.25, toViewBox(node, event.clientX, event.clientY), base);
    };
    node.addEventListener('wheel', onWheel, { passive: false });
    return {
      destroy() {
        node.removeEventListener('wheel', onWheel);
      },
    };
  }

  function onPointerDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    dragging = true;
    moved = false;
    startX = lastX = event.clientX;
    startY = lastY = event.clientY;
  }

  function onPointerMove(event: PointerEvent, svgEl: SVGSVGElement | undefined): void {
    const wrap = svgEl?.parentElement;
    if (wrap) {
      const rect = wrap.getBoundingClientRect();
      tooltipPos = {
        x: Math.min(rect.width - 12, Math.max(12, event.clientX - rect.left + 12)),
        y: Math.min(rect.height - 12, Math.max(12, event.clientY - rect.top - 10)),
      };
    }

    if (!dragging || !svgEl) return;
    if (!moved) {
      if (Math.hypot(event.clientX - startX, event.clientY - startY) < 5) return;
      moved = true;
      svgEl.setPointerCapture(event.pointerId);
    }
    const rect = svgEl.getBoundingClientRect();
    view = panBy(
      view,
      (-(event.clientX - lastX) * view.w) / rect.width,
      (-(event.clientY - lastY) * view.h) / rect.height,
      base,
    );
    lastX = event.clientX;
    lastY = event.clientY;
  }

  function onPointerUp(event: PointerEvent, svgEl: SVGSVGElement | undefined): void {
    dragging = false;
    if (svgEl?.hasPointerCapture(event.pointerId)) svgEl.releasePointerCapture(event.pointerId);
    setTimeout(() => {
      moved = false;
    }, 0);
  }

  function selectRegion(regionId: string): void {
    if (moved) return;
    selectedId = regionId;
  }

  function onRegionKey(event: KeyboardEvent, regionId: string): void {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      selectedId = regionId;
    }
  }

  function zoomBy(factor: number): void {
    view = zoomAt(view, factor, { x: view.x + view.w / 2, y: view.y + view.h / 2 }, base);
  }

  function resetZoom(): void {
    view = { ...base };
  }
</script>

{#snippet mapCanvas(isModal: boolean)}
  <div class="map-frame" class:modal-frame={isModal}>
    <svg
      use:attachWheel
      class="svg-map"
      viewBox={formatViewBox(view)}
      role="group"
      aria-label={app.t('shiftMap.modalTitle')}
      bind:this={inlineSvg}
      onpointerdown={onPointerDown}
      onpointermove={(event) => onPointerMove(event, isModal ? modalSvg : inlineSvg)}
      onpointerup={(event) => onPointerUp(event, isModal ? modalSvg : inlineSvg)}
      onpointercancel={(event) => onPointerUp(event, isModal ? modalSvg : inlineSvg)}
      onpointerleave={() => (hoveredId = null)}
    >
      {#each decorShapes as shape (shape.id)}
        <path d={shape.pathD} class="decor-path" />
      {/each}

      {#each regions as region (region.id)}
        {#if region.pathD.trim()}
          {@const preview = previews[region.id]}
          {@const isSelected = selectedId === region.id}
          {@const isHovered = hoveredId === region.id}
          <path
            d={region.pathD}
            style:fill={preview?.leaderColor ?? '#8a8f94'}
            fill-opacity={fillOpacityOf(preview)}
            class="region-path"
            class:hot={isHovered}
            class:picked={isSelected}
            class:shifted={preview?.hasActiveShift}
            class:flipped={preview?.flipped}
            class:capital={capitalId === region.id}
            role="button"
            tabindex="0"
            aria-label={`${region.name}${preview?.leaderName ? ` — ${preview.leaderName}` : ''}`}
            aria-pressed={isSelected}
            onpointerenter={() => (hoveredId = region.id)}
            onpointerleave={() => {
              if (hoveredId === region.id) hoveredId = null;
            }}
            onfocus={() => (hoveredId = region.id)}
            onblur={() => {
              if (hoveredId === region.id) hoveredId = null;
            }}
            onclick={() => selectRegion(region.id)}
            onkeydown={(event) => onRegionKey(event, region.id)}
          />
        {/if}
      {/each}
    </svg>

    <div class="tools" role="group" aria-label={app.t('shiftMap.modalTitle')}>
      <button type="button" class="btn btn-icon tool-btn" aria-label={app.t('shiftMap.zoomIn')} title={app.t('shiftMap.zoomIn')} onclick={() => zoomBy(1.35)}>
        <Icon name="plus" size={14} />
      </button>
      <button type="button" class="btn btn-icon tool-btn" aria-label={app.t('shiftMap.zoomOut')} title={app.t('shiftMap.zoomOut')} onclick={() => zoomBy(1 / 1.35)}>
        <Icon name="minus" size={14} />
      </button>
      {#if zoomed > 1.01}
        <button type="button" class="btn tool-btn" onclick={resetZoom}>{app.t('shiftMap.resetView')}</button>
      {/if}
      {#if !isModal}
        <button type="button" class="btn tool-btn" title={app.t('shiftMap.expand')} onclick={() => (expanded = true)}>
          <Icon name="expand" size={14} />
          <span>{app.t('shiftMap.expand')}</span>
        </button>
      {/if}
    </div>

    {#if hoveredRegion && hoveredPreview}
      <div class="tooltip" style:left="{tooltipPos.x}px" style:top="{tooltipPos.y}px">
        <div class="tt-name">{hoveredRegion.name}</div>
        {#if hoveredPreview.leaderName}
          <div class="tt-leader">
            <span class="dot" style:background={hoveredPreview.leaderColor}></span>
            <span>{hoveredPreview.leaderName}</span>
            <span class="num faint">{fmtPercent(hoveredPreview.leaderShare)}</span>
          </div>
        {/if}
        {#if hoveredPreview.hasActiveShift}
          <div class="tt-badge">{app.t('shiftMap.activeShift')}</div>
        {/if}
        {#if hoveredPreview.flipped}
          <div class="tt-badge flip">{app.t('shiftMap.flipped')}</div>
        {/if}
      </div>
    {/if}
  </div>
{/snippet}

<div class="shift-map">
  {#if hasMapContours}
    {@render mapCanvas(false)}
    <div class="legend-note faint">{app.t('shiftMap.legendShift')}</div>
  {:else}
    <select class="input" bind:value={selectedId} aria-label={app.t('shiftMap.selectedRegion')}>
      {#each regions as region (region.id)}
        <option value={region.id}>{region.name}</option>
      {/each}
    </select>
  {/if}

  <div class="readout" aria-live="polite">
    {#if selectedRegion}
      <div class="readout-row">
        <span class="faint">{app.t('shiftMap.selectedRegion')}:</span>
        <strong>{selectedRegion.name}</strong>
        {#if selectedPreview?.hasActiveShift}
          <span class="pill">{app.t('shiftMap.activeShift')}</span>
        {/if}
        {#if selectedPreview?.flipped}
          <span class="pill flip">{app.t('shiftMap.flipped')}</span>
        {/if}
      </div>
      {#if selectedPreview?.leaderName}
        <div class="readout-row leader">
          <span class="faint">{app.t('shiftMap.leader')}:</span>
          <span class="dot" style:background={selectedPreview.leaderColor}></span>
          <span>{selectedPreview.leaderName}</span>
          <span class="num faint">({fmtPercent(selectedPreview.leaderShare)})</span>
        </div>
      {/if}
    {:else}
      <span class="faint">{app.t('shiftMap.noneSelected')}</span>
    {/if}
  </div>
</div>

<dialog bind:this={dialogEl} class="map-modal" onclose={() => (expanded = false)} aria-label={app.t('shiftMap.modalTitle')}>
  <div class="modal-head">
    <h3>{app.t('shiftMap.modalTitle')}</h3>
    <button type="button" class="btn btn-icon btn-quiet" aria-label={app.t('shiftMap.close')} onclick={() => (expanded = false)}>
      <Icon name="close" size={16} />
    </button>
  </div>
  <div class="modal-body">
    <div class="map-frame modal-frame">
      <svg
        use:attachWheel
        bind:this={modalSvg}
        class="svg-map"
        viewBox={formatViewBox(view)}
        role="group"
        aria-label={app.t('shiftMap.modalTitle')}
        onpointerdown={onPointerDown}
        onpointermove={(event) => onPointerMove(event, modalSvg)}
        onpointerup={(event) => onPointerUp(event, modalSvg)}
        onpointercancel={(event) => onPointerUp(event, modalSvg)}
        onpointerleave={() => (hoveredId = null)}
      >
        {#each decorShapes as shape (shape.id)}
          <path d={shape.pathD} class="decor-path" />
        {/each}
        {#each regions as region (region.id)}
          {#if region.pathD.trim()}
            {@const preview = previews[region.id]}
            {@const isSelected = selectedId === region.id}
            {@const isHovered = hoveredId === region.id}
            <path
              d={region.pathD}
              style:fill={preview?.leaderColor ?? '#8a8f94'}
              fill-opacity={fillOpacityOf(preview)}
              class="region-path"
              class:hot={isHovered}
              class:picked={isSelected}
              class:shifted={preview?.hasActiveShift}
              class:flipped={preview?.flipped}
              role="button"
              tabindex="0"
              aria-label={`${region.name}${preview?.leaderName ? ` — ${preview.leaderName}` : ''}`}
              aria-pressed={isSelected}
              onpointerenter={() => (hoveredId = region.id)}
              onpointerleave={() => {
                if (hoveredId === region.id) hoveredId = null;
              }}
              onfocus={() => (hoveredId = region.id)}
              onblur={() => {
                if (hoveredId === region.id) hoveredId = null;
              }}
              onclick={() => selectRegion(region.id)}
              onkeydown={(event) => onRegionKey(event, region.id)}
            />
          {/if}
        {/each}
      </svg>

      <div class="tools" role="group" aria-label={app.t('shiftMap.modalTitle')}>
        <button type="button" class="btn btn-icon tool-btn" aria-label={app.t('shiftMap.zoomIn')} onclick={() => zoomBy(1.35)}>
          <Icon name="plus" size={14} />
        </button>
        <button type="button" class="btn btn-icon tool-btn" aria-label={app.t('shiftMap.zoomOut')} onclick={() => zoomBy(1 / 1.35)}>
          <Icon name="minus" size={14} />
        </button>
        <button type="button" class="btn tool-btn" onclick={resetZoom}>{app.t('shiftMap.resetView')}</button>
      </div>

      {#if hoveredRegion && hoveredPreview}
        <div class="tooltip" style:left="{tooltipPos.x}px" style:top="{tooltipPos.y}px">
          <div class="tt-name">{hoveredRegion.name}</div>
          {#if hoveredPreview.leaderName}
            <div class="tt-leader">
              <span class="dot" style:background={hoveredPreview.leaderColor}></span>
              <span>{hoveredPreview.leaderName}</span>
              <span class="num faint">{fmtPercent(hoveredPreview.leaderShare)}</span>
            </div>
          {/if}
          {#if hoveredPreview.hasActiveShift}
            <div class="tt-badge">{app.t('shiftMap.activeShift')}</div>
          {/if}
          {#if hoveredPreview.flipped}
            <div class="tt-badge flip">{app.t('shiftMap.flipped')}</div>
          {/if}
        </div>
      {/if}
    </div>
    <div class="readout modal-readout">
      {#if selectedRegion}
        <div class="readout-row">
          <span class="faint">{app.t('shiftMap.selectedRegion')}:</span>
          <strong>{selectedRegion.name}</strong>
          {#if selectedPreview?.hasActiveShift}
            <span class="pill">{app.t('shiftMap.activeShift')}</span>
          {/if}
          {#if selectedPreview?.flipped}
            <span class="pill flip">{app.t('shiftMap.flipped')}</span>
          {/if}
        </div>
        {#if selectedPreview?.leaderName}
          <div class="readout-row leader">
            <span class="faint">{app.t('shiftMap.leader')}:</span>
            <span class="dot" style:background={selectedPreview.leaderColor}></span>
            <span>{selectedPreview.leaderName}</span>
            <span class="num faint">({fmtPercent(selectedPreview.leaderShare)})</span>
          </div>
        {/if}
      {/if}
    </div>
  </div>
</dialog>

<style>
  .shift-map {
    display: grid;
    gap: var(--sp-2);
  }

  .map-frame {
    position: relative;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    background: var(--bg-sunk);
    overflow: hidden;
  }

  .modal-frame {
    height: min(68vh, 640px);
  }

  .svg-map {
    display: block;
    width: 100%;
    height: 100%;
    max-height: 280px;
    cursor: grab;
    touch-action: none;
  }

  .modal-frame .svg-map {
    max-height: none;
  }

  .svg-map:active {
    cursor: grabbing;
  }

  .decor-path {
    fill: var(--line);
    fill-opacity: 0.35;
    stroke: var(--line-strong);
    stroke-width: 1;
    pointer-events: none;
  }

  .region-path {
    stroke: var(--bg-sunk);
    stroke-width: 2;
    stroke-linejoin: round;
    cursor: pointer;
    transition: fill 160ms ease, fill-opacity 160ms ease, stroke-width 120ms ease;
  }

  .region-path.shifted {
    stroke: var(--text);
    stroke-width: 3.5;
    stroke-dasharray: 10 5;
  }

  .region-path.hot {
    stroke: var(--text);
    stroke-width: 3.5;
    fill-opacity: 0.96;
  }

  .region-path.picked {
    stroke: var(--accent);
    stroke-width: 5.5;
    stroke-dasharray: none;
    fill-opacity: 1;
  }

  .region-path.picked.shifted {
    stroke-dasharray: 12 4;
  }

  .region-path:focus-visible {
    outline: none;
    stroke: var(--accent);
    stroke-width: 5.5;
  }

  .tools {
    position: absolute;
    top: var(--sp-2);
    right: var(--sp-2);
    display: flex;
    gap: 4px;
  }

  .tool-btn {
    min-height: 26px;
    padding: 0 7px;
    background: var(--surface);
    font-size: 11px;
    opacity: 0.94;
  }

  .tool-btn.btn-icon {
    min-width: 26px;
    padding: 0;
  }

  .tooltip {
    position: absolute;
    z-index: 10;
    pointer-events: none;
    max-width: 220px;
    padding: 6px 8px;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    background: var(--raised-2);
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.35);
    font-size: 11px;
    line-height: 1.35;
  }

  .tt-name {
    font-weight: 600;
    color: var(--text);
  }

  .tt-leader {
    display: flex;
    align-items: center;
    gap: 5px;
    margin-top: 2px;
    color: var(--text-2);
  }

  .tt-badge {
    margin-top: 3px;
    color: var(--accent);
    font-weight: 600;
  }

  .tt-badge.flip {
    color: var(--ok);
  }

  .legend-note {
    font-size: 11px;
  }

  .readout {
    display: grid;
    gap: 2px;
    padding: var(--sp-2) var(--sp-3);
    border: 1px solid var(--line);
    border-radius: var(--r-1);
    background: var(--bg-sunk);
    font-size: var(--fs-xs);
  }

  .readout-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sp-2);
  }

  .readout-row.leader {
    color: var(--text-2);
  }

  .dot {
    display: inline-block;
    width: 9px;
    height: 9px;
    border-radius: 50%;
    flex-shrink: 0;
  }

  .pill {
    padding: 0 6px;
    border: 1px solid var(--accent);
    border-radius: var(--r-1);
    background: var(--accent-soft);
    color: var(--accent);
    font-size: 10px;
    font-weight: 600;
  }

  .pill.flip {
    border-color: var(--ok);
    background: transparent;
    color: var(--ok);
  }

  .map-modal {
    width: min(1040px, calc(100vw - 32px));
    padding: 0;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    background: var(--raised);
    color: var(--text);
  }

  .map-modal::backdrop {
    background: var(--scrim);
  }

  .modal-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: var(--sp-3) var(--sp-4);
    border-bottom: 1px solid var(--line-strong);
  }

  .modal-head h3 {
    font-size: var(--fs-md);
  }

  .modal-body {
    padding: var(--sp-3) var(--sp-4) var(--sp-4);
    display: grid;
    gap: var(--sp-2);
  }
</style>
