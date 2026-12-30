<script lang="ts">
  import { flattenPath } from '../engine/geometry.ts';
  import { regionSeats } from '../engine/seats.ts';
  import type { MapShape, Region, WorldData } from '../engine/types.ts';
  import { SVG_ACCEPT, extractSvgPaths, pickFile, readFileAsText } from '../lib/files.ts';
  import type { PickedImage } from '../lib/files.ts';
  import { fmtInt } from '../lib/format.ts';
  import { app } from '../lib/stores/app.svelte.ts';
  import { dialog } from '../lib/stores/dialog.svelte.ts';
  import { toast } from '../lib/stores/toast.svelte.ts';
  import { world } from '../lib/stores/world.svelte.ts';
  import Icon from '../lib/ui/Icon.svelte';
  import MapTracer from './MapTracer.svelte';
  import type { TracerItem } from './MapTracer.svelte';

  interface Props {
    data: WorldData;
  }

  let { data }: Props = $props();

  type Selection = { kind: 'region'; id: string } | { kind: 'shape'; id: string } | null;

  let selection = $state<Selection>(null);
  let showDecor = $state(true);

  // Щойно намальований контур, який очікує вибору (новий регіон / прикріпити / map_shapes)
  let pendingPathD = $state<string | null>(null);
  let pendingRegionName = $state('');
  let pendingRegionPop = $state(100_000);
  let pendingRegionCapital = $state(false);
  let pendingAttachRegionId = $state('');
  let pendingShapeRole = $state<'unassigned' | 'decor'>('unassigned');

  // Редагування існуючих фігур
  let targetRegionId = $state('');
  let newRegionName = $state('');
  let newRegionPop = $state(100_000);
  let newRegionCapital = $state(false);
  let editRegionName = $state('');
  let editRegionPop = $state(0);
  let editRegionCapital = $state(false);
  let editPathD = $state('');
  let lastSyncedRegionId = '';
  let lastSyncedShapeId = '';
  let addingShape = $state(false);
  let newShapePathD = $state('');
  let newShapeRole = $state<'unassigned' | 'decor'>('unassigned');
  let viewBoxDraft = $state('');

  $effect(() => {
    viewBoxDraft = data.mapViewBox;
  });

  const selectedRegion = $derived(
    selection?.kind === 'region' ? (data.regions.find((region) => region.id === selection?.id) ?? null) : null,
  );
  const selectedShape = $derived(
    selection?.kind === 'shape' ? (data.shapes.find((shape) => shape.id === selection?.id) ?? null) : null,
  );

  const editRegionSeats = $derived(
    regionSeats(Math.max(0, Math.round(Number(editRegionPop) || 0)), data.state.populationPerSeat),
  );

  $effect(() => {
    if (selectedRegion) {
      lastSyncedShapeId = '';
      if (selectedRegion.id !== lastSyncedRegionId) {
        lastSyncedRegionId = selectedRegion.id;
        editRegionName = selectedRegion.name;
        editRegionPop = selectedRegion.population;
        editRegionCapital = selectedRegion.isCapital;
        editPathD = selectedRegion.pathD;
      } else {
        // Оновлюємо pathD якщо його змінили перетягуванням вершин чи Undo/Redo.
        editPathD = selectedRegion.pathD;
      }
    } else if (selectedShape) {
      lastSyncedRegionId = '';
      if (selectedShape.id !== lastSyncedShapeId) {
        lastSyncedShapeId = selectedShape.id;
      }
      editPathD = selectedShape.pathD;
    } else {
      lastSyncedRegionId = '';
      lastSyncedShapeId = '';
    }
  });

  const unassignedShapes = $derived(data.shapes.filter((shape) => shape.role === 'unassigned'));
  const decorShapes = $derived(data.shapes.filter((shape) => shape.role === 'decor'));
  const regionsWithoutPath = $derived(data.regions.filter((region) => !region.pathD.trim()));
  const underlayUrl = $derived(world.assetUrl(data.mapUnderlayAssetId ?? null));

  const tracerItems = $derived<TracerItem[]>([
    ...data.regions.map((region) => ({
      id: region.id,
      kind: 'region' as const,
      label: region.name,
      pathD: region.pathD,
    })),
    ...data.shapes.map((shape) => ({
      id: shape.id,
      kind: 'shape' as const,
      label: shape.role === 'decor' ? `Декор: ${shape.id}` : `Контур: ${shape.id}`,
      pathD: shape.pathD,
      role: shape.role,
    })),
  ]);

  function validatePath(raw: string): string | null {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      flattenPath(trimmed);
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : 'Некоректний SVG-шлях';
    }
  }

  const editPathError = $derived(validatePath(editPathD));
  const newShapePathError = $derived(validatePath(newShapePathD));

  function handleSelect(next: Selection): void {
    selection = next;
    pendingPathD = null;
    if (next?.kind === 'shape') {
      if (!targetRegionId && regionsWithoutPath[0]) targetRegionId = regionsWithoutPath[0].id;
      else if (!targetRegionId && data.regions[0]) targetRegionId = data.regions[0].id;
    }
  }

  function handleCompletePath(pathD: string): void {
    pendingPathD = pathD;
    selection = null;
    pendingRegionName = '';
    pendingRegionPop = 100_000;
    pendingRegionCapital = data.regions.length === 0;
    if (!pendingAttachRegionId && regionsWithoutPath[0]) pendingAttachRegionId = regionsWithoutPath[0].id;
    else if (!pendingAttachRegionId && data.regions[0]) pendingAttachRegionId = data.regions[0].id;
    toast.info('Контур замкнено — оберіть, куди його зберегти праворуч');
  }

  async function handleUpdatePath(target: { kind: 'region' | 'shape'; id: string }, pathD: string): Promise<boolean> {
    if (target.kind === 'region') {
      const ok = await world.act(
        async (services) => {
          await services.registry.updateRegionPath(target.id, pathD);
          return true;
        },
        undefined,
        { ensureGeometry: true },
      );
      if (ok) {
        toast.ok('Вершини регіону оновлено');
        return true;
      }
      return false;
    }
    const ok = await world.act(async (services) => {
      await services.registry.updateShapePath(target.id, pathD);
      return true;
    });
    if (ok) {
      toast.ok('Вершини контуру оновлено');
      return true;
    }
    return false;
  }

  async function saveSelectedRegion(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (!selectedRegion || editPathError) return;
    const name = editRegionName.trim();
    if (!name) {
      toast.error('Введіть назву регіону');
      return;
    }
    const population = Math.max(0, Math.round(Number(editRegionPop) || 0));
    const ok = await world.act(
      async (services) => {
        await services.registry.updateRegion(selectedRegion.id, {
          name,
          population,
          isCapital: editRegionCapital,
          pathD: editPathD,
        });
        return true;
      },
      undefined,
      { ensureGeometry: true },
    );
    if (ok) toast.ok(`Регіон «${name}» збережено`);
  }

  function resetSelectedRegion(): void {
    if (!selectedRegion) return;
    editRegionName = selectedRegion.name;
    editRegionPop = selectedRegion.population;
    editRegionCapital = selectedRegion.isCapital;
    editPathD = selectedRegion.pathD;
  }

  async function handleUploadUnderlay(picked: PickedImage): Promise<void> {
    const id = await world.act(
      (services) =>
        services.registry.setMapUnderlay({
          mime: picked.mime,
          bytes: picked.bytes,
          origin: picked.fileName,
        }),
      undefined,
      { reloadAssets: true },
    );
    if (id) toast.ok('PNG-підкладку збережено у файлі світу');
  }

  async function handleRemoveUnderlay(): Promise<void> {
    const ok = await world.act(async (services) => {
      await services.registry.setMapUnderlay(null);
      return true;
    });
    if (ok) toast.info('PNG-підкладку прибрано');
  }

  async function handleFitViewBox(nextViewBox: string): Promise<void> {
    const ok = await world.act(async (services) => {
      await services.registry.updateMapViewBox(nextViewBox);
      return true;
    });
    if (ok) {
      viewBoxDraft = nextViewBox;
      toast.ok(`Межі карти підігнано: ${nextViewBox}`);
    }
  }

  async function createRegionFromPending(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (!pendingPathD) return;
    const name = pendingRegionName.trim();
    if (!name) {
      toast.error('Введіть назву регіону');
      return;
    }
    const createdId = await world.act(
      (services) =>
        services.registry.createRegion({
          name,
          population: Math.max(0, Math.round(Number(pendingRegionPop) || 0)),
          description: '',
          nativeLeaderId: null,
          isCapital: pendingRegionCapital,
          pathD: pendingPathD as string,
        }),
      undefined,
      { ensureGeometry: true },
    );
    if (createdId) {
      toast.ok(`Створено регіон «${name}»`);
      pendingPathD = null;
      selection = { kind: 'region', id: createdId };
    }
  }

  async function attachPendingToRegion(): Promise<void> {
    if (!pendingPathD || !pendingAttachRegionId) return;
    const region = data.regions.find((r) => r.id === pendingAttachRegionId);
    if (!region) return;
    const merged = region.pathD.trim() ? `${region.pathD.trim()} ${pendingPathD.trim()}` : pendingPathD.trim();
    const ok = await world.act(
      async (services) => {
        await services.registry.updateRegionPath(region.id, merged);
        return true;
      },
      undefined,
      { ensureGeometry: true },
    );
    if (ok) {
      toast.ok(`Контур прикріплено до регіону «${region.name}»`);
      pendingPathD = null;
      selection = { kind: 'region', id: region.id };
    }
  }

  async function savePendingAsShape(): Promise<void> {
    if (!pendingPathD) return;
    const id = await world.act((services) => services.registry.addShape(pendingPathD as string, pendingShapeRole));
    if (id) {
      toast.ok('Контур збережено в map_shapes');
      pendingPathD = null;
      selection = { kind: 'shape', id };
    }
  }

  async function saveSelectedRawPath(): Promise<void> {
    if (!selection || editPathError) return;
    await handleUpdatePath(selection, editPathD);
  }

  async function assignShape(): Promise<void> {
    if (!selectedShape || !targetRegionId) return;
    const shapeId = selectedShape.id;
    const regionId = targetRegionId;
    const ok = await world.act(
      async (services) => {
        await services.registry.assignShapeToRegion(shapeId, regionId);
        return true;
      },
      undefined,
      { ensureGeometry: true },
    );
    if (ok) {
      toast.ok('Контур призначено регіону');
      selection = { kind: 'region', id: regionId };
    }
  }

  async function createRegionFromSelectedShape(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (!selectedShape) return;
    const name = newRegionName.trim();
    if (!name) {
      toast.error('Введіть назву нового регіону');
      return;
    }
    const createdId = await world.act(
      (services) =>
        services.registry.createRegionFromShape(selectedShape.id, {
          name,
          population: Math.max(0, Math.round(Number(newRegionPop) || 0)),
          isCapital: newRegionCapital,
        }),
      undefined,
      { ensureGeometry: true },
    );
    if (createdId) {
      toast.ok(`Створено регіон «${name}» із контуру`);
      newRegionName = '';
      newRegionCapital = false;
      selection = { kind: 'region', id: createdId };
    }
  }

  async function toggleShapeRole(shape: MapShape): Promise<void> {
    const nextRole = shape.role === 'decor' ? 'unassigned' : 'decor';
    const ok = await world.act(async (services) => {
      await services.registry.updateShapeRole(shape.id, nextRole);
      return true;
    });
    if (ok) toast.info(nextRole === 'decor' ? 'Контур позначено як декор' : 'Контур повернуто у нерозподілені');
  }

  async function deleteSelectedShape(shape: MapShape): Promise<void> {
    const confirmed = await dialog.confirm({
      title: 'Видалити контур карти?',
      message: 'Контур буде видалено з таблиці map_shapes. Дію можна скасувати (Ctrl+Z).',
      confirmLabel: 'Видалити',
      danger: true,
    });
    if (!confirmed) return;
    const ok = await world.act(async (services) => {
      await services.registry.deleteShape(shape.id);
      return true;
    });
    if (ok) {
      if (selection?.kind === 'shape' && selection.id === shape.id) selection = null;
      toast.ok('Контур видалено');
    }
  }

  async function addNewShape(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (!newShapePathD.trim() || newShapePathError) return;
    const id = await world.act((services) => services.registry.addShape(newShapePathD, newShapeRole));
    if (id) {
      toast.ok('Додано новий контур');
      newShapePathD = '';
      addingShape = false;
      selection = { kind: 'shape', id };
    }
  }

  async function importSvgFile(): Promise<void> {
    try {
      const file = await pickFile(SVG_ACCEPT);
      if (!file) return;
      const text = await readFileAsText(file);
      const parsed = extractSvgPaths(text);
      if (parsed.paths.length === 0) {
        toast.error('У файлі SVG не знайдено жодного елемента <path d="...">');
        return;
      }
      let added = 0;
      for (const p of parsed.paths) {
        try {
          flattenPath(p.pathD);
          await world.act((services) => services.registry.addShape(p.pathD, 'unassigned'));
          added++;
        } catch {
          // Пропускаємо некоректний шлях
        }
      }
      if (added > 0) {
        toast.ok(`Імпортовано контурів із SVG: ${added}`);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не вдалося прочитати SVG');
    }
  }

  async function saveViewBox(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const ok = await world.act(async (services) => {
      await services.registry.updateMapViewBox(viewBoxDraft);
      return true;
    });
    if (ok) toast.ok('Межі карти (viewBox) оновлено');
  }

  function selectRegionQuick(region: Region): void {
    handleSelect({ kind: 'region', id: region.id });
  }
</script>

<div class="map-editor">
  <div class="canvas-col">
    <div class="map-toolbar">
      <div class="stats">
        <span>Регіонів: <strong class="num">{data.regions.length}</strong></span>
        <span>Без контуру: <strong class="num" class:accent-text={regionsWithoutPath.length > 0}>{regionsWithoutPath.length}</strong></span>
        <span>Нерозподілених: <strong class="num" class:accent-text={unassignedShapes.length > 0}>{unassignedShapes.length}</strong></span>
        <span>Декор: <strong class="num">{decorShapes.length}</strong></span>
      </div>
      <div class="tools-right">
        <label class="check-inline">
          <input type="checkbox" bind:checked={showDecor} />
          <span>Декор</span>
        </label>
        <button class="btn btn-sm" type="button" onclick={() => void importSvgFile()}>
          <Icon name="upload" size={14} /> Імпорт .svg
        </button>
      </div>
    </div>

    <MapTracer
      items={tracerItems}
      viewBox={data.mapViewBox}
      {underlayUrl}
      {showDecor}
      selectedKey={selection}
      onSelect={handleSelect}
      onCompletePath={handleCompletePath}
      onUpdatePath={handleUpdatePath}
      onUploadUnderlay={handleUploadUnderlay}
      onRemoveUnderlay={handleRemoveUnderlay}
      onFitViewBox={handleFitViewBox}
    />

    <div class="bottom-tools">
      <form class="viewbox-form" onsubmit={saveViewBox}>
        <label class="field vb-field">
          <span>viewBox карти</span>
          <input class="input num" type="text" bind:value={viewBoxDraft} placeholder="0 0 1920 1080" />
        </label>
        <button class="btn" type="submit">Оновити viewBox</button>
      </form>
      <button class="btn" type="button" onclick={() => (addingShape = !addingShape)}>
        <Icon name="plus" size={16} />
        Додати path вручну
      </button>
    </div>

    {#if addingShape}
      <form class="inspector" onsubmit={addNewShape}>
        <h3>Новий SVG-контур</h3>
        <label class="field">
          <span>Атрибут d</span>
          <textarea class="input textarea mono" rows="3" bind:value={newShapePathD} placeholder="M 10 10 L 100 10 L 100 80 Z" required></textarea>
          {#if newShapePathError}
            <span class="err">{newShapePathError}</span>
          {/if}
        </label>
        <label class="field">
          <span>Роль</span>
          <select class="input" bind:value={newShapeRole}>
            <option value="unassigned">Нерозподілений (можна призначити регіону)</option>
            <option value="decor">Декор (декоративний елемент)</option>
          </select>
        </label>
        <div class="row-actions">
          <button class="btn" type="button" onclick={() => (addingShape = false)}>Скасувати</button>
          <button class="btn btn-primary" type="submit" disabled={Boolean(newShapePathError)}>Додати</button>
        </div>
      </form>
    {/if}
  </div>

  <aside class="side-col">
    {#if pendingPathD}
      <section class="inspector pending-box">
        <header class="inspector-head">
          <h2>Новий контур</h2>
          <button class="btn btn-icon btn-quiet" type="button" aria-label="Скасувати" onclick={() => (pendingPathD = null)}>
            <Icon name="close" size={16} />
          </button>
        </header>
        <p class="faint tiny">Оберіть, як зберегти щойно намальований контур:</p>

        <form class="block" onsubmit={createRegionFromPending}>
          <h3>1. Створити новий регіон</h3>
          <label class="field">
            <span>Назва</span>
            <input class="input" type="text" bind:value={pendingRegionName} maxlength="120" required />
          </label>
          <label class="field">
            <span>Населення</span>
            <input class="input num" type="number" min="0" step="1000" bind:value={pendingRegionPop} required />
          </label>
          <label class="check-inline">
            <input type="checkbox" bind:checked={pendingRegionCapital} />
            <span>Позначити столицею</span>
          </label>
          <button class="btn btn-primary" type="submit">Створити регіон</button>
        </form>

        <div class="block">
          <h3>2. Прикріпити до регіону</h3>
          <select class="input" bind:value={pendingAttachRegionId} aria-label="Оберіть регіон">
            <option value="">— Оберіть регіон —</option>
            {#each data.regions as region (region.id)}
              <option value={region.id}>{region.name}{region.pathD.trim() ? '' : ' (без контуру)'}</option>
            {/each}
          </select>
          <button class="btn" type="button" disabled={!pendingAttachRegionId} onclick={() => void attachPendingToRegion()}>
            <Icon name="link" size={15} /> Прикріпити до регіону
          </button>
        </div>

        <div class="block">
          <h3>3. Зберегти як контур (map_shapes)</h3>
          <select class="input" bind:value={pendingShapeRole} aria-label="Роль контуру">
            <option value="unassigned">Нерозподілений (unassigned)</option>
            <option value="decor">Декор (decor)</option>
          </select>
          <button class="btn" type="button" onclick={() => void savePendingAsShape()}>Зберегти у map_shapes</button>
        </div>
      </section>
    {:else if selectedShape}
      <section class="inspector">
        <header class="inspector-head">
          <h2>Контур карти</h2>
          <button class="btn btn-icon btn-quiet" type="button" aria-label="Закрити" onclick={() => (selection = null)}>
            <Icon name="close" size={16} />
          </button>
        </header>
        <p class="faint mono tiny">{selectedShape.id}</p>
        <p class="muted tiny">Роль: <strong>{selectedShape.role === 'decor' ? 'декор' : 'нерозподілений'}</strong></p>

        <div class="block">
          <h3>Призначити регіону</h3>
          <select class="input" bind:value={targetRegionId} aria-label="Оберіть регіон для призначення контуру">
            <option value="">— Оберіть регіон —</option>
            {#each data.regions as region (region.id)}
              <option value={region.id}>{region.name}{region.pathD.trim() ? '' : ' (без контуру)'}</option>
            {/each}
          </select>
          <button class="btn btn-primary" type="button" disabled={!targetRegionId} onclick={() => void assignShape()}>
            <Icon name="link" size={16} /> Призначити регіону
          </button>
        </div>

        <form class="block" onsubmit={createRegionFromSelectedShape}>
          <h3>Створити новий регіон</h3>
          <label class="field">
            <span>Назва</span>
            <input class="input" type="text" bind:value={newRegionName} maxlength="120" required />
          </label>
          <label class="field">
            <span>Населення</span>
            <input class="input num" type="number" min="0" step="1000" bind:value={newRegionPop} required />
          </label>
          <label class="check-inline">
            <input type="checkbox" bind:checked={newRegionCapital} />
            <span>Позначити столицею</span>
          </label>
          <button class="btn" type="submit">Створити регіон</button>
        </form>

        <div class="block">
          <label class="field">
            <span>Сирий path d</span>
            <textarea class="input textarea mono" rows="4" bind:value={editPathD}></textarea>
            {#if editPathError}<span class="err">{editPathError}</span>{/if}
          </label>
          <button class="btn btn-sm" type="button" disabled={Boolean(editPathError)} onclick={() => void saveSelectedRawPath()}>
            Зберегти path
          </button>
        </div>

        <div class="block row-actions">
          <button class="btn" type="button" onclick={() => void toggleShapeRole(selectedShape)}>
            {selectedShape.role === 'decor' ? 'Зробити нерозподіленим' : 'Позначити як декор'}
          </button>
          <button class="btn btn-danger" type="button" onclick={() => void deleteSelectedShape(selectedShape)}>
            <Icon name="trash" size={15} /> Видалити
          </button>
        </div>
      </section>
    {:else if selectedRegion}
      <form class="inspector" onsubmit={saveSelectedRegion}>
        <header class="inspector-head">
          <h2>{selectedRegion.name}</h2>
          <button class="btn btn-icon btn-quiet" type="button" aria-label="Закрити" onclick={() => (selection = null)}>
            <Icon name="close" size={16} />
          </button>
        </header>

        <label class="field">
          <span>{app.t('mapEditor.regionName')}</span>
          <input class="input" type="text" bind:value={editRegionName} maxlength="120" required />
        </label>

        <div class="pop-seats-row">
          <label class="field">
            <span>{app.t('mapEditor.population')}</span>
            <input class="input num" type="number" min="0" step="1000" bind:value={editRegionPop} required />
          </label>
          <div class="seats-pill">
            <span class="faint tiny">{app.t('mapEditor.seats')}</span>
            <strong class="num">{fmtInt(editRegionSeats)}</strong>
          </div>
        </div>

        <label class="check-inline">
          <input type="checkbox" bind:checked={editRegionCapital} />
          <span>{app.t('mapEditor.capital')}</span>
        </label>

        <details class="raw-path-details">
          <summary class="faint tiny">{app.t('mapEditor.rawPath')}</summary>
          <textarea class="input textarea mono raw-ta" rows="6" bind:value={editPathD}></textarea>
          {#if editPathError}
            <span class="err">{editPathError}</span>
          {/if}
        </details>

        <div class="row-actions">
          <button class="btn" type="button" onclick={resetSelectedRegion}>{app.t('mapEditor.resetRegion')}</button>
          <button class="btn btn-primary" type="submit" disabled={Boolean(editPathError)}>
            {app.t('mapEditor.saveRegion')}
          </button>
        </div>
      </form>
    {:else}
      <section class="inspector">
        <h2>Інспектор карти</h2>
        <p class="muted tiny">
          Намалюйте новий контур «Пером» або «Пензлем», чи оберіть «Правка вершин» для редагування меж існуючих регіонів.
        </p>

        {#if data.shapes.length > 0}
          <div class="quick-list">
            <h3>Контури без регіону ({data.shapes.length})</h3>
            <ul>
              {#each data.shapes as shape (shape.id)}
                <li>
                  <button type="button" class="quick-btn" onclick={() => handleSelect({ kind: 'shape', id: shape.id })}>
                    <span class="mono tiny">{shape.id}</span>
                    <span class="role-tag" class:decor={shape.role === 'decor'}>
                      {shape.role === 'decor' ? 'декор' : 'вільний'}
                    </span>
                  </button>
                </li>
              {/each}
            </ul>
          </div>
        {/if}

        {#if regionsWithoutPath.length > 0}
          <div class="quick-list">
            <h3>Регіони без контуру ({regionsWithoutPath.length})</h3>
            <ul>
              {#each regionsWithoutPath as region (region.id)}
                <li>
                  <button type="button" class="quick-btn" onclick={() => selectRegionQuick(region)}>
                    <span>{region.name}</span>
                    <span class="role-tag warn">порожній</span>
                  </button>
                </li>
              {/each}
            </ul>
          </div>
        {/if}
      </section>
    {/if}
  </aside>
</div>

<style>
  .map-editor {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 340px;
    gap: var(--sp-5);
    align-items: start;
  }

  .canvas-col {
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
    min-width: 0;
  }

  .map-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--sp-3);
  }

  .stats {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-3);
    font-size: var(--fs-sm);
    color: var(--text-2);
  }

  .accent-text {
    color: var(--accent);
  }

  .tools-right {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
  }

  .btn-sm {
    min-height: 28px;
    padding: 0 var(--sp-3);
    font-size: var(--fs-xs);
  }

  .check-inline {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-2);
    font-size: var(--fs-xs);
    color: var(--text-2);
    cursor: pointer;
  }

  .bottom-tools {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    justify-content: space-between;
    gap: var(--sp-3);
    padding-top: var(--sp-2);
    border-top: 1px solid var(--line);
  }

  .viewbox-form {
    display: flex;
    align-items: flex-end;
    gap: var(--sp-2);
  }

  .vb-field {
    width: 220px;
  }

  .inspector {
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
    padding: var(--sp-4);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    background: var(--surface);
  }

  .pending-box {
    border-color: var(--accent);
  }

  .inspector-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .inspector h2 {
    font-size: var(--fs-lg);
  }

  .inspector h3 {
    font-size: var(--fs-md);
  }

  .block {
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
    padding-top: var(--sp-3);
    border-top: 1px solid var(--line);
  }

  .row-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-2);
    justify-content: flex-end;
  }

  .textarea {
    padding: var(--sp-2) var(--sp-3);
    resize: vertical;
  }

  .mono {
    font-family: var(--font-mono);
  }

  .tiny {
    font-size: var(--fs-xs);
  }

  .pop-seats-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 96px;
    gap: var(--sp-2);
    align-items: end;
  }

  .seats-pill {
    display: flex;
    flex-direction: column;
    justify-content: center;
    min-height: 36px;
    padding: 0 var(--sp-3);
    border: 1px solid var(--line);
    border-radius: var(--r-1);
    background: var(--bg-sunk);
  }

  .raw-path-details {
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
  }

  .raw-path-details summary {
    cursor: pointer;
    user-select: none;
  }

  .raw-ta {
    width: 100%;
    margin-top: var(--sp-1);
  }

  .err {
    color: var(--alert);
    font-size: var(--fs-xs);
  }

  .quick-list ul {
    margin: var(--sp-2) 0 0;
    padding: 0;
    list-style: none;
    max-height: 220px;
    overflow: auto;
    border-top: 1px solid var(--line);
  }

  .quick-btn {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sp-2);
    width: 100%;
    padding: var(--sp-2);
    border: 0;
    border-bottom: 1px solid var(--line);
    background: transparent;
    text-align: left;
  }

  .quick-btn:hover {
    background: var(--accent-soft);
  }

  .role-tag {
    padding: 0 var(--sp-2);
    border: 1px solid var(--accent);
    border-radius: var(--r-1);
    color: var(--accent);
    font-size: var(--fs-xs);
  }

  .role-tag.decor {
    border-color: var(--line-strong);
    color: var(--text-3);
  }

  .role-tag.warn {
    border-color: var(--alert);
    color: var(--alert);
  }

  @media (max-width: 1180px) {
    .map-editor {
      grid-template-columns: 1fr;
    }
  }
</style>
