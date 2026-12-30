<script lang="ts">
  import { applyModifier, reinstate, resetEffects, setInfluence, withdraw } from '../engine/overrides.ts';
  import type { ModifierId, SubjectAdjust } from '../engine/overrides.ts';
  import { createRng, randomSeed } from '../engine/rng.ts';
  import { fmtSigned } from '../lib/format.ts';
  import ModifierPicker from './ModifierPicker.svelte';

  interface Props {
    name: string;
    color: string;
    adjust: SubjectAdjust;
    /** Рейтинг кандидата 0–100; для партій null. */
    rating?: number | null;
    /** Підпис, чого стосується статус: «на виборах», «на бюлетені». */
    runningLabel?: string;
    onAdjust: (next: SubjectAdjust) => void;
    onRating?: (value: number) => void;
  }

  let { name, color, adjust, rating = null, runningLabel = 'Бере участь', onAdjust, onRating }: Props = $props();

  const running = $derived(adjust.status === 'running');

  function apply(id: ModifierId): void {
    onAdjust(applyModifier(adjust, id, createRng(randomSeed())));
  }
</script>

<details class="row" class:out={!running}>
  <summary>
    <span class="swatch" style:background={color}></span>
    <span class="name">{name}</span>
    {#if !running}
      <span class="state">знято</span>
    {:else}
      <span class="num sums">{fmtSigned(adjust.influence + adjust.modifier)}</span>
    {/if}
  </summary>

  <div class="body">
    <label class="check">
      <input
        type="checkbox"
        checked={running}
        onchange={(event) => onAdjust(event.currentTarget.checked ? reinstate(adjust) : withdraw(adjust))}
      />
      {runningLabel}
    </label>

    {#if running}
      {#if rating !== null && onRating}
        <label class="slider">
          <span>Рейтинг</span>
          <input type="range" min="0" max="100" step="1" value={rating} oninput={(event) => onRating?.(Number(event.currentTarget.value))} />
          <span class="num value">{rating}</span>
        </label>
      {/if}
      <label class="slider">
        <span>Вплив, п. п.</span>
        <input
          type="range"
          min="-50"
          max="50"
          step="1"
          value={adjust.influence}
          oninput={(event) => onAdjust(setInfluence(adjust, Number(event.currentTarget.value)))}
        />
        <span class="num value">{fmtSigned(adjust.influence)}</span>
      </label>
      <p class="muted total">Сума модифікаторів: <span class="num">{fmtSigned(adjust.modifier)}</span> п. п.</p>
      <ModifierPicker {adjust} owner={name} onApply={apply} onReset={() => onAdjust(resetEffects(adjust))} />
    {/if}
  </div>
</details>

<style>
  .row {
    border-bottom: 1px solid var(--line);
  }

  summary {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
    min-height: 36px;
    cursor: pointer;
    list-style: none;
  }

  summary::-webkit-details-marker {
    display: none;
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

  .row.out .name {
    color: var(--text-3);
    text-decoration: line-through;
  }

  .state {
    color: var(--alert);
    font-size: var(--fs-xs);
  }

  .sums {
    color: var(--text-2);
    font-size: var(--fs-sm);
  }

  .body {
    display: grid;
    gap: var(--sp-3);
    padding: var(--sp-2) 0 var(--sp-4) var(--sp-4);
  }

  .check {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
    font-size: var(--fs-sm);
  }

  .slider {
    display: grid;
    grid-template-columns: 96px minmax(0, 1fr) 44px;
    align-items: center;
    gap: var(--sp-2);
    font-size: var(--fs-sm);
  }

  .slider input {
    accent-color: var(--accent);
  }

  .value {
    text-align: right;
  }

  .total {
    font-size: var(--fs-sm);
  }
</style>
