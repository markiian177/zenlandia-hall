<script lang="ts">
  import { SECTIONS, isReady } from '../lib/sections.ts';
  import type { SectionId } from '../lib/sections.ts';
  import { sound } from '../lib/sound.ts';
  import { app } from '../lib/stores/app.svelte.ts';
  import { updater } from '../lib/stores/updater.svelte.ts';
  import { world } from '../lib/stores/world.svelte.ts';
  import Icon from '../lib/ui/Icon.svelte';
  import type { IconName } from '../lib/ui/icons.ts';
  import type { TranslationKey } from '../lib/i18n.ts';

  interface Command {
    id: string;
    group: 'nav' | 'actions';
    label: string;
    icon: IconName;
    shortcut?: string;
    disabled?: boolean;
    run: () => void | Promise<void>;
  }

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
  let inputEl = $state<HTMLInputElement>();
  let query = $state('');
  let activeIndex = $state(0);

  $effect(() => {
    if (!element) return;
    if (app.paletteOpen && !element.open) {
      query = '';
      activeIndex = 0;
      element.showModal();
      setTimeout(() => inputEl?.focus(), 0);
    }
    if (!app.paletteOpen && element.open) {
      element.close();
    }
  });

  const allCommands = $derived.by<Command[]>(() => {
    const navCmds: Command[] = SECTIONS.filter(isReady).map((sec, idx) => ({
      id: `nav:${sec.id}`,
      group: 'nav',
      label: sec.id === 'head' && world.data ? world.data.state.headOfStateTitle : app.t(NAV_KEYS[sec.id]),
      icon: sec.icon,
      shortcut: `Alt+${idx === 9 ? 0 : idx + 1}`,
      run: () => {
        app.section = sec.id;
        sound.play('click');
      },
    }));

    const actionCmds: Command[] = [
      {
        id: 'act:undo',
        group: 'actions',
        label: world.journal.undoLabel ? `${app.t('status.undo')}: ${world.journal.undoLabel}` : app.t('status.undo'),
        icon: 'back',
        shortcut: 'Ctrl+Z',
        disabled: !world.journal.canUndo,
        run: async () => {
          await world.undo();
          sound.play('undo');
        },
      },
      {
        id: 'act:redo',
        group: 'actions',
        label: world.journal.redoLabel ? `${app.t('status.redo')}: ${world.journal.redoLabel}` : app.t('status.redo'),
        icon: 'check',
        shortcut: 'Ctrl+Shift+Z',
        disabled: !world.journal.canRedo,
        run: async () => {
          await world.redo();
          sound.play('click');
        },
      },
      {
        id: 'act:backup',
        group: 'actions',
        label: app.t('palette.backup'),
        icon: 'database',
        run: async () => {
          await world.backupNow();
          sound.play('success');
        },
      },
      {
        id: 'act:maintenance',
        group: 'actions',
        label: app.t('palette.maintenance'),
        icon: 'folder',
        run: () => world.openMaintenance(),
      },
      {
        id: 'act:theme',
        group: 'actions',
        label: app.t('palette.toggleTheme'),
        icon: app.theme === 'night' ? 'sun' : 'moon',
        shortcut: 'Ctrl+Shift+T',
        run: () => app.toggleTheme(),
      },
      {
        id: 'act:sound',
        group: 'actions',
        label: app.t('palette.toggleSound'),
        icon: app.soundEnabled ? 'volumeOn' : 'volumeOff',
        shortcut: 'Ctrl+Shift+M',
        run: () => app.toggleSound(),
      },
      {
        id: 'act:locale',
        group: 'actions',
        label: app.t('palette.toggleLocale'),
        icon: 'globe',
        run: () => app.toggleLocale(),
      },
      {
        id: 'act:help',
        group: 'actions',
        label: app.t('palette.openHelp'),
        icon: 'help',
        shortcut: 'F1',
        run: () => app.openHelp(),
      },
      {
        id: 'act:tour',
        group: 'actions',
        label: app.t('palette.startTour'),
        icon: 'play',
        run: () => app.startTour(),
      },
      {
        id: 'act:shortcuts',
        group: 'actions',
        label: app.t('palette.shortcuts'),
        icon: 'keyboard',
        shortcut: '?',
        run: () => {
          app.shortcutsOpen = true;
        },
      },
      {
        id: 'act:checkUpdates',
        group: 'actions',
        label: app.t('palette.checkUpdates'),
        icon: 'refresh',
        disabled: updater.busy,
        run: () => {
          void updater.checkForUpdates(true);
        },
      },
    ];

    return [...navCmds, ...actionCmds];
  });

  const filtered = $derived.by(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allCommands;
    return allCommands.filter((cmd) => cmd.label.toLowerCase().includes(q) || (cmd.shortcut?.toLowerCase().includes(q) ?? false));
  });

  $effect(() => {
    if (activeIndex >= filtered.length) activeIndex = Math.max(0, filtered.length - 1);
  });

  function close(): void {
    app.paletteOpen = false;
  }

  function execute(cmd: Command): void {
    if (cmd.disabled) return;
    close();
    void cmd.run();
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (filtered.length > 0) activeIndex = (activeIndex + 1) % filtered.length;
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (filtered.length > 0) activeIndex = (activeIndex - 1 + filtered.length) % filtered.length;
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const target = filtered[activeIndex];
      if (target) execute(target);
    }
  }
</script>

<dialog bind:this={element} class="palette" onclose={close} aria-label={app.t('palette.title')}>
  <div class="box">
    <div class="search-row">
      <Icon name="command" size={16} />
      <input
        bind:this={inputEl}
        type="text"
        class="search-input"
        placeholder={app.t('palette.placeholder')}
        bind:value={query}
        onkeydown={onKeydown}
      />
      <button class="btn btn-icon btn-quiet" type="button" aria-label={app.t('shortcuts.close')} onclick={close}>
        <Icon name="close" size={16} />
      </button>
    </div>

    <ul class="list" role="listbox" aria-label={app.t('palette.title')}>
      {#each filtered as cmd, idx (cmd.id)}
        <li role="option" aria-selected={idx === activeIndex}>
          <button
            type="button"
            class="row"
            class:active={idx === activeIndex}
            disabled={cmd.disabled}
            onpointerenter={() => (activeIndex = idx)}
            onclick={() => execute(cmd)}
          >
            <Icon name={cmd.icon} size={16} />
            <span class="label">{cmd.label}</span>
            <span class="group faint">{cmd.group === 'nav' ? app.t('palette.groupNav') : app.t('palette.groupActions')}</span>
            {#if cmd.shortcut}
              <kbd>{cmd.shortcut}</kbd>
            {/if}
          </button>
        </li>
      {:else}
        <li class="empty muted">{app.t('palette.empty')}</li>
      {/each}
    </ul>

    <footer class="hint faint">{app.t('palette.hint')}</footer>
  </div>
</dialog>

<style>
  .palette {
    width: min(580px, calc(100vw - 32px));
    padding: 0;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    background: var(--raised);
    color: var(--text);
  }

  .palette::backdrop {
    background: var(--scrim);
  }

  .box {
    display: flex;
    flex-direction: column;
  }

  .search-row {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
    padding: var(--sp-2) var(--sp-3);
    border-bottom: 1px solid var(--line-strong);
  }

  .search-input {
    flex: 1;
    border: 0;
    background: transparent;
    color: var(--text);
    font-size: var(--fs-md);
    min-height: 36px;
    outline: none;
  }

  .list {
    margin: 0;
    padding: var(--sp-1) 0;
    list-style: none;
    max-height: 340px;
    overflow: auto;
  }

  .row {
    display: flex;
    align-items: center;
    gap: var(--sp-3);
    width: 100%;
    padding: var(--sp-2) var(--sp-4);
    border: 0;
    background: transparent;
    color: var(--text);
    text-align: left;
    font-size: var(--fs-sm);
  }

  .row.active:not(:disabled) {
    background: var(--accent-soft);
  }

  .row:disabled {
    opacity: 0.45;
  }

  .label {
    flex: 1;
  }

  .group {
    font-size: var(--fs-xs);
  }

  kbd {
    padding: 1px 6px;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    background: var(--bg-sunk);
    color: var(--text-2);
    font-family: var(--font-mono);
    font-size: var(--fs-xs);
  }

  .empty {
    padding: var(--sp-5);
    text-align: center;
    font-size: var(--fs-sm);
  }

  .hint {
    padding: var(--sp-2) var(--sp-4);
    border-top: 1px solid var(--line);
    font-size: var(--fs-xs);
  }
</style>
