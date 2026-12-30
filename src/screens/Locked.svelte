<script lang="ts">
  import type { SectionMeta } from '../lib/sections.ts';
  import { world } from '../lib/stores/world.svelte.ts';
  import Icon from '../lib/ui/Icon.svelte';

  interface Props {
    section: SectionMeta;
  }

  let { section }: Props = $props();

  const title = $derived(section.id === 'head' && world.data ? world.data.state.headOfStateTitle : section.label);
</script>

<section class="locked">
  <p class="stage">
    <Icon name="lock" size={16} />
    Відкриється на етапі <span class="num">{section.stage}</span>
  </p>
  <h1>{title}</h1>
  <p class="lead">{section.summary}</p>
  {#if section.details.length > 0}
    <ul>
      {#each section.details as detail (detail)}
        <li>{detail}</li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  .locked {
    max-width: 720px;
    padding: var(--sp-7) var(--sp-7);
  }

  .stage {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-2);
    padding: var(--sp-1) var(--sp-3);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-1);
    color: var(--text-2);
    font-size: var(--fs-sm);
  }

  h1 {
    margin-top: var(--sp-5);
    font-size: var(--fs-2xl);
  }

  .lead {
    margin-top: var(--sp-3);
    color: var(--text-2);
    font-size: var(--fs-lg);
  }

  ul {
    margin: var(--sp-5) 0 0;
    padding: 0;
    list-style: none;
    border-top: 1px solid var(--line-strong);
  }

  li {
    padding: var(--sp-3) 0;
    border-bottom: 1px solid var(--line);
  }
</style>
