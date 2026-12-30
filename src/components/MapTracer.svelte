<script lang="ts" module>
  export interface TracerItem {
    id: string;
    kind: 'region' | 'shape';
    label: string;
    pathD: string;
    role?: 'unassigned' | 'decor';
    color?: string;
  }

  export type TracerTool = 'pen' | 'brush' | 'edit' | 'hand';
</script>

<script lang="ts">
  import type { Point } from '../engine/geometry.ts';
  import {
    findSnapTarget,
    fitViewBoxToImage,
    isClosedNear,
    isValidPolygonPath,
    midpoint,
    parsePathToPolygons,
    serializePolygons,
    simplifyPoints,
  } from '../engine/tracer.ts';
  import type { SnapGeometry, SnapHit } from '../engine/tracer.ts';
  import { clampView, formatViewBox, panBy, parseViewBox, zoomAt, zoomLevel } from '../engine/viewbox.ts';
  import type { ViewBox } from '../engine/viewbox.ts';
  import { pickImageFile } from '../lib/files.ts';
  import type { PickedImage } from '../lib/files.ts';
  import { app } from '../lib/stores/app.svelte.ts';
  import { toast } from '../lib/stores/toast.svelte.ts';
  import Icon from '../lib/ui/Icon.svelte';

  interface Props {
    items: readonly TracerItem[];
    viewBox: string;
    underlayUrl?: string | null;
    showDecor?: boolean;
    selectedKey?: { kind: 'region' | 'shape'; id: string } | null;
    onSelect?: (selection: { kind: 'region' | 'shape'; id: string } | null) => void;
    onCompletePath?: (pathD: string) => void;
    onUpdatePath?: (target: { kind: 'region' | 'shape'; id: string }, pathD: string) => boolean | void | Promise<boolean | void>;
    onUploadUnderlay?: (picked: PickedImage, naturalSize: { width: number; height: number } | null) => void;
    onRemoveUnderlay?: () => void;
    onFitViewBox?: (nextViewBox: string) => void;
    height?: string;
  }

  let {
    items,
    viewBox,
    underlayUrl = null,
    showDecor = true,
    selectedKey = null,
    onSelect,
    onCompletePath,
    onUpdatePath,
    onUploadUnderlay,
    onRemoveUnderlay,
    onFitViewBox,
    height = 'clamp(360px, 58vh, 620px)',
  }: Props = $props();

  const MAX_TRACER_ZOOM = 30;
  const base = $derived(parseViewBox(viewBox));

  let view = $state<ViewBox>({ x: 0, y: 0, w: 1000, h: 600 });
  let svgEl = $state<SVGSVGElement>();
  let tool = $state<TracerTool>('pen');

  // Підкладка
  let underlayVisible = $state(true);
  let underlayOpacity = $state(0.55);
  let pixelated = $state(true);
  let imgNatural = $state<{ width: number; height: number } | null>(null);

  // Магніт і гладкість
  let snapEnabled = $state(true);
  let brushTolerancePx = $state(3);
  let spaceDown = $state(false);
  let shiftDown = $state(false);

  // Стан навігації
  let isPanning = $state(false);
  let panLastClient = { x: 0, y: 0 };

  // Стан курсора й прилипання
  let cursor = $state<Point | null>(null);
  let snapHit = $state<SnapHit | null>(null);

  // Стан малювання Пером
  let penPoints = $state<Point[]>([]);

  // Стан Вільного пензля
  let isBrushing = $state(false);
  let brushPoints = $state<Point[]>([]);

  // Стан правки вершин
  let editPolygons = $state<Point[][]>([]);
  let editDirty = $state(false);
  let dragVertex = $state<{ polyIdx: number; ptIdx: number } | null>(null);
  // Нереактивні мітки, щоб завершення drag чи асинхронне збереження не скидали вершини назад!
  let isDraggingVertex = false;
  let movedDuringDrag = false;
  let suppressNextClick = false;
  let lastLoadedKey = '';
  let lastLoadedPathD = '';
  let savingVertices = false;

  // Скидаємо камеру при зміні базового viewBox
  $effect(() => {
    view = { ...base };
  });

  // Скидаємо натуральний розмір при зміні URL підкладки
  $effect(() => {
    if (!underlayUrl) imgNatural = null;
  });

  // Синхронізуємо вершини лише при зміні ID вибраного об’єкта або реальній зовнішній зміні pathD (напр. Undo/Redo).
  // УМИСНО не читаємо тут `dragVertex` і `editDirty`, щоб завершення перетягування не відкочувало точки!
  $effect(() => {
    if (!selectedKey) {
      lastLoadedKey = '';
      lastLoadedPathD = '';
      if (!isDraggingVertex) {
        editPolygons = [];
        editDirty = false;
      }
      return;
    }
    const key = `${selectedKey.kind}:${selectedKey.id}`;
    const found = items.find((it) => it.kind === selectedKey.kind && it.id === selectedKey.id);
    if (!found) {
      lastLoadedKey = '';
      lastLoadedPathD = '';
      if (!isDraggingVertex) {
        editPolygons = [];
        editDirty = false;
      }
      return;
    }
    const idChanged = key !== lastLoadedKey;
    const pathChangedExternally = found.pathD !== lastLoadedPathD;
    if (!isDraggingVertex && !savingVertices && (idChanged || pathChangedExternally)) {
      lastLoadedKey = key;
      lastLoadedPathD = found.pathD;
      editPolygons = parsePathToPolygons(found.pathD);
      editDirty = false;
    }
  });

  // Пробуємо дізнатись натуральні розміри зображення підкладки
  $effect(() => {
    if (!underlayUrl) return;
    const probe = new Image();
    probe.onload = () => {
      if (probe.naturalWidth > 0 && probe.naturalHeight > 0) {
        imgNatural = { width: probe.naturalWidth, height: probe.naturalHeight };
      }
    };
    probe.src = underlayUrl;
  });

  // Розрахунок одиниці viewBox на 1 екранний піксель
  function unitPerPx(): number {
    if (!svgEl) return view.w / 800;
    const rect = svgEl.getBoundingClientRect();
    return view.w / Math.max(1, rect.width);
  }

  const zoom = $derived(zoomLevel(view, base));
  const strokeUnit = $derived(view.w / 850);
  const handleRadius = $derived(Math.max(strokeUnit * 4.2, 0.25));
  const snapRadius = $derived(strokeUnit * 12);

  // Кешуємо розпарсені полігони всіх існуючих контурів для прилипання
  const snapTargets = $derived.by<SnapGeometry[]>(() => {
    const out: SnapGeometry[] = [];
    for (const item of items) {
      if (!item.pathD.trim()) continue;
      try {
        const polygons = parsePathToPolygons(item.pathD);
        if (polygons.length > 0) {
          out.push({ id: `${item.kind}:${item.id}`, polygons });
        }
      } catch {
        // Пропускаємо битий шлях, щоб не ламати магніт.
      }
    }
    return out;
  });

  function rawSvgPoint(clientX: number, clientY: number): Point {
    if (!svgEl) return { x: view.x + view.w / 2, y: view.y + view.h / 2 };
    const rect = svgEl.getBoundingClientRect();
    const nx = (clientX - rect.left) / Math.max(1, rect.width);
    const ny = (clientY - rect.top) / Math.max(1, rect.height);
    return { x: view.x + nx * view.w, y: view.y + ny * view.h };
  }

  function resolveSnapped(raw: Point, excludeId?: string): Point {
    if (!snapEnabled || shiftDown || tool === 'hand') {
      snapHit = null;
      return raw;
    }
    const radius = unitPerPx() * 12;
    const hit = findSnapTarget(raw, snapTargets, Math.max(radius, snapRadius * 0.5), { excludeId });
    snapHit = hit;
    return hit ? hit.point : raw;
  }

  const nearFirst = $derived(
    tool === 'pen' && penPoints.length >= 3 && cursor !== null && isClosedNear(cursor, penPoints[0] as Point, unitPerPx() * 14),
  );

  const penPreviewPath = $derived.by(() => {
    if (penPoints.length === 0) return '';
    return penPoints.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
  });

  const brushPreviewPath = $derived.by(() => {
    if (brushPoints.length < 2) return '';
    return brushPoints.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
  });

  const editingItemKey = $derived(selectedKey ? `${selectedKey.kind}:${selectedKey.id}` : null);

  function finishPen(): void {
    if (penPoints.length < 3) {
      penPoints = [];
      return;
    }
    const pathD = serializePolygons([penPoints], 1);
    if (!isValidPolygonPath(pathD)) {
      toast.error('Контур має замало точок або некоректну форму');
      return;
    }
    penPoints = [];
    snapHit = null;
    onCompletePath?.(pathD);
  }

  function cancelPen(): void {
    penPoints = [];
    snapHit = null;
  }

  function undoPenVertex(): void {
    if (penPoints.length > 0) penPoints = penPoints.slice(0, -1);
  }

  function onWheel(event: WheelEvent): void {
    event.preventDefault();
    const factor = event.deltaY < 0 ? 1.25 : 0.8;
    const focus = rawSvgPoint(event.clientX, event.clientY);
    view = zoomAt(view, factor, focus, base, MAX_TRACER_ZOOM);
  }

  function onPointerDown(event: PointerEvent): void {
    if (!svgEl) return;
    // Середня кнопка або Space або інструмент «Рука» — панорамування
    if (event.button === 1 || spaceDown || tool === 'hand') {
      event.preventDefault();
      isPanning = true;
      panLastClient = { x: event.clientX, y: event.clientY };
      svgEl.setPointerCapture(event.pointerId);
      return;
    }
    if (event.button !== 0) return;

    const raw = rawSvgPoint(event.clientX, event.clientY);

    if (tool === 'pen') {
      if (penPoints.length >= 3 && isClosedNear(raw, penPoints[0] as Point, unitPerPx() * 14)) {
        finishPen();
        return;
      }
      const pt = resolveSnapped(raw);
      penPoints = [...penPoints, pt];
      return;
    }

    if (tool === 'brush') {
      isBrushing = true;
      brushPoints = [resolveSnapped(raw)];
      svgEl.setPointerCapture(event.pointerId);
      return;
    }
  }

  function onPointerMove(event: PointerEvent): void {
    shiftDown = event.shiftKey;
    if (!svgEl) return;

    if (isPanning) {
      const dxPx = event.clientX - panLastClient.x;
      const dyPx = event.clientY - panLastClient.y;
      const rect = svgEl.getBoundingClientRect();
      const dx = (-dxPx / Math.max(1, rect.width)) * view.w;
      const dy = (-dyPx / Math.max(1, rect.height)) * view.h;
      view = panBy(view, dx, dy, base);
      panLastClient = { x: event.clientX, y: event.clientY };
      return;
    }

    const raw = rawSvgPoint(event.clientX, event.clientY);

    if (dragVertex && selectedKey) {
      const pt = resolveSnapped(raw, editingItemKey ?? undefined);
      const { polyIdx, ptIdx } = dragVertex;
      editPolygons = editPolygons.map((poly, pi) =>
        pi === polyIdx ? poly.map((old, vi) => (vi === ptIdx ? pt : old)) : poly,
      );
      editDirty = true;
      movedDuringDrag = true;
      cursor = pt;
      return;
    }

    if (isBrushing) {
      const last = brushPoints[brushPoints.length - 1];
      const minStep = unitPerPx() * 2;
      if (!last || Math.hypot(raw.x - last.x, raw.y - last.y) >= minStep) {
        brushPoints = [...brushPoints, raw];
      }
      cursor = raw;
      return;
    }

    if (tool === 'pen') {
      cursor = resolveSnapped(raw);
    } else {
      cursor = raw;
      snapHit = null;
    }
  }

  async function commitEditedVertices(): Promise<void> {
    if (!selectedKey || !editDirty) return;
    const pathD = serializePolygons(editPolygons, 1);
    if (!isValidPolygonPath(pathD)) {
      toast.error('Отриманий контур некоректний');
      return;
    }
    const prevPathD = lastLoadedPathD;
    savingVertices = true;
    try {
      // Оптимістично фіксуємо lastLoadedPathD, щоб оновлення items не викликало зайвий перепарс.
      lastLoadedPathD = pathD;
      const result = await onUpdatePath?.(selectedKey, pathD);
      if (result === false) {
        lastLoadedPathD = prevPathD;
        return;
      }
      editDirty = false;
    } catch (error) {
      lastLoadedPathD = prevPathD;
      toast.error(error instanceof Error ? error.message : 'Не вдалося зберегти контур');
    } finally {
      savingVertices = false;
    }
  }

  function onPointerUp(event: PointerEvent): void {
    if (isPanning) {
      isPanning = false;
      if (svgEl?.hasPointerCapture(event.pointerId)) svgEl.releasePointerCapture(event.pointerId);
      return;
    }

    if (dragVertex || isDraggingVertex) {
      const didMove = movedDuringDrag;
      dragVertex = null;
      isDraggingVertex = false;
      movedDuringDrag = false;
      snapHit = null;
      if (svgEl?.hasPointerCapture(event.pointerId)) svgEl.releasePointerCapture(event.pointerId);
      if (didMove) {
        suppressNextClick = true;
        setTimeout(() => {
          suppressNextClick = false;
        }, 0);
        void commitEditedVertices();
      }
      return;
    }

    if (isBrushing) {
      isBrushing = false;
      if (svgEl?.hasPointerCapture(event.pointerId)) svgEl.releasePointerCapture(event.pointerId);
      const raw = brushPoints;
      brushPoints = [];
      if (raw.length < 3) return;
      const tolerance = Math.max(0.2, brushTolerancePx * unitPerPx());
      const simplified = simplifyPoints(raw, tolerance, true);
      if (simplified.length < 3) return;
      const pathD = serializePolygons([simplified], 1);
      if (!isValidPolygonPath(pathD)) {
        toast.error('Не вдалося замкнути вільний контур');
        return;
      }
      onCompletePath?.(pathD);
    }
  }

  function onDblClick(event: MouseEvent): void {
    if (tool === 'pen' && penPoints.length >= 3) {
      event.preventDefault();
      // Подвійний клік додає останню точку перед закриттям; прибираємо дубль, якщо є.
      finishPen();
    }
  }

  function onWindowKeydown(event: KeyboardEvent): void {
    const target = event.target;
    const inInput = target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
    if (event.key === 'Shift') shiftDown = true;
    if (inInput) return;

    if (event.code === 'Space' && !spaceDown) {
      spaceDown = true;
      return;
    }
    if (tool === 'pen' && penPoints.length > 0) {
      if (event.key === 'Backspace') {
        event.preventDefault();
        undoPenVertex();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        cancelPen();
      } else if (event.key === 'Enter' && penPoints.length >= 3) {
        event.preventDefault();
        finishPen();
      }
    }
  }

  function onPointerLeave(): void {
    if (!isBrushing && !dragVertex && !isPanning) {
      cursor = null;
      snapHit = null;
    }
  }

  function onLostPointerCapture(): void {
    isPanning = false;
    const didMove = movedDuringDrag;
    dragVertex = null;
    isDraggingVertex = false;
    movedDuringDrag = false;
    if (isBrushing) {
      isBrushing = false;
      brushPoints = [];
    }
    snapHit = null;
    if (didMove) void commitEditedVertices();
  }

  function onWindowBlur(): void {
    spaceDown = false;
    shiftDown = false;
    isPanning = false;
    dragVertex = null;
    isDraggingVertex = false;
    movedDuringDrag = false;
    if (isBrushing) {
      isBrushing = false;
      brushPoints = [];
    }
    snapHit = null;
  }

  function startVertexDrag(event: PointerEvent, polyIdx: number, ptIdx: number): void {
    if (tool !== 'edit' || event.button !== 0 || spaceDown) return;
    if (event.altKey) {
      event.stopPropagation();
      deleteVertex(polyIdx, ptIdx);
      return;
    }
    event.stopPropagation();
    isDraggingVertex = true;
    movedDuringDrag = false;
    dragVertex = { polyIdx, ptIdx };
    svgEl?.setPointerCapture(event.pointerId);
  }

  function insertVertexAtMidpoint(event: PointerEvent, polyIdx: number, afterIdx: number, pt: Point): void {
    if (tool !== 'edit' || event.button !== 0 || spaceDown) return;
    event.stopPropagation();
    editPolygons = editPolygons.map((poly, pi) => {
      if (pi !== polyIdx) return poly;
      return [...poly.slice(0, afterIdx + 1), { x: pt.x, y: pt.y }, ...poly.slice(afterIdx + 1)];
    });
    editDirty = true;
    isDraggingVertex = true;
    movedDuringDrag = true;
    dragVertex = { polyIdx, ptIdx: afterIdx + 1 };
    svgEl?.setPointerCapture(event.pointerId);
  }

  function deleteVertex(polyIdx: number, ptIdx: number): void {
    const poly = editPolygons[polyIdx];
    if (!poly || poly.length <= 3) {
      toast.info('У полігоні має залишатися щонайменше 3 вершини');
      return;
    }
    editPolygons = editPolygons.map((p, pi) => (pi === polyIdx ? p.filter((_, vi) => vi !== ptIdx) : p));
    editDirty = true;
    void commitEditedVertices();
  }

  function saveEditedVertices(): void {
    void commitEditedVertices();
  }

  function revertEditedVertices(): void {
    if (!selectedKey) return;
    const found = items.find((it) => it.kind === selectedKey.kind && it.id === selectedKey.id);
    lastLoadedPathD = found?.pathD ?? '';
    editPolygons = found ? parsePathToPolygons(found.pathD) : [];
    editDirty = false;
  }

  function resetView(): void {
    view = clampView({ ...base }, base, MAX_TRACER_ZOOM);
  }

  function zoomCenter(factor: number): void {
    view = zoomAt(view, factor, { x: view.x + view.w / 2, y: view.y + view.h / 2 }, base, MAX_TRACER_ZOOM);
  }

  async function chooseUnderlay(): Promise<void> {
    try {
      const picked = await pickImageFile();
      if (!picked) return;
      const blobUrl = URL.createObjectURL(new Blob([picked.bytes as BlobPart], { type: picked.mime }));
      const size = await new Promise<{ width: number; height: number } | null>((resolve) => {
        const img = new Image();
        img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
        img.onerror = () => resolve(null);
        img.src = blobUrl;
      });
      URL.revokeObjectURL(blobUrl);
      if (size) imgNatural = size;
      underlayVisible = true;
      onUploadUnderlay?.(picked, size);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не вдалося завантажити підкладку');
    }
  }

  function fitToUnderlay(): void {
    if (!imgNatural) return;
    const next = fitViewBoxToImage(imgNatural.width, imgNatural.height);
    onFitViewBox?.(formatViewBox(next));
  }

  const activeHint = $derived(
    tool === 'pen'
      ? app.t('tracer.penHint')
      : tool === 'brush'
        ? app.t('tracer.brushHint')
        : tool === 'edit'
          ? app.t('tracer.editHint')
          : app.t('tracer.handHint'),
  );
  function onWindowKeyup(event: KeyboardEvent): void {
    if (event.key === 'Shift') shiftDown = false;
    const target = event.target;
    const inInput = target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
    if (inInput) return;
    if (event.code === 'Space') spaceDown = false;
  }
</script>

<svelte:window onkeydown={onWindowKeydown} onkeyup={onWindowKeyup} onblur={onWindowBlur} />

<div class="tracer">
  <div class="bar top-bar">
    <div class="group" role="group" aria-label="Інструменти">
      <button class="btn btn-sm" class:btn-primary={tool === 'pen'} type="button" onclick={() => { tool = 'pen'; }}>
        <Icon name="pen" size={14} /> {app.t('tracer.toolPen')}
      </button>
      <button class="btn btn-sm" class:btn-primary={tool === 'brush'} type="button" onclick={() => { tool = 'brush'; cancelPen(); }}>
        <Icon name="brush" size={14} /> {app.t('tracer.toolBrush')}
      </button>
      <button class="btn btn-sm" class:btn-primary={tool === 'edit'} type="button" onclick={() => { tool = 'edit'; cancelPen(); }}>
        <Icon name="cursor" size={14} /> {app.t('tracer.toolEdit')}
      </button>
      <button class="btn btn-sm" class:btn-primary={tool === 'hand'} type="button" onclick={() => { tool = 'hand'; cancelPen(); }}>
        <Icon name="hand" size={14} /> {app.t('tracer.toolHand')}
      </button>
    </div>

    <div class="group">
      <button
        class="btn btn-sm"
        class:snap-on={snapEnabled}
        type="button"
        aria-pressed={snapEnabled}
        onclick={() => (snapEnabled = !snapEnabled)}
      >
        <Icon name="magnet" size={14} /> {app.t('tracer.snap')}
      </button>

      {#if tool === 'brush'}
        <label class="inline-ctrl">
          <span>{app.t('tracer.smoothness')}</span>
          <input type="range" min="0.5" max="12" step="0.5" bind:value={brushTolerancePx} />
          <span class="num val">{brushTolerancePx}</span>
        </label>
      {/if}

      <button class="btn btn-sm" type="button" onclick={() => zoomCenter(1.25)} aria-label="Zoom in">+</button>
      <button class="btn btn-sm" type="button" onclick={() => zoomCenter(0.8)} aria-label="Zoom out">−</button>
      <button class="btn btn-sm num" type="button" onclick={resetView} title={app.t('tracer.resetView')}>
        {Math.round(zoom * 100)}%
      </button>
    </div>
  </div>

  <div class="bar underlay-bar">
    {#if onUploadUnderlay}
      <button class="btn btn-sm" type="button" onclick={() => void chooseUnderlay()}>
        <Icon name="upload" size={14} /> {app.t('tracer.uploadUnderlay')}
      </button>
    {/if}

    {#if underlayUrl}
      <button
        class="btn btn-sm"
        type="button"
        onclick={() => (underlayVisible = !underlayVisible)}
        title={underlayVisible ? app.t('tracer.hideUnderlay') : app.t('tracer.showUnderlay')}
      >
        <Icon name={underlayVisible ? 'eye' : 'eyeOff'} size={14} />
        {underlayVisible ? app.t('tracer.hideUnderlay') : app.t('tracer.showUnderlay')}
      </button>
      <label class="inline-ctrl">
        <span>{app.t('tracer.opacity')}</span>
        <input type="range" min="0" max="1" step="0.05" bind:value={underlayOpacity} />
        <span class="num val">{Math.round(underlayOpacity * 100)}%</span>
      </label>
      <label class="check-inline">
        <input type="checkbox" bind:checked={pixelated} />
        <span>{app.t('tracer.pixelated')}</span>
      </label>
      {#if onFitViewBox && imgNatural}
        <button class="btn btn-sm" type="button" onclick={fitToUnderlay}>
          {app.t('tracer.fitUnderlay')} ({imgNatural.width}×{imgNatural.height})
        </button>
      {/if}
      {#if onRemoveUnderlay}
        <button class="btn btn-sm btn-quiet btn-danger" type="button" onclick={onRemoveUnderlay}>
          {app.t('tracer.removeUnderlay')}
        </button>
      {/if}
    {/if}
  </div>

  <div class="svg-wrap" style:height>
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <svg
      bind:this={svgEl}
      class="canvas"
      class:pan-cursor={tool === 'hand' || spaceDown}
      class:draw-cursor={tool === 'pen' || tool === 'brush'}
      viewBox={formatViewBox(view)}
      role="application"
      aria-label="SVG Map Tracer"
      onwheel={onWheel}
      onpointerdown={onPointerDown}
      onpointermove={onPointerMove}
      onpointerup={onPointerUp}
      onpointercancel={onPointerUp}
      onpointerleave={onPointerLeave}
      onlostpointercapture={onLostPointerCapture}
      ondblclick={onDblClick}
    >
      {#if underlayUrl && underlayVisible}
        <image
          href={underlayUrl}
          x="0"
          y="0"
          width={imgNatural?.width ?? base.w}
          height={imgNatural?.height ?? base.h}
          opacity={underlayOpacity}
          preserveAspectRatio="none"
          style:image-rendering={pixelated ? 'pixelated' : 'auto'}
          pointer-events="none"
        />
      {/if}

      {#each items as item (item.kind + ':' + item.id)}
        {#if item.pathD.trim() && (item.kind === 'region' || item.role !== 'decor' || showDecor)}
          {@const isSelected = selectedKey?.kind === item.kind && selectedKey?.id === item.id}
          {@const renderedD = isSelected && tool === 'edit' && editDirty ? serializePolygons(editPolygons, 1) : item.pathD}
          <path
            class="item-path"
            class:region={item.kind === 'region'}
            class:shape={item.kind === 'shape'}
            class:decor={item.role === 'decor'}
            class:selected={isSelected}
            d={renderedD}
            style:fill={isSelected ? undefined : item.color ? item.color : undefined}
            style:stroke-width="{(isSelected ? 2.5 : 1.4) * strokeUnit}"
            pointer-events={tool === 'edit' || tool === 'hand' ? 'visiblePainted' : 'none'}
            role="button"
            tabindex="-1"
            aria-label={item.label}
            onclick={(e) => {
              if (suppressNextClick) return;
              if (tool !== 'edit' && tool !== 'hand') return;
              if (spaceDown || isPanning) return;
              e.stopPropagation();
              onSelect?.({ kind: item.kind, id: item.id });
            }}
            onkeydown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onSelect?.({ kind: item.kind, id: item.id });
              }
            }}
          >
            <title>{item.label}</title>
          </path>
        {/if}
      {/each}

      <!-- Редагування вершин обраної фігури -->
      {#if tool === 'edit' && selectedKey && editPolygons.length > 0}
        {#each editPolygons as poly, pi (pi)}
          {#each poly as pt, vi (vi)}
            {#if poly.length <= 200}
              {@const nextPt = poly[(vi + 1) % poly.length] as Point}
              {@const mid = midpoint(pt, nextPt)}
              <circle
                class="mid-handle"
                cx={mid.x}
                cy={mid.y}
                r={handleRadius * 0.72}
                stroke-width={strokeUnit * 1.2}
                role="button"
                tabindex="-1"
                aria-label="Insert vertex"
                onpointerdown={(e) => insertVertexAtMidpoint(e, pi, vi, mid)}
              />
            {/if}
            <circle
              class="v-handle"
              cx={pt.x}
              cy={pt.y}
              r={handleRadius}
              stroke-width={strokeUnit * 1.5}
              role="button"
              tabindex="-1"
              aria-label={`Vertex ${vi + 1}`}
              onpointerdown={(e) => startVertexDrag(e, pi, vi)}
              ondblclick={(e) => {
                e.stopPropagation();
                deleteVertex(pi, vi);
              }}
            />
          {/each}
        {/each}
      {/if}

      <!-- Живий попередній перегляд «Пера» -->
      {#if tool === 'pen' && penPoints.length > 0}
        <path
          d={penPreviewPath}
          class="pen-line"
          stroke-width={strokeUnit * 2}
          pointer-events="none"
        />
        {#if cursor}
          {@const last = penPoints[penPoints.length - 1] as Point}
          <line
            x1={last.x}
            y1={last.y}
            x2={nearFirst ? (penPoints[0] as Point).x : cursor.x}
            y2={nearFirst ? (penPoints[0] as Point).y : cursor.y}
            class="pen-guide"
            stroke-width={strokeUnit * 1.5}
            stroke-dasharray="{strokeUnit * 5} {strokeUnit * 4}"
            pointer-events="none"
          />
        {/if}
        {#each penPoints as pt, idx (idx)}
          <circle
            cx={pt.x}
            cy={pt.y}
            r={idx === 0 && nearFirst ? handleRadius * 1.7 : handleRadius * 0.9}
            class={idx === 0 ? 'pen-start' : 'pen-dot'}
            stroke-width={strokeUnit * 1.5}
            pointer-events="none"
          />
        {/each}
      {/if}

      <!-- Живий попередній перегляд «Вільного пензля» -->
      {#if isBrushing && brushPreviewPath}
        <path
          d={brushPreviewPath}
          class="brush-line"
          stroke-width={strokeUnit * 2.2}
          pointer-events="none"
        />
      {/if}

      <!-- Індикатор прилипання (Snap ring) -->
      {#if snapHit && !isPanning}
        <circle
          cx={snapHit.point.x}
          cy={snapHit.point.y}
          r={handleRadius * 1.85}
          class="snap-ring"
          class:edge={snapHit.kind === 'edge'}
          stroke-width={strokeUnit * 2}
          pointer-events="none"
        />
      {/if}
    </svg>
  </div>

  <div class="bar foot-bar">
    <p class="faint tiny">{activeHint}</p>

    <div class="group">
      {#if tool === 'pen' && penPoints.length > 0}
        <span class="num tiny">{app.t('tracer.vertexCount')}: {penPoints.length}</span>
        <button class="btn btn-sm" type="button" onclick={undoPenVertex}>{app.t('tracer.undoVertex')}</button>
        <button class="btn btn-sm btn-primary" type="button" disabled={penPoints.length < 3} onclick={finishPen}>
          {app.t('tracer.finishPath')}
        </button>
        <button class="btn btn-sm btn-quiet" type="button" onclick={cancelPen}>{app.t('tracer.cancelPath')}</button>
      {:else if tool === 'edit' && editDirty && selectedKey}
        <button class="btn btn-sm btn-primary" type="button" onclick={saveEditedVertices}>
          <Icon name="check" size={14} /> {app.t('tracer.saveVertices')}
        </button>
        <button class="btn btn-sm btn-quiet" type="button" onclick={revertEditedVertices}>
          {app.t('tracer.revertVertices')}
        </button>
      {/if}
    </div>
  </div>
</div>

<style>
  .tracer {
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
  }

  .bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--sp-2);
  }

  .group {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sp-1);
  }

  .underlay-bar {
    justify-content: flex-start;
    padding: var(--sp-2) var(--sp-3);
    border: 1px solid var(--line);
    border-radius: var(--r-1);
    background: var(--surface);
  }

  .btn-sm {
    min-height: 28px;
    padding: 0 var(--sp-2);
    font-size: var(--fs-xs);
  }

  .snap-on {
    border-color: var(--accent);
    background: var(--accent-soft);
    color: var(--text);
  }

  .inline-ctrl {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-2);
    font-size: var(--fs-xs);
    color: var(--text-2);
  }

  .inline-ctrl input[type='range'] {
    width: 84px;
    accent-color: var(--accent);
  }

  .val {
    min-width: 30px;
    text-align: right;
  }

  .check-inline {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-1);
    font-size: var(--fs-xs);
    color: var(--text-2);
    cursor: pointer;
  }

  .svg-wrap {
    position: relative;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    background: #0a0d0f;
    overflow: hidden;
  }

  .canvas {
    display: block;
    width: 100%;
    height: 100%;
    touch-action: none;
    user-select: none;
  }

  .canvas.draw-cursor {
    cursor: crosshair;
  }

  .canvas.pan-cursor {
    cursor: grab;
  }

  .canvas.pan-cursor:active {
    cursor: grabbing;
  }

  .item-path.region {
    fill: rgba(120, 150, 180, 0.24);
    stroke: #b5c4d2;
    cursor: pointer;
  }

  .item-path.region:hover {
    fill: rgba(242, 169, 59, 0.22);
  }

  .item-path.shape {
    fill: rgba(242, 169, 59, 0.2);
    stroke: var(--accent);
    stroke-dasharray: 6 4;
    cursor: pointer;
  }

  .item-path.shape.decor {
    fill: rgba(123, 133, 139, 0.14);
    stroke: var(--text-3);
    stroke-dasharray: 3 3;
  }

  .item-path.selected {
    fill: rgba(242, 169, 59, 0.3);
    stroke: var(--accent);
    stroke-dasharray: none;
  }

  .v-handle {
    fill: #ffffff;
    stroke: var(--accent);
    cursor: move;
  }

  .mid-handle {
    fill: var(--accent);
    fill-opacity: 0.7;
    stroke: #0e1114;
    cursor: copy;
  }

  .pen-line,
  .brush-line {
    fill: rgba(242, 169, 59, 0.18);
    stroke: var(--accent);
    stroke-linejoin: round;
    stroke-linecap: round;
  }

  .pen-guide {
    stroke: var(--accent);
  }

  .pen-dot {
    fill: var(--accent);
    stroke: #0e1114;
  }

  .pen-start {
    fill: #ffffff;
    stroke: var(--accent);
  }

  .snap-ring {
    fill: none;
    stroke: #5fb878;
  }

  .snap-ring.edge {
    stroke: #4a9be0;
  }

  .foot-bar {
    min-height: 28px;
  }

  .tiny {
    font-size: var(--fs-xs);
  }
</style>
