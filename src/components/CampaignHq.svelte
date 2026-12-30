<script lang="ts">
  import { ADVANCEMENT_PRESETS } from '../lib/campaign.ts';
  import type { CampaignKind } from '../lib/campaign.ts';
  import { defaultCandidates, registerCandidates } from '../engine/presidential.ts';
  import { computeRegionalLeaderPreviews } from '../engine/regional-preview.ts';
  import type { PreviewSubject } from '../engine/regional-preview.ts';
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
  import { app } from '../lib/stores/app.svelte.ts';
  import { campaign } from '../lib/stores/campaign.svelte.ts';
  import Icon from '../lib/ui/Icon.svelte';
  import AdjustRow from './AdjustRow.svelte';
  import RegionalShiftMap from './RegionalShiftMap.svelte';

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
  let shiftSubject = $state('');
  let shiftValue = $state(10);

  const shiftSubjects = $derived.by<PreviewSubject[]>(() => {
    if (kind === 'presidential') {
      const list = campaign.presidential.registered
        ? registerCandidates(campaign.presidential.registered, data.parties)
        : defaultCandidates(data.parties, data.people);
      return list.map((candidate) => {
        const person = data.people.find((p) => p.id === candidate.personId);
        const party = candidate.partyId ? data.parties.find((p) => p.id === candidate.partyId) : undefined;
        return {
          id: candidate.personId,
          name: person ? (party ? `${person.name} (${party.name})` : person.name) : candidate.personId,
          color: party?.color ?? '#8a8f94',
          partyId: candidate.partyId,
        };
      });
    }
    return parties.map((party) => ({ id: party.id, name: party.name, color: party.color }));
  });

  const capitalId = $derived(data.regions.find((region) => region.isCapital)?.id ?? null);

  $effect(() => {
    if (!data.regions.some((region) => region.id === shiftRegion)) shiftRegion = data.regions[0]?.id ?? '';
    if (!shiftSubjects.some((subject) => subject.id === shiftSubject)) shiftSubject = shiftSubjects[0]?.id ?? '';
  });

  const regionalPreviews = $derived(
    computeRegionalLeaderPreviews({
      kind,
      regions: data.regions,
      subjects: shiftSubjects,
      godMode,
      preview: shiftRegion && shiftSubject && shiftValue !== 0 ? { regionId: shiftRegion, subjectId: shiftSubject, delta: shiftValue } : null,
    }),
  );

  function subjectInfo(id: string): { name: string; color: string } {
    const match = shiftSubjects.find((s) => s.id === id);
    if (match) return { name: match.name, color: match.color };
    const party = data.parties.find((p) => p.id === id);
    if (party) return { name: party.name, color: party.color };
    const person = data.people.find((p) => p.id === id);
    if (person) {
      const led = data.parties.find((p) => p.leaderId === id);
      return { name: person.name, color: led?.color ?? '#8a8f94' };
    }
    return { name: id, color: '#8a8f94' };
  }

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
  <p class="faint hint shift-hint">{app.t('shiftMap.previewHint')}</p>
  <div class="shift">
    <RegionalShiftMap
      regions={data.regions}
      shapes={data.shapes}
      viewBox={data.mapViewBox}
      previews={regionalPreviews}
      bind:selectedId={shiftRegion}
      {capitalId}
    />
    <select
      class="input"
      bind:value={shiftSubject}
      aria-label={kind === 'presidential' ? app.t('shiftMap.subjectCandidate') : app.t('shiftMap.subjectParty')}
    >
      {#each shiftSubjects as subject (subject.id)}
        <option value={subject.id}>{subject.name}</option>
      {/each}
    </select>
    <label class="slider">
      <span>{app.t('shiftMap.deltaLabel')}</span>
      <input type="range" min="-30" max="30" step="1" bind:value={shiftValue} />
      <span class="num value">{fmtSigned(shiftValue)}</span>
    </label>
    <button
      class="btn btn-primary"
      type="button"
      disabled={!shiftRegion || !shiftSubject || shiftValue === 0}
      onclick={() => setGodMode(setRegionShift(godMode, shiftRegion, shiftSubject, shiftValue))}
    >
      {app.t('shiftMap.apply')}
    </button>
  </div>
  {#if shifts.length > 0}
    <div class="shifts-block">
      <div class="faint shifts-title">{app.t('shiftMap.activeList')}</div>
      <ul class="shifts">
        {#each shifts as shift (`${shift.regionId}:${shift.partyId}`)}
          {@const info = subjectInfo(shift.partyId)}
          <li>
            <button
              type="button"
              class="shift-item-btn"
              onclick={() => {
                shiftRegion = shift.regionId;
                if (shiftSubjects.some((s) => s.id === shift.partyId)) shiftSubject = shift.partyId;
                shiftValue = shift.value;
              }}
            >
              <span class="shift-dot" style:background={info.color}></span>
              <span class="shift-text">
                {data.regions.find((region) => region.id === shift.regionId)?.name ?? shift.regionId}: {info.name}
              </span>
            </button>
            <span class="num" class:pos={shift.value > 0} class:neg={shift.value < 0}>{fmtSigned(shift.value)}</span>
            <button
              class="btn btn-icon btn-quiet remove-shift"
              type="button"
              title={app.t('shiftMap.removeShift')}
              aria-label={app.t('shiftMap.removeShift')}
              onclick={() => setGodMode(setRegionShift(godMode, shift.regionId, shift.partyId, 0))}
            >
              <Icon name="close" size={14} />
            </button>
          </li>
        {/each}
      </ul>
    </div>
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

  .shift-hint {
    margin-bottom: var(--sp-2);
  }

  .shift {
    display: grid;
    gap: var(--sp-2);
  }

  .shifts-block {
    margin-top: var(--sp-3);
  }

  .shifts-title {
    margin-bottom: var(--sp-1);
    font-size: var(--fs-xs);
  }

  .shifts {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .shifts li {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 50px auto;
    align-items: center;
    gap: var(--sp-2);
    padding: var(--sp-1) 0;
    border-bottom: 1px solid var(--line);
    font-size: var(--fs-xs);
  }

  .shift-item-btn {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
    min-width: 0;
    padding: 2px 0;
    border: 0;
    background: transparent;
    color: var(--text);
    text-align: left;
    cursor: pointer;
  }

  .shift-item-btn:hover .shift-text {
    text-decoration: underline;
  }

  .shift-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    flex-shrink: 0;
  }

  .shift-text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .pos {
    color: var(--ok);
  }

  .neg {
    color: var(--alert);
  }

  .remove-shift {
    min-width: 24px;
    min-height: 24px;
  }
</style>
