<script lang="ts" generics="T extends string">
  interface Props {
    label: string;
    options: { value: T; label: string }[];
    value: T;
    onchange: (value: T) => void;
    small?: boolean;
  }

  let { label, options, value, onchange, small = false }: Props = $props();

  let buttons: HTMLButtonElement[] = $state([]);
  const at = $derived(options.findIndex((o) => o.value === value));

  function key(ev: KeyboardEvent, i: number) {
    const d = ev.key === 'ArrowRight' || ev.key === 'ArrowDown' ? 1 : ev.key === 'ArrowLeft' || ev.key === 'ArrowUp' ? -1 : 0;
    if (!d) return;
    ev.preventDefault();
    const next = (i + d + options.length) % options.length;
    onchange(options[next].value);
    buttons[next]?.focus();
  }
</script>

<div class="groove" class:small role="radiogroup" aria-label={label} style:--count={options.length}>
  {#if at >= 0}<span class="pill" style:transform={`translateX(${at * 100}%)`} aria-hidden="true"></span>{/if}
  {#each options as o, i (o.value)}
    <button
      bind:this={buttons[i]}
      type="button"
      role="radio"
      aria-checked={o.value === value}
      tabindex={i === Math.max(0, at) ? 0 : -1}
      onclick={() => onchange(o.value)}
      onkeydown={(ev) => key(ev, i)}
    >
      {o.label}
    </button>
  {/each}
</div>

<style>
  .groove {
    position: relative;
    display: inline-grid;
    grid-auto-flow: column;
    grid-auto-columns: minmax(0, 1fr);
    padding: var(--space-2xs);
    border-radius: 10px;
    background: var(--color-paper-2);
    box-shadow: var(--press-groove);
  }
  .pill {
    position: absolute;
    top: var(--space-2xs);
    bottom: var(--space-2xs);
    left: var(--space-2xs);
    width: calc((100% - 2 * var(--space-2xs)) / var(--count));
    border-radius: 7px;
    background: var(--color-cotton);
    box-shadow: var(--edge-stock), var(--cast-stock);
    transition: transform var(--dur-short) var(--ease-out);
  }
  button {
    position: relative;
    min-height: 32px;
    padding: 0 var(--space-md);
    border: 0;
    border-radius: 7px;
    background: transparent;
    color: var(--color-muted);
    font-size: 13px;
    font-weight: 500;
    white-space: nowrap;
    cursor: pointer;
    transition: color var(--dur-micro) var(--ease-out);
  }
  button:hover {
    color: var(--color-ink);
  }
  button[aria-checked='true'] {
    color: var(--color-ink);
  }
  button:active {
    transform: translateY(1px);
  }
  button:focus-visible {
    outline: 2px solid var(--color-focus);
    outline-offset: 1px;
    transition: none;
  }
  .small button {
    min-height: 32px;
    padding: 0 var(--space-sm);
    font-size: 12px;
  }
  @media (max-width: 23rem) {
    button {
      padding: 0;
      font-size: 12px;
    }
    .small button {
      min-width: 32px;
      padding: 0 var(--space-2xs);
    }
  }
  @media (pointer: coarse) {
    button,
    .small button {
      min-height: 40px;
    }
  }
  .small {
    min-width: 0;
    background: var(--color-cotton);
    box-shadow: var(--edge-stock), var(--cast-stock);
  }
  .small .pill {
    background: var(--color-paper-2);
    box-shadow: none;
  }
  @media (max-width: 40rem) {
    button {
      min-height: 40px;
      padding: 0 var(--space-sm);
    }
  }
</style>
