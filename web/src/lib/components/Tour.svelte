<script lang="ts" module>
  export interface Step {
    /** CSS selector of the part of the page this step points at. */
    target: string;
    title: string;
    body: string;
    /** Keys shown under the text, such as ['↑', '↓']. */
    keys?: string[];
  }
</script>

<script lang="ts">
  import { tick } from 'svelte';

  interface Props {
    steps: Step[];
    open: boolean;
    onclose: () => void;
  }

  let { steps, open, onclose }: Props = $props();

  let at = $state(0);
  let ring = $state({ x: 0, y: 0, w: 0, h: 0 });
  let card = $state({ x: 0, y: 0, above: false });
  let box: HTMLDivElement | undefined = $state();

  const step = $derived(steps[at]);
  const last = $derived(at === steps.length - 1);

  // Each step points at a live part of the page and follows it on resize.
  async function place() {
    if (!open || !step) return;
    const el = document.querySelector(step.target);
    if (!el) return;
    el.scrollIntoView({ block: 'nearest' });
    await tick();
    const r = el.getBoundingClientRect();
    const pad = 6;
    ring = { x: r.left - pad, y: r.top - pad, w: r.width + 2 * pad, h: r.height + 2 * pad };
    const cw = box?.offsetWidth ?? 340;
    const ch = box?.offsetHeight ?? 180;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    // Below the target when it fits, else above, else inside its top edge.
    // Beside it when the target fills the height of a phone held sideways.
    if (r.height > vh - 160 && r.left - cw - 14 >= 12) {
      card = { x: r.left - cw - 14, y: Math.max(12, (vh - ch) / 2), above: false };
      return;
    }
    let y = r.bottom + 14;
    let above = false;
    if (y + ch > vh - 12) {
      y = r.top - ch - 14;
      above = true;
      if (y < 12) y = Math.min(vh - ch - 12, Math.max(12, r.top + 12));
    }
    const x = Math.min(vw - cw - 12, Math.max(12, r.left + r.width / 2 - cw / 2));
    card = { x, y, above };
  }

  $effect(() => {
    if (open) {
      void at;
      place();
    }
  });

  $effect(() => {
    if (open) {
      at = 0;
      tick().then(() => box?.focus());
    }
  });

  function go(d: number) {
    const next = at + d;
    if (next < 0) return;
    if (next >= steps.length) onclose();
    else at = next;
  }

  function key(ev: KeyboardEvent) {
    if (!open) return;
    if (ev.key === 'Escape') {
      ev.preventDefault();
      onclose();
    }
  }
</script>

<svelte:window onkeydown={key} onresize={place} onscroll={place} />

{#if open && step}
  <div class="ring" style:transform={`translate(${ring.x}px, ${ring.y}px)`} style:width={`${ring.w}px`} style:height={`${ring.h}px`} aria-hidden="true"></div>
  <div
    bind:this={box}
    class="card"
    role="dialog"
    aria-modal="false"
    aria-labelledby="tour-title"
    tabindex="-1"
    style:transform={`translate(${card.x}px, ${card.y}px)`}
  >
    <p class="count">{at + 1} of {steps.length}</p>
    <h2 id="tour-title">{step.title}</h2>
    <p class="body">{step.body}</p>
    {#if step.keys}
      <p class="keys">{#each step.keys as k (k)}<kbd>{k}</kbd>{/each}</p>
    {/if}
    <div class="actions">
      <button class="skip" type="button" onclick={onclose}>{last ? 'Close' : 'Skip'}</button>
      <span class="spacer"></span>
      {#if at > 0}<button class="btn" type="button" onclick={() => go(-1)}>Back</button>{/if}
      <button class="btn primary" type="button" onclick={() => go(1)}>{last ? 'Done' : 'Next'}</button>
    </div>
  </div>
{/if}

<style>
  .ring {
    position: fixed;
    left: 0;
    top: 0;
    z-index: var(--z-toast);
    border-radius: 12px;
    box-shadow: 0 0 0 2px var(--color-accent), 0 0 0 6px color-mix(in oklch, var(--color-accent) 18%, transparent);
    pointer-events: none;
    transition: transform var(--dur-long) var(--ease-out);
  }
  .card {
    position: fixed;
    left: 0;
    top: 0;
    z-index: var(--z-toast);
    display: grid;
    gap: var(--space-xs);
    width: 340px;
    max-width: calc(100% - 24px);
    padding: var(--space-md);
    border-radius: var(--radius-card);
    background: var(--color-cotton);
    box-shadow: var(--edge-stock), var(--cast-stock-lift);
    transition: transform var(--dur-long) var(--ease-out);
    animation: in var(--dur-short) var(--ease-out) both;
  }
  /* Focus lands here only so a screen reader starts at the text. The ring
     already marks the step. */
  .card:focus {
    outline: none;
  }
  @keyframes in {
    from {
      opacity: 0;
    }
  }
  .count {
    font-size: 12px;
    color: var(--color-muted);
    font-variant-numeric: tabular-nums;
  }
  h2 {
    font-size: 15px;
    font-weight: 600;
    line-height: 1.3;
    text-wrap: balance;
  }
  .body {
    font-size: 14px;
    line-height: 1.5;
    color: var(--color-ink-2);
  }
  .keys {
    display: flex;
    gap: var(--space-2xs);
  }
  kbd {
    display: inline-grid;
    place-items: center;
    min-width: 22px;
    height: 22px;
    padding: 0 var(--space-2xs);
    border-radius: 5px;
    background: var(--color-paper-2);
    box-shadow: inset 0 -1px 0 var(--color-rule-2);
    font-family: var(--font-outlier);
    font-size: 12px;
    color: var(--color-ink);
  }
  .actions {
    display: flex;
    align-items: center;
    gap: var(--space-xs);
    margin-top: var(--space-xs);
  }
  .spacer {
    flex: 1;
  }
  .skip {
    min-height: 32px;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--color-muted);
    font-size: 13px;
    cursor: pointer;
  }
  .skip:hover {
    color: var(--color-ink);
  }
  .skip:focus-visible {
    outline: 2px solid var(--color-focus);
    outline-offset: 2px;
    border-radius: 4px;
  }
  @media (prefers-reduced-motion: reduce) {
    .ring,
    .card {
      transition: none;
      animation: none;
    }
  }
</style>
