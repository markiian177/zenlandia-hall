<script lang="ts">
  import { app } from '../lib/stores/app.svelte.ts';
  import { world } from '../lib/stores/world.svelte.ts';
  import Icon from '../lib/ui/Icon.svelte';

  const validWorlds = $derived(world.worlds.filter((w) => w.error === null));
  const working = $derived(world.busy !== null);

  let sourceId = $state('');
  let newName = $state('');
  let newCountryName = $state('');
  let mode = $state<'clean' | 'full'>('clean');

  $effect(() => {
    if (!sourceId && validWorlds[0]) {
      sourceId = validWorlds[0].id;
      if (!newName) newName = `${validWorlds[0].name} (новий старт)`;
    }
  });

  function onSourceChange(): void {
    const info = validWorlds.find((w) => w.id === sourceId);
    if (info) {
      newName = mode === 'clean' ? `${info.name} (новий старт)` : `${info.name} (копія)`;
    }
  }

  function submit(event: SubmitEvent): void {
    event.preventDefault();
    if (!sourceId) return;
    void world.cloneWorldWithOptions(sourceId, {
      newName,
      countryName: newCountryName.trim() || undefined,
      clean: mode === 'clean',
      openAfter: true,
    });
  }
</script>

{#if validWorlds.length === 0}
  <p class="muted empty">{app.t('clone.empty')}</p>
{:else}
  <form class="clone-form" onsubmit={submit}>
    <label class="field">
      <span>{app.t('clone.source')}</span>
      <select class="input" bind:value={sourceId} onchange={onSourceChange} disabled={working}>
        {#each validWorlds as info (info.id)}
          <option value={info.id}>{info.name}</option>
        {/each}
      </select>
    </label>

    <label class="field">
      <span>{app.t('clone.newWorldName')}</span>
      <input class="input" type="text" bind:value={newName} maxlength="80" required disabled={working} />
    </label>

    <label class="field">
      <span>{app.t('clone.newCountryName')}</span>
      <input class="input" type="text" bind:value={newCountryName} maxlength="80" disabled={working} />
    </label>

    <fieldset class="modes">
      <legend>{app.t('clone.modeLabel')}</legend>
      <label class="mode-opt" class:selected={mode === 'clean'}>
        <input type="radio" name="clone-mode" value="clean" bind:group={mode} onchange={onSourceChange} disabled={working} />
        <span>
          <strong>{app.t('clone.clean')}</strong>
          <small class="muted">{app.t('clone.cleanDesc')}</small>
        </span>
      </label>
      <label class="mode-opt" class:selected={mode === 'full'}>
        <input type="radio" name="clone-mode" value="full" bind:group={mode} onchange={onSourceChange} disabled={working} />
        <span>
          <strong>{app.t('clone.full')}</strong>
          <small class="muted">{app.t('clone.fullDesc')}</small>
        </span>
      </label>
    </fieldset>

    <button class="btn btn-primary" type="submit" disabled={working || !sourceId}>
      <Icon name="copy" size={16} />
      {app.t('clone.submit')}
    </button>
  </form>
{/if}

<style>
  .clone-form {
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
  }

  .empty {
    padding: var(--sp-3) 0;
    font-size: var(--fs-sm);
  }

  .modes {
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
    margin: 0;
    padding: 0;
    border: 0;
  }

  legend {
    margin-bottom: var(--sp-1);
    color: var(--text-2);
    font-size: var(--fs-sm);
  }

  .mode-opt {
    display: flex;
    align-items: flex-start;
    gap: var(--sp-2);
    padding: var(--sp-3);
    border: 1px solid var(--line);
    border-radius: var(--r-1);
    background: var(--bg-sunk);
    cursor: pointer;
  }

  .mode-opt.selected {
    border-color: var(--accent);
    background: var(--accent-soft);
  }

  .mode-opt span {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .mode-opt strong {
    font-size: var(--fs-sm);
  }

  .mode-opt small {
    font-size: var(--fs-xs);
  }
</style>
