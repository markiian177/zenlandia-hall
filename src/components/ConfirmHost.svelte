<script lang="ts">
  import { dialog } from '../lib/stores/dialog.svelte.ts';

  let element = $state<HTMLDialogElement>();

  $effect(() => {
    if (!element) return;
    if (dialog.current && !element.open) element.showModal();
    if (!dialog.current && element.open) element.close();
  });

  function onCancel(event: Event): void {
    event.preventDefault();
    dialog.answer(false);
  }

  function onClose(): void {
    if (dialog.current) dialog.answer(false);
  }
</script>

<dialog bind:this={element} class="dlg" oncancel={onCancel} onclose={onClose} aria-labelledby="dlg-title">
  {#if dialog.current}
    {@const pending = dialog.current}
    <h2 id="dlg-title">{pending.title}</h2>
    <p class="muted">{pending.message}</p>
    <div class="actions">
      <button class="btn" type="button" onclick={() => dialog.answer(false)}>{pending.cancelLabel}</button>
      <button
        class="btn"
        class:btn-primary={!pending.danger}
        class:btn-danger={pending.danger}
        class:btn-solid={pending.danger}
        type="button"
        onclick={() => dialog.answer(true)}>{pending.confirmLabel}</button
      >
    </div>
  {/if}
</dialog>

<style>
  .dlg {
    width: min(460px, calc(100vw - 48px));
    padding: var(--sp-5);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    background: var(--raised);
    color: var(--text);
  }

  .dlg::backdrop {
    background: var(--scrim);
  }

  h2 {
    margin-bottom: var(--sp-3);
    font-size: var(--fs-lg);
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--sp-2);
    margin-top: var(--sp-5);
  }
</style>
