<script lang="ts">
  import { SPECIAL, defaultBillTitle, findBill, visibleBillGroups } from '../engine/bills.ts';
  import type { WorldData } from '../engine/types.ts';
  import type { Initiator } from '../engine/voting.ts';

  interface Props {
    data: WorldData;
    /** Чи потрібен ініціатор (мирний час і не диктатура). */
    initiatorNeeded: boolean;
    locked: boolean;
    groupName: string;
    categoryId: string;
    title: string;
    body: string;
    initiator: Initiator | null;
    targetRegionId: string;
    threshold: string;
    presidentName?: string;
  }

  let {
    data,
    initiatorNeeded,
    locked,
    groupName = $bindable(),
    categoryId = $bindable(),
    title = $bindable(),
    body = $bindable(),
    initiator = $bindable(),
    targetRegionId = $bindable(),
    threshold = $bindable(),
    presidentName = '',
  }: Props = $props();

  const authoritarian = $derived(data.state.regime === 'authoritarian');
  const groups = $derived(visibleBillGroups(authoritarian));
  const group = $derived(groups.find((entry) => entry.name === groupName) ?? groups[0]);

  // Група й категорія завжди належать до доступних у поточному режимі.
  $effect(() => {
    const first = groups[0];
    if (!first) return;
    if (!groups.some((entry) => entry.name === groupName)) groupName = first.name;
    const available = (groups.find((entry) => entry.name === groupName) ?? first).categories;
    if (!available.some((category) => category.id === categoryId)) categoryId = available[0]?.id ?? '';
  });

  const parsedThreshold = $derived(threshold.trim() === '' ? undefined : Number(threshold.replace(',', '.')));
  const regionName = $derived(data.regions.find((region) => region.id === targetRegionId)?.name);
  const autoTitle = $derived(
    defaultBillTitle(categoryId, {
      headOfStateTitle: data.state.headOfStateTitle,
      presidentName: presidentName || undefined,
      regionName,
      threshold: parsedThreshold !== undefined && Number.isFinite(parsedThreshold) ? parsedThreshold : undefined,
    }),
  );

  // Для законопроєктів, назва яких випливає з категорії, поле назви заповнюється автоматично.
  $effect(() => {
    if (autoTitle !== null) title = autoTitle;
  });

  const categoryName = $derived(findBill(categoryId)?.category.name ?? '');
</script>

<fieldset class="composer" disabled={locked}>
  <legend class="sr-only">Законопроєкт</legend>

  <div class="two">
    <label class="field">
      <span>Група</span>
      <select class="input" bind:value={groupName}>
        {#each groups as entry (entry.name)}<option value={entry.name}>{entry.name}</option>{/each}
      </select>
    </label>
    <label class="field">
      <span>Категорія</span>
      <select class="input" bind:value={categoryId}>
        {#each group?.categories ?? [] as category (category.id)}<option value={category.id}>{category.name}</option>{/each}
      </select>
    </label>
  </div>

  <label class="field">
    <span>Назва</span>
    <input class="input" type="text" bind:value={title} readonly={autoTitle !== null} maxlength="140" placeholder={categoryName ? `Наприклад: ${categoryName}` : ''} />
  </label>

  <label class="field">
    <span>Текст (необов’язково)</span>
    <textarea class="input text" rows="2" bind:value={body} maxlength="2000"></textarea>
  </label>

  {#if categoryId === SPECIAL.moveCapital}
    <label class="field">
      <span>Нова столиця</span>
      <select class="input" bind:value={targetRegionId}>
        <option value="">Оберіть регіон</option>
        {#each data.regions.filter((region) => !region.isCapital) as region (region.id)}<option value={region.id}>{region.name}</option>{/each}
      </select>
    </label>
  {:else if categoryId === SPECIAL.electoralSystem || categoryId === SPECIAL.constitutionalReform}
    <label class="field">
      <span>Новий виборчий поріг, % (зараз {data.state.electionThreshold})</span>
      <input class="input num" type="text" inputmode="decimal" bind:value={threshold} placeholder="5" />
    </label>
  {/if}

  {#if initiatorNeeded}
    <div class="initiator" role="radiogroup" aria-label="Ініціатор">
      <span class="muted">Ініціатор</span>
      <label><input type="radio" name="initiator" checked={initiator === 'coalition'} onchange={() => (initiator = 'coalition')} /> Коаліція</label>
      <label><input type="radio" name="initiator" checked={initiator === 'opposition'} onchange={() => (initiator = 'opposition')} /> Опозиція</label>
    </div>
  {/if}
</fieldset>

<style>
  .composer {
    display: grid;
    gap: var(--sp-3);
    margin: 0;
    padding: 0;
    border: 0;
  }

  .two {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--sp-3);
  }

  .text {
    padding: var(--sp-2) var(--sp-3);
    resize: vertical;
  }

  .initiator {
    display: flex;
    align-items: center;
    gap: var(--sp-4);
    font-size: var(--fs-sm);
  }
</style>
