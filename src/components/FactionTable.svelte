<script lang="ts" module>
  import type { SupportExplanation, Stance, VoteMode } from '../engine/voting.ts';
  import { fmtInt } from '../lib/format.ts';

  export interface FactionRow {
    id: string;
    name: string;
    color: string;
    seats: number;
    status: Stance;
    loyalty: number | null;
    explanation: SupportExplanation;
    /** Ручне значення підтримки; null, якщо діє формула. */
    override: number | null;
    mode: VoteMode;
    house: { for: number; against: number } | null;
    senate: { for: number; against: number } | null;
  }
</script>

<script lang="ts">
  interface Props {
    rows: readonly FactionRow[];
    onMode: (id: string, mode: VoteMode) => void;
    onSupport: (id: string, value: number | null) => void;
  }

  let { rows, onMode, onSupport }: Props = $props();

  const MODES: { id: VoteMode; label: string; title: string }[] = [
    { id: 'percent', label: '%', title: 'Голосує за підтримкою' },
    { id: 'for', label: 'За', title: 'Усі голосують «за»' },
    { id: 'against', label: 'Проти', title: 'Усі голосують «проти»' },
  ];

  const STATUS: Record<'coalition' | 'opposition', string> = { coalition: 'коаліція', opposition: 'опозиція' };
  const shown = (row: FactionRow): number => row.override ?? row.explanation.support;
  const signed = (value: number): string => (value > 0 ? `+${Math.round(value * 10) / 10}` : value < 0 ? `−${Math.abs(Math.round(value * 10) / 10)}` : '0');
</script>

<div class="table" role="table" aria-label="Фракції: підтримка й режим голосування">
  {#each rows as row (row.id)}
    <div class="row" role="row">
      <div class="top">
        <span class="dot" style:background={row.color}></span>
        <span class="name">{row.name}</span>
        {#if row.status}<span class="tag">{STATUS[row.status]}</span>{/if}
        <span class="num seats">{fmtInt(row.seats)}</span>
      </div>

      <div class="controls">
        <label class="slider">
          <span class="sr-only">Підтримка, %</span>
          <input
            type="range"
            min="0"
            max="100"
            step="1"
            value={Math.round(shown(row))}
            disabled={row.mode !== 'percent'}
            oninput={(event) => onSupport(row.id, Number(event.currentTarget.value))}
          />
          <span class="num value" class:manual={row.override !== null}>{Math.round(shown(row))}%</span>
        </label>
        {#if row.override !== null}
          <button class="btn btn-quiet reset" type="button" onclick={() => onSupport(row.id, null)}>Авто</button>
        {/if}
        <div class="modes" role="group" aria-label={`Режим голосування: ${row.name}`}>
          {#each MODES as mode (mode.id)}
            <button type="button" class="mode" title={mode.title} aria-pressed={row.mode === mode.id} onclick={() => onMode(row.id, mode.id)}>{mode.label}</button>
          {/each}
        </div>
      </div>

      {#if row.house || row.senate}
        <p class="results num">
          {#if row.house}Палата {row.house.for}/{row.house.against}{/if}
          {#if row.senate}{row.house ? ', ' : ''}Сенат {row.senate.for}/{row.senate.against}{/if}
        </p>
      {/if}

      <details>
        <summary>Чому {Math.round(shown(row))}%</summary>
        <ul class="why">
          {#each row.explanation.steps as step, index (index)}
            <li>
              <span>{step.label}</span>
              <span class="num">{step.kind === 'delta' ? signed(step.value) : `${Math.round(step.value)}`}</span>
            </li>
          {/each}
          {#if row.override !== null}
            <li class="manual-note"><span>Підтримку задано вручну (Режим Бога)</span><span class="num">{Math.round(row.override)}</span></li>
          {/if}
          {#if row.mode !== 'percent'}
            <li class="manual-note"><span>Фракція голосує {row.mode === 'for' ? 'усіма голосами «за»' : 'усіма голосами «проти»'}</span><span></span></li>
          {/if}
          {#if row.loyalty !== null}
            <li><span>Лояльність до коаліції</span><span class="num">{row.loyalty}</span></li>
          {/if}
        </ul>
      </details>
    </div>
  {/each}
</div>

<style>
  .table {
    border-top: 1px solid var(--line-strong);
  }

  .row {
    display: grid;
    gap: var(--sp-2);
    padding: var(--sp-3) 0;
    border-bottom: 1px solid var(--line);
  }

  .top {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
  }

  .dot {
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

  .tag {
    padding: 0 var(--sp-2);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    color: var(--text-2);
    font-size: var(--fs-xs);
  }

  .seats {
    color: var(--text-2);
    font-size: var(--fs-sm);
  }

  .controls {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
  }

  .slider {
    display: flex;
    flex: 1;
    align-items: center;
    gap: var(--sp-2);
  }

  .slider input {
    flex: 1;
    accent-color: var(--accent);
  }

  .value {
    min-width: 44px;
    text-align: right;
    font-size: var(--fs-sm);
  }

  .value.manual {
    color: var(--accent);
    font-weight: 500;
  }

  .reset {
    min-height: 28px;
    padding: 0 var(--sp-2);
    font-size: var(--fs-xs);
  }

  .modes {
    display: flex;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
  }

  .mode {
    min-height: 28px;
    padding: 0 var(--sp-2);
    border: 0;
    background: transparent;
    color: var(--text-2);
    font-size: var(--fs-xs);
  }

  .mode + .mode {
    border-left: 1px solid var(--line-strong);
  }

  .mode[aria-pressed='true'] {
    background: var(--accent);
    color: var(--accent-ink);
    font-weight: 600;
  }

  .results {
    color: var(--text-2);
    font-size: var(--fs-xs);
  }

  summary {
    color: var(--text-2);
    font-size: var(--fs-xs);
    cursor: pointer;
  }

  .why {
    margin: var(--sp-2) 0 0;
    padding: 0;
    list-style: none;
    font-size: var(--fs-xs);
  }

  .why li {
    display: flex;
    justify-content: space-between;
    gap: var(--sp-3);
    padding: 2px 0;
    border-bottom: 1px dotted var(--line);
  }

  .manual-note {
    color: var(--accent);
  }
</style>
