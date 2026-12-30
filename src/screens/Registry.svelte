<script lang="ts">
  import MapEditor from '../components/MapEditor.svelte';
  import PartiesEditor from '../components/PartiesEditor.svelte';
  import PeopleEditor from '../components/PeopleEditor.svelte';
  import RegionsEditor from '../components/RegionsEditor.svelte';
  import RelationsEditor from '../components/RelationsEditor.svelte';
  import ScenarioPanel from '../components/ScenarioPanel.svelte';
  import type { WorldData } from '../engine/types.ts';

  interface Props {
    data: WorldData;
  }

  let { data }: Props = $props();

  type Tab = 'parties' | 'people' | 'regions' | 'relations' | 'map' | 'scenarios';

  let tab = $state<Tab>('parties');

  const tabs = $derived<{ id: Tab; label: string; count?: number }[]>([
    { id: 'parties', label: 'Партії', count: data.parties.length },
    { id: 'people', label: 'Політики', count: data.people.length },
    { id: 'regions', label: 'Регіони', count: data.regions.length },
    { id: 'relations', label: 'Стосунки', count: data.relations.length },
    { id: 'map', label: 'Редактор карти', count: data.shapes.length },
    { id: 'scenarios', label: 'Сценарії' },
  ]);

  function onTabKey(event: KeyboardEvent): void {
    const order = tabs.map((item) => item.id);
    const index = order.indexOf(tab);
    if (event.key === 'ArrowRight') tab = order[(index + 1) % order.length] ?? tab;
    else if (event.key === 'ArrowLeft') tab = order[(index - 1 + order.length) % order.length] ?? tab;
    else return;
    event.preventDefault();
  }
</script>

<div class="registry">
  <header class="head">
    <h1>Реєстр і сценарії</h1>
    <p class="muted">
      Редагування партій, політиків, регіонів, стосунків та контурів карти. Усі зміни записуються в журнал дій (Undo/Redo — Ctrl+Z).
      Імпорт та експорт самодостатніх файлів <code>.zenscenario</code> доступний у вкладці «Сценарії».
    </p>
  </header>

  <div class="tabs" role="tablist" aria-label="Розділи реєстру" tabindex="-1" onkeydown={onTabKey}>
    {#each tabs as item (item.id)}
      <button
        type="button"
        role="tab"
        id={`tab-${item.id}`}
        aria-selected={tab === item.id}
        aria-controls={`panel-${item.id}`}
        tabindex={tab === item.id ? 0 : -1}
        onclick={() => (tab = item.id)}
      >
        {item.label}
        {#if item.count !== undefined}
          <span class="num count">{item.count}</span>
        {/if}
      </button>
    {/each}
  </div>

  <div class="panel" role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
    {#if tab === 'parties'}
      <PartiesEditor {data} />
    {:else if tab === 'people'}
      <PeopleEditor {data} />
    {:else if tab === 'regions'}
      <RegionsEditor {data} />
    {:else if tab === 'relations'}
      <RelationsEditor {data} />
    {:else if tab === 'map'}
      <MapEditor {data} />
    {:else}
      <ScenarioPanel {data} />
    {/if}
  </div>
</div>

<style>
  .registry {
    padding: var(--sp-6) var(--sp-6) var(--sp-7);
  }

  .head {
    margin-bottom: var(--sp-5);
  }

  h1 {
    font-size: var(--fs-2xl);
  }

  .head p {
    margin-top: var(--sp-2);
    max-width: 820px;
  }

  code {
    font-family: var(--font-mono);
    font-size: var(--fs-xs);
    padding: 0 4px;
    background: var(--bg-sunk);
    border: 1px solid var(--line);
    border-radius: var(--r-1);
  }

  .tabs {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-1);
    border-bottom: 1px solid var(--line-strong);
  }

  .tabs button {
    position: relative;
    padding: var(--sp-2) var(--sp-4);
    border: 0;
    background: transparent;
    color: var(--text-2);
    font-weight: 500;
    white-space: nowrap;
  }

  .tabs button:hover {
    color: var(--text);
  }

  .tabs button[aria-selected='true'] {
    color: var(--text);
  }

  .tabs button[aria-selected='true']::after {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    bottom: -1px;
    height: 2px;
    background: var(--accent);
  }

  .count {
    margin-left: var(--sp-1);
    color: var(--text-3);
    font-size: var(--fs-xs);
  }

  .panel {
    padding-top: var(--sp-4);
  }
</style>
