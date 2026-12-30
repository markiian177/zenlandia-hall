<script lang="ts">
  import { toast } from '../lib/stores/toast.svelte.ts';
  import Icon from '../lib/ui/Icon.svelte';
</script>

<div class="host" aria-live="polite">
  {#each toast.items as item (item.id)}
    <div class="toast {item.kind}" role={item.kind === 'error' ? 'alert' : 'status'}>
      <p>{item.text}</p>
      <button class="btn btn-icon btn-quiet" type="button" aria-label="Закрити повідомлення" onclick={() => toast.dismiss(item.id)}>
        <Icon name="close" size={16} />
      </button>
    </div>
  {/each}
</div>

<style>
  .host {
    position: fixed;
    right: var(--sp-5);
    bottom: calc(var(--status-height) + var(--sp-4));
    z-index: 900;
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
    width: min(420px, calc(100vw - 48px));
    pointer-events: none;
  }

  .toast {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--sp-3);
    padding: var(--sp-3) var(--sp-3) var(--sp-3) var(--sp-4);
    border: 1px solid var(--line-strong);
    border-left-width: 3px;
    border-radius: var(--r-1);
    background: var(--raised-2);
    font-size: var(--fs-sm);
    pointer-events: auto;
    animation: enter var(--t-mid) var(--ease);
  }

  .toast.ok {
    border-left-color: var(--ok);
  }

  .toast.error {
    border-left-color: var(--alert);
  }

  .toast.info {
    border-left-color: var(--accent);
  }

  .toast button {
    min-height: 24px;
    min-width: 24px;
  }

  @keyframes enter {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
  }
</style>
