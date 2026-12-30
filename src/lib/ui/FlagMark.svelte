<script lang="ts">
  import { world } from '../stores/world.svelte.ts';

  interface Props {
    name: string;
    color: string;
    assetId: string | null;
    width?: number;
  }

  let { name, color, assetId, width = 36 }: Props = $props();

  const url = $derived(world.assetUrl(assetId));
  const height = $derived(Math.round((width * 2) / 3));
</script>

{#if url}
  <img class="flag" src={url} alt={`Прапор: ${name}`} {width} {height} />
{:else}
  <span
    class="flag hatch"
    style:width="{width}px"
    style:height="{height}px"
    style:background-color={color}
    role="img"
    aria-label={`Колір партії: ${name}`}
  ></span>
{/if}

<style>
  .flag {
    flex: none;
    display: block;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    object-fit: cover;
  }

  .hatch {
    background-image: repeating-linear-gradient(135deg, rgba(0, 0, 0, 0.22) 0 3px, transparent 3px 7px);
  }
</style>
