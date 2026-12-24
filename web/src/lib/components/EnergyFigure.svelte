<script module lang="ts">
  /** Dash patterns for pinned curves, shared with the pin chips. */
  export const DASHES = ['6 3', '1.5 3', '9 3 2 3'];
</script>

<script lang="ts">
  import { layoutLegend } from '../legend';
  import { nearestIndex } from '../result';
  import { figure, fitAxis } from '../figure';

  interface Props {
    energies: Float64Array;
    /** Transmission per grid energy, NaN where not solved yet. */
    transmission: Float64Array;
    /** An earlier curve, drawn faint while this one fills in. */
    ghost: Float64Array | null;
    bands: Float64Array | null;
    nk: number;
    index: number;
    /** Pinned earlier curves, drawn with their own dash patterns. */
    pins?: { values: Float64Array; label: string }[];
    /** Spread of T over disorder samples, drawn as a band around the mean. */
    spread?: Float64Array | null;
    /** Conductance smeared at the set temperature, in units of 2e^2/h. */
    warm?: Float64Array | null;
    warmLabel?: string;
    /** Bias window around the cursor, eV. 0 for none. */
    bias?: number;
    energyUnit?: string;
    curveLabel?: string;
    curveSymbol?: string;
    axisLabel?: string;
    /** Fits the value axis to the data, negative values included. Otherwise it runs from 0 in whole channels. */
    free?: boolean;
    onselect: (index: number) => void;
    svg?: SVGSVGElement;
  }

  let {
    energies, transmission, ghost, bands, nk, index, pins = [], spread = null, warm = null, warmLabel = '',
    bias = 0, energyUnit = 'eV', curveLabel = 'Transmission', curveSymbol = 'T', axisLabel = 'T(E), channels', free = false, onselect, svg = $bindable(),
  }: Props = $props();

  let hoverI = $state<number | null>(null);

  let width = $state(360);
  let height = $state(480);
  let dragging = $state(false);

  const pad = { top: 32, bottom: 40, left: 52, right: 16, gap: 20 };

  const lo = $derived(energies[0]);
  const hi = $derived(energies[energies.length - 1]);
  // A result file may come without lead bands. The curve then takes the whole width.
  const showBands = $derived(!bands || bands.length > 0);
  const gap = $derived(showBands ? pad.gap : 0);
  const inner = $derived(Math.max(40, width - pad.left - pad.right - gap));
  const bandsW = $derived(showBands ? Math.round(inner * 0.42) : 0);
  const tX0 = $derived(pad.left + bandsW + gap);
  const tW = $derived(inner - bandsW);

  const y = (e: number) => pad.top + ((hi - e) / (hi - lo)) * plotH;

  const solved = $derived.by(() => {
    let count = 0, max = 0, min = 0;
    for (let i = 0; i < transmission.length; i++) {
      const t = transmission[i];
      if (!Number.isNaN(t)) {
        count++;
        const top = spread && !Number.isNaN(spread[i]) ? t + spread[i] : t;
        if (top > max) max = top;
        if (t < min) min = t;
      }
    }
    for (const p of pins) for (const v of p.values) if (v > max) max = v;
    return { count, max, min };
  });
  const axis = $derived.by(() => {
    if (free) return fitAxis(solved.min, solved.max);
    const hi = Math.max(1, Math.ceil(solved.max - 1e-6));
    return { lo: 0, hi, step: [1, 2, 5, 10, 20, 50].find((s) => hi / s <= 6) ?? 100, digits: 0 };
  });
  const tx = (t: number) => tX0 + ((Math.max(axis.lo, t) - axis.lo) / (axis.hi - axis.lo)) * tW;

  const tPath = $derived.by(() => {
    let line = '';
    let first = -1, last = -1;
    for (let i = 0; i < energies.length; i++) {
      const t = transmission[i];
      if (Number.isNaN(t)) continue;
      line += `${line ? 'L' : 'M'}${tx(t).toFixed(1)},${y(energies[i]).toFixed(1)}`;
      if (first < 0) first = i;
      last = i;
    }
    if (first < 0) return { line: '', area: '' };
    const zero = tx(0).toFixed(1);
    const area = `M${zero},${y(energies[first]).toFixed(1)}${line.replace(/^M/, 'L')}L${zero},${y(energies[last]).toFixed(1)}Z`;
    return { line, area };
  });

  function linePath(v: ArrayLike<number> | null): string {
    if (!v || v.length !== energies.length) return '';
    // A gap (NaN) lifts the pen, so a curve that covers only part of the
    // range is never joined across it.
    let d = '';
    let pen = false;
    for (let i = 0; i < energies.length; i++) {
      if (Number.isNaN(v[i])) {
        pen = false;
        continue;
      }
      d += `${pen ? 'L' : 'M'}${tx(v[i]).toFixed(1)},${y(energies[i]).toFixed(1)}`;
      pen = true;
    }
    return d;
  }
  const ghostPath = $derived(linePath(ghost));
  const warmPath = $derived(linePath(warm));
  const pinPaths = $derived(pins.map((p) => linePath(p.values)));

  // Mean plus and minus one standard deviation, as one closed area.
  const spreadPath = $derived.by(() => {
    if (!spread || spread.length !== energies.length) return '';
    const up: string[] = [];
    const down: string[] = [];
    for (let i = 0; i < energies.length; i++) {
      const m = transmission[i], s = spread[i];
      if (Number.isNaN(m) || Number.isNaN(s)) continue;
      const yy = y(energies[i]).toFixed(1);
      up.push(`${tx(m + s).toFixed(1)},${yy}`);
      down.unshift(`${tx(m - s).toFixed(1)},${yy}`);
    }
    return up.length > 1 ? `M${up.join('L')}L${down.join('L')}Z` : '';
  });

  const bandPaths = $derived.by(() => {
    if (!bands || nk < 2) return [];
    const nb = bands.length / nk;
    const out: string[] = [];
    for (let b = 0; b < nb; b++) {
      let d = '';
      for (let k = 0; k < nk; k++) {
        const x = pad.left + (k / (nk - 1)) * bandsW;
        d += `${d ? 'L' : 'M'}${x.toFixed(1)},${y(bands[k * nb + b]).toFixed(1)}`;
      }
      out.push(d);
    }
    return out;
  });

  /** 1, 2 or 5 times a power of ten, giving about four to nine ticks. */
  function tickStep(span: number): number {
    if (span > 2 && span <= 16) return span > 8 ? 2 : span > 4 ? 1 : 0.5;
    const ten = 10 ** Math.floor(Math.log10(span / 4));
    return [5, 2, 1].map((m) => m * ten).find((s) => span / s >= 4) ?? ten;
  }

  const ticks = $derived.by(() => {
    const span = hi - lo;
    const step = tickStep(span);
    const out: number[] = [];
    for (let k = Math.ceil(lo / step - 1e-9); k * step <= hi + span * 1e-9; k++) out.push(k * step);
    return out;
  });

  const tTicks = $derived.by(() => {
    const { lo, hi, step } = axis;
    return Array.from({ length: Math.floor((hi - lo) / step + 1e-6) + 1 }, (_, k) => lo + k * step);
  });

  const energy = $derived(energies[index]);
  const cursorY = $derived(y(energy));
  // While a new sweep fills in, the cursor keeps the earlier curve's value,
  // drawn faint, until its own energy is solved.
  const tNew = $derived(transmission[index]);
  const stale = $derived(Number.isNaN(tNew) && !!ghost && !Number.isNaN(ghost[index]));
  const tHere = $derived(stale ? ghost![index] : tNew);
  // The value sits at whichever end of the line the curve is not.
  const readLeft = $derived(tx(tHere) > tX0 + 0.7 * tW);

  function fromPointer(ev: PointerEvent) {
    const svg = ev.currentTarget as SVGSVGElement;
    const r = svg.getBoundingClientRect();
    onselect(nearestIndex(energies, hi - ((ev.clientY - r.top - pad.top) / plotH) * (hi - lo)));
  }

  function down(ev: PointerEvent) {
    (ev.currentTarget as SVGSVGElement).setPointerCapture(ev.pointerId);
    dragging = true;
    fromPointer(ev);
  }

  function move(ev: PointerEvent) {
    if (dragging) {
      fromPointer(ev);
      return;
    }
    if (ev.pointerType !== 'mouse') return;
    const r = (ev.currentTarget as SVGSVGElement).getBoundingClientRect();
    const x = ev.clientX - r.left;
    const yy = ev.clientY - r.top;
    if (x < tX0 || x > tX0 + tW || yy < pad.top || yy > pad.top + plotH) {
      hoverI = null;
      return;
    }
    hoverI = nearestIndex(energies, hi - ((yy - pad.top) / plotH) * (hi - lo));
  }
  const hoverT = $derived(hoverI === null ? NaN : transmission[hoverI]);
  const legend = $derived([
    ...pins.map((p, i) => ({ label: p.label, dash: DASHES[i % DASHES.length], cls: `pin pin-${i % DASHES.length}` })),
    ...(warm ? [{ label: warmLabel, dash: '', cls: 'warm' }] : []),
    ...(spread ? [{ label: 'Mean ± spread', dash: '', cls: 'mean' }] : []),
  ]);

  // The key sits in rows under the axis titles, outside the plot, which
  // gives up the height the rows need.
  let ctx: CanvasRenderingContext2D | null = null;
  function textWidth(s: string): number {
    if (typeof document === 'undefined') return s.length * 6;
    if (!ctx) {
      ctx = document.createElement('canvas').getContext('2d');
      const family = getComputedStyle(document.documentElement).getPropertyValue('--font-body').trim() || 'sans-serif';
      if (ctx) ctx.font = `11px ${family}`;
    }
    return ctx ? ctx.measureText(s).width : s.length * 6;
  }
  const keyLayout = $derived(layoutLegend(legend.map((l) => l.label), width - pad.left - pad.right, textWidth));
  const legendH = $derived(keyLayout.rows ? keyLayout.rows * 16 + 6 : 0);
  const plotH = $derived(Math.max(10, height - pad.top - pad.bottom - legendH));

  function key(ev: KeyboardEvent) {
    const n = energies.length - 1;
    const step = ev.shiftKey ? 10 : 1;
    const next =
      ev.key === 'ArrowUp' || ev.key === 'ArrowRight' ? index + step
      : ev.key === 'ArrowDown' || ev.key === 'ArrowLeft' ? index - step
      : ev.key === 'PageUp' ? index + 20
      : ev.key === 'PageDown' ? index - 20
      : ev.key === 'Home' ? 0
      : ev.key === 'End' ? n
      : null;
    if (next === null) return;
    ev.preventDefault();
    onselect(Math.min(n, Math.max(0, next)));
  }

  // Two decimals, or as many as it takes to tell the ticks of a narrow window apart.
  const digits = $derived(Math.max(2, 1 - Math.floor(Math.log10(hi - lo))));
  const fmtE = (e: number) => {
    const s = Math.abs(e).toFixed(digits);
    return e < 0 && Number(s) !== 0 ? `−${s}` : s;
  };
</script>

<div class="figure" bind:clientWidth={width} bind:clientHeight={height}>
  <svg
    bind:this={svg}
    onpointerleave={() => (hoverI = null)}
    {width}
    {height}
    class:dragging
    role="slider"
    tabindex="0"
    aria-label="Energy"
    aria-valuemin={lo}
    aria-valuemax={hi}
    aria-valuenow={energy}
    aria-valuetext={`${fmtE(energy)} ${energyUnit}, ${curveLabel.toLowerCase()} ${Number.isNaN(tHere) ? 'not solved yet' : figure(tHere, 2)}`}
    onpointerdown={down}
    onpointermove={move}
    onpointerup={() => (dragging = false)}
    onpointercancel={() => (dragging = false)}
    onkeydown={key}
  >
    <defs>
      <clipPath id="plot-clip">
        <rect x={pad.left} y={pad.top} width={inner + pad.gap} height={plotH} />
      </clipPath>
    </defs>

    {#if showBands}<text class="title" x={pad.left} y={pad.top - 12}>Lead bands</text>{/if}
    <text class="title" x={tX0} y={pad.top - 12}>{curveLabel}</text>

    {#each ticks as e (e)}
      <line class="grid" x1={pad.left} x2={pad.left + bandsW} y1={y(e)} y2={y(e)} />
      <line class="grid" x1={tX0} x2={tX0 + tW} y1={y(e)} y2={y(e)} />
      {#if Math.abs(y(e) - cursorY) > 20}
        <text class="tick" x={pad.left - 10} y={y(e)} text-anchor="end" dominant-baseline="middle">{fmtE(e)}</text>
      {/if}
    {/each}
    <text class="axis" x={pad.left - 10} y={pad.top - 12} text-anchor="end">E, {energyUnit}</text>

    {#each tTicks as t (t)}
      <line class="grid" x1={tx(t)} x2={tx(t)} y1={pad.top} y2={pad.top + plotH} />
      <text class="tick" x={tx(t)} y={pad.top + plotH + 16} text-anchor="middle">{axis.digits > 3 ? figure(t, 0) : figure(Math.abs(t) < axis.step / 2 ? 0 : t, t === 0 ? 0 : axis.digits)}</text>
    {/each}
    {#if showBands}
      <text class="tick" x={pad.left} y={pad.top + plotH + 16}>0</text>
      <text class="tick" x={pad.left + bandsW} y={pad.top + plotH + 16} text-anchor="end">π/a</text>
      <text class="axis" x={pad.left + bandsW / 2} y={pad.top + plotH + 34} text-anchor="middle">Wave vector k</text>
    {/if}
    <text class="axis" x={tX0 + tW / 2} y={pad.top + plotH + 34} text-anchor="middle">{axisLabel}</text>

    {#if showBands}<rect class="frame" x={pad.left} y={pad.top} width={bandsW} height={plotH} />{/if}
    <rect class="frame" x={tX0} y={pad.top} width={tW} height={plotH} />

    <g clip-path="url(#plot-clip)">
      {#each bandPaths as d, i (i)}
        <path class="band" {d} />
      {/each}
      {#if bias > 0}
        <rect class="bias" x={tX0} y={y(energy + bias / 2)} width={tW} height={Math.max(1, y(energy - bias / 2) - y(energy + bias / 2))} />
      {/if}
      {#if ghostPath}
        <path class="t-ghost" d={ghostPath} />
      {/if}
      {#if tPath.line}
        <path class="t-area" d={tPath.area} />
        {#if spreadPath}
          <path class="t-spread" d={spreadPath} />
        {/if}
        {#each pinPaths as d, i (i)}
          <path class={`t-pin pin-${i % DASHES.length}`} {d} stroke-dasharray={DASHES[i % DASHES.length]} />
        {/each}
        {#if warmPath}
          <path class="t-warm" d={warmPath} />
        {/if}
        <path class="t-line" d={tPath.line} />
      {:else}
        <rect class="skeleton" x={tX0 + 1} y={pad.top + 1} width={tW * 0.5} height={plotH - 2} />
      {/if}
    </g>

    {#if legend.length}
      <g class="legend" transform={`translate(${pad.left} ${pad.top + plotH + 52})`}>
        {#each legend as item, i (i)}
          {@const slot = keyLayout.slots[i]}
          <g transform={`translate(${slot.x} ${slot.row * 16})`}>
            {#if slot.text !== item.label}<title>{item.label}</title>{/if}
            <line class={`legend-${item.cls}`} x1="0" x2="20" y1="0" y2="0" stroke-dasharray={item.dash || undefined} />
            <text class="legend-text" x="26" y="0" dominant-baseline="central">{slot.text}</text>
          </g>
        {/each}
      </g>
    {/if}

    {#if hoverI !== null && !dragging && hoverI !== index}
      <g class="hover" transform={`translate(0 ${y(energies[hoverI]).toFixed(1)})`} aria-hidden="true">
        <line x1={tX0} x2={tX0 + tW} y1="0" y2="0" />
        <text class="hover-text" x={tX0 + 6} y="-6">
          {fmtE(energies[hoverI])} {energyUnit}{Number.isNaN(hoverT) ? '' : `, ${curveSymbol} = ${figure(hoverT, 2)}`}
        </text>
      </g>
    {/if}

    <g class="cursor" style:transform={`translateY(${cursorY.toFixed(1)}px)`}>
      <line x1={pad.left - 4} x2={tX0 + tW} y1="0" y2="0" />
      {#if !Number.isNaN(tHere)}
        <circle class:stale cx={tx(tHere)} cy="0" r="3.5" />
        <text class="t-read" class:stale x={readLeft ? tX0 + 6 : tX0 + tW - 4} y="-7" text-anchor={readLeft ? 'start' : 'end'}>{curveSymbol} = {figure(tHere, 2)}</text>
      {/if}
      <rect class="chip" x={0} y={-11} width={pad.left - 6} height="22" rx="5" />
      <text class="chip-text" x={(pad.left - 6) / 2} y="0" text-anchor="middle" dominant-baseline="central">{fmtE(energy)}</text>
    </g>
  </svg>
</div>

<style>
  .figure {
    position: relative;
    width: 100%;
    height: 100%;
    min-height: 200px;
  }
  svg {
    position: absolute;
    inset: 0;
    cursor: ns-resize;
    touch-action: none;
    user-select: none;
    border-radius: var(--radius-card);
  }
  svg:focus-visible {
    outline: 2px solid var(--color-focus);
    outline-offset: 4px;
  }
  .t-read {
    font-family: var(--font-outlier);
    font-size: 12px;
    fill: var(--color-ink);
    paint-order: stroke;
    stroke: var(--color-cotton);
    stroke-width: 4px;
    stroke-linejoin: round;
  }
  .title {
    font-family: var(--font-body);
    font-size: 15px;
    font-weight: 600;
    fill: var(--color-ink);
  }
  .axis {
    font-family: var(--font-body);
    font-size: 12px;
    fill: var(--color-muted);
  }
  .tick {
    font-family: var(--font-outlier);
    font-size: 11px;
    fill: var(--color-muted);
  }
  .grid {
    stroke: var(--color-rule);
    stroke-width: 1;
  }
  .frame {
    fill: none;
    stroke: var(--color-rule-2);
    stroke-width: 1;
  }
  .band {
    fill: none;
    stroke: var(--color-ink-2);
    stroke-width: 1.25;
    stroke-linejoin: round;
  }
  .t-area {
    fill: var(--color-paper-2);
  }
  .t-line {
    fill: none;
    stroke: var(--color-ink);
    stroke-width: 1.5;
    stroke-linejoin: round;
  }
  .skeleton {
    fill: var(--color-paper-2);
    animation: breathe 1.6s var(--ease-in-out) infinite alternate;
  }
  @keyframes breathe {
    from { opacity: 0.45; }
    to { opacity: 1; }
  }
  .cursor {
    transition: transform var(--dur-micro) var(--ease-out);
  }
  .dragging .cursor {
    transition: none;
  }
  .stale {
    opacity: 0.45;
  }
  .t-spread {
    fill: var(--color-paper-3);
    opacity: 0.8;
  }
  .t-pin,
  .legend-pin {
    fill: none;
    stroke: var(--color-ink-2);
    stroke-width: 1.8;
    stroke-linecap: round;
  }
  .pin-0 {
    stroke: var(--color-series-1);
  }
  .pin-1 {
    stroke: var(--color-series-2);
  }
  .pin-2 {
    stroke: var(--color-series-3);
  }
  .t-warm,
  .legend-warm {
    fill: none;
    stroke: var(--color-ink);
    stroke-opacity: 0.22;
    stroke-width: 5;
    stroke-linejoin: round;
    stroke-linecap: round;
  }
  .legend-mean {
    stroke: var(--color-ink);
    stroke-width: 1.5;
  }
  .legend-text,
  .hover-text {
    font-family: var(--font-body);
    font-size: 11px;
    fill: var(--color-ink-2);
    paint-order: stroke;
    stroke: var(--color-cotton);
    stroke-width: 4px;
    stroke-linejoin: round;
  }
  .hover line {
    stroke: var(--color-rule-2);
    stroke-width: 1;
  }
  .bias {
    fill: var(--color-accent);
    opacity: 0.12;
  }
  .t-ghost {
    fill: none;
    stroke: var(--color-rule-2);
    stroke-width: 1.25;
    stroke-dasharray: 3 3;
  }
  .cursor line {
    stroke: var(--color-accent-2);
    stroke-width: 1.5;
  }
  .cursor circle {
    fill: var(--color-cotton);
    stroke: var(--color-accent-2);
    stroke-width: 2;
  }
  .chip {
    fill: var(--color-cotton);
    stroke: var(--color-accent-2);
    stroke-width: 1.25;
  }
  .chip-text {
    font-family: var(--font-outlier);
    font-size: 11px;
    fill: var(--color-ink);
  }
  .dragging .chip {
    fill: var(--color-paper-2);
  }
</style>
