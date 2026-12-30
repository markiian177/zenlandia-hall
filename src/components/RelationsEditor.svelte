<script lang="ts">
  import type { RelationKind, WorldData } from '../engine/types.ts';
  import { relationLookup } from '../lib/relations.ts';
  import { toast } from '../lib/stores/toast.svelte.ts';
  import { world } from '../lib/stores/world.svelte.ts';

  interface Props {
    data: WorldData;
  }

  let { data }: Props = $props();

  let mutual = $state(true);

  const partyById = $derived(new Map(data.parties.map((party) => [party.id, party])));
  const lookup = $derived(relationLookup(data.relations));

  const RELATION_LABEL: Record<RelationKind, string> = {
    ally: 'Союзник',
    competitor: 'Конкурент',
    neutral: 'Нейтральні',
  };

  const RELATION_SHORT: Record<RelationKind, string> = {
    ally: 'С',
    competitor: 'К',
    neutral: '—',
  };

  const CYCLE: Record<RelationKind, RelationKind> = {
    neutral: 'ally',
    ally: 'competitor',
    competitor: 'neutral',
  };

  function shortCode(name: string): string {
    const words = name.trim().split(/\s+/).filter(Boolean);
    if (words.length === 1) return (words[0] ?? '').slice(0, 3).toUpperCase();
    return words
      .slice(0, 3)
      .map((w) => Array.from(w)[0] ?? '')
      .join('')
      .toUpperCase();
  }

  async function cycleCell(fromId: string, toId: string): Promise<void> {
    if (fromId === toId) return;
    const current = lookup(fromId, toId);
    const next = CYCLE[current];
    const ok = await world.act(async (services) => {
      if (mutual) await services.registry.setMutualRelation(fromId, toId, next);
      else await services.registry.setRelation(fromId, toId, next);
      return true;
    });
    if (ok) {
      const a = partyById.get(fromId)?.name ?? fromId;
      const b = partyById.get(toId)?.name ?? toId;
      toast.info(`${a} ${mutual ? '↔' : '→'} ${b}: ${RELATION_LABEL[next].toLowerCase()}`);
    }
  }

  async function setExplicit(fromId: string, toId: string, relation: RelationKind): Promise<void> {
    await world.act(async (services) => {
      await services.registry.setRelation(fromId, toId, relation);
      return true;
    });
  }
</script>

<div class="relations-editor">
  <div class="toolbar">
    <p class="muted hint">
      Натисніть на клітинку матриці, щоб перемкнути стосунок: <strong>Нейтральні → Союзник → Конкурент</strong>.
    </p>
    <div class="mode-switch" role="group" aria-label="Режим редагування стосунків">
      <button class="btn btn-sm" class:btn-primary={mutual} type="button" onclick={() => (mutual = true)}>
        Взаємно (↔)
      </button>
      <button class="btn btn-sm" class:btn-primary={!mutual} type="button" onclick={() => (mutual = false)}>
        Спрямовано (→)
      </button>
    </div>
  </div>

  {#if data.parties.length < 2}
    <p class="muted">Для налаштування стосунків потрібно щонайменше дві партії.</p>
  {:else}
    <div class="matrix-wrap">
      <table class="matrix">
        <thead>
          <tr>
            <th scope="col" class="corner">Від ↓ / До →</th>
            {#each data.parties as col (col.id)}
              <th scope="col" title={col.name}>
                <span class="col-head">
                  <span class="swatch" style:background={col.color}></span>
                  <span>{shortCode(col.name)}</span>
                </span>
              </th>
            {/each}
          </tr>
        </thead>
        <tbody>
          {#each data.parties as row (row.id)}
            <tr>
              <th scope="row" class="row-head">
                <span class="swatch" style:background={row.color}></span>
                <span>{row.name}</span>
              </th>
              {#each data.parties as col (col.id)}
                {#if row.id === col.id}
                  <td class="self" aria-label="Та сама партія">·</td>
                {:else}
                  {@const rel = lookup(row.id, col.id)}
                  <td class="cell-td">
                    <button
                      type="button"
                      class="cell"
                      class:ally={rel === 'ally'}
                      class:competitor={rel === 'competitor'}
                      title={`${row.name} → ${col.name}: ${RELATION_LABEL[rel]}`}
                      aria-label={`${row.name} до ${col.name}: ${RELATION_LABEL[rel]}. Натисніть, щоб змінити`}
                      onclick={() => void cycleCell(row.id, col.id)}
                    >
                      {RELATION_SHORT[rel]}
                    </button>
                  </td>
                {/if}
              {/each}
            </tr>
          {/each}
        </tbody>
      </table>
    </div>

    <div class="legend">
      <span><b class="leg-box ally">С</b> союзник</span>
      <span><b class="leg-box competitor">К</b> конкурент</span>
      <span><b class="leg-box">—</b> нейтральні (за замовчуванням)</span>
    </div>
  {/if}

  {#if data.relations.length > 0}
    <div class="explicit-list">
      <h3>Активні записи ({data.relations.length})</h3>
      <table class="ledger">
        <thead>
          <tr>
            <th scope="col">Від партії</th>
            <th scope="col">До партії</th>
            <th scope="col">Стосунок</th>
            <th scope="col"><span class="sr-only">Змінити</span></th>
          </tr>
        </thead>
        <tbody>
          {#each data.relations as rel (rel.fromPartyId + '>' + rel.toPartyId)}
            <tr>
              <td>{partyById.get(rel.fromPartyId)?.name ?? rel.fromPartyId}</td>
              <td>{partyById.get(rel.toPartyId)?.name ?? rel.toPartyId}</td>
              <td>
                <select
                  class="input sel-sm"
                  value={rel.relation}
                  aria-label="Змінити тип стосунку"
                  onchange={(e) =>
                    void setExplicit(rel.fromPartyId, rel.toPartyId, (e.currentTarget as HTMLSelectElement).value as RelationKind)}
                >
                  <option value="ally">Союзник</option>
                  <option value="competitor">Конкурент</option>
                  <option value="neutral">Нейтральні (видалити)</option>
                </select>
              </td>
              <td class="right">
                <button class="btn btn-sm btn-quiet" type="button" onclick={() => void setExplicit(rel.fromPartyId, rel.toPartyId, 'neutral')}>
                  Скинути
                </button>
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
</div>

<style>
  .relations-editor {
    display: flex;
    flex-direction: column;
    gap: var(--sp-4);
  }

  .toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--sp-3);
  }

  .hint {
    font-size: var(--fs-sm);
  }

  .mode-switch {
    display: flex;
    gap: var(--sp-1);
  }

  .btn-sm {
    min-height: 30px;
    padding: 0 var(--sp-3);
    font-size: var(--fs-xs);
  }

  .matrix-wrap {
    overflow: auto;
  }

  .matrix {
    border-collapse: collapse;
    font-size: var(--fs-sm);
  }

  .matrix th,
  .matrix td {
    border: 1px solid var(--line);
    padding: 0;
  }

  .corner {
    padding: var(--sp-2) var(--sp-3);
    background: var(--bg-sunk);
    color: var(--text-3);
    font-weight: 400;
    font-size: var(--fs-xs);
    text-align: left;
  }

  .col-head {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    padding: var(--sp-2);
    font-size: var(--fs-xs);
    font-family: var(--font-mono);
  }

  .row-head {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
    padding: var(--sp-2) var(--sp-3);
    background: var(--surface);
    font-weight: 500;
    white-space: nowrap;
    text-align: left;
  }

  .swatch {
    width: 10px;
    height: 10px;
    border-radius: var(--r-1);
    flex: none;
  }

  .self {
    text-align: center;
    color: var(--text-3);
    background: var(--bg-sunk);
    width: 48px;
    height: 38px;
  }

  .cell-td {
    width: 48px;
    height: 38px;
  }

  .cell {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    border: 0;
    background: transparent;
    color: var(--text-3);
    font-family: var(--font-mono);
    font-weight: 700;
    transition: background var(--t-fast) var(--ease);
  }

  .cell:hover {
    background: var(--raised-2);
  }

  .cell.ally {
    background: rgba(95, 184, 120, 0.22);
    color: var(--ok);
  }

  .cell.competitor {
    background: var(--alert-soft);
    color: var(--alert);
  }

  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-4);
    font-size: var(--fs-xs);
    color: var(--text-2);
  }

  .leg-box {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 20px;
    height: 20px;
    margin-right: var(--sp-1);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    font-family: var(--font-mono);
  }

  .leg-box.ally {
    border-color: var(--ok);
    color: var(--ok);
  }

  .leg-box.competitor {
    border-color: var(--alert);
    color: var(--alert);
  }

  .explicit-list h3 {
    margin-bottom: var(--sp-2);
    font-size: var(--fs-lg);
  }

  .sel-sm {
    min-height: 30px;
    padding: 0 var(--sp-2);
    font-size: var(--fs-xs);
  }
</style>
