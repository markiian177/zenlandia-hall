<script lang="ts">
  import type { Party, WorldData } from '../engine/types.ts';
  import { pickImageFile } from '../lib/files.ts';
  import type { PickedImage } from '../lib/files.ts';
  import { fmtSigned } from '../lib/format.ts';
  import { dialog } from '../lib/stores/dialog.svelte.ts';
  import { toast } from '../lib/stores/toast.svelte.ts';
  import { world } from '../lib/stores/world.svelte.ts';
  import FlagMark from '../lib/ui/FlagMark.svelte';
  import Icon from '../lib/ui/Icon.svelte';

  interface Props {
    data: WorldData;
  }

  let { data }: Props = $props();

  const personById = $derived(new Map(data.people.map((person) => [person.id, person])));

  let editingId = $state<string | 'new' | null>(null);
  let formName = $state('');
  let formLeaderId = $state('');
  let formColor = $state('#2B4C7E');
  let formEconomic = $state(0);
  let formSocial = $state(0);
  let formActive = $state(true);
  let pickedFlag = $state<PickedImage | null>(null);
  let clearFlag = $state(false);
  let flagPreviewUrl = $state<string | null>(null);
  let saving = $state(false);

  const editingParty = $derived(
    editingId && editingId !== 'new' ? (data.parties.find((party) => party.id === editingId) ?? null) : null,
  );

  $effect(() => {
    if (!pickedFlag) {
      flagPreviewUrl = null;
      return;
    }
    const url = URL.createObjectURL(new Blob([pickedFlag.bytes as BlobPart], { type: pickedFlag.mime }));
    flagPreviewUrl = url;
    return () => {
      URL.revokeObjectURL(url);
    };
  });

  function startCreate(): void {
    editingId = 'new';
    formName = '';
    formLeaderId = '';
    formColor = '#3E6B89';
    formEconomic = 0;
    formSocial = 0;
    formActive = true;
    pickedFlag = null;
    clearFlag = false;
  }

  function startEdit(party: Party): void {
    editingId = party.id;
    formName = party.name;
    formLeaderId = party.leaderId ?? '';
    formColor = party.color;
    formEconomic = party.economic;
    formSocial = party.social;
    formActive = party.active;
    pickedFlag = null;
    clearFlag = false;
  }

  function cancelEdit(): void {
    editingId = null;
    pickedFlag = null;
    clearFlag = false;
  }

  async function chooseFlag(): Promise<void> {
    try {
      const picked = await pickImageFile();
      if (!picked) return;
      pickedFlag = picked;
      clearFlag = false;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не вдалося прочитати зображення');
    }
  }

  function removeFlag(): void {
    pickedFlag = null;
    clearFlag = true;
  }

  async function save(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (!editingId) return;
    const name = formName.trim();
    if (!name) {
      toast.error('Введіть назву партії');
      return;
    }
    saving = true;
    const targetId = editingId;
    const flag = pickedFlag ? { mime: pickedFlag.mime, bytes: pickedFlag.bytes, origin: pickedFlag.fileName } : undefined;
    try {
      if (targetId === 'new') {
        const createdId = await world.act(
          (services) =>
            services.registry.createParty({
              name,
              leaderId: formLeaderId || null,
              color: formColor,
              economic: Number(formEconomic),
              social: Number(formSocial),
              active: formActive,
              flag,
            }),
          undefined,
          { reloadAssets: Boolean(flag) },
        );
        if (createdId) {
          toast.ok(`Створено партію «${name}»`);
          editingId = null;
          pickedFlag = null;
        }
      } else {
        const ok = await world.act(
          async (services) => {
            await services.registry.updateParty(targetId, {
              name,
              leaderId: formLeaderId || null,
              color: formColor,
              economic: Number(formEconomic),
              social: Number(formSocial),
              active: formActive,
              flag,
              clearFlag,
            });
            return true;
          },
          undefined,
          { reloadAssets: Boolean(flag) },
        );
        if (ok) {
          toast.ok(`Партію «${name}» оновлено`);
          editingId = null;
          pickedFlag = null;
          clearFlag = false;
        }
      }
    } finally {
      saving = false;
    }
  }

  async function remove(party: Party): Promise<void> {
    const confirmed = await dialog.confirm({
      title: `Видалити партію «${party.name}»?`,
      message:
        'Популярність партії буде видалено з регіонів, а частки інших партій у цих регіонах нормалізовано до 100 %. Стосунки партії теж зникнуть. Історія попередніх виборів в архіві залишиться без змін. Дію можна скасувати (Ctrl+Z).',
      confirmLabel: 'Видалити',
      danger: true,
    });
    if (!confirmed) return;
    const ok = await world.act(
      async (services) => {
        await services.registry.deleteParty(party.id);
        return true;
      },
      'pre-destructive',
    );
    if (ok) {
      if (editingId === party.id) editingId = null;
      toast.ok(`Партію «${party.name}» видалено`);
    }
  }
</script>

<div class="parties-editor">
  <div class="list-col">
    <div class="toolbar">
      <p class="muted hint">Оберіть партію в таблиці або на політичному компасі для редагування.</p>
      <button class="btn btn-primary" type="button" onclick={startCreate}>
        <Icon name="plus" size={16} />
        Додати партію
      </button>
    </div>

    <div class="table-wrap">
      <table class="ledger">
        <thead>
          <tr>
            <th scope="col">Прапор</th>
            <th scope="col">Партія</th>
            <th scope="col">Лідер</th>
            <th scope="col" class="right">Економіка</th>
            <th scope="col" class="right">Соціум</th>
            <th scope="col">Стан</th>
            <th scope="col"><span class="sr-only">Дії</span></th>
          </tr>
        </thead>
        <tbody>
          {#each data.parties as party (party.id)}
            <tr class:selected={editingId === party.id} class:inactive={!party.active}>
              <td><FlagMark name={party.name} color={party.color} assetId={party.flagAssetId} width={36} /></td>
              <td>
                <span class="party-name">
                  <span class="swatch" style:background={party.color}></span>
                  {party.name}
                </span>
              </td>
              <td>{party.leaderId ? (personById.get(party.leaderId)?.name ?? '—') : '—'}</td>
              <td class="right num">{fmtSigned(party.economic)}</td>
              <td class="right num">{fmtSigned(party.social)}</td>
              <td>
                <span class="badge" class:badge-off={!party.active}>
                  {party.active ? 'активна' : 'неактивна'}
                </span>
              </td>
              <td class="right actions">
                <button
                  class="btn btn-icon btn-quiet"
                  type="button"
                  title="Редагувати партію"
                  aria-label={`Редагувати партію «${party.name}»`}
                  onclick={() => startEdit(party)}
                >
                  <Icon name="edit" size={16} />
                </button>
                <button
                  class="btn btn-icon btn-quiet btn-danger"
                  type="button"
                  title="Видалити партію"
                  aria-label={`Видалити партію «${party.name}»`}
                  onclick={() => void remove(party)}
                >
                  <Icon name="trash" size={16} />
                </button>
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  </div>

  <aside class="side-col">
    {#if editingId !== null}
      <form class="editor-box" onsubmit={save}>
        <header class="editor-head">
          <h2>{editingId === 'new' ? 'Нова партія' : 'Редагування партії'}</h2>
          <button class="btn btn-icon btn-quiet" type="button" aria-label="Закрити форму" onclick={cancelEdit}>
            <Icon name="close" size={16} />
          </button>
        </header>

        <label class="field">
          <span>Назва партії</span>
          <input class="input" type="text" bind:value={formName} maxlength="120" required />
        </label>

        <label class="field">
          <span>Лідер</span>
          <select class="input" bind:value={formLeaderId}>
            <option value="">— Без лідера —</option>
            {#each data.people as person (person.id)}
              <option value={person.id}>{person.name}</option>
            {/each}
          </select>
        </label>

        <div class="color-row">
          <label class="field color-field">
            <span>Колір</span>
            <input class="color-input" type="color" bind:value={formColor} />
          </label>
          <label class="field hex-field">
            <span>HEX-код</span>
            <input class="input num" type="text" bind:value={formColor} pattern="^#[0-9A-Fa-f]{'{6}'}$" maxlength="7" />
          </label>
        </div>

        <label class="field">
          <span class="slider-label">
            <span>Економічна вісь</span>
            <strong class="num">{fmtSigned(formEconomic)}</strong>
          </span>
          <input type="range" min="-10" max="10" step="0.5" bind:value={formEconomic} />
          <span class="slider-ends"><span>ліві (−10)</span><span>праві (+10)</span></span>
        </label>

        <label class="field">
          <span class="slider-label">
            <span>Соціальна вісь</span>
            <strong class="num">{fmtSigned(formSocial)}</strong>
          </span>
          <input type="range" min="-10" max="10" step="0.5" bind:value={formSocial} />
          <span class="slider-ends"><span>свобода (−10)</span><span>авторитарність (+10)</span></span>
        </label>

        <label class="check">
          <input type="checkbox" bind:checked={formActive} />
          <span>Партія бере участь у виборах</span>
        </label>

        <div class="flag-block">
          <span class="flag-label">Прапор</span>
          <div class="flag-row">
            {#if flagPreviewUrl}
              <img class="flag-preview" src={flagPreviewUrl} alt="Попередній перегляд прапора" width="60" height="40" />
            {:else if editingParty && !clearFlag}
              <FlagMark name={formName || editingParty.name} color={formColor} assetId={editingParty.flagAssetId} width={60} />
            {:else}
              <span class="flag-preview hatch" style:background-color={formColor}></span>
            {/if}
            <div class="flag-btns">
              <button class="btn" type="button" onclick={() => void chooseFlag()}>
                <Icon name="upload" size={15} />
                Завантажити
              </button>
              {#if pickedFlag || (editingParty?.flagAssetId && !clearFlag)}
                <button class="btn btn-quiet" type="button" onclick={removeFlag}>Прибрати</button>
              {/if}
            </div>
          </div>
          {#if pickedFlag}
            <p class="faint tiny">{pickedFlag.fileName}</p>
          {/if}
        </div>

        <div class="form-actions">
          <button class="btn" type="button" onclick={cancelEdit} disabled={saving}>Скасувати</button>
          <button class="btn btn-primary" type="submit" disabled={saving}>
            {editingId === 'new' ? 'Створити' : 'Зберегти'}
          </button>
        </div>
      </form>
    {/if}

    <figure class="compass">
      <svg viewBox="0 0 260 260" role="img" aria-label="Політичний компас: положення партій за економічною та соціальною осями">
        <rect x="20" y="20" width="220" height="220" fill="var(--bg-sunk)" stroke="var(--line-strong)" />
        <line x1="130" y1="20" x2="130" y2="240" stroke="var(--line-strong)" />
        <line x1="20" y1="130" x2="240" y2="130" stroke="var(--line-strong)" />
        {#each data.parties as party (party.id)}
          {@const isSelected = editingId === party.id}
          {@const cx = 130 + (isSelected ? formEconomic : party.economic) * 11}
          {@const cy = 130 - (isSelected ? formSocial : party.social) * 11}
          <circle
            class="dot"
            {cx}
            {cy}
            r={isSelected ? 10 : 8}
            fill={isSelected ? formColor : party.color}
            fill-opacity={party.active || isSelected ? 1 : 0.45}
            stroke={isSelected ? 'var(--accent)' : 'var(--bg)'}
            stroke-width={isSelected ? 3 : 2}
            role="button"
            tabindex="0"
            aria-label={`Редагувати партію ${party.name}`}
            onclick={() => startEdit(party)}
            onkeydown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                startEdit(party);
              }
            }}
          >
            <title>{party.name}: економіка {fmtSigned(party.economic)}, соціум {fmtSigned(party.social)}</title>
          </circle>
        {/each}
        {#if editingId === 'new'}
          <circle
            cx={130 + formEconomic * 11}
            cy={130 - formSocial * 11}
            r="9"
            fill={formColor}
            stroke="var(--accent)"
            stroke-width="2.5"
            stroke-dasharray="3 2"
          />
        {/if}
        <text x="130" y="14" text-anchor="middle" class="axis">авторитарність</text>
        <text x="130" y="256" text-anchor="middle" class="axis">свобода</text>
        <text x="16" y="134" text-anchor="end" class="axis">ліві</text>
        <text x="244" y="134" text-anchor="start" class="axis">праві</text>
      </svg>
      <figcaption class="faint">Положення партій на осях економіки та соціуму</figcaption>
    </figure>
  </aside>
</div>

<style>
  .parties-editor {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 340px;
    gap: var(--sp-5);
    align-items: start;
  }

  .toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sp-3);
    margin-bottom: var(--sp-3);
  }

  .hint {
    font-size: var(--fs-sm);
  }

  .table-wrap {
    overflow: auto;
  }

  tr.selected td {
    background: var(--accent-soft);
  }

  tr.inactive td {
    opacity: 0.65;
  }

  .party-name {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-2);
    font-weight: 500;
  }

  .swatch {
    width: 10px;
    height: 10px;
    border-radius: var(--r-1);
    flex: none;
  }

  .badge {
    padding: 1px var(--sp-2);
    border: 1px solid var(--ok);
    border-radius: var(--r-1);
    color: var(--ok);
    font-size: var(--fs-xs);
    white-space: nowrap;
  }

  .badge-off {
    border-color: var(--line-strong);
    color: var(--text-3);
  }

  .actions {
    white-space: nowrap;
  }

  .side-col {
    display: flex;
    flex-direction: column;
    gap: var(--sp-4);
  }

  .editor-box {
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
    padding: var(--sp-4);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    background: var(--surface);
  }

  .editor-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .editor-head h2 {
    font-size: var(--fs-lg);
  }

  .color-row {
    display: grid;
    grid-template-columns: 72px minmax(0, 1fr);
    gap: var(--sp-3);
  }

  .color-input {
    width: 100%;
    height: 36px;
    padding: 2px;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    background: var(--bg-sunk);
    cursor: pointer;
  }

  .slider-label {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
  }

  .slider-ends {
    display: flex;
    justify-content: space-between;
    color: var(--text-3);
    font-size: var(--fs-xs);
  }

  input[type='range'] {
    width: 100%;
    accent-color: var(--accent);
  }

  .check {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
    font-size: var(--fs-sm);
    cursor: pointer;
  }

  .flag-block {
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
  }

  .flag-label {
    color: var(--text-2);
    font-size: var(--fs-sm);
  }

  .flag-row {
    display: flex;
    align-items: center;
    gap: var(--sp-3);
  }

  .flag-preview {
    width: 60px;
    height: 40px;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    object-fit: cover;
    flex: none;
  }

  .hatch {
    background-image: repeating-linear-gradient(135deg, rgba(0, 0, 0, 0.22) 0 3px, transparent 3px 7px);
  }

  .flag-btns {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sp-2);
  }

  .tiny {
    font-size: var(--fs-xs);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .form-actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--sp-2);
    margin-top: var(--sp-1);
  }

  .compass {
    margin: 0;
  }

  .compass svg {
    display: block;
    width: 100%;
    height: auto;
  }

  .compass figcaption {
    margin-top: var(--sp-2);
    font-size: var(--fs-xs);
  }

  .dot {
    cursor: pointer;
  }

  .axis {
    fill: var(--text-2);
    font-family: var(--font-ui);
    font-size: 11px;
  }

  @media (max-width: 1180px) {
    .parties-editor {
      grid-template-columns: 1fr;
    }
  }
</style>
