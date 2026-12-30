<script lang="ts">
  import { ADVANCEMENT_PRESETS } from '../lib/campaign.ts';
  import type { CampaignKind } from '../lib/campaign.ts';
  import { defaultCandidates } from '../engine/presidential.ts';
  import {
    candidateAdjust,
    partyAdjust,
    setNationalTurnout,
    setNoise,
    setRating,
    setRegionShift,
    withCandidateAdjust,
    withPartyAdjust,
  } from '../engine/overrides.ts';
  import type { GodMode, SubjectAdjust } from '../engine/overrides.ts';
  import { SYSTEM_LABEL } from '../engine/systems.ts';
  import type { SystemId } from '../engine/systems.ts';
  import type { WorldData } from '../engine/types.ts';
  import { fmtPercent, fmtSigned } from '../lib/format.ts';
  import { campaign } from '../lib/stores/campaign.svelte.ts';
  import AdjustRow from './AdjustRow.svelte';

  interface Props {
    kind: CampaignKind;
    data: WorldData;
  }

  let { kind, data }: Props = $props();

  const title = $derived(kind === 'presidential' ? `Штаб кандидатів: ${data.state.headOfStateTitle}` : kind === 'senate' ? 'Передвиборчий штаб: Сенат' : 'Передвиборчий штаб: Палата');
  const godMode = $derived(kind === 'parliament' ? campaign.parliament.godMode : kind === 'senate' ? campaign.senate.godMode : campaign.presidential.godMode);
  const parties = $derived(data.parties.filter((party) => party.active));
  const partyOfPerson = $derived(new Map(data.parties.filter((party) => party.leaderId).map((party) => [party.leaderId as string, party])));

  const registered = $derived(campaign.presidential.registered ?? defaultCandidates(data.parties, data.people).map((candidate) => candidate.personId));

  let shiftRegion = $state('');
  let shiftParty = $state('');
  let shiftValue = $state(10);

  $effect(() => {
    if (!data.regions.some((region) => region.id === shiftRegion)) shiftRegion = data.regions[0]?.id ?? '';
    if (!parties.some((party) => party.id === shiftParty)) shiftParty = parties[0]?.id ?? '';
  });

  function setGodMode(next: GodMode): void {
    if (kind === 'parliament') campaign.setChamber('parliament', { ...campaign.parliament, godMode: next });
    else if (kind === 'senate') campaign.setChamber('senate', { ...campaign.senate, godMode: next });
    else campaign.setPresidential({ ...campaign.presidential, godMode: next });
  }

  function onParty(partyId: string, next: SubjectAdjust): void {
    setGodMode(withPartyAdjust(godMode, partyId, next));
  }

  function onCandidate(personId: string, next: SubjectAdjust): void {
    const current = candidateAdjust(godMode, personId);
    setGodMode(withCandidateAdjust(godMode, personId, { ...next, rating: current.rating }));
  }

  function onRating(personId: string, value: number): void {
    setGodMode(withCandidateAdjust(godMode, personId, setRating(candidateAdjust(godMode, personId), value)));
  }

  function toggleRegistered(personId: string, on: boolean): void {
    const next = on ? [...registered, personId] : registered.filter((id) => id !== personId);
    campaign.setPresidential({ ...campaign.presidential, registered: [...new Set(next)] });
  }

  function setSystem(system: SystemId): void {
    if (kind === 'parliament') campaign.setChamber('parliament', { ...campaign.parliament, system });
    else if (kind === 'senate') campaign.setChamber('senate', { ...campaign.senate, system });
  }

  const system = $derived(kind === 'parliament' ? campaign.parliament.system : campaign.senate.system);
  const advancementIndex = $derived(
    Math.max(0, ADVANCEMENT_PRESETS.findIndex((preset) => preset.value.join(',') === campaign.presidential.advancement.join(','))),
  );
  const shifts = $derived(Object.entries(godMode.regionShift).flatMap(([regionId, byParty]) => Object.entries(byParty).map(([partyId, value]) => ({ regionId, partyId, value }))));
  const nationalTurnout = $derived(godMode.turnout.national);
  const SYSTEMS = Object.keys(SYSTEM_LABEL) as SystemId[];
</script>

<section class="hq" aria-labelledby={`hq-${kind}`}>
  <div class="head">
    <h2 id={`hq-${kind}`}>{title}</h2>
    <button class="btn btn-quiet" type="button" onclick={() => campaign.resetKind(kind)}>Скинути штаб</button>
  </div>
  <p class="muted lead">
    Ручний оверрайд поверх моделі електорату: усе, що тут задано, діє на ці вибори. Кожен рядок розкривається.
  </p>

  {#if kind === 'presidential'}
    <h3>Кандидати</h3>
    <div class="rows">
      {#each data.people as person (person.id)}
        {@const party = partyOfPerson.get(person.id)}
        {@const isRegistered = registered.includes(person.id)}
        <div class="candidate">
          <label class="check">
            <input type="checkbox" checked={isRegistered} onchange={(event) => toggleRegistered(person.id, event.currentTarget.checked)} />
            <span>{person.name}</span>
            <span class="faint">{party ? party.name : 'без партії'}</span>
          </label>
          {#if isRegistered}
            <AdjustRow
              name={person.name}
              color={party?.color ?? '#8a8f94'}
              adjust={candidateAdjust(godMode, person.id)}
              rating={candidateAdjust(godMode, person.id).rating}
              runningLabel="На бюлетені"
              onAdjust={(next) => onCandidate(person.id, next)}
              onRating={(value) => onRating(person.id, value)}
            />
          {/if}
        </div>
      {/each}
    </div>

    <label class="field rule">
      <span>Правило турів</span>
      <select
        class="input"
        value={advancementIndex}
        onchange={(event) => campaign.setPresidential({ ...campaign.presidential, advancement: ADVANCEMENT_PRESETS[Number(event.currentTarget.value)]?.value ?? [3, 2] })}
      >
        {#each ADVANCEMENT_PRESETS as preset, index (index)}<option value={index}>{preset.label}</option>{/each}
      </select>
    </label>
  {:else}
    <h3>Партії</h3>
    <div class="rows">
      {#each parties as party (party.id)}
        <AdjustRow name={party.name} color={party.color} adjust={partyAdjust(godMode, party.id)} runningLabel="Бере участь у виборах" onAdjust={(next) => onParty(party.id, next)} />
      {/each}
    </div>

    <label class="field rule">
      <span>Виборча система</span>
      <select class="input" value={system} onchange={(event) => setSystem(event.currentTarget.value as SystemId)}>
        {#each SYSTEMS as id (id)}<option value={id}>{SYSTEM_LABEL[id]}</option>{/each}
      </select>
    </label>

    {#if kind === 'senate'}
      <label class="field rule">
        <span>Сенаторів від регіону</span>
        <input
          class="input num"
          type="number"
          min="1"
          max="5"
          step="1"
          value={campaign.senate.seatsPerRegion}
          onchange={(event) => campaign.setChamber('senate', { ...campaign.senate, seatsPerRegion: Math.min(5, Math.max(1, Math.round(Number(event.currentTarget.value) || 2))) })}
        />
      </label>
    {/if}
  {/if}

  <h3>Явка й випадковість</h3>
  <div class="global">
    <label class="check">
      <input type="checkbox" checked={nationalTurnout !== null} onchange={(event) => setGodMode(setNationalTurnout(godMode, event.currentTarget.checked ? 0.65 : null))} />
      Зафіксувати явку по країні
    </label>
    {#if nationalTurnout !== null}
      <label class="slider">
        <span>Явка</span>
        <input type="range" min="0.35" max="0.9" step="0.01" value={nationalTurnout} oninput={(event) => setGodMode(setNationalTurnout(godMode, Number(event.currentTarget.value)))} />
        <span class="num value">{fmtPercent(nationalTurnout * 100)}</span>
      </label>
    {/if}
    <label class="slider">
      <span>Випадковість</span>
      <input type="range" min="0" max="3" step="0.1" value={godMode.noise} oninput={(event) => setGodMode(setNoise(godMode, Number(event.currentTarget.value)))} />
      <span class="num value">×{godMode.noise.toFixed(1)}</span>
    </label>
    <p class="faint hint">0 — вибори без випадковості, ×1 — звичайно, ×3 — хаос.</p>
  </div>

  <h3>Зсув у регіоні</h3>
  <div class="shift">
    <select class="input" bind:value={shiftRegion} aria-label="Регіон">
      {#each data.regions as region (region.id)}<option value={region.id}>{region.name}</option>{/each}
    </select>
    <select class="input" bind:value={shiftParty} aria-label="Партія">
      {#each parties as party (party.id)}<option value={party.id}>{party.name}</option>{/each}
    </select>
    <label class="slider">
      <span>Зсув, п. п.</span>
      <input type="range" min="-30" max="30" step="1" bind:value={shiftValue} />
      <span class="num value">{fmtSigned(shiftValue)}</span>
    </label>
    <button class="btn" type="button" disabled={!shiftRegion || !shiftParty || shiftValue === 0} onclick={() => setGodMode(setRegionShift(godMode, shiftRegion, shiftParty, shiftValue))}>Застосувати</button>
  </div>
  {#if shifts.length > 0}
    <ul class="shifts">
      {#each shifts as shift (`${shift.regionId}:${shift.partyId}`)}
        <li>
          <span>{data.regions.find((region) => region.id === shift.regionId)?.name ?? shift.regionId}: {data.parties.find((party) => party.id === shift.partyId)?.name ?? shift.partyId}</span>
          <span class="num">{fmtSigned(shift.value)}</span>
          <button class="btn btn-quiet" type="button" onclick={() => setGodMode(setRegionShift(godMode, shift.regionId, shift.partyId, 0))}>Прибрати</button>
        </li>
      {/each}
    </ul>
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
    margin: var(--sp-5) 0 var(--sp-2);
    padding-top: var(--sp-3);
    border-top: 1px solid var(--line-strong);
    font-size: var(--fs-md);
  }

  .lead {
    margin-top: var(--sp-1);
    font-size: var(--fs-sm);
  }

  .rows {
    border-top: 1px solid var(--line);
  }

  .candidate .check {
    min-height: 36px;
  }

  .check {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
    font-size: var(--fs-sm);
  }

  .check .faint {
    margin-left: auto;
    font-size: var(--fs-xs);
  }

  .rule {
    margin-top: var(--sp-4);
  }

  .global {
    display: grid;
    gap: var(--sp-3);
  }

  .slider {
    display: grid;
    grid-template-columns: 96px minmax(0, 1fr) 54px;
    align-items: center;
    gap: var(--sp-2);
    font-size: var(--fs-sm);
  }

  .slider input {
    accent-color: var(--accent);
  }

  .value {
    text-align: right;
  }

  .hint {
    font-size: var(--fs-xs);
  }

  .shift {
    display: grid;
    gap: var(--sp-2);
  }

  .shifts {
    margin: var(--sp-3) 0 0;
    padding: 0;
    list-style: none;
  }

  .shifts li {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 54px auto;
    align-items: center;
    gap: var(--sp-2);
    padding: var(--sp-1) 0;
    border-bottom: 1px solid var(--line);
    font-size: var(--fs-sm);
  }
</style>
