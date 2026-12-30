<script lang="ts">
  import {
    DEFAULT_WORLD_DATE,
    daysBetween,
    drawCampaignEvent,
    formatWorldDate,
    runOpinionPoll,
  } from '../engine/calendar.ts';
  import type { CampaignEventDraw, CampaignMilestone, MilestoneKind, PollResult } from '../engine/calendar.ts';
  import { randomSeed } from '../engine/rng.ts';
  import type { WorldData } from '../engine/types.ts';
  import LineChart from '../lib/charts/LineChart.svelte';
  import type { LineSeries } from '../lib/charts/LineChart.svelte';
  import { fmtDecimal, fmtInt, fmtPercent } from '../lib/format.ts';
  import { sound } from '../lib/sound.ts';
  import { app } from '../lib/stores/app.svelte.ts';
  import { campaign } from '../lib/stores/campaign.svelte.ts';
  import { toast } from '../lib/stores/toast.svelte.ts';
  import { world } from '../lib/stores/world.svelte.ts';
  import Icon from '../lib/ui/Icon.svelte';

  interface Props {
    data: WorldData;
  }

  let { data }: Props = $props();

  type Tab = 'calendar' | 'polls' | 'events';

  let tab = $state<Tab>('calendar');
  let worldDate = $state(DEFAULT_WORLD_DATE);
  let dateDraft = $state(DEFAULT_WORLD_DATE);
  let milestones = $state.raw<CampaignMilestone[]>([]);
  let polls = $state.raw<PollResult[]>([]);
  let loadToken = 0;

  // Форма події календаря
  let msDate = $state(DEFAULT_WORLD_DATE);
  let msKind = $state<MilestoneKind>('debate');
  let msTitle = $state('');
  let msNote = $state('');

  // Параметри опитування
  let pollSample = $state(2000);
  let pollMoe = $state(2.5);
  let pollNote = $state('');
  let pollUseGodMode = $state(true);

  // Генератор подій кампанії
  let drawnEvent = $state.raw<CampaignEventDraw | null>(null);

  const partyById = $derived(new Map(data.parties.map((p) => [p.id, p])));
  const regionById = $derived(new Map(data.regions.map((r) => [r.id, r])));
  const partyNames = $derived(Object.fromEntries(data.parties.map((p) => [p.id, p.name])));

  const KIND_KEY: Record<MilestoneKind, 'campaign.kind.election' | 'campaign.kind.poll' | 'campaign.kind.debate' | 'campaign.kind.event' | 'campaign.kind.custom'> = {
    election: 'campaign.kind.election',
    poll: 'campaign.kind.poll',
    debate: 'campaign.kind.debate',
    event: 'campaign.kind.event',
    custom: 'campaign.kind.custom',
  };

  async function refresh(): Promise<void> {
    const services = world.services;
    if (!services) return;
    const token = ++loadToken;
    const state = await services.calendar.load();
    if (token !== loadToken) return;
    worldDate = state.worldDate;
    dateDraft = state.worldDate;
    milestones = state.milestones;
    polls = state.polls;
    if (!msTitle) msDate = state.worldDate;
  }

  $effect(() => {
    void data;
    void world.journal;
    void refresh();
  });

  const pollTrendSeries = $derived.by<LineSeries[]>(() => {
    if (polls.length === 0) return [];
    const partyIds = [...new Set(polls.flatMap((p) => Object.keys(p.shares)))];
    return partyIds.map((partyId) => ({
      id: partyId,
      name: partyById.get(partyId)?.name ?? partyId,
      color: partyById.get(partyId)?.color ?? '#888888',
      points: polls.map((poll, x) => ({ x, y: poll.shares[partyId] ?? null })),
    }));
  });

  const pollLabels = $derived(polls.map((p) => p.date.slice(5)));
  const latestPoll = $derived(polls[polls.length - 1] ?? null);

  async function applyDate(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const ok = await world.act((services) => services.calendar.setWorldDate(dateDraft));
    if (ok) {
      sound.play('click');
      await refresh();
    }
  }

  async function stepDays(days: number): Promise<void> {
    const ok = await world.act((services) => services.calendar.advanceDays(days));
    if (ok) {
      sound.play('click');
      await refresh();
    }
  }

  async function addMilestone(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const ok = await world.act((services) =>
      services.calendar.addMilestone({ date: msDate, kind: msKind, title: msTitle, note: msNote }),
    );
    if (ok) {
      msTitle = '';
      msNote = '';
      sound.play('success');
      await refresh();
    }
  }

  async function toggleMilestone(id: string): Promise<void> {
    await world.act(async (services) => {
      await services.calendar.toggleMilestone(id);
      return true;
    });
    sound.play('click');
    await refresh();
  }

  async function removeMilestone(id: string): Promise<void> {
    await world.act(async (services) => {
      await services.calendar.removeMilestone(id);
      return true;
    });
    sound.play('undo');
    await refresh();
  }

  async function conductPoll(): Promise<void> {
    const id = `poll-${Date.now()}-${randomSeed()}`;
    const poll = runOpinionPoll({
      id,
      date: worldDate,
      seed: randomSeed(),
      regions: data.regions,
      parties: data.parties,
      marginOfError: Number(pollMoe) || 2.5,
      sampleSize: Number(pollSample) || 2000,
      godMode: pollUseGodMode ? campaign.parliament.godMode : undefined,
      note: pollNote.trim(),
    });
    const ok = await world.act(async (services) => {
      await services.calendar.recordPoll(poll, partyNames);
      return true;
    });
    if (ok) {
      pollNote = '';
      sound.play('poll');
      toast.ok(app.locale === 'en' ? `Poll recorded (${poll.date})` : `Опитування записано (${poll.date})`);
      await refresh();
    }
  }

  async function deletePoll(id: string): Promise<void> {
    await world.act(async (services) => {
      await services.calendar.removePoll(id);
      return true;
    });
    sound.play('undo');
    await refresh();
  }

  function rollEvent(): void {
    const activeIds = data.parties.filter((p) => p.active).map((p) => p.id);
    if (activeIds.length === 0) {
      toast.error(app.locale === 'en' ? 'No active parties' : 'Немає активних партій');
      return;
    }
    const regionIds = data.regions.map((r) => r.id);
    drawnEvent = drawCampaignEvent(randomSeed(), activeIds, regionIds);
    sound.play('click');
  }

  async function commitDrawnEvent(applyToPopularity: boolean): Promise<void> {
    if (!drawnEvent) return;
    const draw = drawnEvent;
    const pName = partyById.get(draw.partyId)?.name ?? draw.partyId;
    const rName = draw.regionId ? (regionById.get(draw.regionId)?.name ?? draw.regionId) : null;
    const ok = await world.act(async (services) => {
      await services.calendar.applyCampaignEvent(draw, {
        applyToPopularity,
        worldDate,
        partyName: pName,
        regionName: rName,
        title: app.locale === 'en' ? draw.titleEn : draw.titleUk,
        body: app.locale === 'en' ? draw.bodyEn : draw.bodyUk,
      });
      return true;
    });
    if (ok) {
      sound.play(applyToPopularity ? 'gavel' : 'success');
      toast.ok(
        app.locale === 'en'
          ? `Event logged${applyToPopularity ? ' & ratings updated' : ''}`
          : `Подію записано${applyToPopularity ? ' та оновлено рейтинги' : ''}`,
      );
      drawnEvent = null;
      await refresh();
    }
  }

  function onTabKey(event: KeyboardEvent): void {
    const order: Tab[] = ['calendar', 'polls', 'events'];
    const idx = order.indexOf(tab);
    if (event.key === 'ArrowRight') tab = order[(idx + 1) % order.length] ?? tab;
    else if (event.key === 'ArrowLeft') tab = order[(idx - 1 + order.length) % order.length] ?? tab;
    else return;
    event.preventDefault();
  }
</script>

<div class="campaign">
  <header class="head">
    <div>
      <h1>{app.t('campaign.title')}</h1>
      <p class="muted">{app.t('campaign.subtitle')}</p>
    </div>

    <div class="date-card">
      <span class="faint date-label">{app.t('campaign.currentDate')}</span>
      <strong class="date-val">{formatWorldDate(worldDate, app.locale)}</strong>
      <div class="step-btns">
        <button class="btn btn-sm" type="button" onclick={() => void stepDays(1)}>{app.t('campaign.day1')}</button>
        <button class="btn btn-sm" type="button" onclick={() => void stepDays(7)}>{app.t('campaign.day7')}</button>
        <button class="btn btn-sm" type="button" onclick={() => void stepDays(30)}>{app.t('campaign.day30')}</button>
      </div>
    </div>
  </header>

  <div class="tabs" role="tablist" aria-label={app.t('campaign.title')} tabindex="-1" onkeydown={onTabKey}>
    <button type="button" role="tab" aria-selected={tab === 'calendar'} onclick={() => (tab = 'calendar')}>
      {app.t('campaign.tabCalendar')} <span class="num count">{milestones.length}</span>
    </button>
    <button type="button" role="tab" aria-selected={tab === 'polls'} onclick={() => (tab = 'polls')}>
      {app.t('campaign.tabPolls')} <span class="num count">{polls.length}</span>
    </button>
    <button type="button" role="tab" aria-selected={tab === 'events'} onclick={() => (tab = 'events')}>
      {app.t('campaign.tabEvents')}
    </button>
  </div>

  <div class="panel">
    {#if tab === 'calendar'}
      <div class="split">
        <div class="card">
          <h2>{app.t('campaign.tabCalendar')}</h2>
          <form class="date-form" onsubmit={applyDate}>
            <input class="input num" type="date" bind:value={dateDraft} required aria-label={app.t('campaign.currentDate')} />
            <button class="btn" type="submit">{app.t('campaign.applyDate')}</button>
          </form>

          {#if milestones.length === 0}
            <p class="muted empty">{app.t('campaign.noMilestones')}</p>
          {:else}
            <ul class="ms-list">
              {#each milestones as ms (ms.id)}
                {@const delta = daysBetween(worldDate, ms.date)}
                <li class="ms-row" class:done={ms.done}>
                  <input type="checkbox" checked={ms.done} aria-label={ms.title} onchange={() => void toggleMilestone(ms.id)} />
                  <div class="ms-body">
                    <div class="ms-top">
                      <strong>{ms.title}</strong>
                      <span class="kind-tag">{app.t(KIND_KEY[ms.kind])}</span>
                    </div>
                    <p class="faint num ms-meta">
                      {ms.date}
                      {#if !ms.done}
                        · {delta === 0 ? '0' : delta > 0 ? `+${delta}` : delta} {app.t('campaign.daysLeft')}
                      {:else}
                        · {app.t('campaign.done')}
                      {/if}
                    </p>
                    {#if ms.note}
                      <p class="muted ms-note">{ms.note}</p>
                    {/if}
                  </div>
                  <button class="btn btn-icon btn-quiet btn-danger" type="button" aria-label="Delete milestone" onclick={() => void removeMilestone(ms.id)}>
                    <Icon name="trash" size={15} />
                  </button>
                </li>
              {/each}
            </ul>
          {/if}
        </div>

        <form class="card form" onsubmit={addMilestone}>
          <h2>{app.t('campaign.addMilestone')}</h2>
          <label class="field">
            <span>{app.t('campaign.milestoneDate')}</span>
            <input class="input num" type="date" bind:value={msDate} required />
          </label>
          <label class="field">
            <span>{app.t('campaign.milestoneKind')}</span>
            <select class="input" bind:value={msKind}>
              <option value="election">{app.t('campaign.kind.election')}</option>
              <option value="debate">{app.t('campaign.kind.debate')}</option>
              <option value="poll">{app.t('campaign.kind.poll')}</option>
              <option value="event">{app.t('campaign.kind.event')}</option>
              <option value="custom">{app.t('campaign.kind.custom')}</option>
            </select>
          </label>
          <label class="field">
            <span>{app.t('campaign.milestoneTitle')}</span>
            <input class="input" type="text" bind:value={msTitle} maxlength="120" required />
          </label>
          <label class="field">
            <span>{app.t('campaign.milestoneNote')}</span>
            <textarea class="input textarea" rows="2" bind:value={msNote}></textarea>
          </label>
          <button class="btn btn-primary" type="submit">
            <Icon name="plus" size={16} />
            {app.t('campaign.addBtn')}
          </button>
        </form>
      </div>
    {:else if tab === 'polls'}
      <div class="card poll-controls">
        <label class="field">
          <span>{app.t('campaign.sampleSize')}</span>
          <input class="input num" type="number" min="100" max="50000" step="100" bind:value={pollSample} />
        </label>
        <label class="field">
          <span>{app.t('campaign.moe')}</span>
          <input class="input num" type="number" min="0.5" max="10" step="0.5" bind:value={pollMoe} />
        </label>
        <label class="field grow">
          <span>{app.t('campaign.pollNote')}</span>
          <input class="input" type="text" bind:value={pollNote} maxlength="120" />
        </label>
        <button class="btn btn-primary" type="button" onclick={() => void conductPoll()}>
          <Icon name="analytics" size={16} />
          {app.t('campaign.runPoll')}
        </button>
      </div>
      <label class="check-inline">
        <input type="checkbox" bind:checked={pollUseGodMode} />
        <span>{app.t('campaign.useGodMode')}</span>
      </label>

      {#if polls.length === 0}
        <p class="muted empty">{app.t('campaign.noPolls')}</p>
      {:else}
        {#if latestPoll}
          <div class="card">
            <h2>{latestPoll.date} · n={fmtInt(latestPoll.sampleSize)} (±{fmtDecimal(latestPoll.marginOfError)} п. п.)</h2>
            <div class="bars">
              {#each Object.entries(latestPoll.shares).sort((a, b) => b[1] - a[1]) as [partyId, share] (partyId)}
                <div class="bar-row">
                  <span class="bar-name">{partyById.get(partyId)?.name ?? partyId}</span>
                  <div class="bar-track">
                    <span class="bar-fill" style:width="{Math.min(100, share * 1.4)}%" style:background={partyById.get(partyId)?.color ?? '#888'}></span>
                  </div>
                  <strong class="num bar-val">{fmtPercent(share)}</strong>
                </div>
              {/each}
            </div>
          </div>
        {/if}

        <div class="card">
          <h2>{app.t('campaign.pollTrendTitle')}</h2>
          <LineChart series={pollTrendSeries} labels={pollLabels} title={app.t('campaign.pollTrendTitle')} unit="%" />
        </div>

        <div class="card">
          <h2>{app.t('campaign.pollHistory')}</h2>
          <table class="ledger">
            <thead>
              <tr>
                <th scope="col">{app.t('campaign.milestoneDate')}</th>
                <th scope="col" class="right">{app.t('campaign.sampleSize')}</th>
                <th scope="col">Top 3</th>
                <th scope="col"><span class="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {#each [...polls].reverse() as poll (poll.id)}
                <tr>
                  <td class="num">{poll.date}</td>
                  <td class="right num">{fmtInt(poll.sampleSize)} (±{fmtDecimal(poll.marginOfError)})</td>
                  <td>
                    {Object.entries(poll.shares)
                      .sort((a, b) => b[1] - a[1])
                      .slice(0, 3)
                      .map(([id, val]) => `${partyById.get(id)?.name ?? id} ${fmtPercent(val)}`)
                      .join(' · ')}
                  </td>
                  <td class="right">
                    <button class="btn btn-icon btn-quiet btn-danger" type="button" aria-label="Delete poll" onclick={() => void deletePoll(poll.id)}>
                      <Icon name="trash" size={15} />
                    </button>
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {/if}
    {:else}
      <div class="card event-deck">
        <div class="deck-head">
          <h2>{app.t('campaign.tabEvents')}</h2>
          <button class="btn btn-primary" type="button" onclick={rollEvent}>
            <Icon name="calendar" size={16} />
            {drawnEvent ? app.t('campaign.anotherEvent') : app.t('campaign.drawEvent')}
          </button>
        </div>

        {#if !drawnEvent}
          <p class="muted">{app.t('campaign.eventHint')}</p>
        {:else}
          {@const party = partyById.get(drawnEvent.partyId)}
          {@const region = drawnEvent.regionId ? regionById.get(drawnEvent.regionId) : null}
          <article class="drawn-card">
            <h3>{app.locale === 'en' ? drawnEvent.titleEn : drawnEvent.titleUk}</h3>
            <p class="muted">{app.locale === 'en' ? drawnEvent.bodyEn : drawnEvent.bodyUk}</p>
            <dl class="effect-grid">
              <div>
                <dt>{app.t('campaign.targetParty')}</dt>
                <dd>
                  {#if party}<span class="swatch" style:background={party.color}></span>{/if}
                  {party?.name ?? drawnEvent.partyId}
                </dd>
              </div>
              <div>
                <dt>{drawnEvent.scope === 'region' ? app.t('campaign.scopeRegion') : app.t('campaign.scopeNational')}</dt>
                <dd>{region ? region.name : app.t('campaign.scopeNational')}</dd>
              </div>
              <div>
                <dt>{app.t('campaign.effect')}</dt>
                <dd class="num" class:pos={drawnEvent.deltaPp > 0} class:neg={drawnEvent.deltaPp < 0}>
                  {drawnEvent.deltaPp > 0 ? `+${drawnEvent.deltaPp}` : `−${Math.abs(drawnEvent.deltaPp)}`} п. п.
                </dd>
              </div>
            </dl>
            <div class="event-actions">
              <button class="btn btn-primary" type="button" onclick={() => void commitDrawnEvent(true)}>
                {app.t('campaign.applyWithShift')}
              </button>
              <button class="btn" type="button" onclick={() => void commitDrawnEvent(false)}>
                {app.t('campaign.logOnly')}
              </button>
            </div>
          </article>
        {/if}
      </div>
    {/if}
  </div>
</div>

<style>
  .campaign {
    padding: var(--sp-6) var(--sp-6) var(--sp-7);
  }

  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--sp-4);
    margin-bottom: var(--sp-5);
  }

  h1 {
    font-size: var(--fs-2xl);
  }

  h2 {
    font-size: var(--fs-lg);
  }

  .head p {
    margin-top: var(--sp-2);
    max-width: 680px;
  }

  .date-card {
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
    padding: var(--sp-3) var(--sp-4);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    background: var(--surface);
  }

  .date-label {
    font-size: var(--fs-xs);
  }

  .date-val {
    font-family: var(--font-doc);
    font-size: var(--fs-lg);
  }

  .step-btns {
    display: flex;
    gap: var(--sp-1);
  }

  .btn-sm {
    min-height: 28px;
    padding: 0 var(--sp-2);
    font-size: var(--fs-xs);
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
    display: flex;
    flex-direction: column;
    gap: var(--sp-4);
    padding-top: var(--sp-4);
  }

  .split {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 340px;
    gap: var(--sp-5);
    align-items: start;
  }

  .card {
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
    padding: var(--sp-4);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    background: var(--surface);
  }

  .date-form {
    display: flex;
    gap: var(--sp-2);
    max-width: 340px;
  }

  .ms-list {
    margin: 0;
    padding: 0;
    list-style: none;
    border-top: 1px solid var(--line);
  }

  .ms-row {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    gap: var(--sp-3);
    align-items: start;
    padding: var(--sp-3) 0;
    border-bottom: 1px solid var(--line);
  }

  .ms-row.done {
    opacity: 0.6;
  }

  .ms-top {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
  }

  .kind-tag {
    padding: 0 var(--sp-2);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    font-size: var(--fs-xs);
    color: var(--text-2);
  }

  .ms-meta {
    margin-top: 2px;
    font-size: var(--fs-xs);
  }

  .ms-note {
    margin-top: var(--sp-1);
    font-size: var(--fs-sm);
  }

  .textarea {
    padding: var(--sp-2) var(--sp-3);
    resize: vertical;
  }

  .poll-controls {
    display: grid;
    grid-template-columns: 140px 140px minmax(0, 1fr) auto;
    gap: var(--sp-3);
    align-items: end;
  }

  .check-inline {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-2);
    font-size: var(--fs-sm);
    color: var(--text-2);
    cursor: pointer;
  }

  .bars {
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
  }

  .bar-row {
    display: grid;
    grid-template-columns: 180px minmax(0, 1fr) 64px;
    gap: var(--sp-3);
    align-items: center;
    font-size: var(--fs-sm);
  }

  .bar-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .bar-track {
    height: 12px;
    background: var(--bg-sunk);
    border: 1px solid var(--line);
  }

  .bar-fill {
    display: block;
    height: 100%;
  }

  .bar-val {
    text-align: right;
  }

  .deck-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--sp-3);
  }

  .drawn-card {
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
    padding: var(--sp-4);
    border: 1px solid var(--accent);
    border-radius: var(--r-1);
    background: var(--bg);
  }

  .drawn-card h3 {
    font-size: var(--fs-lg);
  }

  .effect-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: var(--sp-3);
    margin: 0;
    padding: var(--sp-3);
    background: var(--bg-sunk);
    border: 1px solid var(--line);
    border-radius: var(--r-1);
  }

  .effect-grid dt {
    color: var(--text-3);
    font-size: var(--fs-xs);
  }

  .effect-grid dd {
    margin: 2px 0 0;
    font-weight: 600;
  }

  .swatch {
    display: inline-block;
    width: 10px;
    height: 10px;
    margin-right: var(--sp-2);
    border-radius: var(--r-1);
  }

  .pos {
    color: var(--ok);
  }

  .neg {
    color: var(--alert);
  }

  .event-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-2);
  }

  .empty {
    padding: var(--sp-4) 0;
    font-size: var(--fs-sm);
  }

  @media (max-width: 1100px) {
    .split {
      grid-template-columns: 1fr;
    }

    .poll-controls {
      grid-template-columns: 1fr 1fr;
    }
  }
</style>
