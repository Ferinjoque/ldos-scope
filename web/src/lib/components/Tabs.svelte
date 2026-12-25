<script lang="ts" generics="T extends string">
  interface Props {
    label: string;
    /** `count` shows a small figure after the label, such as active settings. */
    tabs: { value: T; label: string; count?: number }[];
    value: T;
    idPrefix: string;
    onchange: (value: T) => void;
  }

  let { label, tabs, value, idPrefix, onchange }: Props = $props();

  let buttons: HTMLButtonElement[] = $state([]);
  let widths: number[] = $state([]);
  let lefts: number[] = $state([]);
  const at = $derived(Math.max(0, tabs.findIndex((t) => t.value === value)));

  function measure() {
    widths = buttons.map((b) => b?.offsetWidth ?? 0);
    lefts = buttons.map((b) => b?.offsetLeft ?? 0);
  }

  $effect(() => {
    tabs;
    measure();
    const ro = new ResizeObserver(measure);
    for (const b of buttons) if (b) ro.observe(b);
    return () => ro.disconnect();
  });

  function key(ev: KeyboardEvent, i: number) {
    const d = ev.key === 'ArrowRight' ? 1 : ev.key === 'ArrowLeft' ? -1 : 0;
    const to = ev.key === 'Home' ? 0 : ev.key === 'End' ? tabs.length - 1 : d ? (i + d + tabs.length) % tabs.length : -1;
    if (to < 0) return;
    ev.preventDefault();
    onchange(tabs[to].value);
    buttons[to]?.focus();
  }
</script>

<div class="tabs" role="tablist" aria-label={label}>
  {#each tabs as t, i (t.value)}
    <button
      bind:this={buttons[i]}
      id={`${idPrefix}-tab-${t.value}`}
      type="button"
      role="tab"
      aria-selected={t.value === value}
      aria-controls={`${idPrefix}-panel-${t.value}`}
      tabindex={t.value === value ? 0 : -1}
      onclick={() => onchange(t.value)}
      onkeydown={(ev) => key(ev, i)}
    >
      {t.label}
      {#if t.count}<span class="count" aria-label={`${t.count} set`}>{t.count}</span>{/if}
    </button>
  {/each}
  <span
    class="ink"
    aria-hidden="true"
    style:width={`${widths[at] ?? 0}px`}
    style:transform={`translateX(${lefts[at] ?? 0}px)`}
  ></span>
</div>

<style>
  .tabs {
    position: relative;
    display: flex;
    gap: var(--space-lg);
    border-bottom: 1px solid var(--color-rule);
  }
  button {
    display: inline-flex;
    align-items: center;
    gap: var(--space-xs);
    min-height: 40px;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--color-ink-2);
    font-size: 14px;
    font-weight: 500;
    white-space: nowrap;
    cursor: pointer;
    transition: color var(--dur-micro) var(--ease-out);
  }
  button:hover,
  button[aria-selected='true'] {
    color: var(--color-ink);
  }
  button:focus-visible {
    outline: 2px solid var(--color-focus);
    outline-offset: 2px;
    border-radius: 4px;
    transition: none;
  }
  .count {
    display: inline-grid;
    place-items: center;
    min-width: 18px;
    height: 18px;
    padding: 0 var(--space-2xs);
    border-radius: var(--radius-pill);
    background: var(--color-paper-2);
    color: var(--color-ink);
    font-family: var(--font-outlier);
    font-size: 11px;
  }
  /* Four tabs on a phone: the count shrinks to a dot. */
  @container (max-width: 27rem) {
    .tabs {
      gap: var(--space-md);
    }
    button {
      gap: var(--space-2xs);
    }
    .count {
      width: 6px;
      min-width: 6px;
      height: 6px;
      padding: 0;
      overflow: hidden;
      background: var(--color-ink-2);
      text-indent: 1em;
    }
  }
  @container (max-width: 18rem) {
    .tabs {
      gap: 10px;
    }
  }
  /* The underline is sized once per tab by measurement and moves by transform only. */
  .ink {
    position: absolute;
    left: 0;
    bottom: -1px;
    height: 2px;
    border-radius: 2px;
    background: var(--color-ink);
    transform-origin: left;
    transition: transform var(--dur-short) var(--ease-out);
  }
</style>
