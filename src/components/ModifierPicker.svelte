<script lang="ts">
  import { MODIFIERS, MODIFIER_BY_ID } from '../engine/overrides.ts';
  import type { ModifierId, SubjectAdjust } from '../engine/overrides.ts';
  import { fmtSigned } from '../lib/format.ts';

  interface Props {
    adjust: SubjectAdjust;
    /** Для підписів доступності: чий це модифікатор. */
    owner: string;
    onApply: (id: ModifierId) => void;
    onReset: () => void;
  }

  let { adjust, owner, onApply, onReset }: Props = $props();

  let chosen = $state<ModifierId>('TURBO_MODE');

  const buffs = MODIFIERS.filter((modifier) => modifier.kind === 'buff');
  const debuffs = MODIFIERS.filter((modifier) => modifier.kind === 'debuff');
  const special = MODIFIERS.filter((modifier) => modifier.kind === 'random' || modifier.kind === 'withdrawal');
  const description = $derived(MODIFIER_BY_ID.get(chosen)?.description ?? '');
</script>

<div class="picker">
  <select class="input" bind:value={chosen} aria-label={`Модифікатор для ${owner}`}>
    <optgroup label="Баффи">
      {#each buffs as modifier (modifier.id)}<option value={modifier.id}>{modifier.name}</option>{/each}
    </optgroup>
    <optgroup label="Дебаффи">
      {#each debuffs as modifier (modifier.id)}<option value={modifier.id}>{modifier.name}</option>{/each}
    </optgroup>
    <optgroup label="Особливі">
      {#each special as modifier (modifier.id)}<option value={modifier.id}>{modifier.name}</option>{/each}
    </optgroup>
  </select>
  <button class="btn" type="button" onclick={() => onApply(chosen)}>Додати</button>
</div>
<p class="faint hint">{description}</p>

{#if adjust.log.length > 0}
  <ul class="chips" aria-label="Застосовані модифікатори">
    {#each adjust.log as entry, index (index)}
      <li class:neg={entry.applied < 0} class:pos={entry.applied > 0}>
        {MODIFIER_BY_ID.get(entry.id)?.name ?? entry.id}
        {#if entry.id !== 'WITHDRAWAL'}<span class="num">{fmtSigned(entry.applied)}</span>{/if}
      </li>
    {/each}
  </ul>
  <button class="btn btn-quiet" type="button" onclick={onReset}>Скинути ефекти</button>
{/if}

<style>
  .picker {
    display: flex;
    gap: var(--sp-2);
  }

  .picker select {
    flex: 1;
  }

  .hint {
    margin-top: var(--sp-1);
    font-size: var(--fs-xs);
  }

  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-1);
    margin: var(--sp-2) 0;
    padding: 0;
    list-style: none;
  }

  .chips li {
    padding: 1px var(--sp-2);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    font-size: var(--fs-xs);
  }

  .chips li.pos {
    border-color: var(--ok);
  }

  .chips li.neg {
    border-color: var(--alert);
  }
</style>
