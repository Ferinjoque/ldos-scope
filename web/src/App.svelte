<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import Viewport from './lib/components/Viewport.svelte';
  import EnergyFigure from './lib/components/EnergyFigure.svelte';
  import Segmented from './lib/components/Segmented.svelte';
  import ParamSlider from './lib/components/ParamSlider.svelte';
  import ColorBar from './lib/components/ColorBar.svelte';
  import { SolverPool, type Point } from './lib/solver/pool';
  import { buildGeometry, type Geometry } from './lib/solver/geometry';
  import {
    PRESETS, GATE, GATE_LENGTH, DISORDER, VACANCIES,
    defaults, energyGrid, coarseToFine, solverConfig, toQuery, fromQuery, clamp,
    type Kind, type Params,
  } from './lib/device';

  const initial = fromQuery(location.search);

  let params = $state<Params>(initial.params);
  let geometry = $state.raw<Geometry | null>(null);
  const grid0 = energyGrid(initial.params.kind);
  let energies = $state.raw(grid0);
  let transmission = $state.raw(new Float64Array(grid0.length).fill(NaN));
  let index = $state(nearest(grid0, initial.energy ?? 0.1));
  let version = $state(0);
  let solved = $state(0);
  let seconds = $state<number | null>(null);
  let failure = $state<string | null>(null);
  let hovered = $state<number | null>(null);
  let workers = $state(0);
  let viewport: Viewport | undefined = $state();
  /** The previous curve, drawn faint while a new sweep fills in. */
  let ghost = $state.raw<Float64Array | null>(null);

  let ldos: (Float32Array | null)[] = [];
  let pool: SolverPool | null = null;
  let pending: Point[] = [];
  let flush = 0;
  let run = 0;
  // A new sweep's device waits here until its first energy is solved, so the
  // screen swaps from old to new in one frame instead of flashing empty.
  let staged: { id: number; geometry: Geometry; grid: Float64Array; at: number } | null = null;

  const preset = $derived(PRESETS[params.kind]);
  const flat = $derived(params.kind !== 'wire');
  const total = $derived(energies.length);

  function nearest(grid: Float64Array, e: number): number {
    let best = 0;
    for (let i = 1; i < grid.length; i++) if (Math.abs(grid[i] - e) < Math.abs(grid[best] - e)) best = i;
    return best;
  }

  // The LDOS on screen is the selected energy's, or the closest one solved so far.
  const shownIndex = $derived.by(() => {
    version;
    if (ldos[index]) return index;
    for (let d = 1; d < total; d++) {
      if (ldos[index - d]) return index - d;
      if (ldos[index + d]) return index + d;
    }
    return -1;
  });
  const values = $derived.by(() => {
    version;
    return shownIndex >= 0 ? ldos[shownIndex] : null;
  });
  // Colour scale per energy: the 99th-percentile LDOS, but never below 2.2
  // times the median. A localised state (an edge, a vacancy) saturates to
  // ink while the bulk stays light; a uniform spread lands mid-scale, in
  // coral, so "the same everywhere" never reads as "maximum everywhere".
  const scaleMax = $derived.by(() => {
    if (!values || !geometry) return 0;
    const live: number[] = [];
    for (let i = 0; i < values.length; i++) if (!geometry.vacancies[i]) live.push(values[i]);
    if (!live.length) return 0;
    live.sort((a, b) => a - b);
    const p99 = live[Math.min(live.length - 1, Math.floor(live.length * 0.99))];
    const median = live[Math.floor(live.length / 2)];
    return Math.max(p99, 2.2 * median);
  });
  const brightest = $derived.by(() => {
    if (!values) return null;
    let b = 0;
    for (let i = 1; i < values.length; i++) if (values[i] > values[b]) b = i;
    return b;
  });
  const inGap = $derived.by(() => {
    if (!values || !geometry) return false;
    let m = 0;
    for (let i = 0; i < values.length; i++) if (!geometry.vacancies[i] && values[i] > m) m = values[i];
    return m < 1e-4;
  });
  const readAtom = $derived(hovered ?? brightest);

  function receive(id: number, p: Point) {
    if (id !== run) return;
    pending.push(p);
    if (!flush) flush = requestAnimationFrame(apply);
  }

  const countSolved = (t: Float64Array | null) => (t ? t.reduce((n, v) => n + (Number.isNaN(v) ? 0 : 1), 0) : 0);

  function swapIn(s: { geometry: Geometry; grid: Float64Array }) {
    const sameGrid = s.grid.length === energies.length && s.grid[0] === energies[0];
    // Keep whichever earlier curve is more complete as the ghost, so a fast
    // drag through several values never leaves a sparse ghost behind.
    ghost = sameGrid && countSolved(transmission) >= countSolved(ghost) ? transmission : sameGrid ? ghost : null;
    if (!sameGrid) {
      const e = energies[index];
      energies = s.grid;
      index = nearest(s.grid, e);
    }
    geometry = s.geometry;
    ldos = new Array(s.grid.length).fill(null);
    transmission = new Float64Array(s.grid.length).fill(NaN);
    solved = 0;
  }

  function apply() {
    flush = 0;
    if (!pending.length) return;
    if (staged) {
      // Swap once the energy under the cursor is in, so the readout and the
      // atoms never blink empty. A slow cursor energy gets 250 ms.
      const want = nearest(staged.grid, energies[index]);
      if (!pending.some((p) => p.index === want) && performance.now() - staged.at < 250) {
        flush = requestAnimationFrame(apply);
        return;
      }
      swapIn(staged);
      staged = null;
    }
    const t = transmission.slice();
    for (const p of pending) {
      t[p.index] = p.transmission;
      ldos[p.index] = p.ldos;
    }
    solved += pending.length;
    pending = [];
    transmission = t;
    version += 1;
  }

  async function solve(p: Params) {
    const id = ++run;
    const config = solverConfig(p);
    const grid = energyGrid(p.kind);
    failure = null;
    seconds = null;
    pending = [];
    let g: Geometry;
    try {
      g = await buildGeometry(config);
    } catch (err) {
      if (id === run) failure = String(err).replace(/^Error: /, '');
      return;
    }
    if (id !== run) return;
    staged = { id, geometry: g, grid, at: performance.now() };
    if (!geometry) swapIn(staged);
    pool ??= new SolverPool();
    workers = pool.size;
    // The energy on screen goes first, then the rest coarse to fine.
    const order = coarseToFine(grid.length);
    const at = order.indexOf(nearest(grid, energies[index]));
    if (at > 0) order.unshift(...order.splice(at, 1));
    pool.run(config, grid, order, {
      point: (pt) => receive(id, pt),
      done: (s) => {
        if (id !== run) return;
        seconds = s;
        ghost = null;
      },
      error: (m) => {
        if (id === run) failure = m;
      },
    });
  }

  function update(patch: Partial<Params>) {
    params = clamp({ ...params, ...patch });
  }

  // While a slider is dragged, re-solve at most every 90 ms with its latest
  // value. Each new sweep cancels the last, and the energy on screen is
  // solved first, so the atoms keep up with the thumb.
  let liveNext: Partial<Params> | null = null;
  let liveTimer = 0;
  let liveAt = 0;
  function preview(patch: Partial<Params>) {
    liveNext = { ...liveNext, ...patch };
    if (liveTimer) return;
    liveTimer = window.setTimeout(() => {
      liveTimer = 0;
      liveAt = performance.now();
      const p = liveNext;
      liveNext = null;
      if (p) update(p);
    }, Math.max(0, 90 - (performance.now() - liveAt)));
  }

  function setKind(kind: Kind) {
    if (kind !== params.kind) params = defaults(kind);
  }

  function select(i: number) {
    index = i;
    if (!ldos[i]) pool?.prioritise(i);
  }

  $effect(() => {
    // Re-solve whenever a parameter changes. Reading the fields subscribes to them.
    const p = { ...params };
    untrack(() => solve(p));
  });

  // The URL follows the device and energy, written at most every 300 ms.
  let urlTimer = 0;
  $effect(() => {
    const q = toQuery(params, energies[index]);
    clearTimeout(urlTimer);
    urlTimer = window.setTimeout(() => history.replaceState(null, '', `${location.pathname}?${q}`), 300);
  });

  function globalKey(ev: KeyboardEvent) {
    const t = ev.target as HTMLElement;
    if (t.closest('input, textarea, select, [role="slider"], [role="radio"], summary, button')) return;
    if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') {
      ev.preventDefault();
      const step = (ev.shiftKey ? 10 : 1) * (ev.key === 'ArrowUp' ? 1 : -1);
      select(Math.min(total - 1, Math.max(0, index + step)));
    } else if (ev.key === 'r' && !ev.metaKey && !ev.ctrlKey) {
      viewport?.resetView();
    }
  }

  onMount(() => () => pool?.dispose());

  const fmt = (v: number, d: number) => (v < 0 ? '−' : '') + Math.abs(v).toFixed(d);
  const kinds = (Object.keys(PRESETS) as Kind[]).map((k) => ({ value: k, label: PRESETS[k].label }));
</script>

<svelte:window onkeydown={globalKey} />

{#snippet status(cls: string)}
  <p class={cls}>
      {#if failure}
        <span class="error">Solver stopped</span>
      {:else if seconds !== null}
        <span><b>{total}</b> energies in <b>{seconds.toFixed(1)} s</b>{' '}<span class="workers">on {workers} workers</span></span>
      {:else if geometry}
        <span>Solving <b>{solved}</b> of {total}</span>
      {:else}
        <span>Loading the solver</span>
      {/if}
    </p>
{/snippet}

<a class="skip" href="#figure">Skip to the energy plot</a>

<header class="bar">
  <div class="brand">
    <h1 class="word">ldos-scope</h1>
    <span class="tagline">Conductance and local density of states, solved in your browser</span>
  </div>
  <Segmented label="Device" options={kinds} value={params.kind} onchange={setKind} />
  <div class="end">
    <p class="visually-hidden" aria-live="polite">
      {#if failure}The solver stopped.{:else if seconds !== null}Solved {total} energies.{/if}
    </p>
    {@render status("status wide")}
    <details class="about">
      <summary>How it works</summary>
      <div class="about-panel">
        <p>
          Each energy is a recursive Green’s function sweep along the device, with Sancho-Rubio
          self-energies for the two leads.
        </p>
        <p>The solver is Rust compiled to WebAssembly. It runs in {workers || 'several'} workers in this tab.</p>
      </div>
    </details>
  </div>
  {@render status('status narrow')}
  <span
    class="progress"
    style:transform={`scaleX(${seconds !== null || failure ? 0 : solved / total})`}
    aria-hidden="true"
  ></span>
</header>

<main class="work">
  <section class="stage enter" aria-label="Device">
    <Viewport bind:this={viewport} {geometry} {values} {scaleMax} {flat} onhover={(a) => (hovered = a)} />

    <div class="overlay top">
      <ColorBar max={scaleMax || 1} />
      <button class="icon" type="button" onclick={() => viewport?.resetView()} aria-label="Reset view" title="Reset view (R)">
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="M2.5 6V2.5H6M13.5 10v3.5H10M2.5 2.5l4 4M13.5 13.5l-4-4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </button>
    </div>

    {#if failure}
      <div class="notice" role="alert">
        <p><b>The solver stopped.</b> {failure}</p>
        <button class="btn" type="button" onclick={() => (params = defaults(params.kind))}>Reset this device</button>
      </div>
    {:else if inGap}
      <p class="notice quiet">No states at {fmt(energies[shownIndex], 2)} eV. This energy sits in a gap.</p>
    {/if}

    {#if geometry && values && readAtom !== null}
      <dl class="overlay readout" aria-label={hovered === null ? 'Brightest atom' : 'Atom under the pointer'} aria-live="off">
        <div><dt>{hovered === null ? 'Brightest atom' : 'Atom'}</dt><dd>{readAtom}</dd></div>
        <div>
          <dt>Position</dt>
          <dd>{geometry.positions[3 * readAtom].toFixed(1)}, {geometry.positions[3 * readAtom + 1].toFixed(1)}{flat ? '' : `, ${geometry.positions[3 * readAtom + 2].toFixed(1)}`} Å</dd>
        </div>
        <div><dt>LDOS</dt><dd>{values[readAtom].toFixed(3)} /eV</dd></div>
        <div><dt>Onsite</dt><dd>{fmt(geometry.onsite[readAtom], 2)} eV</dd></div>
        {#if shownIndex !== index}
          <div><dt>Shown at</dt><dd>{fmt(energies[shownIndex], 2)} eV</dd></div>
        {/if}
      </dl>
    {/if}

    {#if geometry}
      <p class="overlay size">{geometry.atoms.toLocaleString('en')} atoms, {geometry.cells} cells</p>
    {/if}
  </section>

  <section class="plots enter" id="figure" aria-label="Bands and transmission">
    <EnergyFigure
      {energies}
      {transmission}
      {ghost}
      bands={geometry?.bands ?? null}
      nk={geometry?.nk ?? 0}
      {index}
      onselect={select}
    />
    <p class="keys"><kbd>↑</kbd><kbd>↓</kbd> step energy <kbd>Shift</kbd> ten steps</p>
  </section>

  <section class="controls enter" aria-label="Device parameters">
    <ParamSlider id="width" label={preset.widthLabel} range={preset.width} value={params.width} onlive={(v) => preview({ width: v })} oncommit={(v) => update({ width: v })} />
    {#if preset.height}
      <ParamSlider id="height" label="Height, atoms" range={preset.height} value={params.height} onlive={(v) => preview({ height: v })} oncommit={(v) => update({ height: v })} />
    {/if}
    <ParamSlider id="length" label="Length, cells" range={preset.length} value={params.length} onlive={(v) => preview({ length: v })} oncommit={(v) => update({ length: v })} />
    <ParamSlider id="gate" label="Gate" unit="eV" digits={2} range={GATE} value={params.gate} hint="Barrier height in the middle of the device. 0 for none." onlive={(v) => preview({ gate: v })} oncommit={(v) => update({ gate: v })} />
    <ParamSlider id="gate-length" label="Gate length" unit="of device" digits={2} range={GATE_LENGTH} value={params.gateLength} onlive={(v) => preview({ gateLength: v })} oncommit={(v) => update({ gateLength: v })} />
    <ParamSlider id="disorder" label="Disorder W" unit="eV" digits={2} range={DISORDER} value={params.disorder} hint="Onsite energies drawn from −W/2 to W/2." onlive={(v) => preview({ disorder: v })} oncommit={(v) => update({ disorder: v })} />
    <ParamSlider id="vacancies" label="Vacancies" unit="%" digits={1} range={VACANCIES} value={params.vacancies} onlive={(v) => preview({ vacancies: v })} oncommit={(v) => update({ vacancies: v })} />
    <div class="seed">
      <span class="seed-label">Disorder sample <span class="seed-value">{params.seed}</span></span>
      <button
        class="btn"
        type="button"
        disabled={params.disorder === 0 && params.vacancies === 0}
        title={params.disorder === 0 && params.vacancies === 0 ? 'Add disorder or vacancies first' : undefined}
        onclick={() => update({ seed: (params.seed * 7919 + 13) % 100000 })}
      >New sample</button>
    </div>
  </section>
</main>

<style>
  .skip {
    position: absolute;
    left: var(--space-md);
    top: -48px;
    z-index: var(--z-toast);
    padding: 8px 12px;
    border-radius: var(--radius-input);
    background: var(--color-cotton);
    box-shadow: var(--edge-stock), var(--cast-stock);
  }
  .skip:focus-visible {
    top: var(--space-xs);
  }

  .bar {
    position: relative;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
    align-items: center;
    gap: var(--space-md);
    min-height: 60px;
    padding: var(--space-sm) var(--space-lg);
    border-bottom: 1px solid var(--color-rule);
    background: var(--color-paper);
  }
  .brand {
    display: flex;
    align-items: baseline;
    gap: var(--space-sm);
    min-width: 0;
  }
  .word {
    max-width: none;
    white-space: nowrap;
    font-size: 17px;
    line-height: 1.2;
    font-weight: 600;
    letter-spacing: -0.02em;
  }
  .tagline {
    font-size: 13px;
    color: var(--color-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .end {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--space-md);
    min-width: 0;
  }
  .status {
    font-family: var(--font-outlier);
    font-size: 12px;
    color: var(--color-muted);
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .status b {
    font-weight: 400;
    color: var(--color-ink);
  }
  .status.narrow {
    display: none;
  }
  .status .error {
    color: var(--color-error);
  }
  .progress {
    position: absolute;
    left: 0;
    right: 0;
    bottom: -1px;
    height: 2px;
    background: var(--color-accent-2);
    transform-origin: left;
    transition: transform var(--dur-short) var(--ease-out);
  }

  .about {
    position: relative;
  }
  .about summary {
    list-style: none;
    display: inline-flex;
    align-items: center;
    min-height: 32px;
    padding: 0 12px;
    border-radius: var(--radius-input);
    background: var(--color-cotton);
    box-shadow: var(--edge-stock), var(--cast-stock);
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
    transition: transform var(--dur-micro) var(--ease-out);
  }
  .about summary::-webkit-details-marker {
    display: none;
  }
  .about summary:hover {
    transform: translateY(-1px);
  }
  .about summary:active {
    transform: translateY(1px);
  }
  .about summary:focus-visible {
    outline: 2px solid var(--color-focus);
    outline-offset: 2px;
    transition: none;
  }
  .about[open] summary {
    box-shadow: var(--press-groove);
    background: var(--color-paper-2);
  }
  /* The three panels rise in once on load, a beat apart. */
  .enter {
    animation: rise var(--dur-long) var(--ease-out) both;
  }
  .plots.enter {
    animation-delay: 60ms;
  }
  .controls.enter {
    animation-delay: 120ms;
  }
  @keyframes rise {
    from {
      opacity: 0;
      translate: 0 8px;
    }
  }
  .about[open] .about-panel,
  .notice {
    animation: drop var(--dur-short) var(--ease-out) both;
  }
  @keyframes drop {
    from {
      opacity: 0;
      translate: 0 -4px;
    }
  }
  .about:not([open]) .about-panel {
    display: none;
  }
  .about-panel {
    position: absolute;
    right: 0;
    top: calc(100% + 10px);
    z-index: var(--z-dropdown);
    display: grid;
    gap: var(--space-sm);
    width: 360px;
    padding: var(--space-md) var(--space-md) var(--space-sm);
    border-radius: var(--radius-card);
    background: var(--color-cotton);
    box-shadow: var(--edge-stock), var(--cast-stock-lift);
    font-size: 14px;
    line-height: 1.5;
  }

  .work {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(340px, 420px);
    grid-template-rows: minmax(0, 1fr) auto;
    gap: var(--space-md);
    height: calc(100dvh - 61px);
    min-height: 600px;
    padding: var(--space-md) var(--space-lg) var(--space-lg);
  }
  .stage {
    position: relative;
    min-height: 0;
    overflow: hidden;
    border-radius: 10px;
    background-color: var(--color-desk);
    background-image: radial-gradient(90% 120% at 0% 30%, var(--color-cotton), transparent 62%);
    box-shadow: inset 0 0 0 1px var(--color-rule);
  }
  .plots {
    grid-row: 1 / span 2;
    grid-column: 2;
    display: grid;
    grid-template-rows: minmax(0, 1fr) auto;
    gap: var(--space-xs);
    min-height: 0;
    padding: var(--space-md) var(--space-sm) var(--space-sm) var(--space-xs);
    border-radius: 10px;
    background: var(--color-cotton);
    box-shadow: var(--edge-stock), var(--cast-stock);
  }
  .keys {
    display: flex;
    align-items: center;
    gap: var(--space-2xs);
    padding-left: 52px;
    font-size: 13px;
    color: var(--color-ink-2);
  }
  kbd {
    display: inline-grid;
    place-items: center;
    min-width: 20px;
    height: 20px;
    padding: 0 var(--space-2xs);
    border-radius: 4px;
    background: var(--color-paper);
    box-shadow: inset 0 -1.5px 0 var(--color-rule-2), 0 0 0 1px var(--color-rule);
    font-family: var(--font-outlier);
    font-size: 11px;
    color: var(--color-ink);
  }
  kbd + kbd {
    margin-left: -2px;
  }

  .overlay {
    position: absolute;
    z-index: var(--z-raised);
  }
  .overlay.top {
    top: var(--space-md);
    left: var(--space-md);
    right: var(--space-md);
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: var(--space-md);
    pointer-events: none;
  }
  .overlay.top > * {
    pointer-events: auto;
  }
  .icon {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    border: 0;
    border-radius: var(--radius-input);
    background: var(--color-cotton);
    color: var(--color-ink-2);
    box-shadow: var(--edge-stock), var(--cast-stock);
    cursor: pointer;
    transition: transform var(--dur-micro) var(--ease-out);
  }
  .icon:hover {
    transform: translateY(-1px);
  }
  .icon:active {
    transform: translateY(1px);
  }
  .icon:focus-visible {
    outline: 2px solid var(--color-focus);
    outline-offset: 2px;
    transition: none;
  }
  .readout {
    left: var(--space-md);
    bottom: var(--space-md);
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 4px 0;
    max-width: calc(100% - 200px);
    margin: 0;
    padding: var(--space-xs) var(--space-2xs);
    border-radius: var(--radius-card);
    background: var(--color-cotton);
    box-shadow: var(--edge-stock), var(--cast-stock);
    font-size: 12px;
    pointer-events: none;
  }
  .readout div {
    display: flex;
    align-items: baseline;
    gap: var(--space-xs);
    padding: 0 var(--space-sm);
    white-space: nowrap;
  }
  .readout div + div {
    border-left: 1px solid var(--color-rule);
  }
  .readout dt {
    color: var(--color-muted);
  }
  .readout dd {
    margin: 0;
    font-family: var(--font-outlier);
    font-variant-numeric: tabular-nums;
  }
  .size {
    right: var(--space-md);
    bottom: var(--space-md);
    font-family: var(--font-outlier);
    font-size: 12px;
    color: var(--color-ink-2);
  }
  .notice {
    position: absolute;
    z-index: var(--z-raised);
    left: 50%;
    top: 50%;
    transform: translate(-50%, -50%);
    display: grid;
    gap: var(--space-sm);
    justify-items: start;
    max-width: min(440px, calc(100% - 32px));
    padding: var(--space-md);
    border-radius: var(--radius-card);
    background: var(--color-cotton);
    box-shadow: var(--edge-stock), var(--cast-stock-lift);
    font-size: 14px;
  }
  .notice.quiet {
    top: auto;
    bottom: var(--space-md);
    transform: translateX(-50%);
    padding: 8px 12px;
    font-size: 13px;
    color: var(--color-ink-2);
  }

  .controls {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
    gap: var(--space-md) var(--space-lg);
    padding: var(--space-md) var(--space-lg);
    border-radius: 10px;
    background: var(--color-cotton);
    box-shadow: var(--edge-stock), var(--cast-stock);
  }
  .seed {
    grid-column: 1 / -1;
    padding-top: var(--space-sm);
    border-top: 1px solid var(--color-rule);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-sm);
    align-self: end;
  }
  .seed-label {
    font-size: 13px;
    color: var(--color-muted);
  }
  .seed-value {
    margin-left: 4px;
    font-family: var(--font-outlier);
    color: var(--color-ink);
  }
  .btn {
    min-height: 32px;
    padding: 0 12px;
    border: 0;
    border-radius: var(--radius-input);
    background: var(--color-cotton);
    color: var(--color-print);
    box-shadow: var(--edge-stock), var(--cast-stock);
    font-size: 13px;
    font-weight: 500;
    white-space: nowrap;
    cursor: pointer;
    transition: transform var(--dur-micro) var(--ease-out), box-shadow var(--dur-micro) var(--ease-out);
  }
  .btn:hover {
    transform: translateY(-1px);
    box-shadow: var(--edge-stock), var(--cast-stock-lift);
  }
  .btn:active {
    transform: translateY(1px);
    box-shadow: var(--press-groove);
  }
  .btn:disabled {
    color: var(--color-muted);
    box-shadow: 0 0 0 1px var(--color-rule);
    background: var(--color-paper);
    transform: none;
    cursor: not-allowed;
  }
  .btn:focus-visible {
    outline: 2px solid var(--color-focus);
    outline-offset: 2px;
    transition: none;
  }

  @media (max-width: 26rem) {
    .about-panel {
      position: fixed;
      top: 64px;
      left: var(--space-md);
      right: var(--space-md);
      width: auto;
    }
  }
  @media (max-width: 40rem) {
    .readout {
      display: grid;
      grid-template-columns: auto auto;
      max-width: none;
      right: var(--space-md);
    }
    .readout div + div {
      border-left: 0;
    }
    .size {
      display: none;
    }
  }
  @media (max-width: 60rem) {
    .bar {
      grid-template-columns: minmax(0, 1fr) auto;
      padding: var(--space-sm) var(--space-md);
    }
    .bar :global(.groove) {
      grid-column: 1 / -1;
      grid-row: 2;
      width: 100%;
    }
    .tagline {
      display: none;
    }
    .status.wide {
      display: none;
    }
    .status.narrow {
      display: block;
      grid-column: 1 / -1;
      grid-row: 3;
    }
    .work {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: 56dvh 460px auto;
      height: auto;
      min-height: 0;
      padding: var(--space-sm) var(--space-md) var(--space-lg);
    }
    .plots {
      grid-row: 2;
      grid-column: 1;
    }
    .keys {
      display: none;
    }
  }
</style>
