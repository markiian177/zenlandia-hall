<script lang="ts">
  import type { TranslationKey } from '../lib/i18n.ts';
  import { SECTIONS, isReady } from '../lib/sections.ts';
  import type { SectionId, SectionMeta } from '../lib/sections.ts';
  import { sound } from '../lib/sound.ts';
  import { app } from '../lib/stores/app.svelte.ts';
  import { world } from '../lib/stores/world.svelte.ts';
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

  const groups = SECTIONS.reduce<SectionMeta[][]>((acc, section) => {
    const bucket = acc[section.group] ?? [];
    bucket.push(section);
    acc[section.group] = bucket;
    return acc;
  }, []);

  function labelOf(section: SectionMeta): string {
    if (section.id === 'head' && world.data) return world.data.state.headOfStateTitle;
    return app.t(NAV_KEYS[section.id]);
  }
</script>

<aside class="rail" data-tour="nav">
  <header class="brand">
    <svg viewBox="-1.1 -1.1 2.2 1.2" aria-hidden="true">
      <path d="M-1 0A1 1 0 0 1 1 0" fill="none" stroke="var(--accent)" stroke-width="0.16" />
      <path d="M-0.6 0A0.6 0.6 0 0 1 0.6 0" fill="none" stroke="var(--text)" stroke-width="0.16" />
    </svg>
    <div>
      <p class="product">{app.t('brand.name')}</p>
      <p class="world" title={world.countryName}>{world.countryName || world.active?.name}</p>
    </div>
  </header>

  <nav aria-label={app.t('nav.label')}>
    {#each groups as group, index (index)}
      <ul>
        {#each group as section (section.id)}
          <li>
            <button
              type="button"
              class="item"
              data-tour={`nav-${section.id}`}
              aria-current={app.section === section.id ? 'page' : undefined}
              onclick={() => {
                app.section = section.id;
                sound.play('click');
              }}
            >
              <Icon name={section.icon} />
              <span class="label">{labelOf(section)}</span>
              {#if !isReady(section)}
                <span class="lock" title={`Відкриється на етапі ${section.stage}`}>
                  <Icon name="lock" size={14} label={`Відкриється на етапі ${section.stage}`} />
                </span>
              {/if}
            </button>
          </li>
        {/each}
      </ul>
    {/each}
  </nav>

  <footer class="foot">
    <button type="button" class="item" onclick={() => (app.paletteOpen = true)} title="Ctrl+K">
      <Icon name="command" />
      <span class="label">{app.t('nav.palette')}</span>
      <kbd class="kbd-hint">^K</kbd>
    </button>
    <button type="button" class="item" onclick={() => void app.toggleSound()} title="Ctrl+Shift+M">
      <Icon name={app.soundEnabled ? 'volumeOn' : 'volumeOff'} />
      <span class="label">{app.soundEnabled ? app.t('nav.soundOn') : app.t('nav.soundOff')}</span>
    </button>
    <button type="button" class="item" onclick={() => void app.toggleLocale()}>
      <Icon name="globe" />
      <span class="label">{app.t('nav.language')}</span>
    </button>
    <button type="button" class="item" onclick={() => (app.shortcutsOpen = true)} title="?">
      <Icon name="keyboard" />
      <span class="label">{app.t('nav.shortcuts')}</span>
    </button>
    <button type="button" class="item" onclick={() => void app.toggleTheme()} title="Ctrl+Shift+T">
      <Icon name={app.theme === 'night' ? 'sun' : 'moon'} />
      <span class="label">{app.theme === 'night' ? app.t('nav.themeDay') : app.t('nav.themeNight')}</span>
    </button>
    <button type="button" class="item" onclick={() => void world.leave()}>
      <Icon name="folder" />
      <span class="label">{app.t('nav.leave')}</span>
    </button>
  </footer>
</aside>

<style>
  .rail {
    display: flex;
    flex-direction: column;
    width: var(--rail-width);
    height: 100%;
    background: var(--surface);
    border-right: 1px solid var(--line);
  }

  .brand {
    display: flex;
    align-items: center;
    gap: var(--sp-3);
    padding: var(--sp-5) var(--sp-4) var(--sp-4);
  }

  .brand svg {
    flex: none;
    width: 44px;
    height: 24px;
  }

  .product {
    font-family: var(--font-doc);
    font-weight: 700;
    font-size: var(--fs-md);
    line-height: 1.2;
  }

  .world {
    max-width: 150px;
    overflow: hidden;
    color: var(--text-2);
    font-size: var(--fs-sm);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  nav {
    flex: 1;
    overflow: auto;
    padding: var(--sp-2) 0;
  }

  ul {
    margin: 0;
    padding: var(--sp-2) 0;
    list-style: none;
  }

  ul + ul {
    border-top: 1px solid var(--line);
  }

  .item {
    position: relative;
    display: flex;
    align-items: center;
    gap: var(--sp-3);
    width: 100%;
    min-height: 38px;
    padding: 0 var(--sp-4);
    border: 0;
    background: transparent;
    color: var(--text-2);
    text-align: left;
    transition: background var(--t-fast) var(--ease), color var(--t-fast) var(--ease);
  }

  .item:hover {
    background: var(--raised);
    color: var(--text);
  }

  .item[aria-current='page'] {
    background: var(--raised);
    color: var(--text);
  }

  .item[aria-current='page']::before {
    content: '';
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    width: 3px;
    background: var(--accent);
  }

  .label {
    flex: 1;
    font-size: var(--fs-sm);
    font-weight: 500;
  }

  .kbd-hint {
    padding: 0 5px;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    color: var(--text-3);
    font-family: var(--font-mono);
    font-size: 0.7rem;
  }

  .lock {
    color: var(--text-3);
  }

  .foot {
    padding: var(--sp-2) 0;
    border-top: 1px solid var(--line);
  }
</style>
