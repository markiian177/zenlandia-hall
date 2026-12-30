<script lang="ts">
  import { app } from '../lib/stores/app.svelte.ts';
  import Icon from '../lib/ui/Icon.svelte';

  let element = $state<HTMLDialogElement>();

  $effect(() => {
    if (!element) return;
    if (app.shortcutsOpen && !element.open) element.showModal();
    if (!app.shortcutsOpen && element.open) element.close();
  });

  function close(): void {
    app.shortcutsOpen = false;
  }

  const rows = $derived([
    { keys: 'Ctrl + K', desc: app.t('shortcuts.palette') },
    { keys: 'Ctrl + Z', desc: app.t('shortcuts.undo') },
    { keys: 'Ctrl + Shift + Z', desc: app.t('shortcuts.redo') },
    { keys: 'Alt + 1…9 / 0', desc: app.t('shortcuts.nav') },
    { keys: 'Ctrl + Shift + T', desc: app.t('shortcuts.theme') },
    { keys: 'Ctrl + Shift + M', desc: app.t('shortcuts.sound') },
    { keys: 'F1', desc: app.t('shortcuts.helpTab') },
    { keys: '?', desc: app.t('shortcuts.help') },
  ]);
</script>

<dialog bind:this={element} class="dlg" onclose={close} aria-labelledby="shortcuts-title">
  <header>
    <h2 id="shortcuts-title">{app.t('shortcuts.title')}</h2>
    <button class="btn btn-icon btn-quiet" type="button" aria-label={app.t('shortcuts.close')} onclick={close}>
      <Icon name="close" size={18} />
    </button>
  </header>

  <table class="ledger">
    <tbody>
      {#each rows as row (row.keys)}
        <tr>
          <td class="keys-cell"><kbd>{row.keys}</kbd></td>
          <td>{row.desc}</td>
        </tr>
      {/each}
    </tbody>
  </table>

  <div class="foot">
    <button class="btn btn-primary" type="button" onclick={close}>{app.t('shortcuts.close')}</button>
  </div>
</dialog>

<style>
  .dlg {
    width: min(500px, calc(100vw - 32px));
    padding: var(--sp-5);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    background: var(--raised);
    color: var(--text);
  }

  .dlg::backdrop {
    background: var(--scrim);
  }

  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: var(--sp-3);
  }

  h2 {
    font-size: var(--fs-xl);
  }

  .keys-cell {
    width: 170px;
    white-space: nowrap;
  }

  kbd {
    padding: 2px 8px;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    background: var(--bg-sunk);
    font-family: var(--font-mono);
    font-size: var(--fs-xs);
  }

  .foot {
    display: flex;
    justify-content: flex-end;
    margin-top: var(--sp-4);
  }
</style>
