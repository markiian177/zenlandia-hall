<script lang="ts">
  import type { WorldData } from '../engine/types.ts';
  import { fmtDateTime, fmtInt } from '../lib/format.ts';
  import { app } from '../lib/stores/app.svelte.ts';
  import type { Government, PresidentInfo } from '../services/index.ts';

  interface Props {
    data: WorldData;
    government: Government | null;
    president: PresidentInfo | null;
    onForm: () => void;
  }

  let { data, government, president, onForm }: Props = $props();

  const nameOf = (id: string): string => data.parties.find((party) => party.id === id)?.name ?? id;
  const colorOf = (id: string): string => data.parties.find((party) => party.id === id)?.color ?? '#8a8f94';
  const personName = (id: string | null): string => (id ? (data.people.find((person) => person.id === id)?.name ?? id) : '—');

  const members = $derived((government?.parties ?? []).filter((party) => party.status === 'coalition'));
  const opposition = $derived((government?.parties ?? []).filter((party) => party.status === 'opposition'));
  const coalitionSeats = $derived(members.reduce((sum, party) => sum + party.seats, 0));
  const authoritarian = $derived(data.state.regime === 'authoritarian');

  function tone(loyalty: number | null): string {
    if (loyalty === null) return 'none';
    return loyalty >= 70 ? 'ok' : loyalty >= 40 ? 'warn' : 'bad';
  }
</script>

<section class="gov" aria-labelledby="gov-title">
  <div class="head">
    <h2 id="gov-title">Уряд і палата</h2>
    {#if government && !authoritarian}
      <button class="btn" type="button" onclick={onForm}>{government.formed ? 'Переформувати коаліцію' : 'Сформувати коаліцію'}</button>
    {/if}
  </div>

  {#if authoritarian}
    <p class="regime" role="status">Авторитарний режим: палата не збирається, рішення ухвалюються указами. Диктатор: <strong>{personName(data.state.leaderId)}</strong>.</p>
  {:else if !government}
    <p class="muted">Чинної палати немає. Проведіть вибори до Палати Делегацій{#if app.section === 'votes'}{' '}(розділ «Палата»){/if}.</p>
  {:else}
    <p class="muted facts">
      Палата від <span class="num">{fmtDateTime(government.heldAt)}</span>, <span class="num">{fmtInt(government.totalSeats)}</span> місць.
      {#if government.formed}
        Коаліція має <span class="num">{fmtInt(coalitionSeats)}</span> місць.
      {:else}
        Коаліцію ще не сформовано.
      {/if}
    </p>

    {#if government.formed}
      <div class="lists">
        <div>
          <h3>Коаліція</h3>
          <ul>
            {#each members as party (party.partyId)}
              <li>
                <span class="dot" style:background={colorOf(party.partyId)}></span>
                <span class="name">{nameOf(party.partyId)}</span>
                <span class="num seats">{fmtInt(party.seats)}</span>
                <span class="loyalty {tone(party.loyalty)}" title={`Лояльність ${party.loyalty ?? '—'}%`}>
                  <span style:width="{party.loyalty ?? 0}%"></span>
                </span>
                <span class="num pct">{party.loyalty ?? '—'}</span>
              </li>
            {/each}
          </ul>
        </div>
        <div>
          <h3>Опозиція</h3>
          <ul>
            {#each opposition as party (party.partyId)}
              <li>
                <span class="dot" style:background={colorOf(party.partyId)}></span>
                <span class="name">{nameOf(party.partyId)}</span>
                <span class="num seats">{fmtInt(party.seats)}</span>
              </li>
            {/each}
          </ul>
        </div>
      </div>
    {/if}
  {/if}

  {#if !authoritarian}
    <p class="muted president">
      {data.state.headOfStateTitle}:
      {#if president}
        <strong>{personName(president.personId)}</strong>{president.partyId ? `, «${nameOf(president.partyId)}»` : ', без партії'}
      {:else}
        не обрано
      {/if}
    </p>
  {/if}
</section>

<style>
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sp-3);
  }

  h2 {
    font-size: var(--fs-lg);
  }

  h3 {
    margin-bottom: var(--sp-1);
    color: var(--text-2);
    font-size: var(--fs-sm);
    font-weight: 500;
    font-family: var(--font-ui);
  }

  .facts,
  .president {
    margin-top: var(--sp-2);
    font-size: var(--fs-sm);
  }

  .regime {
    margin-top: var(--sp-2);
    padding: var(--sp-3) var(--sp-4);
    border-left: 3px solid var(--alert);
    background: var(--alert-soft);
  }

  .lists {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--sp-5);
    margin-top: var(--sp-3);
  }

  ul {
    margin: 0;
    padding: 0;
    list-style: none;
    border-top: 1px solid var(--line-strong);
    font-size: var(--fs-sm);
  }

  li {
    display: grid;
    grid-template-columns: 10px minmax(0, 1fr) 44px 64px 30px;
    align-items: center;
    gap: var(--sp-2);
    padding: var(--sp-1) 0;
    border-bottom: 1px solid var(--line);
  }

  .dot {
    width: 10px;
    height: 10px;
    border-radius: 50%;
  }

  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .seats,
  .pct {
    text-align: right;
    color: var(--text-2);
  }

  .loyalty {
    height: 6px;
    border: 1px solid var(--line-strong);
    background: var(--bg-sunk);
  }

  .loyalty span {
    display: block;
    height: 100%;
    background: var(--ok);
  }

  .loyalty.warn span {
    background: var(--accent);
  }

  .loyalty.bad span {
    background: var(--alert);
  }
</style>
