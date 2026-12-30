<script lang="ts">
  import type { Person, WorldData } from '../engine/types.ts';
  import { pickImageFile } from '../lib/files.ts';
  import type { PickedImage } from '../lib/files.ts';
  import { dialog } from '../lib/stores/dialog.svelte.ts';
  import { toast } from '../lib/stores/toast.svelte.ts';
  import { world } from '../lib/stores/world.svelte.ts';
  import Icon from '../lib/ui/Icon.svelte';
  import Portrait from '../lib/ui/Portrait.svelte';

  interface Props {
    data: WorldData;
  }

  let { data }: Props = $props();

  let search = $state('');
  let editingId = $state<string | 'new' | null>(null);
  let formName = $state('');
  let pickedPhoto = $state<PickedImage | null>(null);
  let clearPhoto = $state(false);
  let photoPreviewUrl = $state<string | null>(null);
  let saving = $state(false);

  const ledPartyByPerson = $derived(
    new Map(data.parties.filter((party) => party.leaderId).map((party) => [party.leaderId as string, party])),
  );

  const nativeRegionsByPerson = $derived.by(() => {
    const map = new Map<string, string[]>();
    for (const region of data.regions) {
      if (!region.nativeLeaderId) continue;
      const list = map.get(region.nativeLeaderId) ?? [];
      list.push(region.name);
      map.set(region.nativeLeaderId, list);
    }
    return map;
  });

  const filtered = $derived.by(() => {
    const q = search.trim().toLowerCase();
    if (!q) return data.people;
    return data.people.filter((person) => person.name.toLowerCase().includes(q));
  });

  const editingPerson = $derived(
    editingId && editingId !== 'new' ? (data.people.find((person) => person.id === editingId) ?? null) : null,
  );

  $effect(() => {
    if (!pickedPhoto) {
      photoPreviewUrl = null;
      return;
    }
    const url = URL.createObjectURL(new Blob([pickedPhoto.bytes as BlobPart], { type: pickedPhoto.mime }));
    photoPreviewUrl = url;
    return () => {
      URL.revokeObjectURL(url);
    };
  });

  function startCreate(): void {
    editingId = 'new';
    formName = '';
    pickedPhoto = null;
    clearPhoto = false;
  }

  function startEdit(person: Person): void {
    editingId = person.id;
    formName = person.name;
    pickedPhoto = null;
    clearPhoto = false;
  }

  function cancelEdit(): void {
    editingId = null;
    pickedPhoto = null;
    clearPhoto = false;
  }

  async function choosePhoto(): Promise<void> {
    try {
      const picked = await pickImageFile();
      if (!picked) return;
      pickedPhoto = picked;
      clearPhoto = false;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не вдалося прочитати зображення');
    }
  }

  function removePhoto(): void {
    pickedPhoto = null;
    clearPhoto = true;
  }

  async function save(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (!editingId) return;
    const name = formName.trim();
    if (!name) {
      toast.error('Введіть ім’я політика');
      return;
    }
    saving = true;
    const targetId = editingId;
    const photo = pickedPhoto ? { mime: pickedPhoto.mime, bytes: pickedPhoto.bytes, origin: pickedPhoto.fileName } : undefined;
    try {
      if (targetId === 'new') {
        const createdId = await world.act(
          (services) => services.registry.createPerson({ name, photo }),
          undefined,
          { reloadAssets: Boolean(photo) },
        );
        if (createdId) {
          toast.ok(`Додано політика «${name}»`);
          editingId = null;
          pickedPhoto = null;
        }
      } else {
        const ok = await world.act(
          async (services) => {
            await services.registry.updatePerson(targetId, { name, photo, clearPhoto });
            return true;
          },
          undefined,
          { reloadAssets: Boolean(photo) },
        );
        if (ok) {
          toast.ok(`Політика «${name}» оновлено`);
          editingId = null;
          pickedPhoto = null;
          clearPhoto = false;
        }
      }
    } finally {
      saving = false;
    }
  }

  async function remove(person: Person): Promise<void> {
    const led = ledPartyByPerson.get(person.id);
    const regions = nativeRegionsByPerson.get(person.id);
    const links: string[] = [];
    if (led) links.push(`лідер партії «${led.name}»`);
    if (regions && regions.length > 0) links.push(`земляк у регіонах: ${regions.join(', ')}`);
    const note = links.length > 0 ? ` Пов’язані посилання буде очищено (${links.join('; ')}).` : '';
    const confirmed = await dialog.confirm({
      title: `Видалити політика «${person.name}»?`,
      message: `Запис буде видалено з реєстру.${note} Історія попередніх виборів в архіві залишиться без змін. Дію можна скасувати (Ctrl+Z).`,
      confirmLabel: 'Видалити',
      danger: true,
    });
    if (!confirmed) return;
    const ok = await world.act(
      async (services) => {
        await services.registry.deletePerson(person.id);
        return true;
      },
      'pre-destructive',
    );
    if (ok) {
      if (editingId === person.id) editingId = null;
      toast.ok(`Політика «${person.name}» видалено`);
    }
  }
</script>

<div class="people-editor" class:with-form={editingId !== null}>
  <div class="list-col">
    <div class="toolbar">
      <input class="input search" type="search" placeholder="Пошук політика за іменем…" bind:value={search} aria-label="Пошук політика" />
      <button class="btn btn-primary" type="button" onclick={startCreate}>
        <Icon name="plus" size={16} />
        Додати політика
      </button>
    </div>

    <div class="table-wrap">
      <table class="ledger">
        <thead>
          <tr>
            <th scope="col">Портрет</th>
            <th scope="col">Ім’я</th>
            <th scope="col">Очолює партію</th>
            <th scope="col">Земляк регіону</th>
            <th scope="col"><span class="sr-only">Дії</span></th>
          </tr>
        </thead>
        <tbody>
          {#each filtered as person (person.id)}
            <tr class:selected={editingId === person.id}>
              <td><Portrait name={person.name} assetId={person.photoAssetId} size={40} /></td>
              <td class="name-cell">{person.name}</td>
              <td>{ledPartyByPerson.get(person.id)?.name ?? '—'}</td>
              <td>{nativeRegionsByPerson.get(person.id)?.join(', ') ?? '—'}</td>
              <td class="right actions">
                <button
                  class="btn btn-icon btn-quiet"
                  type="button"
                  title="Редагувати політика"
                  aria-label={`Редагувати політика «${person.name}»`}
                  onclick={() => startEdit(person)}
                >
                  <Icon name="edit" size={16} />
                </button>
                <button
                  class="btn btn-icon btn-quiet btn-danger"
                  type="button"
                  title="Видалити політика"
                  aria-label={`Видалити політика «${person.name}»`}
                  onclick={() => void remove(person)}
                >
                  <Icon name="trash" size={16} />
                </button>
              </td>
            </tr>
          {:else}
            <tr>
              <td colspan="5" class="muted empty">За вашим запитом політиків не знайдено.</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  </div>

  {#if editingId !== null}
    <aside class="side-col">
      <form class="editor-box" onsubmit={save}>
        <header class="editor-head">
          <h2>{editingId === 'new' ? 'Новий політик' : 'Редагування політика'}</h2>
          <button class="btn btn-icon btn-quiet" type="button" aria-label="Закрити форму" onclick={cancelEdit}>
            <Icon name="close" size={16} />
          </button>
        </header>

        <label class="field">
          <span>Ім’я та прізвище</span>
          <input class="input" type="text" bind:value={formName} maxlength="120" required />
        </label>

        <div class="photo-block">
          <span class="photo-label">Портрет</span>
          <div class="photo-row">
            {#if photoPreviewUrl}
              <img class="photo-preview" src={photoPreviewUrl} alt="Попередній перегляд портрета" width="72" height="72" />
            {:else if editingPerson && !clearPhoto}
              <Portrait name={formName || editingPerson.name} assetId={editingPerson.photoAssetId} size={72} />
            {:else}
              <Portrait name={formName || '?'} assetId={null} size={72} />
            {/if}
            <div class="photo-btns">
              <button class="btn" type="button" onclick={() => void choosePhoto()}>
                <Icon name="upload" size={15} />
                Завантажити фото
              </button>
              {#if pickedPhoto || (editingPerson?.photoAssetId && !clearPhoto)}
                <button class="btn btn-quiet" type="button" onclick={removePhoto}>Прибрати</button>
              {/if}
            </div>
          </div>
          {#if pickedPhoto}
            <p class="faint tiny">{pickedPhoto.fileName}</p>
          {/if}
        </div>

        <div class="form-actions">
          <button class="btn" type="button" onclick={cancelEdit} disabled={saving}>Скасувати</button>
          <button class="btn btn-primary" type="submit" disabled={saving}>
            {editingId === 'new' ? 'Додати' : 'Зберегти'}
          </button>
        </div>
      </form>
    </aside>
  {/if}
</div>

<style>
  .people-editor {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--sp-5);
    align-items: start;
  }

  .people-editor.with-form {
    grid-template-columns: minmax(0, 1fr) 340px;
  }

  .toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sp-3);
    margin-bottom: var(--sp-3);
  }

  .search {
    width: min(320px, 100%);
  }

  .table-wrap {
    overflow: auto;
  }

  tr.selected td {
    background: var(--accent-soft);
  }

  .name-cell {
    font-weight: 500;
  }

  .actions {
    white-space: nowrap;
  }

  .empty {
    padding: var(--sp-4) 0;
  }

  .editor-box {
    display: flex;
    flex-direction: column;
    gap: var(--sp-4);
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

  .photo-block {
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
  }

  .photo-label {
    color: var(--text-2);
    font-size: var(--fs-sm);
  }

  .photo-row {
    display: flex;
    align-items: center;
    gap: var(--sp-3);
  }

  .photo-preview {
    width: 72px;
    height: 72px;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    object-fit: cover;
    background: var(--raised);
    flex: none;
  }

  .photo-btns {
    display: flex;
    flex-direction: column;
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
  }

  @media (max-width: 1100px) {
    .people-editor.with-form {
      grid-template-columns: 1fr;
    }
  }
</style>
