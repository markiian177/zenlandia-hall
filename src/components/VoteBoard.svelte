<script lang="ts">
  import { untrack } from 'svelte';
  import type { ChamberVoteResult } from '../engine/voting.ts';
  import { fmtInt } from '../lib/format.ts';
  import { SPEEDS, Ticker } from '../lib/ticker.ts';
  import Hemicycle from '../lib/ui/Hemicycle.svelte';

  interface Props {
    title: string;
    result: ChamberVoteResult;
    /** Партії зліва направо (для напівкола). */
    order: readonly string[];
    names: Readonly<Record<string, string>>;
    colors: Readonly<Record<string, string>>;
    unit: string;
    onFinished: () => void;
  }

  let { title, result, order, names, colors, unit, onFinished }: Props = $props();

  const MAX_FRAMES = 70;
  let index = $state(0);
  let speed = $state(1);
  let done = $state(false);
  let ticker: Ticker | null = null;

  const chunk = $derived(Math.max(1, Math.ceil(result.ballots.length / MAX_FRAMES)));

  // Нове голосування починає відтворення з початку; таймер завжди прибирається.
  $effect(() => {
    const ballots = result.ballots.length;
    const size = Math.max(1, Math.ceil(ballots / MAX_FRAMES));
    const frames = Math.ceil(ballots / size) + 1;
    index = 0;
    done = false;
    ticker?.dispose();
    if (frames <= 1) {
      done = true;
      onFinished();
      return;
    }
    const created = new Ticker({
      frameCount: frames,
      baseIntervalMs: 110,
      onFrame: (value) => {
        index = value;
      },
      onFinish: () => {
        done = true;
        onFinished();
      },
    });
    created.setSpeed(untrack(() => speed));
    ticker = created;
    created.play();
    return () => created.dispose();
  });

  function setSpeed(value: number): void {
    speed = value;
    ticker?.setSpeed(value);
  }

  const shown = $derived(Math.min(result.ballots.length, index * chunk));
  const tallies = $derived.by(() => {
    const votesFor: Record<string, number> = {};
    const against: Record<string, number> = {};
    let yes = 0;
    let no = 0;
    for (let i = 0; i < shown; i++) {
      const ballot = result.ballots[i];
      if (!ballot) break;
      if (ballot.vote === 'for') {
        votesFor[ballot.partyId] = (votesFor[ballot.partyId] ?? 0) + 1;
        yes++;
      } else {
        against[ballot.partyId] = (against[ballot.partyId] ?? 0) + 1;
        no++;
      }
    }
    return { votesFor, against, yes, no };
  });
  const neededPercent = $derived(result.total > 0 ? (result.needed / result.total) * 100 : 0);
</script>

<section class="board" aria-labelledby="board-title">
  <header>
    <h3 id="board-title">{title}</h3>
    <div class="speed" role="group" aria-label="Швидкість голосування">
      {#each SPEEDS as option (option)}
        <button type="button" aria-pressed={speed === option} onclick={() => setSpeed(option)}>{option}×</button>
      {/each}
      <button type="button" disabled={done} onclick={() => ticker?.skipToEnd()}>До результату</button>
    </div>
  </header>

  <div class="counts" aria-live="polite">
    <p class="big yes"><span class="num">{fmtInt(tallies.yes)}</span> за</p>
    <p class="big no"><span class="num">{fmtInt(tallies.no)}</span> проти</p>
    <p class="need muted">потрібно <span class="num">{fmtInt(result.needed)}</span> із <span class="num">{fmtInt(result.total)}</span> {unit}</p>
  </div>

  <div class="meter" aria-hidden="true">
    <span class="yesbar" style:width="{result.total > 0 ? (tallies.yes / result.total) * 100 : 0}%"></span>
    <span class="nobar" style:width="{result.total > 0 ? (tallies.no / result.total) * 100 : 0}%"></span>
    <span class="mark" style:left="{neededPercent}%"></span>
  </div>

  <Hemicycle {order} counts={tallies.votesFor} pending={tallies.against} {names} {colors} total={result.total} legend={false} />
  <p class="faint note">Суцільні місця голосують «за», напівпрозорі «проти».</p>

  {#if done}
    <p class="outcome" class:ok={result.passed} role="status">{result.passed ? 'Ухвалено' : 'Не ухвалено'}: {fmtInt(result.for)} «за», потрібно було {fmtInt(result.needed)}.</p>
  {/if}
</section>

<style>
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sp-3);
    margin-bottom: var(--sp-3);
  }

  h3 {
    font-size: var(--fs-lg);
  }

  .speed {
    display: flex;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
  }

  .speed button {
    min-height: 30px;
    padding: 0 var(--sp-3);
    border: 0;
    background: transparent;
    color: var(--text-2);
    font-size: var(--fs-sm);
  }

  .speed button + button {
    border-left: 1px solid var(--line-strong);
  }

  .speed button[aria-pressed='true'] {
    background: var(--accent);
    color: var(--accent-ink);
    font-weight: 600;
  }

  .counts {
    display: flex;
    align-items: baseline;
    gap: var(--sp-5);
  }

  .big {
    font-size: var(--fs-xl);
  }

  .big .num {
    font-size: var(--fs-2xl);
  }

  .yes {
    color: var(--ok);
  }

  .no {
    color: var(--alert);
  }

  .need {
    margin-left: auto;
    font-size: var(--fs-sm);
  }

  .meter {
    position: relative;
    display: flex;
    height: 10px;
    margin: var(--sp-2) 0 var(--sp-4);
    border: 1px solid var(--line-strong);
    background: var(--bg-sunk);
  }

  .yesbar {
    background: var(--ok);
  }

  .nobar {
    margin-left: auto;
    background: var(--alert);
  }

  .mark {
    position: absolute;
    top: -4px;
    bottom: -4px;
    width: 2px;
    background: var(--text);
  }

  .note {
    margin-top: var(--sp-2);
    font-size: var(--fs-xs);
  }

  .outcome {
    margin-top: var(--sp-3);
    padding: var(--sp-2) var(--sp-3);
    border-left: 4px solid var(--alert);
    background: var(--alert-soft);
    font-weight: 600;
  }

  .outcome.ok {
    border-left-color: var(--ok);
    background: transparent;
  }
</style>
