<script lang="ts">
  import { resistanceStage } from '../engine/regime.ts';
  import type { ResistanceStage } from '../engine/regime.ts';
  import type { SecurityState, WorldData } from '../engine/types.ts';
  import { fmtInt } from '../lib/format.ts';
  import { REGIME_LABEL, SECURITY_LABEL } from '../lib/labels.ts';
  import { world } from '../lib/stores/world.svelte.ts';

  interface Props {
    data: WorldData;
  }

  let { data }: Props = $props();

  let threshold = $state('');
  let perSeat = $state('');
  let title = $state('');
  let busy = $state(false);

  // Поля форми підтягуються з даних світу: так вони оновлюються й після Undo/Redo.
  $effect(() => {
    threshold = String(data.state.electionThreshold).replace('.', ',');
    perSeat = String(data.state.populationPerSeat);
    title = data.state.headOfStateTitle;
  });

  const parsedThreshold = $derived(Number(threshold.replace(',', '.')));
  const parsedPerSeat = $derived(Number(perSeat.replace(/\s/g, '')));
  const dirty = $derived(
    parsedThreshold !== data.state.electionThreshold || parsedPerSeat !== data.state.populationPerSeat || title.trim() !== data.state.headOfStateTitle,
  );

  const SECURITY_ORDER: SecurityState[] = ['peace', 'emergency', 'martial'];
  const STAGE_LABEL: Record<ResistanceStage, string> = { calm: 'Спокій', unrest: 'Невдоволення', strikes: 'Страйки', revolt: 'Повстання' };
  const personName = $derived(data.state.leaderId ? (data.people.find((person) => person.id === data.state.leaderId)?.name ?? data.state.leaderId) : null);

  async function save(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    busy = true;
    await world.updateRules({ electionThreshold: parsedThreshold, populationPerSeat: parsedPerSeat, headOfStateTitle: title });
    busy = false;
  }

  async function setSecurity(to: SecurityState): Promise<void> {
    if (to === data.state.securityState || busy) return;
    busy = true;
    await world.applyRegime({ type: 'set_security', to });
    busy = false;
  }

  async function restoreDemocracy(): Promise<void> {
    busy = true;
    await world.applyRegime({ type: 'restore_democracy' });
    busy = false;
  }

  async function changeResistance(amount: number): Promise<void> {
    busy = true;
    await world.applyRegime(amount >= 0 ? { type: 'resistance_grows', amount } : { type: 'resistance_falls', amount: -amount });
    busy = false;
  }
</script>

<section aria-labelledby="state-title" class="state">
  <h2 id="state-title">Правила й стан держави</h2>

  <form onsubmit={save}>
    <label class="field">
      <span>Виборчий поріг, %</span>
      <input class="input num" type="text" inputmode="decimal" bind:value={threshold} disabled={busy} />
    </label>
    <label class="field">
      <span>Населення на одне місце</span>
      <input class="input num" type="text" inputmode="numeric" bind:value={perSeat} disabled={busy} />
    </label>
    <label class="field">
      <span>Назва посади глави держави</span>
      <input class="input" type="text" maxlength="60" bind:value={title} disabled={busy} />
    </label>
    <button class="btn btn-primary" type="submit" disabled={!dirty || busy}>Зберегти правила</button>
  </form>

  <div class="security" role="group" aria-label="Стан безпеки">
    <p class="label muted">Стан безпеки</p>
    <div class="segments">
      {#each SECURITY_ORDER as option (option)}
        <button
          type="button"
          class="segment"
          aria-pressed={data.state.securityState === option}
          disabled={busy}
          onclick={() => void setSecurity(option)}>{SECURITY_LABEL[option]}</button
        >
      {/each}
    </div>
    <p class="faint hint">Поза мирним часом вибори призупиняються.</p>
  </div>

  {#if data.state.regime === 'authoritarian'}
    <div class="regime">
      <p class="label muted">Режим</p>
      <p><strong>{REGIME_LABEL[data.state.regime]}</strong>{personName ? `, ${personName}` : ''}</p>
      <p class="muted">
        Опір: <span class="num">{fmtInt(Math.round(data.state.resistanceLevel))}%</span>, {STAGE_LABEL[resistanceStage(data.state.resistanceLevel)]}
      </p>
      <div class="row">
        <button class="btn" type="button" disabled={busy} onclick={() => void changeResistance(-10)}>Опір −10</button>
        <button class="btn" type="button" disabled={busy} onclick={() => void changeResistance(10)}>Опір +10</button>
        <button class="btn btn-danger" type="button" disabled={busy} onclick={() => void restoreDemocracy()}>Відновити демократію</button>
      </div>
    </div>
  {/if}
</section>

<style>
  h2 {
    margin-bottom: var(--sp-3);
    font-size: var(--fs-lg);
  }

  form {
    display: grid;
    gap: var(--sp-3);
    padding-top: var(--sp-3);
    border-top: 1px solid var(--line-strong);
  }

  .security,
  .regime {
    margin-top: var(--sp-5);
    padding-top: var(--sp-3);
    border-top: 1px solid var(--line-strong);
  }

  .label {
    margin-bottom: var(--sp-2);
    font-size: var(--fs-sm);
  }

  .segments {
    display: flex;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
  }

  .segment {
    flex: 1;
    min-height: 34px;
    padding: 0 var(--sp-2);
    border: 0;
    background: transparent;
    color: var(--text-2);
    font-size: var(--fs-sm);
  }

  .segment + .segment {
    border-left: 1px solid var(--line-strong);
  }

  .segment:hover:not(:disabled) {
    background: var(--raised-2);
  }

  .segment[aria-pressed='true'] {
    background: var(--accent);
    color: var(--accent-ink);
    font-weight: 600;
  }

  .hint {
    margin-top: var(--sp-2);
    font-size: var(--fs-xs);
  }

  .row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-2);
    margin-top: var(--sp-3);
  }
</style>
