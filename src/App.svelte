<script lang="ts">
  import { onMount } from 'svelte';
  import ConfirmHost from './components/ConfirmHost.svelte';
  import Launcher from './components/Launcher.svelte';
  import Shell from './components/Shell.svelte';
  import ToastHost from './components/ToastHost.svelte';
  import { app } from './lib/stores/app.svelte.ts';
  import { updater } from './lib/stores/updater.svelte.ts';
  import { world } from './lib/stores/world.svelte.ts';

  onMount(() => {
    void (async () => {
      await app.init();
      if (app.tauri) {
        await updater.loadVersion();
        await world.start();
      }
    })();
    return updater.scheduleAutoCheck(3000);
  });
</script>

{#if !app.ready || (app.tauri && world.phase === 'boot')}
  <div class="splash" role="status">Зал підрахунку</div>
{:else if !app.tauri}
  <main class="outside">
    <h1>Потрібен застосунок</h1>
    <p class="muted">
      Сторінку відкрито у звичайному браузері, а світи зберігаються лише у файлах на диску через Tauri. Запустіть програму
      командою <code>npm run tauri dev</code>.
    </p>
  </main>
{:else if world.phase === 'ready'}
  <Shell />
{:else}
  <Launcher />
{/if}

<ConfirmHost />
<ToastHost />

<style>
  .splash {
    display: grid;
    height: 100%;
    place-items: center;
    color: var(--text-3);
    font-family: var(--font-doc);
    font-size: var(--fs-xl);
  }

  .outside {
    max-width: 560px;
    margin: 0 auto;
    padding: var(--sp-8) var(--sp-5);
  }

  .outside p {
    margin-top: var(--sp-3);
  }

  code {
    padding: 1px var(--sp-2);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    background: var(--bg-sunk);
    font-family: var(--font-mono);
    font-size: 0.9em;
  }
</style>
