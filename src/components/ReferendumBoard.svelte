<script lang="ts">
  import type { LayerCell } from '../engine/map-data.ts';
  import type { ReferendumResult } from '../engine/voting.ts';
  import type { WorldData } from '../engine/types.ts';
  import { fmtInt, fmtPercent } from '../lib/format.ts';
  import { Ticker } from '../lib/ticker.ts';
  import MapView from './MapView.svelte';

  interface Props {
    data: WorldData;
    result: ReferendumResult;
    onFinished: () => void;
  }

  let { data, result, onFinished }: Props = $props();

  let index = $state(0);
  let done = $state(false);
  let hoveredId = $state<string | null>(null);
  let selectedId = $state<string | null>(null);
  let ticker: Ticker | null = null;

  $effect(() => {
    const frames = result.order.length + 1;
    index = 0;
    done = false;
    ticker?.dispose();
    const created = new Ticker({
      frameCount: frames,
      baseIntervalMs: 350,
      onFrame: (value) => {
        index = value;
      },
      onFinish: () => {
        done = true;
        onFinished();
      },
    });
    ticker = created;
    created.play();
    return () => created.dispose();
  });

  const counted = $derived(new Set(result.order.slice(0, index)));
  const yesById = $derived(new Map(result.regions.map((region) => [region.regionId, region])));
  const yes = $derived(result.regions.filter((region) => counted.has(region.regionId)).reduce((sum, region) => sum + region.yes, 0));
  const population = $derived(result.regions.filter((region) => counted.has(region.regionId)).reduce((sum, region) => sum + region.population, 0));
  const cells = $derived<LayerCell[]>(
    data.regions.map((region) => {
      const entry = yesById.get(region.id);
      if (!entry || !counted.has(region.id) || entry.population === 0) {
        return { regionId: region.id, kind: 'sequential', t: null, leaderId: null, label: 'Підрахунок ще не почався' };
      }
      const share = entry.yes / entry.population;
      return { regionId: region.id, kind: 'sequential', t: Math.min(1, Math.max(0, share)), leaderId: null, label: `За: ${fmtPercent(share * 100)}` };
    }),
  );
</script>

<section aria-labelledby="ref-title">
  <h3 id="ref-title">Референдум</h3>
  <p class="muted stats">
    Регіонів пораховано <span class="num">{counted.size}</span> із <span class="num">{result.order.length}</span>. «За»:
    <span class="num">{fmtInt(yes)}</span> ({population > 0 ? fmtPercent((yes / population) * 100) : '0,0%'} у підрахованих регіонах).
  </p>
  <MapView regions={data.regions} geometry={data.geometry} {cells} colors={{}} viewBox={data.mapViewBox} capitalId={null} bind:hoveredId bind:selectedId />
  <p class="faint legend">Насиченість: частка «за» серед населення регіону.</p>
  {#if done}
    <p class="outcome" class:ok={result.passed} role="status">
      {result.passed ? 'Народ підтримав' : 'Народ відхилив'}: {fmtPercent(result.share)} населення за, для перемоги потрібно понад 50%.
    </p>
  {/if}
</section>

<style>
  h3 {
    font-size: var(--fs-lg);
  }

  .stats {
    margin: var(--sp-1) 0 var(--sp-3);
    font-size: var(--fs-sm);
  }

  .legend {
    margin-top: var(--sp-2);
    font-size: var(--fs-xs);
  }

  .outcome {
    margin-top: var(--sp-3);
    padding: var(--sp-2) var(--sp-3);
    border-left: 4px solid var(--alert);
    background: var(--alert-soft);
    font-weight: 600;
  }

  .outcome.ok {
    border-left-color: var(--ok);
    background: transparent;
  }
</style>
