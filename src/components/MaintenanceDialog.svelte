<script lang="ts">
  import { fmtBytes, fmtDateTime } from '../lib/format.ts';
  import { world } from '../lib/stores/world.svelte.ts';
  import type { IssueSeverity } from '../services/index.ts';
  import Icon from '../lib/ui/Icon.svelte';

  let element = $state<HTMLDialogElement>();

  $effect(() => {
    if (!element) return;
    if (world.maintenanceOpen && !element.open) element.showModal();
    if (!world.maintenanceOpen && element.open) element.close();
  });

  const BACKUP_LABELS: Record<string, string> = {
    auto: 'автоматична',
    'pre-election': 'перед виборами',
    'pre-destructive': 'перед руйнівною дією',
    close: 'при закритті світу',
    manual: 'створена вручну',
    seed: 'створення світу',
    'pre-restore': 'перед відновленням',
  };

  const SEVERITY_LABELS: Record<IssueSeverity, string> = { error: 'Помилка', warning: 'Попередження', info: 'Довідка' };

  function labelOf(file: string): string {
    const body = file.replace(/\.zenworld$/, '');
    const key = body.slice(body.indexOf('-') + 1);
    return BACKUP_LABELS[key] ?? key;
  }

  function close(): void {
    world.maintenanceOpen = false;
  }
</script>

<dialog bind:this={element} class="dlg" onclose={close} aria-labelledby="maintenance-title">
  <header>
    <h2 id="maintenance-title">Обслуговування світу</h2>
    <button class="btn btn-icon btn-quiet" type="button" aria-label="Закрити" onclick={close}><Icon name="close" size={18} /></button>
  </header>

  <section aria-labelledby="backups-title">
    <div class="section-head">
      <h3 id="backups-title">Резервні копії</h3>
      <button class="btn" type="button" onclick={() => void world.backupNow()}>Створити копію зараз</button>
    </div>
    <p class="muted note">Програма сама робить копію через десять хвилин після змін, перед руйнівними діями й при закритті світу. Зберігається двадцять останніх.</p>
    {#if world.backups.length === 0}
      <p class="muted">Резервних копій ще немає.</p>
    {:else}
      <div class="scroll">
        <table class="ledger">
          <thead>
            <tr>
              <th scope="col">Створено</th>
              <th scope="col">Причина</th>
              <th scope="col" class="right">Розмір</th>
              <th scope="col"><span class="sr-only">Дії</span></th>
            </tr>
          </thead>
          <tbody>
            {#each world.backups as backup (backup.file)}
              <tr>
                <td class="num">{fmtDateTime(backup.createdAtMs)}</td>
                <td>{labelOf(backup.file)}</td>
                <td class="right num">{fmtBytes(backup.sizeBytes)}</td>
                <td class="right"><button class="btn" type="button" onclick={() => void world.restoreBackup(backup)}>Відновити</button></td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  </section>

  <section aria-labelledby="health-title">
    <div class="section-head">
      <h3 id="health-title">Перевірка світу</h3>
      <button class="btn" type="button" onclick={() => void world.runIntegrity()}>Перевірити знову</button>
    </div>
    {#if world.integrity === null}
      <p class="muted">Перевіряю…</p>
    {:else if world.integrity.issues.length === 0}
      <p class="good">Проблем не знайдено: база, посилання й дані сценарію в порядку.</p>
    {:else}
      <ul class="issues">
        {#each world.integrity.issues as found (found.code)}
          <li class={found.severity}>
            <div>
              <p class="kind">{SEVERITY_LABELS[found.severity]}: <span class="num">{found.count}</span></p>
              <p>{found.message}</p>
              {#if found.sample.length > 0}
                <p class="faint sample">{found.sample.join(', ')}{found.count > found.sample.length ? ' …' : ''}</p>
              {/if}
            </div>
            {#if found.repairable}
              <button class="btn" type="button" onclick={() => void world.repair(found.code)}>Виправити</button>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  </section>
</dialog>

<style>
  .dlg {
    width: min(760px, calc(100vw - 48px));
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
    margin-bottom: var(--sp-4);
  }

  h2 {
    font-size: var(--fs-xl);
  }

  h3 {
    font-size: var(--fs-lg);
  }

  section + section {
    margin-top: var(--sp-6);
    padding-top: var(--sp-5);
    border-top: 1px solid var(--line-strong);
  }

  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sp-3);
    margin-bottom: var(--sp-2);
  }

  .note {
    margin-bottom: var(--sp-3);
    font-size: var(--fs-sm);
  }

  .scroll {
    max-height: 240px;
    overflow: auto;
  }

  .good {
    color: var(--ok);
  }

  .issues {
    margin: 0;
    padding: 0;
    list-style: none;
    border-top: 1px solid var(--line-strong);
  }

  .issues li {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--sp-4);
    padding: var(--sp-3) 0 var(--sp-3) var(--sp-3);
    border-bottom: 1px solid var(--line);
    border-left: 3px solid var(--line-strong);
  }

  .issues li.error {
    border-left-color: var(--alert);
  }

  .issues li.warning {
    border-left-color: var(--accent);
  }

  .kind {
    color: var(--text-2);
    font-size: var(--fs-sm);
  }

  .sample {
    margin-top: var(--sp-1);
    font-family: var(--font-mono);
    font-size: var(--fs-xs);
  }
</style>
