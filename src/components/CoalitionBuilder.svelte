<script lang="ts">
  import { COHESION_LABEL, evaluateCoalition, findCoalitions } from '../engine/coalition.ts';
  import { simpleMajority } from '../engine/seats.ts';
  import type { WorldData } from '../engine/types.ts';
  import { fmtInt } from '../lib/format.ts';
  import { mutualRelation } from '../lib/relations.ts';
  import { world } from '../lib/stores/world.svelte.ts';
  import Icon from '../lib/ui/Icon.svelte';
  import type { Government } from '../services/index.ts';

  interface Props {
    data: WorldData;
    government: Government;
    open: boolean;
    onClose: () => void;
  }

  let { data, government, open, onClose }: Props = $props();

  let element = $state<HTMLDialogElement>();
  let selected = $state<string[]>([]);
  let busy = $state(false);

  $effect(() => {
    if (!element) return;
    if (open && !element.open) {
      selected = government.parties.filter((party) => party.status === 'coalition').map((party) => party.partyId);
      element.showModal();
    }
    if (!open && element.open) element.close();
  });

  const relation = $derived(mutualRelation(data.relations));
  const voters = $derived(
    government.parties
      .filter((party) => party.seats > 0)
      .map((party) => ({
        id: party.partyId,
        seats: party.seats,
        economic: data.parties.find((entry) => entry.id === party.partyId)?.economic ?? 0,
        social: data.parties.find((entry) => entry.id === party.partyId)?.social ?? 0,
      })),
  );
  const majority = $derived(simpleMajority(government.totalSeats));
  const suggestions = $derived(findCoalitions(voters, majority, relation, 12));
  const chosen = $derived(evaluateCoalition(voters, selected, relation));
  const nameOf = (id: string): string => data.parties.find((party) => party.id === id)?.name ?? id;
  const colorOf = (id: string): string => data.parties.find((party) => party.id === id)?.color ?? '#8a8f94';

  function toggle(id: string, on: boolean): void {
    selected = on ? [...new Set([...selected, id])] : selected.filter((entry) => entry !== id);
  }

  async function form(): Promise<void> {
    busy = true;
    const names = Object.fromEntries(data.parties.map((party) => [party.id, party.name]));
    const done = await world.act((services) => services.government.formCoalition(government.electionId, selected, names));
    busy = false;
    if (done !== undefined) onClose();
  }
</script>

<dialog bind:this={element} class="dlg" onclose={onClose} aria-labelledby="coalition-title">
  <header>
    <h2 id="coalition-title">Формування коаліції</h2>
    <button class="btn btn-icon btn-quiet" type="button" aria-label="Закрити" onclick={onClose}><Icon name="close" size={18} /></button>
  </header>
  <p class="muted lead">Для більшості потрібно <span class="num">{fmtInt(majority)}</span> місць із <span class="num">{fmtInt(government.totalSeats)}</span>.</p>

  <div class="cols">
    <section aria-labelledby="suggest-title">
      <h3 id="suggest-title">Мінімальні більшості</h3>
      {#if suggestions.length === 0}
        <p class="muted">Жодна комбінація партій не набирає більшості.</p>
      {:else}
        <ul class="suggest">
          {#each suggestions as coalition, index (index)}
            <li>
              <div>
                <p class="names">{coalition.partyIds.map(nameOf).join(', ')}</p>
                <p class="faint meta"><span class="num">{fmtInt(coalition.seats)}</span> місць, злагодженість: {COHESION_LABEL[coalition.cohesion.level]}</p>
              </div>
              <button class="btn" type="button" onclick={() => (selected = [...coalition.partyIds])}>Обрати</button>
            </li>
          {/each}
        </ul>
      {/if}
    </section>

    <section aria-labelledby="manual-title">
      <h3 id="manual-title">Ручний склад</h3>
      <ul class="manual">
        {#each voters as party (party.id)}
          <li>
            <label>
              <input type="checkbox" checked={selected.includes(party.id)} onchange={(event) => toggle(party.id, event.currentTarget.checked)} />
              <span class="dot" style:background={colorOf(party.id)}></span>
              <span class="n">{nameOf(party.id)}</span>
              <span class="num faint">{fmtInt(party.seats)}</span>
            </label>
          </li>
        {/each}
      </ul>
      <p class="verdict" class:ok={chosen.seats >= majority} role="status">
        <span class="num">{fmtInt(chosen.seats)}</span> із <span class="num">{fmtInt(majority)}</span> потрібних,
        злагодженість: {COHESION_LABEL[chosen.cohesion.level]}
      </p>
      <button class="btn btn-primary" type="button" disabled={busy || chosen.seats < majority} onclick={() => void form()}>Сформувати уряд</button>
    </section>
  </div>
</dialog>

<style>
  .dlg {
    width: min(900px, calc(100vw - 48px));
    max-height: calc(100vh - 64px);
    padding: var(--sp-5);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    background: var(--raised);
    color: var(--text);
  }

  .dlg::backdrop {
    background: var(--scrim);
  }

  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  h2 {
    font-size: var(--fs-xl);
  }

  h3 {
    margin-bottom: var(--sp-2);
    font-size: var(--fs-md);
  }

  .lead {
    margin: var(--sp-2) 0 var(--sp-4);
  }

  .cols {
    display: grid;
    grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr);
    gap: var(--sp-6);
  }

  ul {
    margin: 0;
    padding: 0;
    list-style: none;
    border-top: 1px solid var(--line-strong);
  }

  .suggest {
    max-height: 340px;
    overflow: auto;
  }

  .suggest li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sp-3);
    padding: var(--sp-2) 0;
    border-bottom: 1px solid var(--line);
  }

  .names {
    font-size: var(--fs-sm);
  }

  .meta {
    font-size: var(--fs-xs);
  }

  .manual li {
    border-bottom: 1px solid var(--line);
  }

  .manual label {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
    min-height: 34px;
    font-size: var(--fs-sm);
  }

  .n {
    flex: 1;
  }

  .dot {
    width: 10px;
    height: 10px;
    border-radius: 50%;
  }

  .verdict {
    margin: var(--sp-3) 0;
    padding-left: var(--sp-3);
    border-left: 3px solid var(--alert);
    font-size: var(--fs-sm);
  }

  .verdict.ok {
    border-left-color: var(--ok);
  }
</style>
