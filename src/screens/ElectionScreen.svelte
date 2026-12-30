<script lang="ts">
  import { onDestroy } from 'svelte';
  import CampaignHq from '../components/CampaignHq.svelte';
  import ForecastPanel from '../components/ForecastPanel.svelte';
  import NightBoard from '../components/NightBoard.svelte';
  import { nightForParliament, nightForPresidential, nightForSenate } from '../engine/counting.ts';
  import type { NightFrame, PresidentialNight } from '../engine/counting.ts';
  import { orderPartiesByIdeology } from '../engine/hemicycle.ts';
  import type { McConfig } from '../engine/montecarlo.ts';
  import { runParliamentElection } from '../engine/parliament.ts';
  import type { ParliamentResult } from '../engine/parliament.ts';
  import { defaultCandidates, registerCandidates, runPresidentialElection } from '../engine/presidential.ts';
  import type { Candidate, PresidentialResult } from '../engine/presidential.ts';
  import { electionBlock } from '../engine/regime.ts';
  import { randomSeed } from '../engine/rng.ts';
  import { simpleMajority } from '../engine/seats.ts';
  import { runSenateElection } from '../engine/senate.ts';
  import type { SenateResult } from '../engine/senate.ts';
  import { SYSTEM_LABEL } from '../engine/systems.ts';
  import type { WorldData } from '../engine/types.ts';
  import { errorText } from '../lib/bridge.ts';
  import type { CampaignKind } from '../lib/campaign.ts';
  import { fmtInt, fmtPercent } from '../lib/format.ts';
  import { app } from '../lib/stores/app.svelte.ts';
  import { campaign } from '../lib/stores/campaign.svelte.ts';
  import { toast } from '../lib/stores/toast.svelte.ts';
  import { world } from '../lib/stores/world.svelte.ts';
  import { SPEEDS, Ticker } from '../lib/ticker.ts';
  import { registrySnapshot } from '../services/index.ts';
  import { regimeStateOf } from '../services/world-state.ts';

  interface Props {
    kind: CampaignKind;
    data: WorldData;
  }

  let { kind, data }: Props = $props();

  type AnyResult = ParliamentResult | SenateResult | PresidentialResult;
  type Phase = 'setup' | 'counting' | 'finished';

  let phase = $state<Phase>('setup');
  let seed = $state(randomSeed());
  let result = $state.raw<AnyResult | null>(null);
  let frames = $state.raw<NightFrame[]>([]);
  let rounds = $state.raw<PresidentialNight['rounds']>([]);
  let frameIndex = $state(0);
  let playing = $state(false);
  let speed = $state(1);
  let savedId = $state<string | null>(null);
  let committing = $state(false);
  let ticker: Ticker | null = null;

  const block = $derived(electionBlock(regimeStateOf(data.state)));
  const heading = $derived(kind === 'parliament' ? 'Палата Делегацій' : kind === 'senate' ? 'Сенат Рівних' : data.state.headOfStateTitle);
  const parties = $derived(data.parties.filter((party) => party.active));

  const names = $derived(Object.fromEntries([...data.parties.map((party) => [party.id, party.name]), ...data.people.map((person) => [person.id, person.name])]));
  const colors = $derived(
    Object.fromEntries([
      ...data.parties.map((party) => [party.id, party.color]),
      ...data.people.map((person) => [person.id, data.parties.find((party) => party.leaderId === person.id)?.color ?? '#8a8f94']),
    ]),
  );
  const ideology = $derived(orderPartiesByIdeology(parties).map((party) => party.id));

  function candidates(): Candidate[] {
    const registered = campaign.presidential.registered;
    return registered ? registerCandidates(registered, data.parties) : defaultCandidates(data.parties, data.people);
  }

  function chamberRules() {
    return { threshold: data.state.electionThreshold, populationPerSeat: data.state.populationPerSeat, system: campaign.parliament.system };
  }

  function senateRules() {
    return { seatsPerRegion: campaign.senate.seatsPerRegion, system: campaign.senate.system, threshold: 0 };
  }

  /** Конфігурація прогнозу з поточних налаштувань штабу. */
  function forecastConfig(runs: number): McConfig | null {
    if (kind === 'parliament') {
      return { kind: 'parliament', runs, baseSeed: seed, regions: data.regions, parties: data.parties, rules: chamberRules(), godMode: campaign.parliament.godMode };
    }
    if (kind === 'senate') {
      return { kind: 'senate', runs, baseSeed: seed, regions: data.regions, parties: data.parties, rules: senateRules(), godMode: campaign.senate.godMode };
    }
    const list = candidates();
    if (list.length < 2) {
      toast.error('Для прогнозу потрібно щонайменше два кандидати');
      return null;
    }
    return { kind: 'presidential', runs, baseSeed: seed, regions: data.regions, candidates: list, rules: { advancement: campaign.presidential.advancement }, godMode: campaign.presidential.godMode };
  }

  function dispose(): void {
    ticker?.dispose();
    ticker = null;
    playing = false;
  }

  onDestroy(dispose);

  function start(): void {
    dispose();
    try {
      if (kind === 'parliament') {
        const run = runParliamentElection({ seed, regions: data.regions, parties: data.parties, rules: chamberRules(), godMode: campaign.parliament.godMode });
        result = run;
        frames = nightForParliament(run);
        rounds = [];
      } else if (kind === 'senate') {
        const run = runSenateElection({ seed, regions: data.regions, parties: data.parties, rules: senateRules(), godMode: campaign.senate.godMode });
        result = run;
        frames = nightForSenate(run, data.regions);
        rounds = [];
      } else {
        const run = runPresidentialElection({
          seed,
          regions: data.regions,
          candidates: candidates(),
          rules: { advancement: campaign.presidential.advancement },
          godMode: campaign.presidential.godMode,
        });
        const night = nightForPresidential(run, data.regions);
        result = run;
        frames = night.frames;
        rounds = night.rounds;
      }
    } catch (error) {
      toast.error(errorText(error));
      return;
    }
    savedId = null;
    frameIndex = 0;
    phase = 'counting';
    ticker = new Ticker({
      frameCount: frames.length,
      onFrame: (index) => {
        frameIndex = index;
      },
      onFinish: () => {
        playing = false;
        phase = 'finished';
      },
    });
    ticker.setSpeed(speed);
    ticker.play();
    playing = true;
  }

  function togglePlay(): void {
    if (!ticker) return;
    if (phase === 'finished') {
      replay();
      return;
    }
    ticker.toggle();
    playing = ticker.playing;
  }

  function step(): void {
    ticker?.step();
    playing = false;
  }

  function skip(): void {
    ticker?.skipToEnd();
  }

  function replay(): void {
    if (!ticker) return;
    phase = 'counting';
    ticker.restart();
    frameIndex = 0;
    ticker.play();
    playing = true;
  }

  function setSpeed(value: number): void {
    speed = value;
    ticker?.setSpeed(value);
  }

  function seek(index: number): void {
    if (!ticker) return;
    ticker.pause();
    playing = false;
    phase = 'counting';
    ticker.seek(index);
    frameIndex = ticker.index;
    if (ticker.finished) phase = 'finished';
  }

  function backToSetup(): void {
    dispose();
    phase = 'setup';
    result = null;
    frames = [];
  }

  function newSeed(): void {
    seed = randomSeed();
  }

  async function commit(): Promise<void> {
    const run = result;
    if (!run) return;
    committing = true;
    const snapshot = registrySnapshot(data.parties, data.people, data.regions, data.state.headOfStateTitle);
    const id = await world.act((services) => {
      if (kind === 'parliament') return services.elections.commitParliament(run as ParliamentResult, snapshot);
      if (kind === 'senate') return services.elections.commitSenate(run as SenateResult, snapshot);
      return services.elections.commitPresidential(run as PresidentialResult, snapshot);
    }, 'pre-election');
    committing = false;
    if (id) {
      savedId = id;
      toast.ok('Вибори записано в архів');
    }
  }

  function showOnMap(): void {
    if (!savedId) return;
    app.mapSource = savedId;
    app.section = 'map';
  }

  const frame = $derived(frames[frameIndex] ?? null);
  const roundLabel = $derived(frame && frame.round !== null ? `Тур ${frame.round} із ${rounds.length}` : null);
  const totalSeats = $derived(result && kind !== 'presidential' ? (result as ParliamentResult | SenateResult).totalSeats : null);

  const summary = $derived.by(() => {
    if (!result || phase !== 'finished') return null;
    if (kind === 'presidential') {
      const run = result as PresidentialResult;
      const last = run.rounds[run.rounds.length - 1];
      return `Переможець: ${names[run.winnerId] ?? run.winnerId}. Турів: ${run.rounds.length}, у вирішальному ${fmtPercent(last?.shares[run.winnerId] ?? 0)} голосів.`;
    }
    const run = result as ParliamentResult | SenateResult;
    const seats = kind === 'parliament' ? (run as ParliamentResult).national.seats : (run as SenateResult).seats;
    const top = run.partyOrder.map((id) => ({ id, seats: seats[id] ?? 0 })).sort((a, b) => b.seats - a.seats)[0];
    if (!top) return null;
    const need = simpleMajority(run.totalSeats);
    return `Найбільше місць у «${names[top.id] ?? top.id}»: ${fmtInt(top.seats)} із ${fmtInt(run.totalSeats)}. ${top.seats >= need ? 'Вона має абсолютну більшість.' : `Власної більшості немає, потрібно ${fmtInt(need)}.`}`;
  });

  const rulesLine = $derived(
    kind === 'presidential'
      ? `Кандидатів на бюлетені: ${fmtInt(candidates().filter((candidate) => campaign.presidential.godMode.candidates[candidate.personId]?.status !== 'withdrawn').length)}`
      : `${SYSTEM_LABEL[kind === 'parliament' ? campaign.parliament.system : campaign.senate.system]}, ${kind === 'parliament' ? `поріг ${fmtPercent(data.state.electionThreshold)}` : `сенаторів від регіону ${campaign.senate.seatsPerRegion}`}`,
  );
</script>

<div class="screen">
  <header class="head">
    <h1>{heading}</h1>
    <p class="muted">
      {#if kind === 'presidential'}
        Президентські вибори в кілька турів: реєстрація кандидатів, підрахунок по регіонах, вирішальний тур.
      {:else if kind === 'senate'}
        Вибори до Сенату на тій самій моделі електорату, що й Палата.
      {:else}
        Парламентські вибори: підрахунок по регіонах із напівколом, що наповнюється наживо.
      {/if}
    </p>
  </header>

  {#if block}
    <div class="blocked" role="alert">
      <h2>Вибори неможливі</h2>
      <p>
        {#if block === 'authoritarian'}
          У державі авторитарний режим, вибори скасовано.
        {:else}
          Вибори призупинено на час {data.state.securityState === 'martial' ? 'воєнного' : 'надзвичайного'} стану.
        {/if}
        Змінити режим можна на панелі в розділі «Правила й стан держави».
      </p>
      <button class="btn" type="button" onclick={() => (app.section = 'dashboard')}>Перейти на панель</button>
    </div>
  {:else if phase === 'setup'}
    <div class="setup">
      <div class="left">
        <section class="start" aria-labelledby="start-title">
          <h2 id="start-title">Початок виборів</h2>
          <p class="muted">{rulesLine}</p>
          <div class="seed">
            <label class="field">
              <span>Сід виборів</span>
              <input class="input num" type="number" min="0" max="4294967295" step="1" bind:value={seed} />
            </label>
            <button class="btn" type="button" onclick={newSeed}>Випадковий</button>
          </div>
          <p class="faint hint">Той самий сід за тих самих налаштувань завжди дає той самий результат.</p>
          <button class="btn btn-primary go" type="button" onclick={start}>Розпочати вибори</button>
        </section>
        <ForecastPanel {data} buildConfig={forecastConfig} />
      </div>
      <CampaignHq {kind} {data} />
    </div>
  {:else if frame}
    <div class="controls" role="group" aria-label="Керування підрахунком">
      <button class="btn btn-primary" type="button" onclick={togglePlay}>{phase === 'finished' ? 'Спочатку' : playing ? 'Пауза' : 'Далі'}</button>
      <button class="btn" type="button" disabled={phase === 'finished'} onclick={step}>Крок</button>
      <div class="segments" role="group" aria-label="Швидкість">
        {#each SPEEDS as option (option)}
          <button type="button" class="segment" aria-pressed={speed === option} onclick={() => setSpeed(option)}>{option}×</button>
        {/each}
      </div>
      <button class="btn" type="button" disabled={phase === 'finished'} onclick={skip}>До результату</button>
      <input
        class="scrub"
        type="range"
        min="0"
        max={frames.length - 1}
        step="1"
        value={frameIndex}
        aria-label="Положення підрахунку"
        oninput={(event) => seek(Number(event.currentTarget.value))}
      />
      <button class="btn btn-quiet" type="button" onclick={backToSetup}>До штабу</button>
    </div>

    <NightBoard {data} {frame} {frames} {kind} {names} {colors} order={ideology} {totalSeats} {roundLabel} />

    {#if phase === 'finished'}
      <section class="done" aria-labelledby="done-title">
        <h2 id="done-title">Підсумок</h2>
        {#if summary}<p>{summary}</p>{/if}
        <p class="faint">Сід <span class="num">{seed}</span>. Результат ще не в архіві.</p>
        <div class="actions">
          {#if savedId}
            <button class="btn btn-primary" type="button" onclick={showOnMap}>Показати на карті</button>
            <button class="btn" type="button" onclick={() => { newSeed(); backToSetup(); }}>Нові вибори</button>
          {:else}
            <button class="btn btn-primary" type="button" disabled={committing} onclick={() => void commit()}>Записати в архів</button>
            <button class="btn" type="button" onclick={replay}>Переглянути ще раз</button>
            <button class="btn btn-quiet" type="button" onclick={() => { newSeed(); backToSetup(); }}>Відкинути</button>
          {/if}
        </div>
      </section>
    {/if}
  {/if}
</div>

<style>
  .screen {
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
    max-width: 720px;
  }

  h2 {
    font-size: var(--fs-lg);
  }

  .setup {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 460px;
    gap: var(--sp-7);
    align-items: start;
  }

  .left {
    display: grid;
    gap: var(--sp-7);
  }

  .start {
    display: grid;
    gap: var(--sp-3);
    max-width: 520px;
  }

  .seed {
    display: flex;
    align-items: flex-end;
    gap: var(--sp-3);
  }

  .hint {
    font-size: var(--fs-sm);
  }

  .go {
    justify-self: start;
    min-height: 44px;
    padding: 0 var(--sp-6);
    font-size: var(--fs-md);
  }

  .blocked {
    display: grid;
    justify-items: start;
    gap: var(--sp-3);
    max-width: 560px;
    padding: var(--sp-4) var(--sp-4) var(--sp-4) var(--sp-5);
    border: 1px solid var(--alert);
    border-left-width: 4px;
    background: var(--alert-soft);
  }

  .controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sp-3);
    margin-bottom: var(--sp-4);
  }

  .segments {
    display: flex;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
  }

  .segment {
    min-height: 34px;
    padding: 0 var(--sp-3);
    border: 0;
    background: transparent;
    color: var(--text-2);
    font-family: var(--font-mono);
    font-size: var(--fs-sm);
  }

  .segment + .segment {
    border-left: 1px solid var(--line-strong);
  }

  .segment[aria-pressed='true'] {
    background: var(--accent);
    color: var(--accent-ink);
    font-weight: 600;
  }

  .scrub {
    flex: 1;
    min-width: 160px;
    accent-color: var(--accent);
  }

  .done {
    display: grid;
    gap: var(--sp-2);
    max-width: 760px;
    margin-top: var(--sp-6);
    padding-top: var(--sp-4);
    border-top: 1px solid var(--line-strong);
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-2);
    margin-top: var(--sp-2);
  }

  @media (max-width: 1200px) {
    .setup {
      grid-template-columns: 1fr;
    }
  }
</style>
