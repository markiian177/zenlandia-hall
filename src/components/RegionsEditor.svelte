<script lang="ts">
  import { largestRemainder } from '../engine/apportion.ts';
  import { flattenPath } from '../engine/geometry.ts';
  import { rankParties, regionSeats } from '../engine/seats.ts';
  import type { Region, WorldData } from '../engine/types.ts';
  import { fmtDecimal, fmtInt, fmtPercent } from '../lib/format.ts';
  import { dialog } from '../lib/stores/dialog.svelte.ts';
  import { toast } from '../lib/stores/toast.svelte.ts';
  import { world } from '../lib/stores/world.svelte.ts';
  import Icon from '../lib/ui/Icon.svelte';

  interface Props {
    data: WorldData;
  }

  let { data }: Props = $props();

  const personById = $derived(new Map(data.people.map((person) => [person.id, person])));
  const partyById = $derived(new Map(data.parties.map((party) => [party.id, party])));

  let editingId = $state<string | 'new' | null>(null);
  let formName = $state('');
  let formPopulation = $state(100_000);
  let formDescription = $state('');
  let formNativeLeaderId = $state('');
  let formIsCapital = $state(false);
  let formPathD = $state('');
  let formPop = $state<Record<string, number>>({});
  let normalizeOnSave = $state(true);
  let saving = $state(false);

  const popSum = $derived(
    data.parties.reduce((acc, party) => {
      const value = Number(formPop[party.id] ?? 0);
      return acc + (Number.isFinite(value) && value > 0 ? value : 0);
    }, 0),
  );

  const previewSeats = $derived(regionSeats(Math.max(0, Math.round(Number(formPopulation) || 0)), data.state.populationPerSeat));

  const pathError = $derived.by(() => {
    const trimmed = formPathD.trim();
    if (!trimmed) return null;
    try {
      flattenPath(trimmed);
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : 'Некоректний SVG-шлях';
    }
  });

  function stackLabel(popularity: Record<string, number>): string {
    return rankParties(popularity)
      .filter((entry) => entry.popularity > 0)
      .map((entry) => `${partyById.get(entry.partyId)?.name ?? entry.partyId} ${fmtPercent(entry.popularity)}`)
      .join(', ');
  }

  function startCreate(): void {
    editingId = 'new';
    formName = '';
    formPopulation = 100_000;
    formDescription = '';
    formNativeLeaderId = '';
    formIsCapital = data.regions.length === 0;
    formPathD = '';
    const nextPop: Record<string, number> = {};
    if (data.parties.length > 0) {
      const equal = largestRemainder(data.parties.map(() => 1), 10_000);
      data.parties.forEach((party, index) => {
        nextPop[party.id] = (equal[index] ?? 0) / 100;
      });
    }
    formPop = nextPop;
    normalizeOnSave = true;
  }

  function startEdit(region: Region): void {
    editingId = region.id;
    formName = region.name;
    formPopulation = region.population;
    formDescription = region.description;
    formNativeLeaderId = region.nativeLeaderId ?? '';
    formIsCapital = region.isCapital;
    formPathD = region.pathD;
    const nextPop: Record<string, number> = {};
    for (const party of data.parties) {
      nextPop[party.id] = Math.round((region.popularity[party.id] ?? 0) * 100) / 100;
    }
    formPop = nextPop;
    normalizeOnSave = true;
  }

  function cancelEdit(): void {
    editingId = null;
  }

  function normalizeFormPop(): void {
    const weights = data.parties.map((party) => Math.max(0, Number(formPop[party.id] ?? 0) || 0));
    const total = weights.reduce((acc, v) => acc + v, 0);
    if (total <= 0) {
      toast.info('Немає додатних значень для нормалізації');
      return;
    }
    const hundredths = largestRemainder(weights, 10_000);
    const nextPop: Record<string, number> = {};
    data.parties.forEach((party, index) => {
      nextPop[party.id] = (hundredths[index] ?? 0) / 100;
    });
    formPop = nextPop;
  }

  function distributeEqually(): void {
    if (data.parties.length === 0) return;
    const equal = largestRemainder(data.parties.map(() => 1), 10_000);
    const nextPop: Record<string, number> = {};
    data.parties.forEach((party, index) => {
      nextPop[party.id] = (equal[index] ?? 0) / 100;
    });
    formPop = nextPop;
  }

  function setPartyPop(partyId: string, raw: number): void {
    const value = Number.isFinite(raw) ? Math.max(0, Math.min(100, Math.round(raw * 100) / 100)) : 0;
    formPop = { ...formPop, [partyId]: value };
  }

  async function save(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (!editingId) return;
    const name = formName.trim();
    if (!name) {
      toast.error('Введіть назву регіону');
      return;
    }
    if (pathError) {
      toast.error(`Некоректний SVG-контур: ${pathError}`);
      return;
    }
    const population = Math.round(Number(formPopulation));
    if (!Number.isFinite(population) || population < 0) {
      toast.error('Населення має бути невід’ємним цілим числом');
      return;
    }
    saving = true;
    const targetId = editingId;
    const payload = {
      name,
      population,
      description: formDescription,
      nativeLeaderId: formNativeLeaderId || null,
      isCapital: formIsCapital,
      pathD: formPathD,
      popularity: { ...formPop },
      normalizePopularity: normalizeOnSave,
    };
    try {
      if (targetId === 'new') {
        const createdId = await world.act((services) => services.registry.createRegion(payload), undefined, {
          ensureGeometry: true,
        });
        if (createdId) {
          toast.ok(`Створено регіон «${name}»`);
          editingId = null;
        }
      } else {
        const ok = await world.act(
          async (services) => {
            await services.registry.updateRegion(targetId, payload);
            return true;
          },
          undefined,
          { ensureGeometry: true },
        );
        if (ok) {
          toast.ok(`Регіон «${name}» оновлено`);
          editingId = null;
        }
      }
    } finally {
      saving = false;
    }
  }

  async function remove(region: Region): Promise<void> {
    const confirmed = await dialog.confirm({
      title: `Видалити регіон «${region.name}»?`,
      message:
        'Регіон і його базову популярність партій буде видалено. Архів попередніх виборів залишиться без змін. Дію можна скасувати (Ctrl+Z).',
      confirmLabel: 'Видалити',
      danger: true,
    });
    if (!confirmed) return;
    const ok = await world.act(
      async (services) => {
        await services.registry.deleteRegion(region.id);
        return true;
      },
      'pre-destructive',
      { ensureGeometry: true },
    );
    if (ok) {
      if (editingId === region.id) editingId = null;
      toast.ok(`Регіон «${region.name}» видалено`);
    }
  }
</script>

<div class="regions-editor" class:with-form={editingId !== null}>
  <div class="list-col">
    <div class="toolbar">
      <p class="muted hint">
        Усього регіонів: <strong class="num">{data.regions.length}</strong>. Місця розраховуються за правилом
        <span class="num">{fmtInt(data.state.populationPerSeat)}</span> осіб на місце.
      </p>
      <button class="btn btn-primary" type="button" onclick={startCreate}>
        <Icon name="plus" size={16} />
        Додати регіон
      </button>
    </div>

    <div class="table-wrap">
      <table class="ledger">
        <thead>
          <tr>
            <th scope="col">Регіон</th>
            <th scope="col" class="right">Населення</th>
            <th scope="col" class="right">Місць</th>
            <th scope="col">Базова популярність партій</th>
            <th scope="col">Земляк</th>
            <th scope="col"><span class="sr-only">Дії</span></th>
          </tr>
        </thead>
        <tbody>
          {#each data.regions as region (region.id)}
            <tr class:selected={editingId === region.id}>
              <td class="region-cell">
                <span class="region-name">
                  {region.name}
                  {#if region.isCapital}<span class="tag">столиця</span>{/if}
                  {#if !region.pathD.trim()}<span class="tag warn">без контуру</span>{/if}
                </span>
                {#if region.description}
                  <span class="faint desc" title={region.description}>{region.description}</span>
                {/if}
              </td>
              <td class="right num">{fmtInt(region.population)}</td>
              <td class="right num">{fmtInt(regionSeats(region.population, data.state.populationPerSeat))}</td>
              <td>
                <div class="stack" role="img" aria-label={stackLabel(region.popularity)} title={stackLabel(region.popularity)}>
                  {#each rankParties(region.popularity).filter((entry) => entry.popularity > 0) as entry (entry.partyId)}
                    <span style:width="{entry.popularity}%" style:background={partyById.get(entry.partyId)?.color ?? '#888'}></span>
                  {/each}
                </div>
              </td>
              <td>{region.nativeLeaderId ? (personById.get(region.nativeLeaderId)?.name ?? '—') : '—'}</td>
              <td class="right actions">
                <button
                  class="btn btn-icon btn-quiet"
                  type="button"
                  title="Редагувати регіон"
                  aria-label={`Редагувати регіон «${region.name}»`}
                  onclick={() => startEdit(region)}
                >
                  <Icon name="edit" size={16} />
                </button>
                <button
                  class="btn btn-icon btn-quiet btn-danger"
                  type="button"
                  title="Видалити регіон"
                  aria-label={`Видалити регіон «${region.name}»`}
                  onclick={() => void remove(region)}
                >
                  <Icon name="trash" size={16} />
                </button>
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  </div>

  {#if editingId !== null}
    <aside class="side-col">
      <form class="editor-box" onsubmit={save}>
        <header class="editor-head">
          <h2>{editingId === 'new' ? 'Новий регіон' : 'Редагування регіону'}</h2>
          <button class="btn btn-icon btn-quiet" type="button" aria-label="Закрити форму" onclick={cancelEdit}>
            <Icon name="close" size={16} />
          </button>
        </header>

        <label class="field">
          <span>Назва регіону</span>
          <input class="input" type="text" bind:value={formName} maxlength="120" required />
        </label>

        <div class="pop-grid">
          <label class="field">
            <span>Населення</span>
            <input class="input num" type="number" min="0" step="1000" bind:value={formPopulation} required />
          </label>
          <div class="seats-box">
            <span class="faint tiny">Місць у Палаті</span>
            <strong class="num seats-val">{fmtInt(previewSeats)}</strong>
          </div>
        </div>

        <label class="field">
          <span>Опис</span>
          <textarea class="input textarea" rows="2" bind:value={formDescription}></textarea>
        </label>

        <label class="field">
          <span>Земляк (рідний регіон політика)</span>
          <select class="input" bind:value={formNativeLeaderId}>
            <option value="">— Немає —</option>
            {#each data.people as person (person.id)}
              <option value={person.id}>{person.name}</option>
            {/each}
          </select>
        </label>

        <label class="check">
          <input type="checkbox" bind:checked={formIsCapital} />
          <span>Столиця держави (попередня столиця стане звичайним регіоном)</span>
        </label>

        <section class="pop-section">
          <div class="pop-head">
            <span>Базова популярність партій</span>
            <span class="num sum" class:bad={Math.abs(popSum - 100) > 0.05 && popSum > 0}>
              {fmtDecimal(popSum)} %
            </span>
          </div>

          <div class="stack full-stack" role="img" aria-label="Попередній перегляд розподілу популярності">
            {#each data.parties as party (party.id)}
              {@const raw = Number(formPop[party.id] ?? 0)}
              {@const width = popSum > 0 ? (raw / popSum) * 100 : 0}
              {#if width > 0}
                <span style:width="{width}%" style:background={party.color} title={`${party.name}: ${fmtDecimal(raw)} %`}></span>
              {/if}
            {/each}
          </div>

          <div class="pop-tools">
            <button class="btn btn-sm" type="button" onclick={normalizeFormPop}>Нормалізувати до 100 %</button>
            <button class="btn btn-sm btn-quiet" type="button" onclick={distributeEqually}>Порівну</button>
          </div>

          <div class="pop-rows">
            {#each data.parties as party (party.id)}
              <div class="pop-row">
                <span class="swatch" style:background={party.color}></span>
                <span class="party-label" title={party.name}>{party.name}</span>
                <input
                  class="input num pop-num"
                  type="number"
                  min="0"
                  max="100"
                  step="0.1"
                  value={formPop[party.id] ?? 0}
                  oninput={(e) => setPartyPop(party.id, Number((e.currentTarget as HTMLInputElement).value))}
                  aria-label={`Популярність партії ${party.name}`}
                />
              </div>
            {/each}
          </div>

          <label class="check">
            <input type="checkbox" bind:checked={normalizeOnSave} />
            <span>Автоматично нормалізувати до 100 % при збереженні</span>
          </label>
        </section>

        <label class="field">
          <span>SVG-контур (path d)</span>
          <textarea class="input textarea mono" rows="2" bind:value={formPathD} placeholder="M 0 0 L 100 0 L 100 100 Z"></textarea>
          {#if pathError}
            <span class="err">{pathError}</span>
          {/if}
        </label>

        <div class="form-actions">
          <button class="btn" type="button" onclick={cancelEdit} disabled={saving}>Скасувати</button>
          <button class="btn btn-primary" type="submit" disabled={saving || Boolean(pathError)}>
            {editingId === 'new' ? 'Створити' : 'Зберегти'}
          </button>
        </div>
      </form>
    </aside>
  {/if}
</div>

<style>
  .regions-editor {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--sp-5);
    align-items: start;
  }

  .regions-editor.with-form {
    grid-template-columns: minmax(0, 1fr) 390px;
  }

  .toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sp-3);
    margin-bottom: var(--sp-3);
  }

  .hint {
    font-size: var(--fs-sm);
  }

  .table-wrap {
    overflow: auto;
  }

  tr.selected td {
    background: var(--accent-soft);
  }

  .region-cell {
    max-width: 320px;
  }

  .region-name {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--sp-2);
    font-weight: 500;
  }

  .tag {
    padding: 0 var(--sp-2);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    color: var(--text-2);
    font-size: var(--fs-xs);
    font-weight: 400;
  }

  .tag.warn {
    border-color: var(--accent);
    color: var(--accent);
  }

  .desc {
    display: -webkit-box;
    overflow: hidden;
    font-size: var(--fs-xs);
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
  }

  .stack {
    display: flex;
    width: 220px;
    height: 12px;
    border: 1px solid var(--line-strong);
    background: var(--bg-sunk);
  }

  .stack span {
    display: block;
    height: 100%;
  }

  .full-stack {
    width: 100%;
  }

  .actions {
    white-space: nowrap;
  }

  .editor-box {
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
    padding: var(--sp-4);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    background: var(--surface);
  }

  .editor-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .editor-head h2 {
    font-size: var(--fs-lg);
  }

  .pop-grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 110px;
    gap: var(--sp-3);
    align-items: end;
  }

  .seats-box {
    display: flex;
    flex-direction: column;
    justify-content: center;
    min-height: 36px;
    padding: 0 var(--sp-3);
    border: 1px solid var(--line);
    border-radius: var(--r-1);
    background: var(--bg-sunk);
  }

  .seats-val {
    font-size: var(--fs-md);
  }

  .textarea {
    padding: var(--sp-2) var(--sp-3);
    resize: vertical;
    min-height: 54px;
  }

  .mono {
    font-family: var(--font-mono);
    font-size: var(--fs-xs);
  }

  .tiny {
    font-size: var(--fs-xs);
  }

  .check {
    display: flex;
    align-items: flex-start;
    gap: var(--sp-2);
    font-size: var(--fs-sm);
    cursor: pointer;
  }

  .pop-section {
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
    padding-top: var(--sp-2);
    border-top: 1px solid var(--line);
  }

  .pop-head {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    font-size: var(--fs-sm);
    color: var(--text-2);
  }

  .sum {
    color: var(--ok);
    font-weight: 600;
  }

  .sum.bad {
    color: var(--accent);
  }

  .pop-tools {
    display: flex;
    gap: var(--sp-2);
    flex-wrap: wrap;
  }

  .btn-sm {
    min-height: 28px;
    padding: 0 var(--sp-3);
    font-size: var(--fs-xs);
  }

  .pop-rows {
    display: flex;
    flex-direction: column;
    gap: var(--sp-1);
    max-height: 220px;
    overflow: auto;
    padding-right: var(--sp-1);
  }

  .pop-row {
    display: grid;
    grid-template-columns: 12px minmax(0, 1fr) 82px;
    gap: var(--sp-2);
    align-items: center;
  }

  .swatch {
    width: 10px;
    height: 10px;
    border-radius: var(--r-1);
  }

  .party-label {
    font-size: var(--fs-sm);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .pop-num {
    min-height: 30px;
    padding: 0 var(--sp-2);
    text-align: right;
  }

  .err {
    color: var(--alert);
    font-size: var(--fs-xs);
  }

  .form-actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--sp-2);
  }

  @media (max-width: 1180px) {
    .regions-editor.with-form {
      grid-template-columns: 1fr;
    }
  }
</style>
