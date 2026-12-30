<script lang="ts">
  import { SECTION_HELP } from '../lib/help-content.ts';
  import type { TranslationKey } from '../lib/i18n.ts';
  import { SECTIONS } from '../lib/sections.ts';
  import type { SectionId } from '../lib/sections.ts';
  import { app } from '../lib/stores/app.svelte.ts';
  import Icon from '../lib/ui/Icon.svelte';

  const NAV_KEYS: Record<SectionId, TranslationKey> = {
    dashboard: 'nav.dashboard',
    chamber: 'nav.chamber',
    senate: 'nav.senate',
    head: 'nav.head',
    votes: 'nav.votes',
    map: 'nav.map',
    registry: 'nav.registry',
    archive: 'nav.archive',
    analytics: 'nav.analytics',
    campaign: 'nav.campaign',
  };

  let element = $state<HTMLDialogElement>();
  let activeId = $state<SectionId>('dashboard');

  $effect(() => {
    if (!element) return;
    if (app.helpOpen && !element.open) {
      activeId = app.helpSection ?? app.section;
      element.showModal();
    }
    if (!app.helpOpen && element.open) {
      element.close();
    }
  });

  const entry = $derived(SECTION_HELP[activeId][app.locale]);

  function close(): void {
    app.helpOpen = false;
  }

  function restartTour(): void {
    close();
    app.startTour();
  }

  function openShortcuts(): void {
    close();
    app.shortcutsOpen = true;
  }
</script>

<dialog bind:this={element} class="dlg" onclose={close} aria-labelledby="help-title">
  <header class="dlg-head">
    <div>
      <p class="kicker">{app.t('help.title')}</p>
      <h2 id="help-title">{entry.title}</h2>
    </div>
    <button class="btn btn-icon btn-quiet" type="button" aria-label={app.t('help.close')} onclick={close}>
      <Icon name="close" size={18} />
    </button>
  </header>

  <label class="switcher">
    <span class="faint">{app.t('help.switchTab')}</span>
    <select class="input sel-sm" bind:value={activeId} aria-label={app.t('help.switchTab')}>
      {#each SECTIONS as sec (sec.id)}
        <option value={sec.id}>{app.t(NAV_KEYS[sec.id])}</option>
      {/each}
    </select>
  </label>

  <p class="summary">{entry.summary}</p>

  <section class="help-sec">
    <h3>{app.t('help.howTo')}</h3>
    <ol class="steps">
      {#each entry.howTo as step, idx (idx)}
        <li>{step}</li>
      {/each}
    </ol>
  </section>

  <section class="help-sec">
    <h3>{app.t('help.tips')}</h3>
    <ul class="tips">
      {#each entry.tips as tip, idx (idx)}
        <li>{tip}</li>
      {/each}
    </ul>
  </section>

  <footer class="dlg-foot">
    <div class="foot-left">
      <button class="btn" type="button" onclick={restartTour}>
        <Icon name="play" size={15} />
        {app.t('help.restartTour')}
      </button>
      <button class="btn btn-quiet" type="button" onclick={openShortcuts}>
        <Icon name="keyboard" size={15} />
        {app.t('help.openShortcuts')}
      </button>
    </div>
    <button class="btn btn-primary" type="button" onclick={close}>{app.t('help.close')}</button>
  </footer>
</dialog>

<style>
  .dlg {
    width: min(620px, calc(100vw - 32px));
    max-height: calc(100vh - 48px);
    padding: var(--sp-5);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    background: var(--raised);
    color: var(--text);
    overflow: auto;
  }

  .dlg::backdrop {
    background: var(--scrim);
  }

  .dlg-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--sp-3);
    margin-bottom: var(--sp-3);
  }

  .kicker {
    color: var(--accent);
    font-size: var(--fs-xs);
    text-transform: uppercase;
    letter-spacing: 0.06em;
  }

  h2 {
    font-size: var(--fs-xl);
    margin-top: 2px;
  }

  h3 {
    font-size: var(--fs-md);
    margin-bottom: var(--sp-2);
  }

  .switcher {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-2);
    margin-bottom: var(--sp-3);
    font-size: var(--fs-xs);
  }

  .sel-sm {
    min-height: 30px;
    padding: 0 var(--sp-2);
    font-size: var(--fs-xs);
  }

  .summary {
    padding: var(--sp-3);
    border-left: 3px solid var(--accent);
    background: var(--bg-sunk);
    font-size: var(--fs-sm);
    margin-bottom: var(--sp-4);
  }

  .help-sec {
    margin-bottom: var(--sp-4);
  }

  .steps,
  .tips {
    margin: 0;
    padding-left: 1.25rem;
    font-size: var(--fs-sm);
    color: var(--text-2);
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
  }

  .dlg-foot {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--sp-2);
    padding-top: var(--sp-3);
    border-top: 1px solid var(--line);
  }

  .foot-left {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-2);
  }
</style>
