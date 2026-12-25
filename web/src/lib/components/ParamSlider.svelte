<script lang="ts">
  import type { Range } from '../device';

  interface Props {
    id: string;
    label: string;
    unit?: string;
    hint?: string;
    range: Range;
    value: number;
    digits?: number;
    /** The starting value. Double-clicking the label goes back to it. */
    base?: number;
    /** Called while dragging, with the snapped value under the thumb. */
    onlive?: (value: number) => void;
    /** Called when a change is final: slider released, field committed, scrub ended. */
    oncommit: (value: number) => void;
  }

  let { id, label, unit = '', hint = '', range, value, digits = 0, base, onlive, oncommit }: Props = $props();

  let lastLive: number | null = null;
  function emitLive(v: number) {
    const s = snap(v);
    live = s;
    if (s !== lastLive) {
      lastLive = s;
      onlive?.(s);
    }
  }

  // Shown value while dragging; the committed one comes back through `value`.
  let live = $state<number | null>(null);
  let text = $state<string | null>(null);
  const shown = $derived(live ?? value);
  const fill = $derived(((shown - range.min) / (range.max - range.min)) * 100);

  const snap = (v: number) => {
    const s = Math.round((v - range.min) / range.step) * range.step + range.min;
    return Number(Math.min(range.max, Math.max(range.min, s)).toFixed(6));
  };

  function commit(v: number) {
    lastLive = null;
    live = null;
    text = null;
    const s = snap(v);
    if (s !== value) oncommit(s);
  }

  // A phone keyboard is closed by tapping away, so leaving the field keeps what was typed.
  function typed() {
    const v = Number((text ?? '').trim().replace('−', '-').replace(',', '.'));
    if (text?.trim() && Number.isFinite(v)) commit(v);
    text = null;
  }

  function field(ev: KeyboardEvent) {
    const el = ev.currentTarget as HTMLInputElement;
    if (ev.key === 'Enter') {
      el.blur();
    } else if (ev.key === 'Escape') {
      text = null;
      el.blur();
    }
  }

  // Figma-style scrubbing: drag the label sideways to change the value.
  let scrub: { x: number; v: number; moved: boolean } | null = null;

  function scrubDown(ev: PointerEvent) {
    if (ev.button !== 0 || ev.pointerType === 'touch') return;
    (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId);
    scrub = { x: ev.clientX, v: value, moved: false };
  }

  function scrubMove(ev: PointerEvent) {
    if (!scrub) return;
    const dx = ev.clientX - scrub.x;
    if (!scrub.moved && Math.abs(dx) < 3) return;
    scrub.moved = true;
    const perPx = ev.shiftKey ? range.step : (range.max - range.min) / 240;
    emitLive(scrub.v + dx * perPx);
  }

  function scrubUp() {
    if (scrub?.moved && live !== null) commit(live);
    scrub = null;
  }

  const fmt = (v: number) => (v < 0 ? '−' : '') + Math.abs(v).toFixed(digits);
</script>

<div class="param">
  <div class="head">
    <label
      for={id}
      class="scrub"
      onpointerdown={scrubDown}
      onpointermove={scrubMove}
      onpointerup={scrubUp}
      onpointercancel={scrubUp}
      ondblclick={() => base !== undefined && commit(base)}
      title={[hint, base === undefined ? '' : `Drag to change, double-click for ${fmt(base)}.`].filter(Boolean).join(' ') || undefined}
    >{label}</label>
    <span class="value">
      <input
        class="field"
        type="text"
        inputmode={range.min < 0 ? 'text' : 'decimal'}
        enterkeyhint="done"
        aria-label={`${label}${unit ? `, ${unit}` : ''}`}
        value={text ?? fmt(shown)}
        size={Math.max(3, fmt(range.max).length, fmt(range.min).length)}
        onfocus={(ev) => ev.currentTarget.select()}
        oninput={(ev) => (text = ev.currentTarget.value)}
        onkeydown={field}
        onblur={typed}
      />
      {#if unit}<span class="unit">{unit}</span>{/if}
    </span>
  </div>
  <input
    {id}
    class="range"
    type="range"
    min={range.min}
    max={range.max}
    step={range.step}
    value={shown}
    style:--fill={`${fill}%`}
    aria-valuetext={`${fmt(shown)} ${unit}`.trim()}
    aria-describedby={hint ? `${id}-hint` : undefined}
    oninput={(ev) => emitLive(Number(ev.currentTarget.value))}
    onchange={(ev) => commit(Number(ev.currentTarget.value))}
  />
  {#if hint}<span class="visually-hidden" id={`${id}-hint`}>{hint}</span>{/if}
</div>

<style>
  .param {
    position: relative;
    display: grid;
    gap: var(--space-2xs);
    min-width: 0;
  }
  .head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-xs);
  }
  .scrub {
    font-size: 13px;
    color: var(--color-muted);
    cursor: ew-resize;
    user-select: none;
    touch-action: none;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .scrub:hover {
    color: var(--color-ink);
  }
  .value {
    display: inline-flex;
    align-items: baseline;
    gap: var(--space-2xs);
    flex: none;
  }
  .field {
    width: auto;
    min-height: 32px;
    padding: 0 var(--space-xs);
    border: 1px solid var(--color-muted);
    border-radius: var(--radius-input);
    background: var(--color-paper);
    color: var(--color-ink);
    font-family: var(--font-outlier);
    font-size: 13px;
    font-variant-numeric: tabular-nums;
    text-align: right;
    transition: border-color var(--dur-micro) var(--ease-out), background-color var(--dur-micro) var(--ease-out);
  }
  .field:hover {
    border-color: var(--color-ink-2);
  }
  .field:focus-visible,
  .field:focus {
    outline: none;
    border-color: var(--color-focus);
    background: var(--color-cotton);
  }
  .unit {
    font-size: 12px;
    color: var(--color-muted);
  }
  .range {
    -webkit-appearance: none;
    appearance: none;
    width: 100%;
    height: 22px;
    margin: 0;
    background: transparent;
    cursor: pointer;
  }
  .range::-webkit-slider-runnable-track {
    height: 4px;
    border-radius: 2px;
    background: linear-gradient(to right, var(--color-ink-2) var(--fill), var(--color-rule-2) var(--fill));
  }
  .range::-moz-range-track {
    height: 4px;
    border-radius: 2px;
    background: linear-gradient(to right, var(--color-ink-2) var(--fill), var(--color-rule-2) var(--fill));
  }
  .range::-webkit-slider-thumb {
    -webkit-appearance: none;
    width: 16px;
    height: 16px;
    /* Centres the 16px thumb on the 4px track. */
    margin-top: -6px;
    border: 1.5px solid var(--color-ink-2);
    border-radius: 50%;
    background: var(--color-cotton);
    box-shadow: var(--edge-stock), var(--cast-stock);
    transition: transform var(--dur-micro) var(--ease-out);
  }
  .range::-moz-range-thumb {
    width: 16px;
    height: 16px;
    box-sizing: border-box;
    border: 1.5px solid var(--color-ink-2);
    border-radius: 50%;
    background: var(--color-cotton);
    box-shadow: var(--edge-stock), var(--cast-stock);
  }
  .range:hover::-webkit-slider-thumb {
    transform: scale(1.12);
  }
  .range:active::-webkit-slider-thumb {
    transform: scale(0.96);
  }
  .range:focus-visible {
    outline: 2px solid var(--color-focus);
    outline-offset: 2px;
    border-radius: 4px;
  }
  @media (pointer: coarse) {
    .range {
      height: 44px;
    }
    .range::-webkit-slider-thumb {
      width: 22px;
      height: 22px;
      margin-top: -9px;
    }
    .range::-moz-range-thumb {
      width: 22px;
      height: 22px;
    }
    /* Safari zooms the page into any field set smaller than 16px. */
    .field {
      min-height: 44px;
      font-size: 16px;
    }
    .scrub {
      touch-action: auto;
      cursor: default;
    }
  }
</style>
