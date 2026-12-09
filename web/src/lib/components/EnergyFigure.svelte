<script lang="ts">
  interface Props {
    energies: Float64Array;
    /** Transmission per grid energy, NaN where not solved yet. */
    transmission: Float64Array;
    /** An earlier curve, drawn faint while this one fills in. */
    ghost: Float64Array | null;
    bands: Float64Array | null;
    nk: number;
    index: number;
    onselect: (index: number) => void;
  }

  let { energies, transmission, ghost, bands, nk, index, onselect }: Props = $props();

  let width = $state(360);
  let height = $state(480);
  let dragging = $state(false);

  const pad = { top: 32, bottom: 40, left: 52, right: 16, gap: 20 };

  const lo = $derived(energies[0]);
  const hi = $derived(energies[energies.length - 1]);
  const plotH = $derived(Math.max(10, height - pad.top - pad.bottom));
  const inner = $derived(Math.max(40, width - pad.left - pad.right - pad.gap));
  const bandsW = $derived(Math.round(inner * 0.42));
  const tX0 = $derived(pad.left + bandsW + pad.gap);
  const tW = $derived(inner - bandsW);

  const y = (e: number) => pad.top + ((hi - e) / (hi - lo)) * plotH;

  const solved = $derived.by(() => {
    let count = 0, max = 0;
    for (const t of transmission) {
      if (!Number.isNaN(t)) {
        count++;
        if (t > max) max = t;
      }
    }
    return { count, max };
  });
  const tMax = $derived(Math.max(1, Math.ceil(solved.max - 1e-6)));
  const tx = (t: number) => tX0 + (Math.max(0, t) / tMax) * tW;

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
    const area = `M${tX0},${y(energies[first]).toFixed(1)}${line.replace(/^M/, 'L')}L${tX0},${y(energies[last]).toFixed(1)}Z`;
    return { line, area };
  });

  const ghostPath = $derived.by(() => {
    if (!ghost || ghost.length !== energies.length) return '';
    let d = '';
    for (let i = 0; i < energies.length; i++) {
      if (Number.isNaN(ghost[i])) continue;
      d += `${d ? 'L' : 'M'}${tx(ghost[i]).toFixed(1)},${y(energies[i]).toFixed(1)}`;
    }
    return d;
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

  const ticks = $derived.by(() => {
    const span = hi - lo;
    const step = span > 8 ? 2 : span > 4 ? 1 : 0.5;
    const out: number[] = [];
    for (let e = Math.ceil(lo / step) * step; e <= hi + 1e-9; e += step) out.push(Math.round(e * 100) / 100);
    return out;
  });

  const tTicks = $derived.by(() => {
    const step = [1, 2, 5, 10, 20, 50].find((s) => tMax / s <= 6) ?? 100;
    const out: number[] = [];
    for (let t = 0; t <= tMax; t += step) out.push(t);
    return out;
  });

  const energy = $derived(energies[index]);
  const cursorY = $derived(y(energy));
  // While a new sweep fills in, the cursor keeps the earlier curve's value,
  // drawn faint, until its own energy is solved.
  const tNew = $derived(transmission[index]);
  const stale = $derived(Number.isNaN(tNew) && !!ghost && !Number.isNaN(ghost[index]));
  const tHere = $derived(stale ? ghost![index] : tNew);

  function fromPointer(ev: PointerEvent) {
    const svg = ev.currentTarget as SVGSVGElement;
    const r = svg.getBoundingClientRect();
    const e = hi - ((ev.clientY - r.top - pad.top) / plotH) * (hi - lo);
    const i = Math.round(((e - lo) / (hi - lo)) * (energies.length - 1));
    onselect(Math.min(energies.length - 1, Math.max(0, i)));
  }

  function down(ev: PointerEvent) {
    (ev.currentTarget as SVGSVGElement).setPointerCapture(ev.pointerId);
    dragging = true;
    fromPointer(ev);
  }

  function move(ev: PointerEvent) {
    if (dragging) fromPointer(ev);
  }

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

  const fmtE = (e: number) => `${e >= 0 ? '' : '−'}${Math.abs(e).toFixed(2)}`;
</script>

<div class="figure" bind:clientWidth={width} bind:clientHeight={height}>
  <svg
    {width}
    {height}
    class:dragging
    role="slider"
    tabindex="0"
    aria-label="Energy"
    aria-valuemin={lo}
    aria-valuemax={hi}
    aria-valuenow={energy}
    aria-valuetext={`${fmtE(energy)} eV, transmission ${Number.isNaN(tHere) ? 'not solved yet' : tHere.toFixed(2)}`}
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

    <text class="title" x={pad.left} y={pad.top - 12}>Lead bands</text>
    <text class="title" x={tX0} y={pad.top - 12}>Transmission</text>

    {#each ticks as e (e)}
      <line class="grid" x1={pad.left} x2={pad.left + bandsW} y1={y(e)} y2={y(e)} />
      <line class="grid" x1={tX0} x2={tX0 + tW} y1={y(e)} y2={y(e)} />
      {#if Math.abs(y(e) - cursorY) > 20}
        <text class="tick" x={pad.left - 10} y={y(e)} text-anchor="end" dominant-baseline="middle">{fmtE(e)}</text>
      {/if}
    {/each}
    <text class="axis" x={pad.left - 10} y={pad.top - 12} text-anchor="end">E, eV</text>

    {#each tTicks as t (t)}
      <line class="grid" x1={tx(t)} x2={tx(t)} y1={pad.top} y2={pad.top + plotH} />
      <text class="tick" x={tx(t)} y={pad.top + plotH + 16} text-anchor="middle">{t}</text>
    {/each}
    <text class="tick" x={pad.left} y={pad.top + plotH + 16}>0</text>
    <text class="tick" x={pad.left + bandsW} y={pad.top + plotH + 16} text-anchor="end">π/a</text>
    <text class="axis" x={pad.left + bandsW / 2} y={pad.top + plotH + 34} text-anchor="middle">Wave vector k</text>
    <text class="axis" x={tX0 + tW / 2} y={pad.top + plotH + 34} text-anchor="middle">T(E), channels</text>

    <rect class="frame" x={pad.left} y={pad.top} width={bandsW} height={plotH} />
    <rect class="frame" x={tX0} y={pad.top} width={tW} height={plotH} />

    <g clip-path="url(#plot-clip)">
      {#each bandPaths as d, i (i)}
        <path class="band" {d} />
      {/each}
      {#if ghostPath}
        <path class="t-ghost" d={ghostPath} />
      {/if}
      {#if tPath.line}
        <path class="t-area" d={tPath.area} />
        <path class="t-line" d={tPath.line} />
      {:else}
        <rect class="skeleton" x={tX0 + 1} y={pad.top + 1} width={tW * 0.5} height={plotH - 2} />
      {/if}
    </g>

    <g class="cursor" style:transform={`translateY(${cursorY.toFixed(1)}px)`}>
      <line x1={pad.left - 4} x2={tX0 + tW} y1="0" y2="0" />
      {#if !Number.isNaN(tHere)}
        <circle class:stale cx={tx(tHere)} cy="0" r="3.5" />
        <text class="t-read" class:stale x={tX0 + tW - 4} y="-7" text-anchor="end">T = {tHere.toFixed(2)}</text>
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
    min-height: 320px;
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
