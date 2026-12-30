<script lang="ts">
  import ElectionProtocolView from '../components/ElectionProtocolView.svelte';
  import EventLogPanel from '../components/EventLogPanel.svelte';
  import VoteProtocolView from '../components/VoteProtocolView.svelte';
  import type { ParliamentResult, PresidentialResult, SenateResult } from '../engine/index.ts';
  import type { WorldData } from '../engine/types.ts';
  import { verdictLabel } from '../engine/voting.ts';
  import { fmtDateTime } from '../lib/format.ts';
  import { dialog } from '../lib/stores/dialog.svelte.ts';
  import { toast } from '../lib/stores/toast.svelte.ts';
  import { world } from '../lib/stores/world.svelte.ts';
  import { VOTE_KIND_LABEL } from '../services/archive.ts';
  import type { ArchiveVoteDetail, ArchiveVoteSummary } from '../services/archive.ts';
  import type { ElectionKind, StoredElection } from '../services/election-store.ts';
  import type { VoteKind } from '../services/vote-store.ts';

  interface Props {
    data: WorldData;
  }

  let { data }: Props = $props();

  type Tab = 'journal' | 'elections' | 'votes';
  type AnyElection = StoredElection<ParliamentResult | SenateResult | PresidentialResult>;

  const KIND_LABEL: Record<ElectionKind, string> = {
    parliament: 'Палата',
    senate: 'Сенат',
    presidential: 'Глава держави',
  };

  let tab = $state<Tab>('journal');
  let electionFilter = $state<ElectionKind | 'all'>('all');
  let selectedElectionId = $state<string | null>(null);
  let selectedElection = $state.raw<AnyElection | null>(null);

  let voteFilter = $state<VoteKind | 'all'>('all');
  let voteSearch = $state('');
  let votes = $state.raw<ArchiveVoteSummary[]>([]);
  let selectedVoteId = $state<string | null>(null);
  let selectedVote = $state.raw<ArchiveVoteDetail | null>(null);

  let electionToken = 0;
  let votesToken = 0;
  let voteDetailToken = 0;

  const filteredElections = $derived(
    electionFilter === 'all' ? world.elections : world.elections.filter((e) => e.kind === electionFilter),
  );

  // Завантаження обраного протоколу виборів
  $effect(() => {
    const id = selectedElectionId;
    const services = world.services;
    void world.elections;
    const token = ++electionToken;
    if (!id || !services) {
      selectedElection = null;
      return;
    }
    void (async () => {
      const loaded = await services.elections.load<ParliamentResult | SenateResult | PresidentialResult>(id);
      if (token === electionToken) selectedElection = loaded;
    })();
  });

  // Завантаження списку голосувань
  $effect(() => {
    const services = world.services;
    void world.journal;
    const kind = voteFilter;
    const q = voteSearch;
    const token = ++votesToken;
    if (!services) return;
    void (async () => {
      const list = await services.archive.listVotes({
        kinds: kind === 'all' ? undefined : [kind],
        search: q,
        limit: 300,
      });
      if (token === votesToken) votes = list;
    })();
  });

  // Завантаження деталей голосування
  $effect(() => {
    const id = selectedVoteId;
    const services = world.services;
    void world.journal;
    const token = ++voteDetailToken;
    if (!id || !services) {
      selectedVote = null;
      return;
    }
    void (async () => {
      const detail = await services.archive.loadVote(id);
      if (token === voteDetailToken) selectedVote = detail;
    })();
  });

  function openElection(id: string): void {
    selectedElectionId = id;
    tab = 'elections';
  }

  function openVote(id: string): void {
    selectedVoteId = id;
    tab = 'votes';
  }

  async function clearKind(kind: ElectionKind): Promise<void> {
    const count = world.elections.filter((e) => e.kind === kind).length;
    if (count === 0) return;
    const confirmed = await dialog.confirm({
      title: `Очистити архів «${KIND_LABEL[kind]}»?`,
      message: `Усі збережені вибори цього виду (${count}) буде видалено. Перед очищенням створиться резервна копія, а дію можна скасувати (Ctrl+Z).`,
      confirmLabel: 'Очистити архів',
      danger: true,
    });
    if (!confirmed) return;
    const removed = await world.act((services) => services.elections.clear(kind), 'pre-destructive');
    if (removed) {
      selectedElectionId = null;
      selectedElection = null;
      toast.ok(`Видалено записів: ${removed}`);
    }
  }

  function onTabKey(event: KeyboardEvent): void {
    const order: Tab[] = ['journal', 'elections', 'votes'];
    const idx = order.indexOf(tab);
    if (event.key === 'ArrowRight') tab = order[(idx + 1) % order.length] ?? tab;
    else if (event.key === 'ArrowLeft') tab = order[(idx - 1 + order.length) % order.length] ?? tab;
    else return;
    event.preventDefault();
  }
</script>

<div class="archive">
  <header class="head">
    <h1>Архів і протоколи</h1>
    <p class="muted">
      Єдиний журнал усіх подій світу з фільтрами, пошуком і закріпленням, а також офіційні протоколи ЦВК для виборів і
      голосувань із друком та збереженням у PDF.
    </p>
  </header>

  <div class="tabs" role="tablist" aria-label="Розділи архіву" tabindex="-1" onkeydown={onTabKey}>
    <button type="button" role="tab" id="arch-journal" aria-selected={tab === 'journal'} onclick={() => (tab = 'journal')}>
      Єдиний журнал
    </button>
    <button type="button" role="tab" id="arch-elections" aria-selected={tab === 'elections'} onclick={() => (tab = 'elections')}>
      Протоколи виборів <span class="num count">{world.elections.length}</span>
    </button>
    <button type="button" role="tab" id="arch-votes" aria-selected={tab === 'votes'} onclick={() => (tab = 'votes')}>
      Протоколи голосувань <span class="num count">{votes.length}</span>
    </button>
  </div>

  <div class="panel">
    {#if tab === 'journal'}
      <EventLogPanel {data} onOpenElection={openElection} onOpenVote={openVote} />
    {:else if tab === 'elections'}
      <div class="split">
        <aside class="list-col">
          <div class="filter-bar">
            <select class="input" bind:value={electionFilter} aria-label="Фільтр виду виборів">
              <option value="all">Усі види виборів</option>
              <option value="parliament">Палата Делегацій</option>
              <option value="senate">Сенат Рівних</option>
              <option value="presidential">Глава держави</option>
            </select>
            {#if electionFilter !== 'all' && filteredElections.length > 0}
              <button class="btn btn-sm btn-danger" type="button" onclick={() => void clearKind(electionFilter as ElectionKind)}>
                Очистити
              </button>
            {/if}
          </div>

          {#if filteredElections.length === 0}
            <p class="muted empty">Збережених виборів немає.</p>
          {:else}
            <ul class="item-list">
              {#each filteredElections as item (item.id)}
                <li>
                  <button
                    type="button"
                    class="item-btn"
                    class:active={selectedElectionId === item.id}
                    onclick={() => (selectedElectionId = item.id)}
                  >
                    <span class="item-top">
                      <strong>{KIND_LABEL[item.kind]}</strong>
                      {#if item.status !== 'committed'}
                        <span class="status-tag">{item.status}</span>
                      {/if}
                    </span>
                    <span class="faint num item-sub">
                      {fmtDateTime(item.heldAt)} · сід {item.seed}
                      {#if item.totalSeats !== null}· {item.totalSeats} місць{/if}
                    </span>
                  </button>
                </li>
              {/each}
            </ul>
          {/if}
        </aside>

        <div class="detail-col">
          {#if selectedElection}
            <ElectionProtocolView
              stored={selectedElection}
              onDeleted={() => {
                selectedElectionId = null;
                selectedElection = null;
              }}
            />
          {:else}
            <div class="placeholder muted">
              Оберіть вибори зі списку ліворуч, щоб переглянути офіційний протокол ЦВК, надрукувати його або зберегти в PDF.
            </div>
          {/if}
        </div>
      </div>
    {:else}
      <div class="split">
        <aside class="list-col">
          <div class="filter-stack">
            <input class="input" type="search" placeholder="Пошук голосування…" bind:value={voteSearch} aria-label="Пошук голосування" />
            <select class="input" bind:value={voteFilter} aria-label="Фільтр типу голосування">
              <option value="all">Усі типи</option>
              <option value="bill">Закони</option>
              <option value="referendum">Референдуми</option>
              <option value="decree">Укази</option>
              <option value="impeachment">Імпічмент</option>
              <option value="no_confidence">Вотум недовіри</option>
            </select>
          </div>

          {#if votes.length === 0}
            <p class="muted empty">Записів голосувань немає.</p>
          {:else}
            <ul class="item-list">
              {#each votes as item (item.id)}
                <li>
                  <button
                    type="button"
                    class="item-btn"
                    class:active={selectedVoteId === item.id}
                    onclick={() => (selectedVoteId = item.id)}
                  >
                    <span class="item-top">
                      <strong>{item.title}</strong>
                    </span>
                    <span class="faint item-sub">
                      {VOTE_KIND_LABEL[item.kind]} · {verdictLabel(item.verdict, data.state.headOfStateTitle)} ·
                      <span class="num">{fmtDateTime(item.heldAt)}</span>
                    </span>
                  </button>
                </li>
              {/each}
            </ul>
          {/if}
        </aside>

        <div class="detail-col">
          {#if selectedVote}
            <VoteProtocolView
              vote={selectedVote}
              {data}
              onDeleted={() => {
                selectedVoteId = null;
                selectedVote = null;
              }}
            />
          {:else}
            <div class="placeholder muted">
              Оберіть голосування зі списку ліворуч, щоб відкрити протокол, надрукувати його або зберегти в PDF.
            </div>
          {/if}
        </div>
      </div>
    {/if}
  </div>
</div>

<style>
  .archive {
    padding: var(--sp-6) var(--sp-6) var(--sp-7);
  }

  .head {
    margin-bottom: var(--sp-5);
  }

  h1 {
    font-size: var(--fs-2xl);
  }

  .head p {
    margin-top: var(--sp-2);
    max-width: 780px;
  }

  .tabs {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-1);
    border-bottom: 1px solid var(--line-strong);
  }

  .tabs button {
    position: relative;
    padding: var(--sp-2) var(--sp-4);
    border: 0;
    background: transparent;
    color: var(--text-2);
    font-weight: 500;
    white-space: nowrap;
  }

  .tabs button:hover {
    color: var(--text);
  }

  .tabs button[aria-selected='true'] {
    color: var(--text);
  }

  .tabs button[aria-selected='true']::after {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    bottom: -1px;
    height: 2px;
    background: var(--accent);
  }

  .count {
    margin-left: var(--sp-1);
    color: var(--text-3);
    font-size: var(--fs-xs);
  }

  .panel {
    padding-top: var(--sp-4);
  }

  .split {
    display: grid;
    grid-template-columns: 320px minmax(0, 1fr);
    gap: var(--sp-5);
    align-items: start;
  }

  .list-col {
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
  }

  .filter-bar {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: var(--sp-2);
    align-items: center;
  }

  .filter-stack {
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
  }

  .btn-sm {
    min-height: 36px;
    padding: 0 var(--sp-3);
    font-size: var(--fs-xs);
  }

  .item-list {
    margin: 0;
    padding: 0;
    list-style: none;
    border-top: 1px solid var(--line-strong);
    max-height: 68vh;
    overflow: auto;
  }

  .item-btn {
    display: flex;
    flex-direction: column;
    gap: 2px;
    width: 100%;
    padding: var(--sp-3);
    border: 0;
    border-bottom: 1px solid var(--line);
    border-left: 3px solid transparent;
    background: transparent;
    text-align: left;
  }

  .item-btn:hover {
    background: var(--raised-2);
  }

  .item-btn.active {
    background: var(--accent-soft);
    border-left-color: var(--accent);
  }

  .item-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sp-2);
  }

  .item-sub {
    font-size: var(--fs-xs);
  }

  .status-tag {
    padding: 0 var(--sp-2);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    color: var(--text-2);
    font-size: var(--fs-xs);
  }

  .empty {
    padding: var(--sp-4) 0;
    font-size: var(--fs-sm);
  }

  .placeholder {
    padding: var(--sp-6);
    border: 1px dashed var(--line-strong);
    border-radius: var(--r-1);
    text-align: center;
  }

  @media (max-width: 1100px) {
    .split {
      grid-template-columns: 1fr;
    }
  }
</style>
