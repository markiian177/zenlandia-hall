<script lang="ts">
  import { formatBytes } from '../lib/updater-utils.ts';
  import { app } from '../lib/stores/app.svelte.ts';
  import { updater } from '../lib/stores/updater.svelte.ts';
  import Icon from '../lib/ui/Icon.svelte';

  const progressText = $derived.by(() => {
    if (updater.progress !== null) return `${updater.progress}%`;
    if (updater.downloadedBytes > 0) return formatBytes(updater.downloadedBytes);
    return app.t('updater.downloading');
  });
</script>

{#if updater.visible && updater.availableVersion}
  <div class="banner" role="status" aria-live="polite" aria-label={app.t('updater.availableTitle')}>
    <div class="head">
      <div class="title-wrap">
        <span class="badge">v{updater.availableVersion}</span>
        <strong>{app.t('updater.availableTitle')}</strong>
      </div>
      {#if updater.status !== 'downloading'}
        <button
          type="button"
          class="btn btn-icon btn-quiet close-btn"
          aria-label={app.t('updater.close')}
          onclick={() => updater.dismiss()}
        >
          <Icon name="close" size={14} />
        </button>
      {/if}
    </div>

    <p class="body">
      {#if updater.status === 'downloading'}
        {app.t('updater.downloading')}
        {#if updater.totalBytes !== null}
          <span class="num faint">({formatBytes(updater.downloadedBytes)} / {formatBytes(updater.totalBytes)})</span>
        {/if}
      {:else if updater.status === 'ready'}
        {app.t('updater.ready')}
      {:else if updater.status === 'error' && updater.errorMessage}
        <span class="err">{updater.errorMessage}</span>
      {:else}
        {app.t('updater.availableBody')}
        {#if updater.currentVersion}
          <span class="num faint">(v{updater.currentVersion} → v{updater.availableVersion})</span>
        {/if}
      {/if}
    </p>

    {#if updater.releaseNotes && updater.status === 'available'}
      <details class="notes">
        <summary>{app.t('updater.releaseNotes')}</summary>
        <pre>{updater.releaseNotes}</pre>
      </details>
    {/if}

    {#if updater.status === 'downloading'}
      <div class="progress-wrap" aria-label={app.t('updater.downloading')}>
        <div
          class="progress-bar"
          class:indeterminate={updater.progress === null}
          style={updater.progress !== null ? `width: ${updater.progress}%` : undefined}
        ></div>
      </div>
      <div class="progress-meta num faint">{progressText}</div>
    {:else}
      <div class="actions">
        {#if updater.status === 'ready'}
          <button type="button" class="btn btn-primary" onclick={() => void updater.relaunchApp()}>
            <Icon name="refresh" size={14} />
            {app.t('updater.relaunch')}
          </button>
        {:else}
          <button type="button" class="btn btn-primary" onclick={() => void updater.downloadAndInstall()}>
            <Icon name="download" size={14} />
            {updater.status === 'error' ? app.t('updater.retry') : app.t('updater.installNow')}
          </button>
        {/if}
        <button type="button" class="btn" onclick={() => updater.dismiss()}>
          {app.t('updater.later')}
        </button>
      </div>
    {/if}
  </div>
{/if}

<style>
  .banner {
    position: fixed;
    left: calc(var(--rail-width) + var(--sp-4));
    bottom: calc(var(--status-height) + var(--sp-4));
    z-index: 850;
    width: min(390px, calc(100vw - var(--rail-width) - 32px));
    padding: var(--sp-3) var(--sp-4);
    border: 1px solid var(--line-strong);
    border-left: 3px solid var(--accent);
    border-radius: var(--r-1);
    background: var(--raised-2);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
    animation: slide-in var(--t-mid) var(--ease);
  }

  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sp-2);
  }

  .title-wrap {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
    font-size: var(--fs-sm);
    color: var(--text);
  }

  .badge {
    padding: 1px 6px;
    border-radius: var(--r-1);
    background: var(--accent-soft);
    border: 1px solid var(--accent);
    color: var(--accent);
    font-family: var(--font-mono);
    font-size: var(--fs-xs);
    font-weight: 600;
  }

  .close-btn {
    min-width: 24px;
    min-height: 24px;
  }

  .body {
    margin: 0;
    font-size: var(--fs-xs);
    color: var(--text-2);
    line-height: 1.45;
  }

  .err {
    color: var(--alert);
  }

  .notes {
    font-size: var(--fs-xs);
    color: var(--text-2);
  }

  .notes summary {
    cursor: pointer;
    user-select: none;
  }

  .notes pre {
    margin: var(--sp-1) 0 0;
    padding: var(--sp-2);
    max-height: 110px;
    overflow: auto;
    border: 1px solid var(--line);
    border-radius: var(--r-1);
    background: var(--bg-sunk);
    font-family: var(--font-mono);
    font-size: 11px;
    white-space: pre-wrap;
  }

  .progress-wrap {
    height: 6px;
    border-radius: var(--r-1);
    background: var(--bg-sunk);
    border: 1px solid var(--line);
    overflow: hidden;
  }

  .progress-bar {
    height: 100%;
    background: var(--accent);
    transition: width 140ms linear;
  }

  .progress-bar.indeterminate {
    width: 35%;
    animation: slide 1.1s ease-in-out infinite;
  }

  .progress-meta {
    text-align: right;
    font-size: 11px;
  }

  .actions {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
    margin-top: var(--sp-1);
  }

  @keyframes slide-in {
    from {
      opacity: 0;
      transform: translateY(8px);
    }
  }

  @keyframes slide {
    0% {
      transform: translateX(-100%);
    }
    100% {
      transform: translateX(300%);
    }
  }
</style>
