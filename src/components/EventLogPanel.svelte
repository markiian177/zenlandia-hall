<script lang="ts">
  import type { WorldData } from '../engine/types.ts';
  import { fmtDateTime } from '../lib/format.ts';
  import { dialog } from '../lib/stores/dialog.svelte.ts';
  import { toast } from '../lib/stores/toast.svelte.ts';
  import { world } from '../lib/stores/world.svelte.ts';
  import Icon from '../lib/ui/Icon.svelte';
  import { EVENT_KIND_LABEL } from '../services/archive.ts';
  import type { ArchiveEvent, EventKind } from '../services/archive.ts';

  interface Props {
    data: WorldData;
    onOpenElection?: (id: string) => void;
    onOpenVote?: (id: string) => void;
  }

  let { data, onOpenElection, onOpenVote }: Props = $props();

  const ALL_KINDS = Object.keys(EVENT_KIND_LABEL) as EventKind[];

  let events = $state.raw<ArchiveEvent[]>([]);
  let loading = $state(false);
  let search = $state('');
  let pinnedOnly = $state(false);
  let selectedKinds = $state<EventKind[]>([]);
  let composing = $state(false);
  let pubTitle = $state('');
  let pubBody = $state('');
  let pubColor = $state('#2B4C7E');
  let savingPub = $state(false);
  let loadToken = 0;

  async function refresh(): Promise<void> {
    const services = world.services;
    if (!services) return;
    const token = ++loadToken;
    loading = true;
    try {
      const list = await services.archive.listEvents({
        kinds: selectedKinds.length > 0 ? selectedKinds : undefined,
        search,
        pinnedOnly,
        limit: 500,
      });
      if (token === loadToken) events = list;
    } finally {
      if (token === loadToken) loading = false;
    }
  }

  // Перечитує журнал при зміні фільтрів, даних світу або Undo/Redo.
  $effect(() => {
    void data;
    void world.journal;
    void selectedKinds;
    void search;
    void pinnedOnly;
    void refresh();
  });

  function toggleKind(kind: EventKind): void {
    if (selectedKinds.includes(kind)) {
      selectedKinds = selectedKinds.filter((item) => item !== kind);
    } else {
      selectedKinds = [...selectedKinds, kind];
    }
  }

  async function togglePin(entry: ArchiveEvent): Promise<void> {
    const next = !entry.pinned;
    await world.act(async (services) => {
      await services.archive.setPinned(entry.id, next);
      return true;
    });
    await refresh();
  }

  async function removeEvent(entry: ArchiveEvent): Promise<void> {
    const confirmed = await dialog.confirm({
      title: `Видалити запис «${entry.title ?? 'Подія'}»?`,
      message: 'Запис буде прибрано з єдиного журналу. Самі вибори чи голосування в архіві залишаться. Дію можна скасувати (Ctrl+Z).',
      confirmLabel: 'Видалити',
      danger: true,
    });
    if (!confirmed) return;
    const ok = await world.act(async (services) => {
      await services.archive.deleteEvent(entry.id);
      return true;
    });
    if (ok) {
      toast.ok('Запис журналу видалено');
      await refresh();
    }
  }

  async function submitPublication(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    savingPub = true;
    try {
      const id = await world.act((services) => services.archive.addPublication(pubTitle, pubBody, pubColor));
      if (id) {
        toast.ok('Публікацію додано до журналу');
        pubTitle = '';
        pubBody = '';
        composing = false;
        await refresh();
      }
    } finally {
      savingPub = false;
    }
  }
</script>

<div class="log-panel">
  <div class="controls">
    <div class="top-row">
      <input
        class="input search"
        type="search"
        placeholder="Пошук за заголовком, текстом або типом…"
        bind:value={search}
        aria-label="Пошук у журналі подій"
      />
      <label class="check-inline">
        <input type="checkbox" bind:checked={pinnedOnly} />
        <span>Лише закріплені</span>
      </label>
      <button class="btn btn-primary" type="button" onclick={() => (composing = !composing)}>
        <Icon name="plus" size={16} />
        Нова публікація
      </button>
    </div>

    <div class="chips" role="group" aria-label="Фільтр за типом події">
      <button class="chip" class:active={selectedKinds.length === 0} type="button" onclick={() => (selectedKinds = [])}>
        Усі
      </button>
      {#each ALL_KINDS as kind (kind)}
        <button class="chip" class:active={selectedKinds.includes(kind)} type="button" onclick={() => toggleKind(kind)}>
          {EVENT_KIND_LABEL[kind]}
        </button>
      {/each}
    </div>
  </div>

  {#if composing}
    <form class="composer" onsubmit={submitPublication}>
      <h3>Нова публікація в журналі</h3>
      <div class="comp-row">
        <label class="field title-field">
          <span>Заголовок</span>
          <input class="input" type="text" bind:value={pubTitle} maxlength="120" required />
        </label>
        <label class="field color-field">
          <span>Акцент</span>
          <input class="color-input" type="color" bind:value={pubColor} />
        </label>
      </div>
      <label class="field">
        <span>Текст</span>
        <textarea class="input textarea" rows="3" bind:value={pubBody} required placeholder="Офіційне повідомлення, хроніка подій, коментар преси…"></textarea>
      </label>
      <div class="comp-actions">
        <button class="btn" type="button" onclick={() => (composing = false)}>Скасувати</button>
        <button class="btn btn-primary" type="submit" disabled={savingPub}>Опублікувати</button>
      </div>
    </form>
  {/if}

  <p class="faint count-line">
    {#if loading}
      Завантаження…
    {:else}
      Показано записів: <span class="num">{events.length}</span>
    {/if}
  </p>

  {#if !loading && events.length === 0}
    <p class="muted empty">За обраними фільтрами записів не знайдено.</p>
  {:else}
    <ul class="feed">
      {#each events as entry (entry.id)}
        <li class="event-row" class:pinned={entry.pinned} style:border-left-color={entry.color ?? undefined}>
          <div class="meta-col">
            <span class="kind-badge">{EVENT_KIND_LABEL[entry.kind]}</span>
            <span class="faint num time">{fmtDateTime(entry.occurredAt)}</span>
            {#if entry.pinned}
              <span class="pin-badge">закріплено</span>
            {/if}
          </div>

          <div class="body-col">
            {#if entry.title}
              <h3>{entry.title}</h3>
            {/if}
            <p class="muted body-text">{entry.body}</p>
            {#if entry.refKind === 'election' && entry.refId && onOpenElection}
              <button class="btn btn-sm link-btn" type="button" onclick={() => onOpenElection(entry.refId as string)}>
                Відкрити протокол виборів
              </button>
            {:else if entry.refKind === 'vote' && entry.refId && onOpenVote}
              <button class="btn btn-sm link-btn" type="button" onclick={() => onOpenVote(entry.refId as string)}>
                Відкрити протокол голосування
              </button>
            {/if}
          </div>

          <div class="actions-col">
            <button
              class="btn btn-icon btn-quiet"
              class:pin-active={entry.pinned}
              type="button"
              title={entry.pinned ? 'Відкріпити запис' : 'Закріпити запис'}
              aria-label={entry.pinned ? 'Відкріпити запис' : 'Закріпити запис'}
              onclick={() => void togglePin(entry)}
            >
              <Icon name="pin" size={16} />
            </button>
            <button
              class="btn btn-icon btn-quiet btn-danger"
              type="button"
              title="Видалити запис"
              aria-label="Видалити запис"
              onclick={() => void removeEvent(entry)}
            >
              <Icon name="trash" size={16} />
            </button>
          </div>
        </li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .log-panel {
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
  }

  .controls {
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
  }

  .top-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sp-3);
  }

  .search {
    flex: 1 1 280px;
    max-width: 440px;
  }

  .check-inline {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-2);
    font-size: var(--fs-sm);
    color: var(--text-2);
    cursor: pointer;
  }

  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-1);
  }

  .chip {
    min-height: 28px;
    padding: 0 var(--sp-3);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    background: transparent;
    color: var(--text-2);
    font-size: var(--fs-xs);
  }

  .chip:hover {
    color: var(--text);
    background: var(--raised-2);
  }

  .chip.active {
    background: var(--accent-soft);
    border-color: var(--accent);
    color: var(--text);
    font-weight: 600;
  }

  .composer {
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
    padding: var(--sp-4);
    border: 1px solid var(--accent);
    border-radius: var(--r-1);
    background: var(--surface);
  }

  .composer h3 {
    font-size: var(--fs-md);
  }

  .comp-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 72px;
    gap: var(--sp-3);
  }

  .color-input {
    width: 100%;
    height: 36px;
    padding: 2px;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    background: var(--bg-sunk);
  }

  .textarea {
    padding: var(--sp-2) var(--sp-3);
    resize: vertical;
  }

  .comp-actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--sp-2);
  }

  .count-line {
    font-size: var(--fs-xs);
  }

  .empty {
    padding: var(--sp-5) 0;
  }

  .feed {
    margin: 0;
    padding: 0;
    list-style: none;
    border-top: 1px solid var(--line-strong);
  }

  .event-row {
    display: grid;
    grid-template-columns: 170px minmax(0, 1fr) auto;
    gap: var(--sp-4);
    padding: var(--sp-3) var(--sp-3) var(--sp-3) var(--sp-3);
    border-bottom: 1px solid var(--line);
    border-left: 3px solid transparent;
    align-items: start;
  }

  .event-row.pinned {
    background: var(--accent-soft);
    border-left-color: var(--accent);
  }

  .meta-col {
    display: flex;
    flex-direction: column;
    gap: var(--sp-1);
  }

  .kind-badge {
    display: inline-block;
    align-self: flex-start;
    padding: 1px var(--sp-2);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    font-size: var(--fs-xs);
    color: var(--text-2);
  }

  .time {
    font-size: var(--fs-xs);
  }

  .pin-badge {
    font-size: var(--fs-xs);
    color: var(--accent);
    font-weight: 600;
  }

  .body-col h3 {
    font-size: var(--fs-md);
    margin-bottom: var(--sp-1);
  }

  .body-text {
    font-size: var(--fs-sm);
    white-space: pre-wrap;
  }

  .btn-sm {
    min-height: 28px;
    padding: 0 var(--sp-3);
    font-size: var(--fs-xs);
  }

  .link-btn {
    margin-top: var(--sp-2);
  }

  .actions-col {
    display: flex;
    gap: var(--sp-1);
  }

  .pin-active {
    color: var(--accent);
  }

  @media (max-width: 900px) {
    .event-row {
      grid-template-columns: 1fr;
      gap: var(--sp-2);
    }

    .actions-col {
      justify-content: flex-end;
    }
  }
</style>
