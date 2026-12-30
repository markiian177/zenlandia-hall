<script lang="ts">
  import type { ParliamentResult, PresidentialResult, SenateResult } from '../engine/index.ts';
  import { slugifyFileName } from '../lib/files.ts';
  import { fmtDateTime, fmtInt, fmtPercent } from '../lib/format.ts';
  import {
    buildElectionProtocolHtml,
    downloadProtocolHtml,
    hasGodModeOverrides,
    printProtocolHtml,
  } from '../lib/protocol.ts';
  import { app } from '../lib/stores/app.svelte.ts';
  import { dialog } from '../lib/stores/dialog.svelte.ts';
  import { toast } from '../lib/stores/toast.svelte.ts';
  import { world } from '../lib/stores/world.svelte.ts';
  import Icon from '../lib/ui/Icon.svelte';
  import type { StoredElection } from '../services/election-store.ts';

  interface Props {
    stored: StoredElection<ParliamentResult | SenateResult | PresidentialResult>;
    onDeleted?: () => void;
  }

  let { stored, onDeleted }: Props = $props();

  const worldName = $derived(world.countryName || world.active?.name || '');
  const snapshot = $derived(stored.snapshot);
  const summary = $derived(stored.summary);
  const godActive = $derived(hasGodModeOverrides((stored.result as { godMode?: unknown }).godMode));

  const SYSTEM_LABEL: Record<string, string> = {
    dhondt: 'Д’Ондт',
    sainte_lague: 'Сент-Лагюе',
    hare: 'Квота Хейра',
    winner_takes_all: 'Переможець отримує все',
  };

  function partyName(id: string): string {
    return snapshot.parties[id]?.name ?? id;
  }

  function partyColor(id: string): string {
    return snapshot.parties[id]?.color ?? '#777777';
  }

  function personName(id: string): string {
    return snapshot.people[id]?.name ?? id;
  }

  function regionName(id: string): string {
    return snapshot.regions[id]?.name ?? id;
  }

  function printPdf(): void {
    try {
      const html = buildElectionProtocolHtml(stored, worldName);
      printProtocolHtml(html);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не вдалося сформувати протокол');
    }
  }

  function downloadHtml(): void {
    const html = buildElectionProtocolHtml(stored, worldName);
    const base = slugifyFileName(`protocol-${summary.kind}-${summary.id.slice(0, 8)}`);
    downloadProtocolHtml(html, `${base}.html`);
    toast.ok(`Протокол збережено у ${base}.html`);
  }

  function openOnMap(): void {
    app.mapSource = summary.id;
    app.section = 'map';
  }

  async function removeElection(): Promise<void> {
    const confirmed = await dialog.confirm({
      title: 'Видалити запис виборів із архіву?',
      message: 'Протокол і нормалізовані результати будуть видалені. Перед цим створиться резервна копія, а дію можна скасувати (Ctrl+Z).',
      confirmLabel: 'Видалити',
      danger: true,
    });
    if (!confirmed) return;
    const ok = await world.act((services) => services.elections.remove(summary.id), 'pre-destructive');
    if (ok) {
      toast.ok('Запис виборів видалено');
      onDeleted?.();
    }
  }
</script>

<article class="protocol">
  <header class="proto-head">
    <div>
      <p class="kicker">Центральна виборча комісія · {worldName}</p>
      <h2>
        {#if summary.kind === 'parliament'}
          Протокол виборів до Палати Делегацій
        {:else if summary.kind === 'senate'}
          Протокол виборів до Сенату Рівних
        {:else}
          Протокол виборів: {snapshot.headOfStateTitle}
        {/if}
      </h2>
      <p class="faint num">{fmtDateTime(summary.heldAt)} · сід {summary.seed} · рушій v{summary.engineVersion}</p>
    </div>

    <div class="proto-actions">
      <button class="btn btn-primary" type="button" onclick={printPdf}>
        <Icon name="printer" size={16} />
        Друк / PDF
      </button>
      <button class="btn" type="button" onclick={downloadHtml}>
        <Icon name="download" size={16} />
        HTML
      </button>
      <button class="btn" type="button" onclick={openOnMap}>
        <Icon name="map" size={16} />
        На карті
      </button>
      <button class="btn btn-danger btn-icon" type="button" title="Видалити запис" aria-label="Видалити запис виборів" onclick={() => void removeElection()}>
        <Icon name="trash" size={16} />
      </button>
    </div>
  </header>

  {#if godActive}
    <p class="god-note">Під час цих виборів діяли модифікатори Передвиборчого штабу (Режим Бога).</p>
  {/if}

  {#if summary.kind === 'parliament'}
    {@const result = stored.result as ParliamentResult}
    <dl class="meta">
      <div><dt>Система</dt><dd>{SYSTEM_LABEL[result.rules.system] ?? result.rules.system}</dd></div>
      <div><dt>Поріг</dt><dd class="num">{fmtPercent(result.rules.threshold)}</dd></div>
      <div><dt>На місце</dt><dd class="num">{fmtInt(result.rules.populationPerSeat)}</dd></div>
      <div><dt>Мандатів</dt><dd class="num">{fmtInt(result.totalSeats)}</dd></div>
      <div><dt>Явка</dt><dd class="num">{fmtPercent(result.national.turnout * 100)}</dd></div>
      <div><dt>Дійсних голосів</dt><dd class="num">{fmtInt(result.national.validVotes)}</dd></div>
    </dl>

    <h3>Національні підсумки</h3>
    <table class="ledger">
      <thead>
        <tr>
          <th scope="col">Партія</th>
          <th scope="col" class="right">Голоси</th>
          <th scope="col" class="right">Частка</th>
          <th scope="col" class="right">Мандати</th>
        </tr>
      </thead>
      <tbody>
        {#each [...result.partyOrder].sort((a, b) => (result.national.seats[b] ?? 0) - (result.national.seats[a] ?? 0) || (result.national.votes[b] ?? 0) - (result.national.votes[a] ?? 0)) as partyId (partyId)}
          <tr>
            <td><span class="swatch" style:background={partyColor(partyId)}></span>{partyName(partyId)}</td>
            <td class="right num">{fmtInt(result.national.votes[partyId] ?? 0)}</td>
            <td class="right num">{fmtPercent(result.national.shares[partyId] ?? 0)}</td>
            <td class="right num"><strong>{fmtInt(result.national.seats[partyId] ?? 0)}</strong></td>
          </tr>
        {/each}
      </tbody>
    </table>

    <h3>Результати за регіонами</h3>
    <div class="table-scroll">
      <table class="ledger">
        <thead>
          <tr>
            <th scope="col">Регіон</th>
            <th scope="col" class="right">Виборці</th>
            <th scope="col" class="right">Явка</th>
            <th scope="col">Лідер</th>
            <th scope="col">Мандати</th>
          </tr>
        </thead>
        <tbody>
          {#each result.regions as region (region.regionId)}
            {@const sorted = [...result.partyOrder].sort((a, b) => (region.votes[b] ?? 0) - (region.votes[a] ?? 0))}
            {@const leader = sorted[0]}
            <tr>
              <td>{regionName(region.regionId)}</td>
              <td class="right num">{fmtInt(region.voters)}</td>
              <td class="right num">{fmtPercent(region.turnout * 100)}</td>
              <td>
                {#if leader}
                  <span class="swatch" style:background={partyColor(leader)}></span>
                  {partyName(leader)} <span class="num faint">{fmtPercent(region.shares[leader] ?? 0)}</span>
                {:else}—{/if}
              </td>
              <td class="seats-cell">
                {sorted
                  .filter((id) => (region.seats[id] ?? 0) > 0)
                  .map((id) => `${partyName(id)}: ${region.seats[id]}`)
                  .join(', ') || '—'}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {:else if summary.kind === 'senate'}
    {@const result = stored.result as SenateResult}
    {@const totals = result.regions.reduce(
      (acc, r) => {
        acc.valid += r.validVotes;
        for (const id of result.partyOrder) acc.byParty[id] = (acc.byParty[id] ?? 0) + (r.votes[id] ?? 0);
        return acc;
      },
      { valid: 0, byParty: {} as Record<string, number> },
    )}

    <dl class="meta">
      <div><dt>Система</dt><dd>{SYSTEM_LABEL[result.rules.system] ?? result.rules.system}</dd></div>
      <div><dt>Від регіону</dt><dd class="num">{fmtInt(result.rules.seatsPerRegion)}</dd></div>
      <div><dt>Усього місць</dt><dd class="num">{fmtInt(result.totalSeats)}</dd></div>
      <div><dt>Дійсних голосів</dt><dd class="num">{fmtInt(totals.valid)}</dd></div>
      <div><dt>Розділених округів</dt><dd class="num">{fmtInt(result.regions.filter((r) => r.split).length)}</dd></div>
    </dl>

    <h3>Розподіл мандатів</h3>
    <table class="ledger">
      <thead>
        <tr>
          <th scope="col">Партія</th>
          <th scope="col" class="right">Голоси</th>
          <th scope="col" class="right">Частка</th>
          <th scope="col" class="right">Сенатори</th>
        </tr>
      </thead>
      <tbody>
        {#each [...result.partyOrder].sort((a, b) => (result.seats[b] ?? 0) - (result.seats[a] ?? 0) || (totals.byParty[b] ?? 0) - (totals.byParty[a] ?? 0)) as partyId (partyId)}
          {@const votes = totals.byParty[partyId] ?? 0}
          <tr>
            <td><span class="swatch" style:background={partyColor(partyId)}></span>{partyName(partyId)}</td>
            <td class="right num">{fmtInt(votes)}</td>
            <td class="right num">{fmtPercent(totals.valid > 0 ? (votes / totals.valid) * 100 : 0)}</td>
            <td class="right num"><strong>{fmtInt(result.seats[partyId] ?? 0)}</strong></td>
          </tr>
        {/each}
      </tbody>
    </table>

    <h3>Сенатори за регіонами</h3>
    <div class="table-scroll">
      <table class="ledger">
        <thead>
          <tr>
            <th scope="col">Регіон</th>
            <th scope="col" class="right">Явка</th>
            <th scope="col">Обрані сенатори</th>
          </tr>
        </thead>
        <tbody>
          {#each result.regions as region (region.regionId)}
            <tr>
              <td>{regionName(region.regionId)}</td>
              <td class="right num">{fmtPercent(region.turnout * 100)}</td>
              <td>
                {region.senators.map((id) => partyName(id)).join(', ') || '—'}
                {#if region.split}<span class="tag">розділено</span>{/if}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {:else}
    {@const result = stored.result as PresidentialResult}
    <dl class="meta">
      <div><dt>Переможець</dt><dd>{personName(result.winnerId)}</dd></div>
      <div><dt>Партія</dt><dd>{result.winnerPartyId ? partyName(result.winnerPartyId) : 'Самовисуванець'}</dd></div>
      <div><dt>Кількість турів</dt><dd class="num">{fmtInt(result.rounds.length)}</dd></div>
    </dl>

    {#each result.rounds as round (round.round)}
      <h3>Тур {round.round}</h3>
      <table class="ledger">
        <thead>
          <tr>
            <th scope="col">Кандидат</th>
            <th scope="col" class="right">Голоси</th>
            <th scope="col" class="right">Частка</th>
          </tr>
        </thead>
        <tbody>
          {#each [...round.candidateIds].sort((a, b) => (round.votes[b] ?? 0) - (round.votes[a] ?? 0)) as candId (candId)}
            <tr class:winner-row={round.round === result.rounds.length && candId === result.winnerId}>
              <td>{personName(candId)}</td>
              <td class="right num">{fmtInt(round.votes[candId] ?? 0)}</td>
              <td class="right num">{fmtPercent(round.shares[candId] ?? 0)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    {/each}
  {/if}
</article>

<style>
  .protocol {
    display: flex;
    flex-direction: column;
    gap: var(--sp-4);
    padding: var(--sp-5);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    background: var(--surface);
  }

  .proto-head {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--sp-3);
    padding-bottom: var(--sp-3);
    border-bottom: 1px solid var(--line-strong);
  }

  .kicker {
    color: var(--text-3);
    font-size: var(--fs-xs);
    text-transform: uppercase;
    letter-spacing: 0.06em;
  }

  h2 {
    font-size: var(--fs-xl);
    margin: var(--sp-1) 0;
  }

  h3 {
    font-size: var(--fs-md);
    margin-top: var(--sp-2);
  }

  .proto-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-2);
  }

  .god-note {
    padding: var(--sp-2) var(--sp-3);
    border: 1px solid var(--alert);
    border-radius: var(--r-1);
    background: var(--alert-soft);
    color: var(--alert);
    font-size: var(--fs-sm);
    font-weight: 500;
  }

  .meta {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
    gap: var(--sp-2) var(--sp-4);
    margin: 0;
    padding: var(--sp-3);
    background: var(--bg-sunk);
    border: 1px solid var(--line);
    border-radius: var(--r-1);
  }

  .meta dt {
    color: var(--text-3);
    font-size: var(--fs-xs);
  }

  .meta dd {
    margin: 2px 0 0;
    font-weight: 600;
  }

  .swatch {
    display: inline-block;
    width: 10px;
    height: 10px;
    margin-right: var(--sp-2);
    border-radius: var(--r-1);
    vertical-align: -1px;
  }

  .table-scroll {
    max-height: 360px;
    overflow: auto;
  }

  .seats-cell {
    font-size: var(--fs-xs);
    color: var(--text-2);
  }

  .tag {
    margin-left: var(--sp-2);
    padding: 0 var(--sp-2);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    color: var(--text-2);
    font-size: var(--fs-xs);
  }

  .winner-row td {
    background: var(--accent-soft);
    font-weight: 600;
  }
</style>
