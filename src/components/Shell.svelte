<script lang="ts">
  import { regimeMood } from '../engine/seats.ts';
  import { SECTIONS, isReady, sectionById } from '../lib/sections.ts';
  import { sound } from '../lib/sound.ts';
  import { app } from '../lib/stores/app.svelte.ts';
  import { world } from '../lib/stores/world.svelte.ts';
  import AnalyticsScreen from '../screens/AnalyticsScreen.svelte';
  import ArchiveScreen from '../screens/ArchiveScreen.svelte';
  import CampaignScreen from '../screens/CampaignScreen.svelte';
  import Dashboard from '../screens/Dashboard.svelte';
  import ElectionScreen from '../screens/ElectionScreen.svelte';
  import HallScreen from '../screens/HallScreen.svelte';
  import MapScreen from '../screens/MapScreen.svelte';
  import Locked from '../screens/Locked.svelte';
  import Registry from '../screens/Registry.svelte';
  import CommandPalette from './CommandPalette.svelte';
  import MaintenanceDialog from './MaintenanceDialog.svelte';
  import NavRail from './NavRail.svelte';
  import SectionHelpDialog from './SectionHelpDialog.svelte';
  import ShortcutsDialog from './ShortcutsDialog.svelte';
  import StatusBar from './StatusBar.svelte';
  import TourOverlay from './TourOverlay.svelte';
  import UpdateBanner from './UpdateBanner.svelte';
  import Icon from '../lib/ui/Icon.svelte';

  const data = $derived(world.data);

  function inEditable(target: EventTarget | null): boolean {
    return target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
  }

  /** Глобальні гарячі клавіші: палітра команд, Undo/Redo, перемикання розділів, теми, звуку й довідка. */
  function onKeydown(event: KeyboardEvent): void {
    const key = event.key.toLowerCase();

    // Під час активного туру клавіші обробляє TourOverlay.
    if (app.tourOpen) return;

    // F1 відкриває контекстну довідку для активної вкладки (крім полів вводу).
    if (event.key === 'F1' && !event.ctrlKey && !event.metaKey && !event.altKey && !inEditable(event.target)) {
      event.preventDefault();
      app.openHelp();
      return;
    }

    // Ctrl/Cmd+K працює всюди як стандартна палітра команд.
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && key === 'k') {
      event.preventDefault();
      app.paletteOpen = !app.paletteOpen;
      sound.play('click');
      return;
    }

    // Alt+1..9/0 — швидкий перехід до розділів.
    if (event.altKey && !event.ctrlKey && !event.metaKey && /^[0-9]$/.test(event.key)) {
      const idx = event.key === '0' ? 9 : Number(event.key) - 1;
      const target = SECTIONS[idx];
      if (target && isReady(target)) {
        event.preventDefault();
        app.section = target.id;
        sound.play('click');
      }
      return;
    }

    if ((event.ctrlKey || event.metaKey) && !event.altKey) {
      if (event.shiftKey && key === 't') {
        event.preventDefault();
        void app.toggleTheme();
        return;
      }
      if (event.shiftKey && key === 'm') {
        event.preventDefault();
        void app.toggleSound();
        return;
      }
      if (inEditable(event.target)) return;
      if (key === 'z' && !event.shiftKey) {
        event.preventDefault();
        void world.undo();
        sound.play('undo');
      } else if ((key === 'z' && event.shiftKey) || key === 'y') {
        event.preventDefault();
        void world.redo();
        sound.play('click');
      }
      return;
    }

    if (!event.ctrlKey && !event.metaKey && !event.altKey && event.key === '?' && !inEditable(event.target)) {
      event.preventDefault();
      app.shortcutsOpen = !app.shortcutsOpen;
    }
  }
  const section = $derived(sectionById(app.section));

  // Режим держави змінює оформлення всього вікна через data-regime (див. styles/tokens.css).
  $effect(() => {
    const state = data?.state;
    document.documentElement.dataset.regime = state ? regimeMood(state.regime, state.securityState) : 'democracy';
    return () => {
      document.documentElement.dataset.regime = 'democracy';
    };
  });
</script>

<svelte:window onkeydown={onKeydown} />

{#if data}
  <div class="shell">
    <NavRail />
    <main class="main" id="main">
      <button
        type="button"
        class="help-fab"
        data-tour="help-btn"
        title={`${app.t('help.button')} (F1)`}
        aria-label={`${app.t('help.button')} (F1)`}
        onclick={() => app.openHelp()}
      >
        <Icon name="help" size={16} />
        <span>{app.t('help.button')}</span>
      </button>
      {#if section.id === 'dashboard'}
        <Dashboard {data} />
      {:else if section.id === 'chamber'}
        <ElectionScreen kind="parliament" {data} />
      {:else if section.id === 'senate'}
        <ElectionScreen kind="senate" {data} />
      {:else if section.id === 'head'}
        <ElectionScreen kind="presidential" {data} />
      {:else if section.id === 'votes'}
        <HallScreen {data} />
      {:else if section.id === 'map'}
        <MapScreen {data} />
      {:else if section.id === 'registry'}
        <Registry {data} />
      {:else if section.id === 'archive'}
        <ArchiveScreen {data} />
      {:else if section.id === 'analytics'}
        <AnalyticsScreen {data} />
      {:else if section.id === 'campaign'}
        <CampaignScreen {data} />
      {:else}
        <Locked {section} />
      {/if}
    </main>
    <StatusBar />
  </div>
  <MaintenanceDialog />
  <CommandPalette />
  <ShortcutsDialog />
  <SectionHelpDialog />
  <TourOverlay />
  <UpdateBanner />
{/if}

<style>
  .shell {
    display: grid;
    grid-template-columns: var(--rail-width) minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr) var(--status-height);
    grid-template-areas:
      'rail main'
      'status status';
    height: 100%;
  }

  .shell > :global(.rail) {
    grid-area: rail;
  }

  .main {
    position: relative;
    grid-area: main;
    min-width: 0;
    overflow: auto;
  }

  .help-fab {
    position: fixed;
    top: var(--sp-3);
    right: var(--sp-4);
    z-index: 40;
    display: inline-flex;
    align-items: center;
    gap: var(--sp-1);
    min-height: 30px;
    padding: 0 var(--sp-3);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    background: var(--raised);
    color: var(--text-2);
    font-size: var(--fs-xs);
    font-weight: 500;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.22);
    transition: border-color var(--t-fast) var(--ease), color var(--t-fast) var(--ease), background var(--t-fast) var(--ease);
  }

  .help-fab:hover {
    border-color: var(--accent);
    color: var(--text);
    background: var(--raised-2);
  }

  .shell > :global(.status) {
    grid-area: status;
  }
</style>
