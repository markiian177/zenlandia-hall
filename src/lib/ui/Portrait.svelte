<script lang="ts">
  import { initials } from '../format.ts';
  import { world } from '../stores/world.svelte.ts';

  interface Props {
    name: string;
    assetId: string | null;
    size?: number;
  }

  let { name, assetId, size = 36 }: Props = $props();

  const url = $derived(world.assetUrl(assetId));
</script>

{#if url}
  <img class="portrait" src={url} alt={name} width={size} height={size} />
{:else}
  <span
    class="portrait fallback"
    style:width="{size}px"
    style:height="{size}px"
    style:font-size="{Math.round(size * 0.36)}px"
    role="img"
    aria-label={name}>{initials(name)}</span
  >
{/if}

<style>
  .portrait {
    flex: none;
    display: block;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    object-fit: cover;
    background: var(--raised);
  }

  .fallback {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: var(--raised-2);
    color: var(--text-2);
    font-family: var(--font-doc);
    font-weight: 700;
    letter-spacing: 0.02em;
  }
</style>
