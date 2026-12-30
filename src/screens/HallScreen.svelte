<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import BillComposer from '../components/BillComposer.svelte';
  import CoalitionBuilder from '../components/CoalitionBuilder.svelte';
  import FactionTable from '../components/FactionTable.svelte';
  import type { FactionRow } from '../components/FactionTable.svelte';
  import GovernmentPanel from '../components/GovernmentPanel.svelte';
  import ReferendumBoard from '../components/ReferendumBoard.svelte';
  import VoteBoard from '../components/VoteBoard.svelte';
  import { SPECIAL, findBill, needsInitiator } from '../engine/bills.ts';
  import { planConsequences } from '../engine/consequences.ts';
  import { orderPartiesByIdeology } from '../engine/hemicycle.ts';
  import { randomSeed } from '../engine/rng.ts';
  import { regimeStateOf } from '../services/world-state.ts';
  import type { SenateResult } from '../engine/senate.ts';
  import type { WorldData } from '../engine/types.ts';
  import {
    crisisApplies,
    nextAction,
    partySupport,
    reduceProcedure,
    runHouseVote,
    runReferendum,
    runSenateVote,
    verdictLabel,
    verdictOf,
    votesNeeded,
  } from '../engine/voting.ts';
  import type {
    ChamberVoteResult,
    Initiator,
    ProcedureEvent,
    ProcedureState,
    ReferendumResult,
    SupportContext,
    VoteMode,
    VoterParty,
  } from '../engine/voting.ts';
  import { errorText } from '../lib/bridge.ts';
  import { fmtDateTime } from '../lib/format.ts';
  import { relationLookup } from '../lib/relations.ts';
  import { app } from '../lib/stores/app.svelte.ts';
  import { toast } from '../lib/stores/toast.svelte.ts';
  import { world } from '../lib/stores/world.svelte.ts';
  import type { Government, PresidentInfo, StageRecord, VoteKind, VoteRecordSpec } from '../services/index.ts';

  interface Props {
    data: WorldData;
  }

  let { data }: Props = $props();

  // ---------------------------------------------------------------------------------------------
  // Дані зі світу
  // ---------------------------------------------------------------------------------------------

  type Summary = { id: string; kind: VoteKind; heldAt: number; title: string; verdict: Parameters<typeof verdictLabel>[0]; category: string };

  let government = $state.raw<Government | null>(null);
  let president = $state.raw<PresidentInfo | null>(null);
  let senate = $state.raw<SenateResult | null>(null);
  let history = $state.raw<Summary[]>([]);
  let coalitionOpen = $state(false);

  async function refresh(): Promise<void> {
    const services = world.services;
    if (!services) return;
    try {
      const [gov, pres, latestSenate, list] = await Promise.all([
        services.government.current(),
        services.government.currentPresident(),
        services.elections.latest('senate'),
        services.votes.list(8),
      ]);
      government = gov;
      president = pres;
      history = list;
      senate = latestSenate ? ((await services.elections.load<SenateResult>(latestSenate.id))?.result ?? null) : null;
    } catch (error) {
      toast.error(`Не вдалося прочитати стан палати: ${errorText(error)}`);
    }
  }

  // Дані оновлюються при відкритті екрана й після будь-якої зміни світу.
  $effect(() => {
    void world.elections;
    void data.state;
    void refresh();
  });

  // ---------------------------------------------------------------------------------------------
  // Законопроєкт
  // ---------------------------------------------------------------------------------------------

  let groupName = $state('');
  let categoryId = $state('');
  let title = $state('');
  let body = $state('');
  let initiator = $state<Initiator | null>(null);
  let targetRegionId = $state('');
  let threshold = $state('');

  let seed = $state(randomSeed());
  let proc = $state<ProcedureState>('idle');
  let stages = $state.raw<StageRecord[]>([]);
  let loyaltyUpdates = $state.raw<Record<string, number>>({});
  let referendum = $state.raw<ReferendumResult | null>(null);
  let animating = $state(false);
  let saving = $state(false);
  let modes = $state.raw<Record<string, VoteMode>>({});
  let overrides = $state.raw<Record<string, number>>({});

  type Board = { kind: 'chamber'; title: string; result: ChamberVoteResult; unit: string } | { kind: 'referendum'; result: ReferendumResult };
  let board = $state.raw<Board | null>(null);
  let pending: { event: ProcedureEvent; stage: StageRecord | null; loyalty?: Record<string, number> } | null = null;

  const authoritarian = $derived(data.state.regime === 'authoritarian');
  const security = $derived(data.state.securityState);
  const initiatorNeeded = $derived(needsInitiator(categoryId) && !authoritarian && security === 'peace');
  const procCtx = $derived({ category: categoryId, authoritarian });
  const partyName = (id: string): string => data.parties.find((party) => party.id === id)?.name ?? id;
  const partyColor = (id: string): string => data.parties.find((party) => party.id === id)?.color ?? '#8a8f94';
  const presidentName = $derived(president ? (data.people.find((person) => person.id === president?.personId)?.name ?? '') : '');

  const voters = $derived<VoterParty[]>(
    (government?.parties ?? [])
      .filter((party) => party.seats > 0)
      .map((party) => ({
        id: party.partyId,
        economic: data.parties.find((entry) => entry.id === party.partyId)?.economic ?? 0,
        social: data.parties.find((entry) => entry.id === party.partyId)?.social ?? 0,
        seats: party.seats,
        status: party.status,
        loyalty: party.loyalty,
      })),
  );
  const statusOf = (id: string) => voters.find((party) => party.id === id)?.status ?? null;
  const crisisUnity = $derived(
    !authoritarian && security !== 'peace' && president?.partyId != null && statusOf(president.partyId) === 'coalition' && crisisApplies(categoryId),
  );
  const supportContext = $derived<SupportContext>({
    category: categoryId || null,
    initiator: initiatorNeeded ? initiator : null,
    relation: relationLookup(data.relations),
    presidentPartyId: president?.partyId ?? null,
    rulingPartyId: data.state.rulingPartyId,
    crisisUnity,
  });
  const explanations = $derived(Object.fromEntries(voters.map((party) => [party.id, partySupport(party, supportContext)])));
  const supportMap = $derived(Object.fromEntries(voters.map((party) => [party.id, overrides[party.id] ?? explanations[party.id]?.support ?? 50])));

  const senators = $derived(senate ? senate.regions.flatMap((region) => region.senators) : []);
  const totalSeats = $derived(voters.reduce((sum, party) => sum + party.seats, 0));
  const ideology = $derived(orderPartiesByIdeology(data.parties.filter((party) => party.active)).map((party) => party.id));
  const names = $derived(Object.fromEntries(data.parties.map((party) => [party.id, party.name])));
  const colors = $derived(Object.fromEntries(data.parties.map((party) => [party.id, party.color])));

  // Умови, за яких голосування можливе.
  const blockers = $derived.by(() => {
    const out: string[] = [];
    const kind = categoryId;
    if (kind === SPECIAL.referendum) return out;
    if (!government) out.push('Немає чинної палати: проведіть вибори до Палати Делегацій.');
    else if (!authoritarian && !government.formed && kind !== SPECIAL.impeachment) out.push('Спершу сформуйте коаліцію.');
    if (kind !== SPECIAL.noConfidence && senators.length === 0) out.push('Немає Сенату: проведіть вибори до Сенату Рівних.');
    if (!authoritarian && kind !== SPECIAL.noConfidence && !president) out.push(`Немає чинного ${data.state.headOfStateTitle.toLowerCase()}: проведіть президентські вибори.`);
    return out;
  });

  const thresholdValue = $derived(threshold.trim() === '' ? NaN : Number(threshold.replace(',', '.')));
  const extrasReady = $derived(
    categoryId === SPECIAL.moveCapital
      ? targetRegionId !== ''
      : categoryId === SPECIAL.electoralSystem || categoryId === SPECIAL.constitutionalReform
        ? Number.isFinite(thresholdValue) && thresholdValue >= 0 && thresholdValue <= 100
        : true,
  );
  const ready = $derived(
    categoryId !== '' && title.trim().length > 0 && extrasReady && (!initiatorNeeded || initiator !== null) && blockers.length === 0,
  );

  const action = $derived(nextAction(proc, procCtx));
  const verdict = $derived(verdictOf(proc));
  const started = $derived(proc !== 'idle' || board !== null);

  // ---------------------------------------------------------------------------------------------
  // Голосування
  // ---------------------------------------------------------------------------------------------

  const loyaltyApplies = $derived(!authoritarian && !crisisUnity && crisisApplies(categoryId));

  function show(next: Board, step: NonNullable<typeof pending>): void {
    board = next;
    pending = step;
    animating = true;
  }

  function finishStage(): void {
    const step = pending;
    pending = null;
    animating = false;
    if (!step) return;
    try {
      proc = reduceProcedure(proc, step.event, procCtx);
    } catch (error) {
      toast.error(errorText(error));
      return;
    }
    if (step.stage) stages = [...stages, step.stage];
    if (step.loyalty) loyaltyUpdates = { ...loyaltyUpdates, ...step.loyalty };
  }

  function recordOf(stage: StageRecord['stage'], chamber: 'house' | 'senate', result: ChamberVoteResult): StageRecord {
    return { stage, chamber, for: result.for, against: result.against, total: result.total, needed: result.needed, factions: result.factions };
  }

  function house(label: string, qualified: boolean, update: boolean, stage: StageRecord['stage'], heading: string, event: (passed: boolean) => ProcedureEvent): void {
    const result = runHouseVote(
      { seed, label, parties: voters, modes, support: supportMap, crisisUnity, needed: votesNeeded(totalSeats, qualified) },
      update,
    );
    show({ kind: 'chamber', title: heading, result, unit: 'місць' }, { event: event(result.passed), stage: recordOf(stage, 'house', result), loyalty: update ? result.loyalty : undefined });
  }

  function senateVote(label: string, qualified: boolean, override: boolean, stage: StageRecord['stage'], heading: string, event: (passed: boolean) => ProcedureEvent): void {
    const result = runSenateVote({
      seed,
      label,
      senators,
      statusOf,
      modes,
      support: supportMap,
      crisisUnity,
      override,
      needed: votesNeeded(senators.length, qualified),
    });
    show({ kind: 'chamber', title: heading, result, unit: 'сенаторів' }, { event: event(result.passed), stage: recordOf(stage, 'senate', result) });
  }

  function runNext(): void {
    if (!ready || animating) return;
    switch (action) {
      case 'house_vote':
        house('house', false, loyaltyApplies, 'house', 'Голосування в Палаті', (passed) => ({ type: 'house_result', passed }));
        break;
      case 'senate_vote':
        senateVote('senate', false, false, 'senate', 'Голосування в Сенаті', (passed) => ({ type: 'senate_result', passed }));
        break;
      case 'override_house':
        house('override-house', true, false, 'override_house', 'Подолання вето: Палата', (passed) => ({ type: 'override_house_result', passed }));
        break;
      case 'override_senate':
        senateVote('override-senate', true, true, 'override_senate', 'Подолання вето: Сенат', (passed) => ({ type: 'override_senate_result', passed }));
        break;
      case 'no_confidence':
        house('no-confidence', false, false, 'house', 'Вотум недовіри уряду', (passed) => ({ type: 'no_confidence_result', passed }));
        break;
      case 'impeachment_house':
        house('impeachment-house', true, false, 'impeachment_house', 'Імпічмент: Палата (дві третини)', (passed) => ({ type: 'impeachment_house_result', passed }));
        break;
      case 'impeachment_senate':
        senateVote('impeachment-senate', true, false, 'impeachment_senate', 'Імпічмент: Сенат (дві третини)', (passed) => ({ type: 'impeachment_senate_result', passed }));
        break;
      case 'referendum': {
        const result = runReferendum({ seed, regions: data.regions, partyIds: data.parties.filter((party) => party.active).map((party) => party.id), modes, support: supportMap });
        referendum = result;
        show({ kind: 'referendum', result }, { event: { type: 'referendum_result', passed: result.passed }, stage: null });
        break;
      }
      default:
        break;
    }
  }

  function sign(): void {
    proc = reduceProcedure(proc, { type: 'sign' }, procCtx);
  }

  function veto(): void {
    proc = reduceProcedure(proc, { type: 'veto' }, procCtx);
  }

  function reset(): void {
    pending = null;
    board = null;
    animating = false;
    proc = 'idle';
    stages = [];
    loyaltyUpdates = {};
    referendum = null;
    seed = randomSeed();
  }

  // Зміна категорії чи ініціатора до початку голосування скидає процедуру.
  $effect(() => {
    void categoryId;
    untrack(() => {
      if (!animating) reset();
    });
  });

  onDestroy(() => {
    pending = null;
  });

  // ---------------------------------------------------------------------------------------------
  // Запис результату
  // ---------------------------------------------------------------------------------------------

  const consequencePlan = $derived(
    verdict
      ? planConsequences({
          category: categoryId,
          verdict,
          regime: regimeStateOf(data.state),
          extra: { targetRegionId: targetRegionId || null, newThreshold: Number.isFinite(thresholdValue) ? thresholdValue : null },
          president: president ? { personId: president.personId, partyId: president.partyId } : null,
        })
      : null,
  );

  function consequenceText(): string[] {
    return (consequencePlan?.consequences ?? []).map((item) => {
      switch (item.type) {
        case 'move_capital':
          return `Столицю буде перенесено до регіону «${data.regions.find((region) => region.id === item.regionId)?.name ?? item.regionId}»`;
        case 'set_threshold':
          return `Виборчий поріг стане ${item.value}%`;
        case 'set_security':
          return item.to === 'martial' ? 'Буде оголошено воєнний стан' : item.to === 'emergency' ? 'Буде оголошено надзвичайний стан' : 'Буде відновлено мирний час';
        case 'seize_power':
          return `${data.people.find((person) => person.id === item.leaderId)?.name ?? 'Президент'} стане диктатором`;
        case 'restore_democracy':
          return 'Демократію буде відновлено';
        case 'decree':
          return `Опір режиму зросте на ${item.resistanceDelta} п. п.`;
        case 'annexation_pending':
          return 'Територіальні зміни потребуватимуть оновлення карти';
      }
    });
  }

  async function save(): Promise<void> {
    if (!verdict) return;
    saving = true;
    const kind: VoteKind =
      categoryId === SPECIAL.referendum
        ? 'referendum'
        : categoryId === SPECIAL.noConfidence
          ? 'no_confidence'
          : categoryId === SPECIAL.impeachment
            ? 'impeachment'
            : authoritarian
              ? 'decree'
              : 'bill';
    const spec: VoteRecordSpec = {
      kind,
      title: title.trim(),
      body: body.trim(),
      category: categoryId,
      initiator: initiatorNeeded ? initiator : null,
      verdict,
      parliamentElectionId: government?.electionId ?? null,
      presidentElectionId: president?.electionId ?? null,
      stages,
      referendum: referendum ? { yes: referendum.yes, total: referendum.total, share: referendum.share } : null,
      extra: { targetRegionId: targetRegionId || null, newThreshold: Number.isFinite(thresholdValue) ? thresholdValue : null },
      loyalty: loyaltyUpdates,
      president: president ? { personId: president.personId, partyId: president.partyId } : null,
      names: {
        ...names,
        ...Object.fromEntries(data.people.map((person) => [person.id, person.name])),
        ...Object.fromEntries(data.regions.map((region) => [region.id, region.name])),
      },
    };
    const heavy = (consequencePlan?.consequences.length ?? 0) > 0 || verdict === 'government_fell' || verdict === 'impeached';
    const result = await world.act((services) => services.votes.record(spec), heavy ? 'pre-destructive' : undefined);
    saving = false;
    if (!result) return;
    toast.ok('Голосування записано');
    if (result.blocked) toast.info(result.blocked);
    for (const note of result.notes) toast.info(note);
    reset();
    title = '';
    body = '';
    await refresh();
  }

  const FACTION_ROWS = $derived<FactionRow[]>(
    voters.map((party) => {
      const latest = (chamber: 'house' | 'senate') => [...stages].reverse().find((stage) => stage.chamber === chamber)?.factions.find((faction) => faction.partyId === party.id) ?? null;
      const houseVote = latest('house');
      const senateResult = latest('senate');
      return {
        id: party.id,
        name: partyName(party.id),
        color: partyColor(party.id),
        seats: party.seats,
        status: party.status,
        loyalty: party.loyalty,
        explanation: explanations[party.id] ?? { support: 50, steps: [], crisis: false },
        override: overrides[party.id] ?? null,
        mode: modes[party.id] ?? 'percent',
        house: houseVote ? { for: houseVote.for, against: houseVote.against } : null,
        senate: senateResult ? { for: senateResult.for, against: senateResult.against } : null,
      };
    }),
  );

  const REFERENDUM_ROWS = $derived<FactionRow[]>(
    data.parties
      .filter((party) => party.active)
      .map((party) => ({
        id: party.id,
        name: party.name,
        color: party.color,
        seats: 0,
        status: null,
        loyalty: null,
        explanation: { support: 50, steps: [{ label: 'Законопроєкт без ідеологічного профілю', value: 50, kind: 'base' as const }], crisis: false },
        override: overrides[party.id] ?? null,
        mode: modes[party.id] ?? 'percent',
        house: null,
        senate: null,
      })),
  );

  const BUTTON_TEXT: Record<string, string> = {
    house_vote: 'Голосувати в Палаті',
    senate_vote: 'Передати до Сенату',
    override_house: 'Подолати вето: Палата',
    override_senate: 'Подолати вето: Сенат',
    referendum: 'Провести референдум',
    no_confidence: 'Голосувати за недовіру',
    impeachment_house: 'Імпічмент: голосування в Палаті',
    impeachment_senate: 'Імпічмент: голосування в Сенаті',
  };

  const bill = $derived(findBill(categoryId));
  const heading = $derived(authoritarian ? 'Укази' : 'Зал голосувань');
</script>

<div class="screen">
  <header class="head">
    <h1>{heading}</h1>
    <p class="muted">Закони, вето, імпічмент, вотум недовіри й референдум. Кожне голосування можна пояснити й повністю підкрутити в Режимі Бога.</p>
  </header>

  <GovernmentPanel {data} {government} {president} onForm={() => (coalitionOpen = true)} />

  <div class="grid">
    <section class="main" aria-labelledby="bill-title">
      <h2 id="bill-title">{authoritarian ? 'Указ' : 'Законопроєкт'}</h2>
      <BillComposer
        {data}
        {initiatorNeeded}
        locked={started}
        bind:groupName
        bind:categoryId
        bind:title
        bind:body
        bind:initiator
        bind:targetRegionId
        bind:threshold
        {presidentName}
      />

      {#if blockers.length > 0}
        <ul class="blockers" role="alert">
          {#each blockers as message (message)}<li>{message}</li>{/each}
        </ul>
        {#if !government}
          <button class="btn" type="button" onclick={() => (app.section = 'chamber')}>Перейти до виборів у Палату</button>
        {:else if senators.length === 0}
          <button class="btn" type="button" onclick={() => (app.section = 'senate')}>Перейти до виборів у Сенат</button>
        {:else if !president && !authoritarian}
          <button class="btn" type="button" onclick={() => (app.section = 'head')}>Перейти до президентських виборів</button>
        {/if}
      {/if}

      <div class="seed">
        <span class="faint">Сід голосування <span class="num">{seed}</span></span>
        <button class="btn btn-quiet" type="button" disabled={started} onclick={() => (seed = randomSeed())}>Інший сід</button>
      </div>

      <div class="actions">
        {#if action === 'signature'}
          <button class="btn btn-primary" type="button" disabled={animating} onclick={sign}>Підписати ({data.state.headOfStateTitle.toLowerCase()})</button>
          <button class="btn btn-danger" type="button" disabled={animating} onclick={veto}>Накласти вето</button>
        {:else if action !== 'finished'}
          <button class="btn btn-primary" type="button" disabled={!ready || animating} onclick={runNext}>{BUTTON_TEXT[action] ?? 'Далі'}</button>
        {/if}
        {#if started}
          <button class="btn btn-quiet" type="button" disabled={animating} onclick={reset}>Скасувати процедуру</button>
        {/if}
      </div>

      {#if board}
        <div class="board">
          {#if board.kind === 'chamber'}
            <VoteBoard title={board.title} result={board.result} order={ideology} {names} {colors} unit={board.unit} onFinished={finishStage} />
          {:else}
            <ReferendumBoard {data} result={board.result} onFinished={finishStage} />
          {/if}
        </div>
      {/if}

      {#if verdict && !animating}
        <section class="result" aria-labelledby="result-title">
          <h2 id="result-title">Підсумок</h2>
          <p class="verdict">{bill ? `«${title}»: ` : ''}<strong>{verdictLabel(verdict, data.state.headOfStateTitle)}</strong></p>
          {#if consequencePlan && consequenceText().length > 0}
            <ul class="effects" aria-label="Наслідки">
              {#each consequenceText() as line (line)}<li>{line}</li>{/each}
            </ul>
          {/if}
          {#if consequencePlan?.blocked}<p class="warn" role="status">{consequencePlan.blocked}</p>{/if}
          <button class="btn btn-primary" type="button" disabled={saving} onclick={() => void save()}>Записати результат</button>
        </section>
      {/if}
    </section>

    <aside class="side">
      {#if voters.length > 0 && categoryId !== SPECIAL.referendum}
        <section aria-labelledby="factions-title">
          <h2 id="factions-title">Фракції (Режим Бога)</h2>
          <p class="muted hint">
            Підтримка рахується з ідеології, ініціатора й стану держави. Повзунок задає власну підтримку, а «За» й «Проти» примушують усю фракцію голосувати однаково.
            {#if crisisUnity}<strong>Кризова єдність: коаліція голосує єдиним блоком.</strong>{/if}
          </p>
          <FactionTable
            rows={FACTION_ROWS}
            onMode={(id, mode) => (modes = { ...modes, [id]: mode })}
            onSupport={(id, value) => {
              const next = { ...overrides };
              if (value === null) delete next[id];
              else next[id] = value;
              overrides = next;
            }}
          />
        </section>
      {:else if categoryId === SPECIAL.referendum}
        <section aria-labelledby="ref-title">
          <h2 id="ref-title">Партії на референдумі (Режим Бога)</h2>
          <p class="muted hint">Підтримка питання кожною партією, яка визначає голоси її виборців у регіонах.</p>
          <FactionTable
            rows={REFERENDUM_ROWS}
            onMode={(id, mode) => (modes = { ...modes, [id]: mode })}
            onSupport={(id, value) => {
              const next = { ...overrides };
              if (value === null) delete next[id];
              else next[id] = value;
              overrides = next;
            }}
          />
        </section>
      {/if}

      <section aria-labelledby="history-title">
        <h2 id="history-title">Останні голосування</h2>
        {#if history.length === 0}
          <p class="muted">Голосувань ще не було.</p>
        {:else}
          <ul class="history">
            {#each history as entry (entry.id)}
              <li>
                <span>{entry.title}</span>
                <span class="faint">{verdictLabel(entry.verdict, data.state.headOfStateTitle)}, <span class="num">{fmtDateTime(entry.heldAt)}</span></span>
              </li>
            {/each}
          </ul>
        {/if}
      </section>
    </aside>
  </div>
</div>

{#if government}
  <CoalitionBuilder {data} {government} open={coalitionOpen} onClose={() => (coalitionOpen = false)} />
{/if}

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
    max-width: 760px;
  }

  h2 {
    margin-bottom: var(--sp-3);
    font-size: var(--fs-lg);
  }

  .grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 440px;
    gap: var(--sp-7);
    align-items: start;
    margin-top: var(--sp-6);
    padding-top: var(--sp-5);
    border-top: 1px solid var(--line-strong);
  }

  .main {
    display: grid;
    gap: var(--sp-4);
    align-content: start;
  }

  .blockers {
    margin: 0;
    padding: var(--sp-3) var(--sp-4);
    list-style: none;
    border-left: 3px solid var(--alert);
    background: var(--alert-soft);
    font-size: var(--fs-sm);
  }

  .seed {
    display: flex;
    align-items: center;
    gap: var(--sp-3);
    font-size: var(--fs-sm);
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-2);
  }

  .board {
    padding-top: var(--sp-4);
    border-top: 1px solid var(--line-strong);
  }

  .result {
    display: grid;
    gap: var(--sp-2);
    justify-items: start;
    padding-top: var(--sp-4);
    border-top: 1px solid var(--line-strong);
  }

  .verdict {
    font-size: var(--fs-lg);
  }

  .effects {
    margin: 0;
    padding-left: var(--sp-5);
    font-size: var(--fs-sm);
  }

  .warn {
    padding: var(--sp-2) var(--sp-3);
    border-left: 3px solid var(--accent);
    background: var(--accent-soft);
    font-size: var(--fs-sm);
  }

  .side {
    display: grid;
    gap: var(--sp-6);
  }

  .hint {
    margin-bottom: var(--sp-3);
    font-size: var(--fs-sm);
  }

  .history {
    margin: 0;
    padding: 0;
    list-style: none;
    border-top: 1px solid var(--line-strong);
    font-size: var(--fs-sm);
  }

  .history li {
    display: grid;
    gap: 2px;
    padding: var(--sp-2) 0;
    border-bottom: 1px solid var(--line);
  }

  @media (max-width: 1200px) {
    .grid {
      grid-template-columns: 1fr;
    }
  }
</style>
