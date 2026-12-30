<script lang="ts">
  import { TOUR_STEPS } from '../lib/help-content.ts';
  import { sound } from '../lib/sound.ts';
  import { app } from '../lib/stores/app.svelte.ts';
  import Icon from '../lib/ui/Icon.svelte';

  let inviteDialog = $state<HTMLDialogElement>();
  let neverAgain = $state(false);

  let stepIndex = $state(0);
  let targetRect = $state<{ top: number; left: number; width: number; height: number } | null>(null);
  let vw = $state(1280);
  let vh = $state(720);

  const currentStep = $derived(TOUR_STEPS[stepIndex] ?? TOUR_STEPS[0]!);
  const isFirst = $derived(stepIndex === 0);
  const isLast = $derived(stepIndex === TOUR_STEPS.length - 1);

  // Запрошення до туру (тільки після створення нового світу)
  $effect(() => {
    if (!inviteDialog) return;
    if (app.tourInviteOpen && !inviteDialog.open) {
      neverAgain = false;
      inviteDialog.showModal();
    }
    if (!app.tourInviteOpen && inviteDialog.open) {
      inviteDialog.close();
    }
  });

  function measureTarget(): void {
    if (!app.tourOpen) {
      targetRect = null;
      return;
    }
    vw = window.innerWidth;
    vh = window.innerHeight;
    const el = document.querySelector(currentStep.selector);
    if (!el) {
      targetRect = null;
      return;
    }
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) {
      targetRect = null;
      return;
    }
    targetRect = { top: r.top, left: r.left, width: r.width, height: r.height };
  }

  // При відкритті туру скидаємо на перший крок
  $effect(() => {
    if (app.tourOpen) {
      stepIndex = 0;
    }
  });

  // При зміні кроку перемикаємо розділ (якщо потрібно) та вимірюємо ціль
  $effect(() => {
    if (!app.tourOpen) {
      targetRect = null;
      return;
    }
    const step = currentStep;
    if (step.section && app.section !== step.section) {
      app.section = step.section;
    }
    const t = setTimeout(measureTarget, 30);
    return () => clearTimeout(t);
  });

  // Розумне позиціювання картки поруч із підсвіченим елементом (завжди всередині вікна)
  const cardStyle = $derived.by(() => {
    const CARD_W = 350;
    const CARD_H = 210;
    const GAP = 16;
    const MARGIN = 12;

    if (!targetRect) {
      return `left: 50%; top: 50%; transform: translate(-50%, -50%); width: min(${CARD_W}px, calc(100vw - 24px));`;
    }

    const r = targetRect;
    let left: number;
    let top: number;

    // Якщо праворуч є місце (типово для бічної панелі навігації)
    if (vw - (r.left + r.width) >= CARD_W + GAP + MARGIN) {
      left = r.left + r.width + GAP;
      top = Math.max(MARGIN, Math.min(vh - CARD_H - MARGIN, r.top));
    } else if (r.top >= CARD_H + GAP + MARGIN) {
      // Зверху (типово для нижнього рядка стану)
      left = Math.max(MARGIN, Math.min(vw - CARD_W - MARGIN, r.left + r.width / 2 - CARD_W / 2));
      top = r.top - CARD_H - GAP;
    } else if (vh - (r.top + r.height) >= CARD_H + GAP + MARGIN) {
      // Знизу (типово для кнопки Допомога у верхньому куті)
      left = Math.max(MARGIN, Math.min(vw - CARD_W - MARGIN, r.left + r.width - CARD_W));
      top = r.top + r.height + GAP;
    } else {
      // Фолбек по центру
      return `left: 50%; top: 50%; transform: translate(-50%, -50%); width: min(${CARD_W}px, calc(100vw - 24px));`;
    }

    return `left: ${Math.round(left)}px; top: ${Math.round(top)}px; width: min(${CARD_W}px, calc(100vw - 24px));`;
  });

  function next(): void {
    if (isLast) {
      closeTour();
      return;
    }
    stepIndex++;
    sound.play('click');
  }

  function prev(): void {
    if (!isFirst) {
      stepIndex--;
      sound.play('click');
    }
  }

  function closeTour(): void {
    app.tourOpen = false;
    sound.play('click');
  }

  function onTourKey(event: KeyboardEvent): void {
    if (!app.tourOpen) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeTour();
    } else if (event.key === 'ArrowRight' || event.key === 'Enter') {
      event.preventDefault();
      next();
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      prev();
    }
  }
</script>

<svelte:window onresize={measureTarget} onscroll={measureTarget} onkeydown={onTourKey} />

<!-- Запрошення після створення нового світу -->
<dialog
  bind:this={inviteDialog}
  class="invite-dlg"
  onclose={() => void app.dismissTourInvite(neverAgain)}
  aria-labelledby="tour-invite-title"
>
  <h2 id="tour-invite-title">{app.t('tour.inviteTitle')}</h2>
  <p class="muted">{app.t('tour.inviteBody')}</p>

  <label class="never-row">
    <input type="checkbox" bind:checked={neverAgain} />
    <span>{app.t('tour.inviteNever')}</span>
  </label>

  <div class="invite-actions">
    <button class="btn" type="button" onclick={() => void app.dismissTourInvite(neverAgain)}>
      {app.t('tour.inviteSkip')}
    </button>
    <button class="btn btn-primary" type="button" onclick={() => app.startTour()}>
      {app.t('tour.inviteStart')}
    </button>
  </div>
</dialog>

<!-- Інтерактивний оверлей туру -->
{#if app.tourOpen}
  <div class="tour-layer" role="dialog" aria-modal="true" aria-labelledby="tour-step-title">
    {#if targetRect}
      <div
        class="spotlight"
        style:top="{targetRect.top - 4}px"
        style:left="{targetRect.left - 4}px"
        style:width="{targetRect.width + 8}px"
        style:height="{targetRect.height + 8}px"
      ></div>
    {:else}
      <div class="backdrop"></div>
    {/if}

    <div class="tour-card" style={cardStyle}>
      <header class="card-head">
        <span class="num count">{stepIndex + 1} / {TOUR_STEPS.length}</span>
        <button class="btn btn-icon btn-quiet" type="button" aria-label={app.t('tour.close')} onclick={closeTour}>
          <Icon name="close" size={16} />
        </button>
      </header>
      <h3 id="tour-step-title">{currentStep.title[app.locale]}</h3>
      <p class="muted card-body">{currentStep.body[app.locale]}</p>
      <footer class="card-foot">
        <button class="btn btn-sm" type="button" disabled={isFirst} onclick={prev}>{app.t('tour.back')}</button>
        <div class="right-btns">
          <button class="btn btn-sm btn-quiet" type="button" onclick={closeTour}>{app.t('tour.close')}</button>
          <button class="btn btn-sm btn-primary" type="button" onclick={next}>
            {isLast ? app.t('tour.finish') : app.t('tour.next')}
          </button>
        </div>
      </footer>
    </div>
  </div>
{/if}

<style>
  .invite-dlg {
    width: min(460px, calc(100vw - 32px));
    padding: var(--sp-5);
    border: 1px solid var(--accent);
    border-radius: var(--r-1);
    background: var(--raised);
    color: var(--text);
  }

  .invite-dlg::backdrop {
    background: var(--scrim);
  }

  .invite-dlg h2 {
    font-size: var(--fs-xl);
    margin-bottom: var(--sp-2);
  }

  .never-row {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-2);
    margin-top: var(--sp-4);
    font-size: var(--fs-sm);
    color: var(--text-2);
    cursor: pointer;
  }

  .invite-actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--sp-2);
    margin-top: var(--sp-4);
  }

  .tour-layer {
    position: fixed;
    inset: 0;
    z-index: 950;
  }

  .backdrop {
    position: fixed;
    inset: 0;
    background: rgba(5, 7, 9, 0.7);
  }

  .spotlight {
    position: fixed;
    border: 2px solid var(--accent);
    border-radius: var(--r-2);
    box-shadow: 0 0 0 9999px rgba(5, 7, 9, 0.68);
    pointer-events: none;
    transition: top 180ms var(--ease), left 180ms var(--ease), width 180ms var(--ease), height 180ms var(--ease);
  }

  .tour-card {
    position: fixed;
    z-index: 951;
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
    padding: var(--sp-4);
    border: 1px solid var(--accent);
    border-radius: var(--r-1);
    background: var(--raised);
    color: var(--text);
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
  }

  .card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .count {
    font-size: var(--fs-xs);
    color: var(--accent);
    font-weight: 600;
  }

  .tour-card h3 {
    font-size: var(--fs-lg);
  }

  .card-body {
    font-size: var(--fs-sm);
    line-height: 1.45;
  }

  .card-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sp-2);
    margin-top: var(--sp-2);
    padding-top: var(--sp-2);
    border-top: 1px solid var(--line);
  }

  .right-btns {
    display: flex;
    gap: var(--sp-1);
  }

  .btn-sm {
    min-height: 30px;
    padding: 0 var(--sp-3);
    font-size: var(--fs-xs);
  }
</style>
