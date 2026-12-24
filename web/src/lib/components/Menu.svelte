<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Item {
    id: string;
    label: string;
    detail?: string;
    /** Items with the same group sit under one small heading. */
    group?: string;
  }

  interface Props {
    label: string;
    items: Item[];
    onselect: (id: string) => void;
    align?: 'start' | 'end';
    /** Optional leading icon for the trigger. */
    icon?: Snippet;
    quiet?: boolean;
  }

  let { label, items, onselect, align = 'start', icon, quiet = false }: Props = $props();

  let open = $state(false);
  let root: HTMLDivElement;
  let trigger: HTMLButtonElement;
  let entries: HTMLButtonElement[] = $state([]);
  const id = `menu-${Math.random().toString(36).slice(2, 8)}`;

  function show(focus: number | null) {
    open = true;
    if (focus !== null) queueMicrotask(() => entries[(focus + items.length) % items.length]?.focus());
  }

  function hide(refocus = true) {
    if (!open) return;
    open = false;
    if (refocus) trigger?.focus();
  }

  function pick(item: Item) {
    hide();
    onselect(item.id);
  }

  function triggerKey(ev: KeyboardEvent) {
    if (ev.key === 'ArrowDown' || ev.key === 'Enter' || ev.key === ' ') {
      ev.preventDefault();
      show(0);
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      show(-1);
    }
  }

  function itemKey(ev: KeyboardEvent, i: number) {
    const go = (j: number) => {
      ev.preventDefault();
      entries[(j + items.length) % items.length]?.focus();
    };
    if (ev.key === 'ArrowDown') go(i + 1);
    else if (ev.key === 'ArrowUp') go(i - 1);
    else if (ev.key === 'Home') go(0);
    else if (ev.key === 'End') go(items.length - 1);
    else if (ev.key === 'Escape') {
      ev.preventDefault();
      hide();
    } else if (ev.key === 'Tab') hide(false);
  }

  function outside(ev: PointerEvent) {
    if (open && !root.contains(ev.target as Node)) hide(false);
  }
</script>

<svelte:window onpointerdown={outside} />

<div class="menu" bind:this={root}>
  <button
    bind:this={trigger}
    class="trigger"
    class:quiet
    type="button"
    aria-haspopup="menu"
    aria-expanded={open}
    aria-controls={id}
    onclick={() => (open ? hide() : show(null))}
    onkeydown={triggerKey}
  >
    {@render icon?.()}
    <span>{label}</span>
    <svg class="chev" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
      <path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  </button>
  {#if open}
    <div class="panel" class:end={align === 'end'} role="menu" {id} aria-label={label}>
      {#each items as item, i (item.id)}
        {#if item.group && item.group !== items[i - 1]?.group}
          <p class="group" class:first={i === 0} aria-hidden="true">{item.group}</p>
        {/if}
        <button bind:this={entries[i]} type="button" role="menuitem" tabindex="-1" onclick={() => pick(item)} onkeydown={(ev) => itemKey(ev, i)}>
          <span class="label">{item.label}</span>
          {#if item.detail}<span class="detail">{item.detail}</span>{/if}
        </button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .menu {
    position: relative;
  }
  .trigger {
    display: inline-flex;
    align-items: center;
    gap: var(--space-xs);
    min-height: 32px;
    padding: 0 var(--space-xs) 0 var(--space-sm);
    border: 0;
    border-radius: var(--radius-input);
    background: var(--color-cotton);
    box-shadow: var(--edge-stock), var(--cast-stock);
    color: var(--color-ink);
    font-size: 13px;
    font-weight: 500;
    white-space: nowrap;
    cursor: pointer;
    transition: transform var(--dur-micro) var(--ease-out);
  }
  .trigger.quiet {
    background: transparent;
    box-shadow: none;
    color: var(--color-ink-2);
  }
  .trigger.quiet:hover,
  .trigger.quiet[aria-expanded='true'] {
    background: var(--color-paper-2);
    color: var(--color-ink);
  }
  .trigger:hover .chev {
    transform: translateY(1px);
  }
  .trigger:active {
    transform: translateY(1px);
  }
  .trigger:focus-visible {
    outline: 2px solid var(--color-focus);
    outline-offset: 2px;
    transition: none;
  }
  .chev {
    color: var(--color-muted);
    transition: transform var(--dur-micro) var(--ease-out);
  }
  [aria-expanded='true'] .chev {
    transform: rotate(180deg);
  }
  .panel {
    position: absolute;
    top: calc(100% + 6px);
    left: 0;
    z-index: var(--z-dropdown);
    display: grid;
    min-width: 220px;
    max-width: min(320px, calc(100vw - 32px));
    max-height: calc(100svh - 96px);
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: var(--space-2xs);
    border-radius: 10px;
    background: var(--color-cotton);
    box-shadow: var(--edge-stock), var(--cast-stock-lift);
    transform-origin: top left;
    animation: pop var(--dur-short) var(--ease-out) both;
  }
  .panel.end {
    left: auto;
    right: 0;
    transform-origin: top right;
  }
  @keyframes pop {
    from {
      opacity: 0;
      scale: 0.97;
      translate: 0 -4px;
    }
  }
  [role='menuitem'] {
    display: grid;
    gap: 2px;
    padding: var(--space-xs) var(--space-sm);
    border: 0;
    border-radius: 7px;
    background: transparent;
    color: var(--color-ink);
    text-align: left;
    cursor: pointer;
  }
  [role='menuitem']:hover,
  [role='menuitem']:focus-visible {
    background: var(--color-paper-2);
    outline: none;
  }
  [role='menuitem']:focus-visible {
    box-shadow: inset 0 0 0 2px var(--color-focus);
  }
  @media (pointer: coarse) {
    .trigger,
    [role='menuitem'] {
      min-height: 44px;
      align-content: center;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .panel {
      animation: none;
    }
  }
  .group {
    padding: var(--space-sm) var(--space-sm) var(--space-2xs);
    border-top: 1px solid var(--color-rule);
    margin-top: var(--space-2xs);
    font-size: 12px;
    color: var(--color-muted);
  }
  .group.first {
    border-top: 0;
    margin-top: 0;
    padding-top: var(--space-xs);
  }
  .label {
    font-size: 13px;
    font-weight: 500;
  }
  .detail {
    font-size: 12px;
    color: var(--color-ink-2);
    line-height: 1.4;
  }
</style>
