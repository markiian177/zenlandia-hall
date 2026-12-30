<script lang="ts">
  import { onDestroy } from 'svelte';
  import type { McChamberSummary, McConfig, McPresidentialSummary, McSummary } from '../engine/montecarlo.ts';
  import type { WorldData } from '../engine/types.ts';
  import { fmtInt, fmtPercent } from '../lib/format.ts';
  import { McCancelled, runMonteCarlo } from '../lib/montecarlo-client.ts';
  import type { McRun } from '../lib/montecarlo-client.ts';
  import { toast } from '../lib/stores/toast.svelte.ts';

  interface Props {
    data: WorldData;
    /** Збирає конфігурацію прогнозу з поточних налаштувань штабу; null, якщо вибори налаштовано некоректно. */
    buildConfig: (runs: number) => McConfig | null;
  }

  let { data, buildConfig }: Props = $props();

  const RUN_OPTIONS = [200, 1000, 5000];

  let runs = $state(1000);
  let running = $state(false);
  let progress = $state(0);
  let summary = $state.raw<McSummary | null>(null);
  let handle: McRun | null = null;

  const nameOf = (id: string): string => data.parties.find((party) => party.id === id)?.name ?? data.people.find((person) => person.id === id)?.name ?? id;
  const colorOf = (id: string): string => data.parties.find((party) => party.id === id)?.color ?? data.parties.find((party) => party.leaderId === id)?.color ?? '#8a8f94';

  async function start(): Promise<void> {
    const config = buildConfig(runs);
    if (!config) return;
    running = true;
    progress = 0;
    summary = null;
    handle = runMonteCarlo(config, (done, total) => {
      progress = total > 0 ? done / total : 0;
    });
    try {
      summary = await handle.promise;
    } catch (error) {
      if (!(error instanceof McCancelled)) toast.error(`Прогноз не вдався: ${error instanceof Error ? error.message : 'невідома помилка'}`);
    } finally {
      running = false;
      handle = null;
    }
  }

  function cancel(): void {
    handle?.cancel();
  }

  onDestroy(() => handle?.cancel());

  const chamber = $derived(summary && summary.kind !== 'presidential' ? (summary as McChamberSummary) : null);
  const president = $derived(summary && summary.kind === 'presidential' ? (summary as McPresidentialSummary) : null);
  const chamberRows = $derived(chamber ? Object.entries(chamber.parties).sort((a, b) => b[1].mean - a[1].mean) : []);
  const presidentRows = $derived(president ? Object.entries(president.candidates).sort((a, b) => b[1].winProbability - a[1].winProbability) : []);
</script>

<section class="forecast" aria-labelledby="forecast-title">
  <h2 id="forecast-title">Прогноз: Монте-Карло</h2>
  <p class="muted lead">Багато виборів з різними сідами за поточними правилами й налаштуваннями штабу. Показує ймовірності, а не один результат.</p>

  <div class="controls">
    <label class="field">
      <span>Кількість виборів</span>
      <select class="input" bind:value={runs} disabled={running}>
        {#each RUN_OPTIONS as option (option)}<option value={option}>{fmtInt(option)}</option>{/each}
      </select>
    </label>
    {#if running}
      <button class="btn" type="button" onclick={cancel}>Скасувати</button>
    {:else}
      <button class="btn btn-primary" type="button" onclick={() => void start()}>Порахувати прогноз</button>
    {/if}
  </div>

  {#if running}
    <div class="meter" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.round(progress * 100)}>
      <span style:width="{progress * 100}%"></span>
    </div>
  {/if}

  {#if chamber}
    <p class="faint note">
      {fmtInt(chamber.runs)} виборів, {fmtInt(chamber.totalSeats)} місць, більшість {fmtInt(chamber.majority)}, середня явка {fmtPercent(chamber.meanTurnout * 100)}.
    </p>
    <div class="scroll">
      <table class="ledger">
        <thead>
          <tr>
            <th scope="col">Партія</th>
            <th scope="col" class="right">Місць</th>
            <th scope="col" class="right">90 % прогонів</th>
            <th scope="col" class="right">Перше місце</th>
            <th scope="col" class="right">Більшість</th>
          </tr>
        </thead>
        <tbody>
          {#each chamberRows as [id, stats] (id)}
            <tr>
              <td><span class="dot" style:background={colorOf(id)}></span>{nameOf(id)}</td>
              <td class="right num">{stats.mean.toFixed(1)} ± {stats.sd.toFixed(1)}</td>
              <td class="right num">{stats.p5}–{stats.p95}</td>
              <td class="right num">{fmtPercent(stats.probFirst * 100)}</td>
              <td class="right num">{fmtPercent(stats.probMajority * 100)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {:else if president}
    <p class="faint note">{fmtInt(president.runs)} виборів, середня явка {fmtPercent(president.meanTurnout * 100)}.</p>
    <div class="scroll">
      <table class="ledger">
        <thead>
          <tr>
            <th scope="col">Кандидат</th>
            <th scope="col" class="right">1-й тур</th>
            <th scope="col" class="right">Другий тур</th>
            <th scope="col" class="right">Перемога</th>
          </tr>
        </thead>
        <tbody>
          {#each presidentRows as [id, stats] (id)}
            <tr>
              <td><span class="dot" style:background={colorOf(id)}></span>{nameOf(id)}</td>
              <td class="right num">{fmtPercent(stats.meanFirstRoundShare)}</td>
              <td class="right num">{fmtPercent(stats.probRound2 * 100)}</td>
              <td class="right num">{fmtPercent(stats.winProbability * 100)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    <p class="faint note">
      Кількість турів:
      {#each Object.entries(president.roundsDistribution) as [rounds, share] (rounds)}
        <span class="num">{rounds}: {fmtPercent(share * 100)}</span>{' '}
      {/each}
    </p>
  {/if}
</section>

<style>
  h2 {
    font-size: var(--fs-lg);
  }

  .lead {
    margin-top: var(--sp-1);
    font-size: var(--fs-sm);
  }

  .controls {
    display: flex;
    align-items: flex-end;
    gap: var(--sp-3);
    margin-top: var(--sp-3);
  }

  .meter {
    height: 6px;
    margin-top: var(--sp-3);
    border: 1px solid var(--line-strong);
    background: var(--bg-sunk);
  }

  .meter span {
    display: block;
    height: 100%;
    background: var(--accent);
  }

  .note {
    margin-top: var(--sp-3);
    font-size: var(--fs-sm);
  }

  .scroll {
    margin-top: var(--sp-2);
    overflow-x: auto;
  }

  .dot {
    display: inline-block;
    width: 10px;
    height: 10px;
    margin-right: var(--sp-2);
    border-radius: 50%;
  }
</style>
