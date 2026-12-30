<script lang="ts">
  import { fmtTime } from '../lib/format.ts';
  import { sound } from '../lib/sound.ts';
  import { app } from '../lib/stores/app.svelte.ts';
  import { updater } from '../lib/stores/updater.svelte.ts';
  import { world } from '../lib/stores/world.svelte.ts';
  import Icon from '../lib/ui/Icon.svelte';

  const worldState = $derived(world.data?.state ?? null);
  const regimeText = $derived(
    worldState?.regime === 'authoritarian' ? app.t('status.regime.authoritarian') : app.t('status.regime.democracy'),
  );
  const securityText = $derived(
    worldState?.securityState === 'martial'
      ? app.t('status.security.martial')
      : worldState?.securityState === 'emergency'
        ? app.t('status.security.emergency')
        : app.t('status.security.peace'),
  );
</script>

<footer class="status" data-tour="status">
  <span class="item">
    <Icon name="database" size={14} />
    {world.countryName || world.active?.name}
  </span>
  {#if worldState}
    <span class="item">{regimeText}</span>
    <span class="item">{securityText}</span>
    {#if worldState.worldDate}
      <button class="item action num" type="button" onclick={() => (app.section = 'campaign')}>
        <Icon name="calendar" size={13} />
        {worldState.worldDate}
      </button>
    {/if}
    {#if worldState.regime === 'authoritarian'}
      <span class="item stamp">{app.t('status.unconstitutional')}</span>
    {/if}
  {/if}
  <span class="spacer"></span>
  <button
    class="item action"
    type="button"
    disabled={!world.journal.canUndo}
    title={world.journal.undoLabel ? `${app.t('status.undo')}: ${world.journal.undoLabel} (Ctrl+Z)` : app.t('status.nothingUndo')}
    onclick={() => {
      void world.undo();
      sound.play('undo');
    }}>{app.t('status.undo')}</button
  >
  <button
    class="item action"
    type="button"
    disabled={!world.journal.canRedo}
    title={world.journal.redoLabel ? `${app.t('status.redo')}: ${world.journal.redoLabel} (Ctrl+Shift+Z)` : app.t('status.nothingRedo')}
    onclick={() => {
      void world.redo();
      sound.play('click');
    }}>{app.t('status.redo')}</button
  >
  <span class="item faint">{app.t('status.autosave')}</span>
  <span class="item">
    {#if world.lastBackupAt !== null}
      {app.t('status.backupAt')} <span class="num">{fmtTime(world.lastBackupAt)}</span>
    {:else}
      {app.t('status.noBackup')}
    {/if}
  </span>
  <button class="item action" type="button" onclick={() => void world.openMaintenance()}>{app.t('status.maintenance')}</button>
  {#if updater.currentVersion || updater.hasUpdate}
    <button
      class="item action num"
      class:update-ready={updater.hasUpdate}
      type="button"
      disabled={updater.busy}
      title={updater.hasUpdate
        ? `${app.t('updater.updateAvailableShort')}: v${updater.availableVersion}`
        : app.t('updater.checkTitle')}
      onclick={() => {
        if (updater.hasUpdate) {
          updater.reopenBanner();
        } else {
          void updater.checkForUpdates(true);
        }
      }}
    >
      <Icon name={updater.hasUpdate ? 'download' : 'refresh'} size={13} />
      {#if updater.currentVersion}
        v{updater.currentVersion}
      {/if}
      {#if updater.hasUpdate}
        → v{updater.availableVersion}
      {/if}
    </button>
  {/if}
</footer>

<style>
  .status {
    display: flex;
    align-items: stretch;
    height: var(--status-height);
    background: var(--surface);
    border-top: 1px solid var(--line);
    font-size: var(--fs-xs);
    color: var(--text-2);
  }

  .item {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-2);
    padding: 0 var(--sp-3);
    white-space: nowrap;
  }

  .item + .item {
    border-left: 1px solid var(--line);
  }

  .spacer {
    flex: 1;
  }

  .stamp {
    color: var(--alert);
    font-weight: 600;
  }

  .action {
    border-top: 0;
    border-right: 0;
    border-bottom: 0;
    background: transparent;
    color: var(--text);
  }

  .action:hover:not(:disabled) {
    background: var(--raised);
  }

  .action:disabled {
    color: var(--text-3);
  }

  .update-ready {
    color: var(--accent);
    font-weight: 600;
  }
</style>
