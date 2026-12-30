<script lang="ts">
  import { verdictLabel } from '../engine/voting.ts';
  import type { WorldData } from '../engine/types.ts';
  import { slugifyFileName } from '../lib/files.ts';
  import { fmtDateTime, fmtInt, fmtPercent } from '../lib/format.ts';
  import { buildVoteProtocolHtml, downloadProtocolHtml, printProtocolHtml } from '../lib/protocol.ts';
  import { dialog } from '../lib/stores/dialog.svelte.ts';
  import { toast } from '../lib/stores/toast.svelte.ts';
  import { world } from '../lib/stores/world.svelte.ts';
  import Icon from '../lib/ui/Icon.svelte';
  import { VOTE_KIND_LABEL } from '../services/archive.ts';
  import type { ArchiveVoteDetail } from '../services/archive.ts';

  interface Props {
    vote: ArchiveVoteDetail;
    data: WorldData;
    onDeleted?: () => void;
  }

  let { vote, data, onDeleted }: Props = $props();

  const STAGE_LABEL: Record<string, string> = {
    house: 'Палата Делегацій',
    senate: 'Сенат Рівних',
    override_house: 'Подолання вето — Палата',
    override_senate: 'Подолання вето — Сенат',
    impeachment_house: 'Імпічмент — Палата',
    impeachment_senate: 'Імпічмент — Сенат',
  };

  const CHAMBER_LABEL: Record<string, string> = {
    house: 'Палата Делегацій',
    senate: 'Сенат Рівних',
    judges: 'Суддівська колегія',
  };

  const worldName = $derived(world.countryName || world.active?.name || '');
  const partyNames = $derived(Object.fromEntries(data.parties.map((p) => [p.id, p.name])));
  const verdictText = $derived(verdictLabel(vote.verdict, data.state.headOfStateTitle));

  function printPdf(): void {
    const html = buildVoteProtocolHtml(vote, worldName, data.state.headOfStateTitle, partyNames);
    printProtocolHtml(html);
  }

  function downloadHtml(): void {
    const html = buildVoteProtocolHtml(vote, worldName, data.state.headOfStateTitle, partyNames);
    const base = slugifyFileName(`vote-${vote.title}-${vote.id.slice(0, 6)}`);
    downloadProtocolHtml(html, `${base}.html`);
    toast.ok(`Протокол збережено у ${base}.html`);
  }

  async function removeVote(): Promise<void> {
    const confirmed = await dialog.confirm({
      title: `Видалити протокол «${vote.title}»?`,
      message: 'Запис голосування і розбивку за фракціями буде видалено з архіву. Дію можна скасувати (Ctrl+Z).',
      confirmLabel: 'Видалити',
      danger: true,
    });
    if (!confirmed) return;
    const ok = await world.act((services) => services.archive.deleteVote(vote.id), 'pre-destructive');
    if (ok) {
      toast.ok('Протокол голосування видалено');
      onDeleted?.();
    }
  }
</script>

<article class="protocol">
  <header class="proto-head">
    <div>
      <p class="kicker">{VOTE_KIND_LABEL[vote.kind]} · {worldName}</p>
      <h2>{vote.title}</h2>
      <p class="faint num">{fmtDateTime(vote.heldAt)} · {verdictText}</p>
    </div>

    <div class="proto-actions">
      <button class="btn btn-primary" type="button" onclick={printPdf}>
        <Icon name="printer" size={16} />
        Друк / PDF
      </button>
      <button class="btn" type="button" onclick={downloadHtml}>
        <Icon name="download" size={16} />
        HTML
      </button>
      <button class="btn btn-danger btn-icon" type="button" title="Видалити протокол" aria-label="Видалити протокол" onclick={() => void removeVote()}>
        <Icon name="trash" size={16} />
      </button>
    </div>
  </header>

  <dl class="meta">
    <div><dt>Тип</dt><dd>{VOTE_KIND_LABEL[vote.kind]}</dd></div>
    <div><dt>Категорія</dt><dd>{vote.category || '—'}</dd></div>
    <div><dt>Ініціатор</dt><dd>{vote.initiator === 'coalition' ? 'Коаліція' : vote.initiator === 'opposition' ? 'Опозиція' : '—'}</dd></div>
    <div><dt>Вердикт</dt><dd>{verdictText}</dd></div>
  </dl>

  {#if vote.body}
    <p class="muted">{vote.body}</p>
  {/if}

  {#if vote.referendum}
    <div class="ref-box">
      <strong>Підсумок референдуму:</strong>
      <span class="num">{fmtInt(vote.referendum.yes)}</span> із <span class="num">{fmtInt(vote.referendum.total)}</span>
      (<strong class="num">{fmtPercent(vote.referendum.share)}</strong>)
    </div>
  {/if}

  {#if vote.blocked}
    <p class="warn-note">{vote.blocked}</p>
  {/if}

  {#if vote.stages.length > 0}
    {#each vote.stages as stage, idx (stage.stage + idx)}
      <section class="stage">
        <h3>{STAGE_LABEL[stage.stage] ?? stage.stage}</h3>
        <p class="stage-summary">
          За: <strong class="num ok">{fmtInt(stage.for)}</strong> ·
          Проти: <strong class="num bad">{fmtInt(stage.against)}</strong> ·
          Усього: <span class="num">{fmtInt(stage.total)}</span> ·
          Потрібно: <span class="num">{fmtInt(stage.needed)}</span>
        </p>
        {#if stage.factions.length > 0}
          <table class="ledger">
            <thead>
              <tr>
                <th scope="col">Фракція</th>
                <th scope="col" class="right">Місця</th>
                <th scope="col" class="right">За</th>
                <th scope="col" class="right">Проти</th>
              </tr>
            </thead>
            <tbody>
              {#each stage.factions as f (f.partyId)}
                <tr>
                  <td>{partyNames[f.partyId] ?? f.partyId}</td>
                  <td class="right num">{fmtInt(f.seats)}</td>
                  <td class="right num ok">{fmtInt(f.for)}</td>
                  <td class="right num bad">{fmtInt(f.against)}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        {/if}
      </section>
    {/each}
  {:else if vote.tallies.length > 0}
    {#each vote.tallies as tally (tally.chamber)}
      <section class="stage">
        <h3>{CHAMBER_LABEL[tally.chamber] ?? tally.chamber}</h3>
        <p class="stage-summary">
          За: <strong class="num ok">{fmtInt(tally.votesFor)}</strong> ·
          Проти: <strong class="num bad">{fmtInt(tally.votesAgainst)}</strong> ·
          Усього: <span class="num">{fmtInt(tally.total)}</span>
          {#if tally.needed !== null}· Потрібно: <span class="num">{fmtInt(tally.needed)}</span>{/if}
        </p>
      </section>
    {/each}
  {/if}
</article>

<style>
  .protocol {
    display: flex;
    flex-direction: column;
    gap: var(--sp-4);
    padding: var(--sp-5);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    background: var(--surface);
  }

  .proto-head {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--sp-3);
    padding-bottom: var(--sp-3);
    border-bottom: 1px solid var(--line-strong);
  }

  .kicker {
    color: var(--text-3);
    font-size: var(--fs-xs);
    text-transform: uppercase;
    letter-spacing: 0.06em;
  }

  h2 {
    font-size: var(--fs-xl);
    margin: var(--sp-1) 0;
  }

  h3 {
    font-size: var(--fs-md);
  }

  .proto-actions {
    display: flex;
    gap: var(--sp-2);
  }

  .meta {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
    gap: var(--sp-2) var(--sp-4);
    margin: 0;
    padding: var(--sp-3);
    background: var(--bg-sunk);
    border: 1px solid var(--line);
    border-radius: var(--r-1);
  }

  .meta dt {
    color: var(--text-3);
    font-size: var(--fs-xs);
  }

  .meta dd {
    margin: 2px 0 0;
    font-weight: 600;
  }

  .ref-box {
    padding: var(--sp-3);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    background: var(--bg-sunk);
    font-size: var(--fs-sm);
  }

  .warn-note {
    padding: var(--sp-2) var(--sp-3);
    border: 1px solid var(--accent);
    border-radius: var(--r-1);
    background: var(--accent-soft);
    font-size: var(--fs-sm);
  }

  .stage {
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
  }

  .stage-summary {
    font-size: var(--fs-sm);
    color: var(--text-2);
  }

  .ok {
    color: var(--ok);
  }

  .bad {
    color: var(--alert);
  }
</style>
