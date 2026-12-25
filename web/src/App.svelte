<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import type ViewportType from './lib/components/Viewport.svelte';
  import EnergyFigure, { DASHES } from './lib/components/EnergyFigure.svelte';
  import Segmented from './lib/components/Segmented.svelte';
  import ColorBar from './lib/components/ColorBar.svelte';
  import Controls from './lib/components/Controls.svelte';
  import Tour, { type Step } from './lib/components/Tour.svelte';
  import Menu from './lib/components/Menu.svelte';
  import Intro from './lib/components/Intro.svelte';
  import { SolverPool, type Detail, type Point } from './lib/solver/pool';
  import { buildGeometry, type Geometry } from './lib/solver/geometry';
  import {
    MEASURE_DEFAULTS, PRESETS, defaults, energyGrid, coarseToFine, solverConfig, toQuery, fromQuery, clamp, clampMeasure, sameShape,
    type Kind, type Measure, type Params,
  } from './lib/device';
  import { colourScale, sharedScale } from './lib/colormap';
  import { conductance, current as currentAt, smeared, fano, leadOpen, localisation, Ensemble, resample } from './lib/physics';
  import { figure } from './lib/figure';
  import { EXAMPLES, exampleState, type Example, type View } from './lib/examples';
  import { atomsCsv, curvesCsv, download, fileStem, standaloneSvg, svgToPng } from './lib/export';
  import { importXyz } from './lib/xyz';
  import { nearestIndex, parseResult, type Result } from './lib/result';
  import majoranaUrl from './results/majorana.json?url';
  import ringUrl from './results/ring.json?url';

  const KWANT = [
    { id: 'majorana', label: 'Majorana nanowire', url: majoranaUrl },
    { id: 'ring', label: 'Aharonov-Bohm ring', url: ringUrl },
  ];

  /** A notebook page with Kwant compiled for the browser. Only the public site hosts it. */
  const TRY = 'https://ferinjoque.github.io/ldos-scope/try/';

  // three.js is the heaviest part of the page, so the atom view loads after
  // the plots and controls are already on screen.
  const viewportModule = import('./lib/components/Viewport.svelte');

  const initial = fromQuery(location.search);
  const embed = initial.query.get('embed') === '1';

  let params = $state<Params>(initial.params);
  let measure = $state<Measure>(initial.measure);
  let view = $state<View>((['current', 'channel'] as const).find((v) => v === initial.query.get('v')) ?? 'ldos');
  let channel = $state(Math.max(0, Math.min(7, Number(initial.query.get('ch')) || 0)));
  let tab = $state<'shape' | 'field' | 'disorder' | 'measure'>('shape');
  let editing = $state(false);
  let example = $state<Example | null>(null);
  const exampleAt = $derived(EXAMPLES.findIndex((x) => x.id === example?.id));
  const nextExample = $derived(EXAMPLES[exampleAt + 1]);
  /** One column: the settings are far below the device. */
  const narrow = new MediaQuery('max-width: 60rem');
  let geometry = $state.raw<Geometry | null>(null);
  const grid0 = energyGrid(initial.params.kind);
  let energies = $state.raw(grid0);
  let transmission = $state.raw(new Float64Array(grid0.length).fill(NaN));
  let dos = $state.raw(new Float64Array(grid0.length).fill(NaN));
  let index = $state(nearest(grid0, initial.energy ?? 0.1));
  let version = $state(0);
  let solved = $state(0);
  let seconds = $state<number | null>(null);
  let failure = $state<string | null>(null);
  let hovered = $state<number | null>(null);
  let deviceRun = $state(0);
  let viewport: ViewportType | undefined = $state();
  let plotSvg: SVGSVGElement | undefined = $state();
  /** The previous curve, drawn faint while a new sweep fills in. */
  let ghost = $state.raw<Float64Array | null>(null);
  let pins = $state.raw<{ values: Float64Array; energies: Float64Array; label: string }[]>([]);
  let detail = $state.raw<Detail | null>(null);
  let ensemble: Ensemble | null = null;
  let ensembleVersion = $state(0);
  /** A result solved elsewhere, shown in place of the simulator's own device. */
  let result = $state.raw<Result | null>(null);
  /** What ?data= holds for the open result. Empty for a file from this computer. */
  let resultRef = $state('');
  let resultError = $state('');
  let scaling = $state<'shared' | 'each'>(initial.query.get('scale') === 'each' ? 'each' : 'shared');
  let dropping = $state(false);
  let resultInput: HTMLInputElement | undefined = $state();
  /** The view was dragged or zoomed, so there is something to reset. */
  let moved = $state(false);
  let importNote = $state('');
  let copied = $state(false);
  let topHeight = $state(0);

  let ldos: (Float32Array | null)[] = [];
  let channelsAt: (Float64Array | null)[] = [];
  let pool: SolverPool | null = null;
  let pending: Point[] = [];
  let flush = 0;
  let sampleFrame = 0;
  let run = 0;
  // A new sweep's device waits here until the energy under the cursor is
  // solved, so the screen swaps from old to new in one frame.
  let staged: { id: number; geometry: Geometry; grid: Float64Array; at: number } | null = null;

  const preset = $derived(PRESETS[params.kind]);
  /** A solved file can have its leads anywhere, so only the simulator's is called left. */
  const source = $derived(result ? 'incoming' : 'left');
  const flat = $derived(result ? result.flat : params.kind !== 'wire');
  const unit = $derived(result?.energyUnit ?? 'eV');
  const lengthUnit = $derived(result?.lengthUnit ?? 'Å');
  const lengthScale = $derived(result?.lengthScale ?? 1);
  const thing = $derived(result ? 'site' : 'atom');
  const total = $derived(energies.length);
  const randomised = $derived(!result && (params.disorder > 0 || params.vacancies > 0 || params.roughness > 0));
  const averaging = $derived(measure.samples > 1 && randomised);

  function nearest(grid: Float64Array, e: number): number {
    return nearestIndex(grid, e);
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
  const ldosValues = $derived.by(() => {
    version;
    return shownIndex >= 0 ? ldos[shownIndex] : null;
  });
  const channelValues = $derived(view === 'channel' && detail && detail.density.length ? detail.density : null);
  /** What colours the atoms: LDOS, or one channel's density. */
  const values = $derived(view === 'channel' ? channelValues : ldosValues);

  // Colour scale per energy: the 99th-percentile value, but never below 2.2
  // times the median. A localised state (an edge, a vacancy) saturates to
  // ink while the bulk stays light; a uniform spread lands mid-scale.
  // An opened result can hold one scale for all its energies, so a state that
  // fades with energy looks fainter. The energy the file opens at sets it, or
  // the densest energy off a band edge when the file names none.
  const sharedMax = $derived.by(() => {
    if (!result) return 0;
    const { ldos, start, geometry: g } = result;
    const at = start === null ? 0 : colourScale(ldos[nearest(result.energies, start)], g.vacancies);
    return at || sharedScale(ldos.map((l) => colourScale(l, g.vacancies)));
  });
  const scaleMax = $derived(!values || !geometry ? 0 : result && scaling === 'shared' ? sharedMax : colourScale(values, geometry.vacancies));
  const brightest = $derived.by(() => {
    if (!values) return null;
    let b = 0;
    for (let i = 1; i < values.length; i++) if (values[i] > values[b]) b = i;
    return b;
  });
  const inGap = $derived.by(() => {
    if (view !== 'ldos' || !ldosValues || !geometry) return false;
    let m = 0;
    for (let i = 0; i < ldosValues.length; i++) if (!geometry.vacancies[i] && ldosValues[i] > m) m = ldosValues[i];
    return m < (result ? 1e-9 : 1e-4);
  });
  const readPeak = $derived(values && brightest !== null ? values[brightest] : 0);

  // With averaging on, the curve on screen is the mean over samples.
  const meanCurve = $derived.by(() => {
    ensembleVersion;
    if (!averaging || !ensemble) return null;
    const out = new Float64Array(total).fill(NaN);
    for (let i = 0; i < total; i++) out[i] = ensemble.mean(i);
    return out;
  });
  const spreadCurve = $derived.by(() => {
    ensembleVersion;
    if (!averaging || !ensemble) return null;
    const out = new Float64Array(total).fill(NaN);
    for (let i = 0; i < total; i++) out[i] = ensemble.spread(i);
    return out;
  });
  const samplesDone = $derived.by(() => {
    ensembleVersion;
    return averaging && ensemble ? ensemble.complete() : 0;
  });
  const curve = $derived(meanCurve ?? transmission);
  const warm = $derived(measure.temperature > 0 && seconds !== null ? smeared(energies, curve, measure.temperature) : null);

  // Readouts at the cursor.
  const eHere = $derived(energies[index]);
  const gHere = $derived(conductance(energies, curve, eHere, measure.temperature));
  const iHere = $derived(measure.bias > 0 ? currentAt(energies, curve, eHere, measure.bias, measure.temperature) : NaN);
  const chHere = $derived.by(() => {
    version;
    return channelsAt[index] ?? null;
  });
  const openChannels = $derived(chHere ? Array.from(chHere).filter((t) => t > 0.005) : []);
  const fanoHere = $derived(chHere && curve[index] > 0 ? fano(chHere) : NaN);
  const deviceLength = $derived.by(() => {
    if (!geometry) return 0;
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < geometry.atoms; i++) {
      lo = Math.min(lo, geometry.positions[3 * i]);
      hi = Math.max(hi, geometry.positions[3 * i]);
    }
    return ((hi - lo) * geometry.cells) / Math.max(1, geometry.cells - 1);
  });
  const xiHere = $derived.by(() => {
    ensembleVersion;
    return averaging && ensemble ? localisation(ensemble.meanLog(index), deviceLength) : NaN;
  });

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
    ghost = sameGrid && countSolved(curve) >= countSolved(ghost) ? curve : sameGrid ? ghost : null;
    if (!sameGrid) {
      const e = energies[index];
      energies = s.grid;
      index = nearest(s.grid, e);
      pins = onGrid(pins, s.grid);
    }
    geometry = s.geometry;
    ldos = new Array(s.grid.length).fill(null);
    channelsAt = new Array(s.grid.length).fill(null);
    transmission = new Float64Array(s.grid.length).fill(NaN);
    dos = new Float64Array(s.grid.length).fill(NaN);
    ensemble = new Ensemble(s.grid.length);
    ensembleVersion += 1;
    solved = 0;
  }

  /** The lead broadening leaves a trace of T where the lead has no states to send. */
  function transmitted(i: number, t: number): number {
    return t < 1e-6 && geometry && !leadOpen(geometry.bands, geometry.nk, energies[i]) ? 0 : t;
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
    const d = dos.slice();
    for (const p of pending) {
      const sent = transmitted(p.index, p.transmission);
      t[p.index] = sent;
      d[p.index] = p.dos;
      ldos[p.index] = p.ldos;
      channelsAt[p.index] = p.channels;
      ensemble?.add(p.index, sent);
    }
    solved += pending.length;
    pending = [];
    transmission = t;
    dos = d;
    version += 1;
    ensembleVersion += 1;
  }

  /** Seeds for the extra disorder samples: the device's own seed is sample 0. */
  const seedsFor = (seed: number, n: number) => Array.from({ length: n - 1 }, (_, k) => (seed + 7919 * (k + 1)) % 100000);

  function queueSamples() {
    if (!pool || !averaging || seconds === null) return;
    ensemble = new Ensemble(total);
    for (let i = 0; i < total; i++) if (!Number.isNaN(transmission[i])) ensemble.add(i, transmission[i]);
    ensembleVersion += 1;
    pool.samples(seedsFor(params.seed, measure.samples), coarseToFine(total), 1);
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
        // Extra disorder samples start once the device's own sweep is whole.
        if (averaging) queueSamples();
      },
      sample: (_k, i, t) => {
        if (id !== run || !ensemble) return;
        ensemble.add(i, transmitted(i, t));
        sampleFrame ||= requestAnimationFrame(() => {
          sampleFrame = 0;
          ensembleVersion += 1;
        });
      },
      detail: (d) => {
        if (id === run) detail = d;
      },
      error: (m) => {
        if (id === run) failure = m;
      },
    });
    deviceRun += 1;
  }

  function update(patch: Partial<Params>) {
    const next = clamp({ ...params, ...patch });
    // Atom indices follow the shape, so hand-removed atoms go when it changes.
    if (!sameShape(next, params)) {
      importNote = '';
      if (!('removed' in patch)) next.removed = [];
    }
    params = next;
  }

  function setMeasure(patch: Partial<Measure>) {
    const before = measure.samples;
    measure = clampMeasure({ ...measure, ...patch });
    if (measure.samples === before) return;
    if (averaging) untrack(queueSamples);
    else pool?.samples([], []);
  }

  // Undo. A state joins the past once the settings have rested for a moment,
  // so one drag of a slider is one step.
  interface Settings {
    params: Params;
    measure: Measure;
  }
  const settings = (): Settings => ({ params: { ...params, removed: [...params.removed] }, measure: { ...measure } });
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  let past = $state.raw<Settings[]>([]);
  let future = $state.raw<Settings[]>([]);
  let settled = settings();
  let settleTimer = 0;
  function settle() {
    clearTimeout(settleTimer);
    const now = settings();
    if (same(now, settled)) return;
    past = [...past.slice(-49), settled];
    future = [];
    settled = now;
  }
  $effect(() => {
    settings();
    clearTimeout(settleTimer);
    settleTimer = window.setTimeout(settle, 400);
  });

  function restore(s: Settings) {
    clearTimeout(liveTimer);
    liveTimer = 0;
    liveNext = null;
    settled = s;
    example = null;
    importNote = '';
    if (same(s.params, params)) setMeasure(s.measure);
    else {
      measure = { ...s.measure };
      params = { ...s.params, removed: [...s.params.removed] };
    }
  }
  function undo() {
    settle();
    const to = past.at(-1);
    if (!to) return;
    future = [settled, ...future];
    past = past.slice(0, -1);
    restore(to);
  }
  function redo() {
    settle();
    const to = future[0];
    if (!to) return;
    past = [...past, settled];
    future = future.slice(1);
    restore(to);
  }
  const atDefaults = $derived(same(params, defaults(params.kind)) && same(measure, MEASURE_DEFAULTS));
  function resetDevice() {
    settle();
    editing = false;
    const to = { params: defaults(params.kind), measure: { ...MEASURE_DEFAULTS } };
    past = [...past.slice(-49), settled];
    future = [];
    restore(to);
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
    if (result) closeResult();
    if (kind === params.kind) {
      // The device already named here, picked while a linked result is loading.
      if (!geometry) solve({ ...params, removed: [...params.removed] });
      stopOpening();
      return;
    }
    example = null;
    editing = false;
    importNote = '';
    params = defaults(kind);
  }

  function select(i: number) {
    index = i;
    if (!ldos[i]) pool?.prioritise(i);
  }

  function toggleAtom(atom: number) {
    const set = new Set(params.removed);
    if (set.has(atom)) set.delete(atom);
    else set.add(atom);
    update({ removed: [...set] });
  }

  function openExample(id: string) {
    const x = EXAMPLES.find((e) => e.id === id);
    if (!x) return;
    const s = exampleState(x);
    if (result) closeResult();
    example = x;
    editing = false;
    view = s.view;
    channel = 0;
    measure = s.measure;
    const grid = energyGrid(s.params.kind);
    if (grid.length !== energies.length || grid[0] !== energies[0]) {
      pins = onGrid(pins, grid);
      energies = grid;
      transmission = new Float64Array(grid.length).fill(NaN);
    }
    index = nearest(grid, x.energy);
    params = clamp(s.params);
  }

  // Pins survive a change of device: each is redrawn on the new energy grid,
  // blank where the two ranges do not overlap.
  function onGrid(list: typeof pins, grid: ArrayLike<number>): typeof pins {
    const to = Float64Array.from(grid);
    return list.map((p) => ({ ...p, values: resample(p.energies, p.values, to), energies: to }));
  }

  function describe(p: Params): string {
    const base = PRESETS[p.kind].defaults;
    const parts: string[] = [];
    if (p.gate !== base.gate) parts.push(`gate ${p.gate.toFixed(2)} eV`);
    if (p.disorder !== base.disorder) parts.push(`W ${p.disorder.toFixed(2)} eV`);
    if (p.field !== 0) parts.push(`${p.field} T`);
    if (p.width !== base.width) parts.push(`width ${p.width}`);
    if (p.length !== base.length) parts.push(`length ${p.length}`);
    if (p.vacancies) parts.push(`${p.vacancies}% vacancies`);
    if (p.roughness) parts.push(`${p.roughness}% rough`);
    if (p.nnn) parts.push(`t′ ${p.nnn.toFixed(2)}`);
    if (p.removed.length) parts.push(`${p.removed.length} removed`);
    // The kind leads, so pins from different devices stay told apart.
    const kind = { zigzag: 'Zigzag', armchair: 'Armchair', wire: 'Wire' }[p.kind];
    return [kind, ...parts.slice(0, 2)].join(', ');
  }

  const pinItems = $derived([
    ...pins.map((p, i) => ({ id: String(i), label: `Remove ${p.label}`, detail: ['Blue dashed line', 'Green dotted line', 'Plum dash-dot line'][i], group: 'Pinned curves' })),
    ...(pins.length > 1 ? [{ id: 'all', label: 'Remove all' }] : []),
  ]);
  function unpin(id: string) {
    pins = id === 'all' ? [] : pins.filter((_, j) => j !== Number(id));
  }

  function pin() {
    if (countSolved(curve) < total || pins.length >= DASHES.length) return;
    pins = [...pins, { values: curve.slice(), energies: Float64Array.from(energies), label: describe(params) }];
  }

  async function exportAs(kind: string) {
    const stem = result
      ? fileStem(result.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'result', eHere, '')
      : fileStem(params.kind, eHere);
    const header = [`ldos-scope ${location.href}`, `${geometry?.atoms ?? 0} atoms, ${(result?.title ?? preset.label.toLowerCase()).replace(/\s+/g, ' ')}`];
    if (kind === 'csv') {
      const cols = [
        { name: averaging ? 'T_mean' : (result?.curveSymbol ?? 'T'), values: curve },
        ...(spreadCurve ? [{ name: 'T_spread', values: spreadCurve }] : []),
        { name: `DOS_per_${unit}`, values: dos },
        ...(warm ? [{ name: `G_${measure.temperature}K_G0`, values: warm }] : []),
        ...pins.map((p, i) => ({ name: `pin${i + 1}_T`, values: p.values })),
      ];
      download(new Blob([curvesCsv(energies, cols, header, unit)], { type: 'text/csv' }), `${stem}-curves.csv`);
    } else if (kind === 'atoms' && geometry) {
      const cols = [{ name: `LDOS_per_${unit}`, values: ldos[index] ?? new Float32Array(geometry.atoms).fill(NaN) }];
      if (channelValues) cols.push({ name: `channel${channel + 1}_density`, values: channelValues });
      download(new Blob([atomsCsv(geometry.positions, geometry.onsite, cols, [...header, `E = ${eHere.toFixed(4)} ${unit}`], { length: result ? lengthUnit : 'A', energy: unit, scale: lengthScale })], { type: 'text/csv' }), `${stem}-atoms.csv`);
    } else if ((kind === 'svg' || kind === 'png') && plotSvg) {
      const bg = getComputedStyle(document.documentElement).getPropertyValue('--color-cotton');
      const svg = standaloneSvg(plotSvg, bg);
      if (kind === 'svg') download(new Blob([svg], { type: 'image/svg+xml' }), `${stem}-plot.svg`);
      else {
        const r = plotSvg.getBoundingClientRect();
        download(await svgToPng(svg, r.width, r.height), `${stem}-plot.png`);
      }
    } else if (kind === 'device') {
      const url = viewport?.snapshot();
      if (url) download(url, `${stem}-device.png`);
    }
  }

  async function copyLink() {
    const link = location.origin + location.pathname + '?' + query();
    try {
      await navigator.clipboard.writeText(link);
    } catch {
      // Blocked in some embeds and older browsers.
      prompt('Copy this link', link);
      return;
    }
    copied = true;
    setTimeout(() => (copied = false), 1600);
  }

  /** A ribbon from an .xyz file becomes a device of the simulator. */
  async function openXyz(file: File) {
    const r = await importXyz(await file.text());
    if (result) closeResult();
    endIntro();
    example = null;
    tab = 'shape';
    importNote = r.note;
    params = clamp({ ...defaults(r.kind), gate: 0, disorder: 0, width: r.width, length: r.length, removed: r.removed });
  }

  /** Puts a solved result on screen and stops the simulator. */
  function openResult(r: Result, ref = '') {
    run += 1;
    pool?.stop();
    staged = null;
    pending = [];
    example = null;
    editing = false;
    failure = null;
    resultError = '';
    ghost = null;
    pins = [];
    detail = null;
    ensemble = null;
    measure = { ...MEASURE_DEFAULTS };
    view = view === 'current' && r.current ? 'current' : 'ldos';
    hovered = null;
    result = r;
    resultRef = ref;
    ldos = r.ldos;
    channelsAt = r.channels ?? new Array(r.energies.length).fill(null);
    energies = r.energies;
    transmission = r.curve;
    dos = r.dos;
    index = nearest(r.energies, r.start ?? (r.energies[0] + r.energies[r.energies.length - 1]) / 2);
    geometry = r.geometry;
    solved = r.energies.length;
    seconds = 0;
    version += 1;
    deviceRun += 1;
  }

  /** Back to the simulator, with the device it had before. */
  function closeResult() {
    if (!result) return;
    stopOpening();
    result = null;
    resultRef = '';
    view = 'ldos';
    detail = null;
    hovered = null;
    geometry = null;
    ghost = null;
    ldos = [];
    channelsAt = [];
    energies = energyGrid(params.kind);
    transmission = new Float64Array(energies.length).fill(NaN);
    dos = new Float64Array(energies.length).fill(NaN);
    index = nearest(energies, 0.1);
    solve({ ...params, removed: [...params.removed] });
  }

  const reason = (err: unknown) => (err instanceof Error ? err.message : String(err));

  async function openFile(file: File) {
    stopOpening();
    const id = fetching;
    resultError = '';
    try {
      if (/\.xyz$/i.test(file.name)) await openXyz(file);
      else {
        const r = parseResult(await file.text());
        if (id === fetching) openResult(r);
      }
    } catch (err) {
      if (id === fetching) resultError = reason(err);
    }
  }

  /** The page around an embed hands over a result by message, as ldos_export.show does in a notebook. */
  function fromParent(): Promise<string> {
    if (window.parent === window) throw new Error('This link only works inside the page that holds the result.');
    return new Promise((resolve) => {
      const hear = (ev: MessageEvent) => {
        if (ev.source !== window.parent || ev.data?.type !== 'ldos-scope-result') return;
        removeEventListener('message', hear);
        resolve(String(ev.data.text));
      };
      addEventListener('message', hear);
      window.parent.postMessage({ type: 'ldos-scope-ready' }, '*');
    });
  }

  async function fetched(ref: string): Promise<string> {
    let url: URL;
    try {
      url = new URL(KWANT.find((k) => k.id === ref)?.url ?? ref, location.href);
    } catch {
      throw new Error('The link does not hold a valid address.');
    }
    if (!/^https?:$/.test(url.protocol)) throw new Error('Only http and https links can be opened.');
    const res = await fetch(url, { credentials: 'omit' }).catch(() => {
      throw new Error('The file could not be fetched. Its server has to allow other sites to read it (CORS).');
    });
    if (!res.ok) throw new Error(`The file could not be fetched. The server answered ${res.status}.`);
    return res.text();
  }

  let fetching = 0;
  let opening = $state(false);
  /** Forgets a result still on its way, so it can't replace what the visitor chose since. */
  function stopOpening() {
    fetching += 1;
    opening = false;
  }
  async function openFrom(ref: string, energy: number | null = null) {
    const id = ++fetching;
    opening = true;
    try {
      const r = parseResult(await (ref === 'parent' ? fromParent() : fetched(ref)));
      if (id !== fetching) return;
      // A result handed over by the page around has no address to link to.
      openResult(r, ref === 'parent' ? '' : ref);
      if (energy !== null) index = nearest(r.energies, energy);
    } catch (err) {
      if (id === fetching) resultError = reason(err);
    } finally {
      if (id === fetching) opening = false;
    }
  }

  function dropped(ev: DragEvent) {
    dropping = false;
    const f = ev.dataTransfer?.files?.[0];
    if (!f) return;
    ev.preventDefault();
    openFile(f);
  }
  function dragged(ev: DragEvent) {
    if (!ev.dataTransfer?.types.includes('Files')) return;
    ev.preventDefault();
    dropping = true;
  }

  // A link with ?data= opens that result. The simulator only starts if it fails.
  const linked = initial.query.get('data');
  if (linked) {
    openFrom(linked, initial.energy).then(() => {
      if (!result && !geometry) solve({ ...params, removed: [...params.removed] });
    });
  }

  let firstSolve = !!linked;
  $effect(() => {
    // Re-solve whenever a parameter changes. Reading the fields subscribes to them.
    const p = { ...params, removed: [...params.removed] };
    if (firstSolve) {
      firstSolve = false;
      return;
    }
    untrack(() => {
      stopOpening();
      if (!result) solve(p);
    });
  });

  // Currents and channel densities are solved on demand, at the cursor only.
  $effect(() => {
    if (view === 'ldos' || !geometry) return;
    deviceRun;
    const i = index, ch = view === 'channel' ? channel : -1;
    if (result) {
      if (result.current) detail = { index: i, channel: -1, current: result.current[i], density: new Float32Array(0), channels: new Float64Array(0) };
      return;
    }
    untrack(() => pool?.detail(i, ch));
  });

  const query = () => {
    if (!result) return deviceQuery();
    const q = new URLSearchParams(resultRef ? { data: resultRef, e: String(Number(eHere.toPrecision(6))) } : {});
    if (resultRef && view !== 'ldos') q.set('v', view);
    if (resultRef && scaling === 'each') q.set('scale', 'each');
    if (embed) q.set('embed', '1');
    return q.toString();
  };
  const deviceQuery = () =>
    toQuery(params, energies[index], measure, {
      ...(view !== 'ldos' ? { v: view } : {}),
      ...(view === 'channel' && channel ? { ch: String(channel) } : {}),
      ...(embed ? { embed: '1' } : {}),
    });

  // The URL follows the device and energy, written at most every 300 ms.
  // A throttle rather than a debounce: an effect that re-runs often (a sweep
  // or an average in progress) must not keep pushing the write back.
  let urlTimer = 0;
  let urlNext = '';
  let urlWritten = '';
  $effect(() => {
    // Until a linked result has loaded, the address stays as it came.
    if (linked && !geometry) return;
    urlNext = query();
    if (urlNext === urlWritten || urlTimer) return;
    urlTimer = window.setTimeout(() => {
      urlTimer = 0;
      if (urlNext === urlWritten) return;
      urlWritten = urlNext;
      history.replaceState(null, '', location.pathname + (urlNext && `?${urlNext}`));
    }, 300);
  });

  function globalKey(ev: KeyboardEvent) {
    const t = ev.target as HTMLElement;
    const z = ev.key.toLowerCase();
    if ((ev.ctrlKey || ev.metaKey) && (z === 'z' || z === 'y') && !embed && !result && !t.closest('input:not([type=range]), textarea')) {
      ev.preventDefault();
      if (z === 'y' || ev.shiftKey) redo();
      else undo();
      return;
    }
    if (t.closest('input, textarea, select, [role="slider"], [role="radio"], [role="tab"], [role="menuitem"], summary, button')) return;
    if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') {
      ev.preventDefault();
      const step = (ev.shiftKey ? 10 : 1) * (ev.key === 'ArrowUp' ? 1 : -1);
      select(Math.min(total - 1, Math.max(0, index + step)));
    } else if (ev.key === 'r' && !ev.metaKey && !ev.ctrlKey) {
      viewport?.resetView();
    } else if (ev.key === 'Escape' && editing) {
      editing = false;
    } else if (ev.key === 'Escape') {
      endIntro();
    }
  }

  const sweepState = $derived(
    failure ? 'failed' : seconds === null || (averaging && samplesDone < measure.samples) ? 'solving' : 'done',
  );

  onMount(() => () => pool?.dispose());

  /** As many decimals as the energy axis shows. */
  const energyDigits = $derived(Math.max(2, 1 - Math.floor(Math.log10(energies[total - 1] - energies[0]))));
  const fmt = (v: number, d: number) => (v < 0 ? '−' : '') + Math.abs(v).toFixed(d);
  // Enough decimals to tell neighbours apart in the file's own unit.
  const posDigits = $derived(result ? Math.min(6, Math.max(1, 1 - Math.floor(Math.log10(lengthScale * 1.42) + 1e-6))) : 1);
  const drawnAt = (atom: number, axis: number) => {
    const v = geometry!.positions[3 * atom + axis] * lengthScale;
    // Positions in metres would all round to zero.
    const s = lengthScale * 1.42 < 1e-5 && v ? v.toExponential(2) : v.toFixed(posDigits).replace(/^-(0\.?0*)$/, '$1');
    return s.replaceAll('-', '−');
  };
  const kinds = (Object.keys(PRESETS) as Kind[]).map((k) => ({ value: k, label: PRESETS[k].label }));
  const views = $derived([
    { value: 'ldos' as const, label: 'LDOS' },
    ...(!result || result.current ? [{ value: 'current' as const, label: 'Current' }] : []),
    ...(!result ? [{ value: 'channel' as const, label: 'Channels' }] : []),
  ]);
  const viewLabel = $derived(
    view === 'current' ? `arrows showing the current from the ${source} lead` : view === 'channel' ? `coloured by transmission channel ${channel + 1}` : 'coloured by local density of states',
  );
  const exampleItems = [
    ...EXAMPLES.map((x) => ({ id: x.id, label: x.title, group: 'Solved here' })),
    ...KWANT.map((k) => ({ id: k.id, label: k.label, group: 'Solved with Kwant' })),
  ];
  const menuItems = [
    { id: 'open', label: 'Open a file', detail: 'A result from Kwant or another code, or a graphene ribbon as .xyz. You can also drop it on the page.', group: 'Your own devices' },
    { id: 'try', label: 'Build one in Kwant', detail: 'A notebook that runs Kwant in your browser, with nothing to install.', group: 'Your own devices' },
    { id: 'intro', label: 'Introduction', group: 'Help' },
    { id: 'tour', label: 'Take the tour', group: 'Help' },
    { id: 'about', label: 'About and shortcuts', group: 'Help' },
  ];
  let touring = $state(false);
  let about: HTMLDialogElement | undefined = $state();
  function fromMenu(id: string) {
    if (id === 'try') {
      window.open(TRY, '_blank', 'noopener');
      return;
    }
    // Both talk about the settings, which a result or an example covers.
    if (id === 'intro' || id === 'tour') {
      if (result) closeResult();
      example = null;
    }
    if (id === 'intro') {
      view = 'ldos';
      introducing = true;
      scrollTo({ top: 0 });
      return;
    }
    if (id !== 'about') endIntro();
    if (id === 'tour') touring = true;
    else if (id === 'about') about?.showModal();
    else if (id === 'open') resultInput?.click();
    else if (KWANT.some((k) => k.id === id)) openFrom(id);
    else openExample(id);
  }
  const touch = new MediaQuery('pointer: coarse');
  const tourSteps: Step[] = $derived([
    { target: '.plots', title: 'Pick an energy', body: `Drag the red line${touch.current ? '' : ' or use the arrow keys'}. The bands of the contacts are on the left. T(E) on the right steps up each time the line crosses into a new band.`, keys: touch.current ? undefined : ['↑', '↓'] },
    { target: '.stage .tools', title: 'Change what you see', body: `Switch from density to the current or a single channel. ${touch.current ? 'Tap an atom to read it. Two fingers move and zoom the device.' : 'Point at an atom to read it. Drag the device to move it and scroll to zoom.'}` },
    { target: '.controls .head', title: 'Change the device', body: 'Resize it, cut atoms out, or add a gate, a magnetic field or disorder. The whole curve is solved again in under a second, and Undo takes a change back.' },
    { target: '.menus', title: 'Go further', body: 'Examples has six worked devices and two solved with Kwant. The menu opens your own results.' },
  ]);

  // First visit only, never in an embed or on a link to a result or another view.
  let introducing = $state(!embed && !linked && !initial.query.has('v') && !welcomed());
  /** Width of the device in nanometres, for the introduction. */
  const deviceWidth = $derived.by(() => {
    if (!geometry) return 0;
    let lo = Infinity, hi = -Infinity;
    for (let i = 1; i < geometry.positions.length; i += 3) {
      lo = Math.min(lo, geometry.positions[i]);
      hi = Math.max(hi, geometry.positions[i]);
    }
    return (hi - lo) / 10;
  });
  /** The lower panel holds a text about the device in place of its settings. */
  const reading = $derived(introducing || !!example || !!result);
  function welcomed(): boolean {
    try {
      return !!localStorage.getItem('ldos-scope-welcomed');
    } catch {
      return false;
    }
  }
  function endIntro() {
    if (!introducing) return;
    introducing = false;
    try {
      localStorage.setItem('ldos-scope-welcomed', '1');
    } catch {
      /* storage blocked: the intro shows again next time */
    }
  }

  // Behind the intro the energy goes up and back once, so the first thing a
  // visitor sees is the atoms answering to the red line. Any touch ends it.
  const PREVIEW_MS = 4600;
  let previewing = 0;
  let previewFrom = 0;
  $effect(() => {
    if (!introducing || seconds === null || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    return untrack(() => {
      const from = (previewFrom = index);
      const to = nearest(energies, energies[from] + 1.3);
      const began = performance.now();
      const tick = (now: number) => {
        const t = Math.min(1, (now - began) / PREVIEW_MS);
        index = Math.round(from + ((to - from) * (1 - Math.cos(2 * Math.PI * t))) / 2);
        previewing = t < 1 ? requestAnimationFrame(tick) : 0;
      };
      previewing = requestAnimationFrame(tick);
      return () => endPreview(false);
    });
  });
  /** Stops the preview, back at the energy it left from unless `keep`. */
  function endPreview(keep: boolean) {
    if (!previewing) return;
    cancelAnimationFrame(previewing);
    previewing = 0;
    if (!keep) index = previewFrom;
  }
  // Someone who grabs the line or presses an arrow takes over from where it is.
  function interrupt(ev: Event) {
    const arrow = ev instanceof KeyboardEvent && ev.key.startsWith('Arrow');
    endPreview(arrow || !!(ev.target as Element).closest?.('.plots'));
  }
  const exportItems = [
    { id: 'png', label: 'Plot as PNG' },
    { id: 'svg', label: 'Plot as SVG' },
    { id: 'device', label: 'Device as PNG' },
    { id: 'csv', label: 'Curves as CSV', detail: 'T(E), DOS and pinned curves' },
    { id: 'atoms', label: 'Atoms as CSV', detail: 'Position and LDOS of each atom at the cursor energy' },
  ];
</script>

<svelte:window onkeydown={globalKey} onkeydowncapture={interrupt} onpointerdowncapture={interrupt} ondragover={dragged} ondragleave={(ev) => !ev.relatedTarget && (dropping = false)} ondrop={dropped} />

<input
  bind:this={resultInput}
  class="visually-hidden result-input"
  type="file"
  accept=".json,application/json,.xyz"
  tabindex="-1"
  aria-hidden="true"
  onchange={(ev) => {
    const f = ev.currentTarget.files?.[0];
    if (f) openFile(f);
    ev.currentTarget.value = '';
  }}
/>

{#snippet status(cls: string)}
  <p class={cls} data-state={sweepState} data-seconds={seconds ?? undefined}>
    {#if opening}
      <span>Loading</span>
    {:else if failure}
      <span class="error">Solver stopped</span>
    {:else if averaging && seconds !== null && samplesDone < measure.samples}
      <span>Sample <b>{samplesDone}</b> / {measure.samples}</span>
    {:else if seconds === null && geometry}
      <span><b>{solved}</b> / {total}</span>
    {:else if seconds === null}
      <span>Loading</span>
    {/if}
  </p>
{/snippet}

{#snippet menuIcon()}
  <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
    <path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />
  </svg>
{/snippet}

<a class="skip" href="#figure">Skip to the energy plot</a>

<header class="bar" class:embed>
  <div class="brand">
    <h1 class="word">
      <svg class="mark" viewBox="2 3 28 26" aria-hidden="true">
        <path d="M16 6.5 24.2 11.25V20.75L16 25.5 7.8 20.75V11.25Z" fill="none" stroke="#3b2c27" stroke-width="1.3" stroke-linejoin="round" />
        <line x1="3.5" y1="16" x2="28.5" y2="16" stroke="#b8402c" stroke-width="2" stroke-linecap="round" />
        <circle cx="16" cy="6.5" r="3" fill="#5a2219" /><circle cx="24.2" cy="11.25" r="3" fill="#d27a62" />
        <circle cx="24.2" cy="20.75" r="3" fill="#ecb9a6" /><circle cx="16" cy="25.5" r="3" fill="#5a2219" />
        <circle cx="7.8" cy="20.75" r="3" fill="#ecb9a6" /><circle cx="7.8" cy="11.25" r="3" fill="#d27a62" />
      </svg>
      ldos-scope
    </h1>
  </div>
  {#if !embed}
    <Segmented label="Device" options={kinds} value={result ? ('' as Kind) : params.kind} onchange={setKind} />
  {/if}
  <div class="end">
    <p class="visually-hidden" aria-live="polite">
      {#if failure}The solver stopped.{:else if result}Opened {result.title}.{:else if seconds !== null}Solved {total} energies.{/if}
    </p>
    {@render status('status')}
    {#if embed && linked === 'parent'}
      <!-- A new tab would not have the result. -->
    {:else if embed}
      <a class="btn link" href={`${location.pathname}?${query().replace(/&?embed=1/, '')}`} target="_blank" rel="noopener">Open full view</a>
    {:else}
      <div class="menus">
        <div class="examples-menu"><Menu label="Examples" items={exampleItems} onselect={fromMenu} align="end" quiet /></div>
        <div class="main-menu"><Menu label="Menu" items={menuItems} onselect={fromMenu} align="end" icon={menuIcon} /></div>
      </div>
    {/if}
  </div>
  <span
    class="progress"
    style:transform={`scaleX(${seconds !== null || failure ? 0 : solved / total})`}
    aria-hidden="true"
  ></span>
</header>

<main class="work" class:embed class:introducing>
  <section class="stage enter" aria-label="Device">
    {#await viewportModule then m}
      <m.default
        bind:this={viewport}
        {geometry}
        values={view === 'current' ? null : values}
        {scaleMax}
        {flat}
        current={view === 'current' && detail ? detail.current : null}
        {editing}
        label={viewLabel}
        scrolls={narrow.current && !embed}
        reserveTop={topHeight}
        reserveBottom={view === 'channel' && openChannels.length > 1 ? 44 : 0}
        onhover={(a) => (hovered = a)}
        onpick={toggleAtom}
        onmoved={(m) => (moved = m)}
      />
    {/await}

    <div class="overlay top" bind:clientHeight={topHeight}>
      {#if view === 'current'}
        <p class="legend-line" title="The size of an arrow is its share of the largest current">
          <svg viewBox="0 0 24 12" width="24" height="12" aria-hidden="true"><path d="M2 6h14M12 2l6 4-6 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg>
          Current from the {source} lead
        </p>
      {:else}
        <ColorBar max={scaleMax || 1} over={!!values && readPeak > scaleMax * 1.005} name={view === 'channel' ? `Channel ${channel + 1}, |ψ|²` : `LDOS, states/${unit}`} />
      {/if}
      <div class="tools">
        {#if result && view === 'ldos'}
          <Segmented
            label="Colour scale"
            options={[{ value: 'shared', label: 'Fixed scale' }, { value: 'each', label: 'Per energy' }]}
            value={scaling}
            onchange={(v) => (scaling = v)}
            small
          />
        {/if}
        {#if views.length > 1}<Segmented label="Colour atoms by" options={views} value={view} onchange={(v) => (view = v)} small />{/if}
        <button class="icon reset" class:away={!moved} type="button" onclick={() => viewport?.resetView()} aria-label="Reset view" title="Reset view (R)">
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
            <path d="M3.2 6.2A5 5 0 1 1 3 9.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />
            <path d="M2.8 2.8v3.6h3.6" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" />
            <circle cx="8" cy="8" r="1.3" fill="currentColor" />
          </svg>
        </button>
      </div>
    </div>

    {#if view === 'channel' && openChannels.length > 1}
      <div class="overlay channel-pick">
        <Segmented
          label="Channel"
          options={openChannels.slice(0, 6).map((t, i) => ({ value: String(i), label: `${i + 1}` }))}
          value={String(Math.min(channel, openChannels.length - 1))}
          onchange={(v) => (channel = Number(v))}
          small
        />
      </div>
    {/if}

    {#if resultError}
      <div class="notice" role="alert">
        <p><b>That file did not open.</b> {resultError}</p>
        <button class="btn" type="button" onclick={() => (resultError = '')}>Close</button>
      </div>
    {:else if failure}
      <div class="notice" role="alert">
        <p><b>The solver stopped.</b> {failure}</p>
        <button class="btn" type="button" onclick={() => (params = defaults(params.kind))}>Reset this device</button>
      </div>
    {:else if inGap}
      <p class="notice quiet">No states at {fmt(energies[shownIndex], energyDigits)} {unit}{result ? '' : ', inside a band gap'}.</p>
    {:else if view === 'channel' && chHere && openChannels.length === 0 && !(curve[index] > 0)}
      <p class="notice quiet">No open channels at {fmt(eHere, 2)} eV.</p>
    {/if}

    {#if editing}
      <p class="overlay edit-hint" role="status">
        <span>{touch.current ? 'Tap' : 'Click'} an atom to remove it, or a ring to put it back.</span>
        <button type="button" onclick={() => (editing = false)}>Done</button>
      </p>
    {/if}

    {#if geometry && values && hovered !== null && !editing}
      {@const readAtom = hovered}
      <dl class="overlay readout" aria-label={`The ${thing} under the pointer`} aria-live="off">
        <div><dt>{result ? 'Site' : 'Atom'}</dt><dd>{readAtom}</dd></div>
        <div class="place">
          <dt>Position</dt>
          <dd>{drawnAt(readAtom, 0)}, {drawnAt(readAtom, 1)}{flat ? '' : `, ${drawnAt(readAtom, 2)}`} {lengthUnit}</dd>
        </div>
        <div class="density"><dt>{view === 'channel' ? '|ψ|²' : 'LDOS'}</dt><dd>{figure(values[readAtom], 3)}{view === 'channel' ? '' : ` /${unit}`}</dd></div>
        {#if geometry.onsite[readAtom] !== 0}
          <div class="onsite"><dt>Onsite</dt><dd>{figure(geometry.onsite[readAtom], 2)} {unit}</dd></div>
        {/if}
        {#if view === 'ldos' && shownIndex !== index}
          <div><dt>Shown at</dt><dd>{fmt(energies[shownIndex], energyDigits)} {unit}</dd></div>
        {/if}
      </dl>
    {/if}

    {#if geometry && !editing}
      <p class="overlay size">{geometry.atoms.toLocaleString('en')} {result ? 'sites' : `atoms, ${geometry.cells} cells`}</p>
    {/if}
    {#if dropping}<p class="drop">Drop a result file to open it</p>{/if}
  </section>

  <section class="plots enter" id="figure" aria-label="Bands and transmission">
    <div class="plot-tools">
      {#if !result}
        <button
          class="btn small quiet"
          type="button"
          onclick={pin}
          disabled={countSolved(curve) < total || pins.length >= DASHES.length}
          title={pins.length >= DASHES.length ? 'Three curves pinned. Remove one first.' : 'Keep this curve on the plot'}
        >Pin curve</button>
      {/if}
      {#if pins.length}
        <div class="pinned">
          <Menu label={`Pinned ${pins.length}`} items={pinItems} onselect={unpin} quiet />
        </div>
      {/if}
      <span class="spacer"></span>
      <Menu label="Export" items={exportItems} onselect={exportAs} align="end" quiet />
      {#if !result || resultRef}<button class="icon plain" type="button" onclick={copyLink} aria-label="Copy a link to this view" title="Copy a link to this view">
        {#if copied}
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M3 8.5l3 3 7-7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg>
        {:else}
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M6.5 9.5l3-3M7 4.5l1.2-1.2a2.6 2.6 0 0 1 3.7 3.7L10.7 8.2M9 11.5l-1.2 1.2a2.6 2.6 0 0 1-3.7-3.7L5.3 7.8" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" /></svg>
        {/if}
      </button>{/if}
      <span class="visually-hidden" aria-live="polite">{copied ? 'Link copied' : ''}</span>
    </div>

    <EnergyFigure
      bind:svg={plotSvg}
      {energies}
      transmission={curve}
      {ghost}
      bands={geometry?.bands ?? null}
      nk={geometry?.nk ?? 0}
      {index}
      {pins}
      spread={spreadCurve}
      {warm}
      warmLabel={`G at ${measure.temperature} K`}
      bias={measure.bias}
      energyUnit={unit}
      curveLabel={result?.curveLabel}
      curveSymbol={result?.curveSymbol}
      free={!!result}
      axisLabel={result ? `${result.curveSymbol}(E)${result.curveUnit ? `, ${result.curveUnit}` : ''}` : undefined}
      onselect={select}
    />

    <dl class="measure">
      {#if result}
        <div><dt>{result.curveLabel}</dt><dd>{figure(curve[index], 3)}{#if result.curveUnit}{' '}<span class="unit">{result.curveUnit}</span>{/if}</dd></div>
      {:else}
      <div>
        <dt>{measure.temperature > 0 ? `G at ${measure.temperature} K` : 'G'}</dt>
        <dd>{Number.isNaN(gHere) ? '–' : figure(gHere, 3)} <span class="unit">2e²/h</span></dd>
      </div>
      {/if}
      {#if measure.bias > 0}
        <div><dt>I at {measure.bias.toFixed(2)} V</dt><dd>{Number.isNaN(iHere) ? '–' : figure(iHere, 2)} <span class="unit">µA</span></dd></div>
      {/if}
      {#if !result || result.channels}
      <div>
        <dt>Channels</dt>
        <dd>{openChannels.length ? openChannels.slice(0, 4).map((t) => t.toFixed(2)).join(', ') + (openChannels.length > 4 ? ', …' : '') : chHere ? (curve[index] > 0 && chHere.length ? figure(chHere[0], 2) : 'none') : '–'}</dd>
      </div>
      <div><dt>Fano</dt><dd>{Number.isNaN(fanoHere) ? '–' : fanoHere.toFixed(2)}</dd></div>
      {/if}
      {#if averaging && !Number.isNaN(xiHere)}
        <div><dt>Localisation length</dt><dd>{xiHere.toFixed(1)} <span class="unit">nm</span></dd></div>
      {/if}
    </dl>
  </section>

  {#if !embed}
    <section class="controls enter" class:reading aria-label={introducing ? 'Introduction' : result ? 'About this result' : 'Device settings'}>
      {#if introducing}
        <Intro
          wire={params.kind === 'wire' ? `${params.width} by ${params.height}` : ''}
          width={deviceWidth}
          atoms={geometry?.atoms ?? 0}
          energies={total}
          ontour={() => {
            endIntro();
            touring = true;
          }}
          onresult={() => {
            endIntro();
            openFrom('majorana');
          }}
          onclose={endIntro}
        />
      {:else if example}
        <div class="result example-note" aria-live="polite">
          <h2>{example.title}</h2>
          <p>{example.note}</p>
          <p class="facts">Example {exampleAt + 1} of {EXAMPLES.length}</p>
          <div class="acts">
            <button class="btn" type="button" onclick={() => (example = null)}>Change the settings</button>
            {#if nextExample}
              <button class="btn" type="button" onclick={() => openExample(nextExample.id)}>Next: {nextExample.title}</button>
            {/if}
          </div>
        </div>
      {:else if result}
        <div class="result">
          <h2>{result.title}</h2>
          {#if result.note}<p>{result.note}</p>{/if}
          <p class="facts">{[result.source, `${total} energies`].filter(Boolean).join(', ')}</p>
          <div class="acts">
            <button class="btn" type="button" onclick={closeResult}>Back to the simulator</button>
            <button class="btn" type="button" onclick={() => resultInput?.click()}>Open another file</button>
          </div>
        </div>
      {:else}
      <Controls
        {params}
        {measure}
        {tab}
        {importNote}
        {editing}
        canUndo={past.length > 0}
        canReset={!atDefaults}
        ontab={(t) => (tab = t)}
        onedit={() => (editing = !editing)}
        onundo={undo}
        onreset={resetDevice}
        {preview}
        {update}
        {setMeasure}
      />
      {/if}
    </section>
  {/if}
</main>

{#if !embed}
  <Tour steps={tourSteps} open={touring} onclose={() => (touring = false)} />
  <dialog class="about" bind:this={about} aria-labelledby="about-title" onclick={(ev) => ev.target === about && about?.close()}>
    <h2 id="about-title">About</h2>
    <p>
      Each energy is one recursive Green’s function sweep along the device, with López Sancho
      self-energies for the two leads. It gives the transmission and the local density of states.
      Bond currents and channel densities take a second sweep at the energy you pick.
    </p>
    <p>
      The model is one orbital per atom with no spin and no interactions between electrons. Its
      results are checked against <a href="https://kwant-project.org" target="_blank" rel="noopener">Kwant</a>.
    </p>
    <p>
      Everything runs in this tab. Your devices and files are never uploaded. The fonts load from
      Google and Fontshare.
    </p>
    {#if !touch.current}
      <dl class="keys">
        <div><dt><kbd>↑</kbd> <kbd>↓</kbd></dt><dd>Move the energy. Hold <kbd>Shift</kbd> for ten steps.</dd></div>
        <div><dt><kbd>Ctrl</kbd> <kbd>Z</kbd></dt><dd>Undo a change to the device</dd></div>
        <div><dt><kbd>R</kbd></dt><dd>Reset the view</dd></div>
        <div><dt><kbd>Esc</kbd></dt><dd>Stop removing atoms</dd></div>
      </dl>
    {/if}
    <p class="credit">By Fernando Injoque. Open source under the <a href="https://github.com/Ferinjoque/ldos-scope" target="_blank" rel="noopener">MIT License</a>, with the <a href="./licenses.txt" target="_blank" rel="noopener">licences of the libraries inside</a>.</p>
    <form method="dialog"><button class="btn">Close</button></form>
  </dialog>
{/if}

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
    align-items: center;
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
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .mark {
    width: 23px;
    height: 21px;
    flex: none;
  }
  .end {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--space-md);
    min-width: 0;
  }
  .menus {
    display: flex;
    align-items: center;
    gap: var(--space-2xs);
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
    color: var(--color-ink-2);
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
  .notice {
    animation: drop var(--dur-short) var(--ease-out) both;
  }
  @keyframes drop {
    from {
      opacity: 0;
      translate: 0 -4px;
    }
  }
  .about {
    width: 440px;
    max-width: calc(100% - 32px);
    margin: auto;
    padding: var(--space-lg);
    border: 0;
    border-radius: var(--radius-card);
    background: var(--color-cotton);
    color: var(--color-ink);
    box-shadow: var(--edge-stock), var(--cast-stock-lift);
  }
  .about[open] {
    display: grid;
    gap: var(--space-sm);
    animation: drop var(--dur-short) var(--ease-out) both;
  }
  .about::backdrop {
    background: color-mix(in oklch, var(--color-ink) 18%, transparent);
  }
  .about h2 {
    font-size: 16px;
    font-weight: 600;
  }
  .about .credit {
    font-size: 12px;
    color: var(--color-muted);
  }
  .about p {
    font-size: 14px;
    line-height: 1.55;
    color: var(--color-ink-2);
  }
  .keys {
    display: grid;
    gap: var(--space-xs);
    margin: 0;
    padding-top: var(--space-sm);
    border-top: 1px solid var(--color-rule);
    font-size: 13px;
    color: var(--color-ink-2);
  }
  .keys div {
    display: grid;
    grid-template-columns: 72px minmax(0, 1fr);
    align-items: center;
  }
  .keys dd {
    margin: 0;
  }
  .about form {
    justify-self: end;
    margin-top: var(--space-xs);
  }
  .work {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(340px, 420px);
    grid-template-rows: minmax(0, 1fr) auto;
    gap: var(--space-md);
    height: calc(100dvh - 65px);
    min-height: 600px;
    padding: var(--space-md) var(--space-lg) var(--space-lg);
  }
  .stage {
    position: relative;
    container-type: inline-size;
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
    grid-template-rows: auto minmax(0, 1fr) auto;
    gap: var(--space-sm);
    min-height: 0;
    padding: var(--space-md) var(--space-sm) var(--space-sm) var(--space-xs);
    border-radius: 10px;
    background: var(--color-cotton);
    box-shadow: var(--edge-stock), var(--cast-stock);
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
    padding: var(--space-xs) 0;
    /* Each line's first divider falls outside the card. */
    overflow: hidden;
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
    margin-left: -1px;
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
    padding: var(--space-2xs) var(--space-lg) var(--space-lg);
    border-radius: 10px;
    background: var(--color-cotton);
    box-shadow: var(--edge-stock), var(--cast-stock);
  }

  .tools {
    flex: none;
    display: flex;
    align-items: center;
    gap: var(--space-xs);
  }
  /* The button waits until the view has moved. It keeps its place, inside of
     the switch so the switch stays on the edge. */
  .icon.reset {
    order: -1;
  }
  .icon.away {
    visibility: hidden;
  }
  /* The introduction stands beside the device and the plot alone. */
  .introducing .tools,
  .introducing .plot-tools {
    visibility: hidden;
  }
  .icon.plain {
    white-space: nowrap;
    background: transparent;
    box-shadow: none;
  }
  .icon.plain:hover {
    background: var(--color-paper-2);
  }
  .legend-line {
    display: inline-flex;
    align-items: center;
    gap: var(--space-xs);
    padding: var(--space-xs) var(--space-sm);
    border-radius: var(--radius-input);
    background: var(--color-cotton);
    box-shadow: var(--edge-stock), var(--cast-stock);
    font-size: 12px;
    color: var(--color-ink-2);
  }
  .legend-line svg {
    color: var(--color-ink);
  }
  .channel-pick {
    top: 64px;
    right: var(--space-md);
  }
  .edit-hint {
    display: flex;
    align-items: center;
    gap: var(--space-sm);
    bottom: var(--space-md);
    left: 50%;
    translate: -50% 0;
    padding: 4px 4px 4px var(--space-md);
    border-radius: var(--radius-pill);
    background: var(--color-ink);
    color: var(--color-cotton);
    font-size: 13px;
    white-space: nowrap;
    animation: drop var(--dur-short) var(--ease-out) both;
  }
  .edit-hint button {
    flex: none;
    min-height: 28px;
    padding: 0 var(--space-sm);
    border: 0;
    border-radius: var(--radius-pill);
    background: var(--color-cotton);
    color: var(--color-ink);
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
  }
  .edit-hint button:focus-visible {
    outline: 2px solid var(--color-focus);
    outline-offset: 2px;
  }
  .result {
    display: grid;
    gap: var(--space-xs);
    padding-top: var(--space-md);
  }
  /* As tall as the settings, so the device keeps its size. */
  .example-note {
    align-content: center;
    min-height: 180px;
    padding-top: 0;
  }
  /* A long title or note scrolls, so it can't push the device off the screen. */
  @media (min-width: 60.01rem) {
    .result:not(.example-note) {
      max-height: 38dvh;
      overflow-y: auto;
      /* Room for the shadows of the buttons, which the scroll box would cut. */
      margin: 0 -8px -12px;
      padding: var(--space-md) 8px 12px;
    }
  }
  .result h2 {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 4;
    line-clamp: 4;
    overflow: hidden;
    overflow-wrap: anywhere;
    font-size: 15px;
    font-weight: 600;
    line-height: 1.3;
  }
  .result p {
    max-width: 72ch;
    font-size: 14px;
    line-height: 1.5;
    color: var(--color-ink-2);
  }
  .result .facts {
    font-size: 12px;
    color: var(--color-muted);
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-xs);
    margin-top: var(--space-2xs);
  }
  .drop {
    position: absolute;
    inset: 0;
    z-index: 5;
    display: grid;
    place-items: center;
    max-width: none;
    border-radius: 10px;
    background: color-mix(in oklch, var(--color-cotton) 88%, transparent);
    box-shadow: inset 0 0 0 2px var(--color-accent-2);
    font-size: 15px;
    font-weight: 600;
    pointer-events: none;
  }

  .plot-tools {
    display: flex;
    align-items: center;
    gap: var(--space-xs);
    min-height: 32px;
    padding-left: var(--space-sm);
  }
  .plot-tools .spacer {
    flex: 1;
  }
  :global(.btn.small) {
    padding: 0 var(--space-sm);
    font-size: 12px;
  }
  .link {
    display: inline-flex;
    align-items: center;
    text-decoration: none;
  }
  .measure {
    display: flex;
    flex-wrap: wrap;
    align-content: start;
    gap: var(--space-2xs) var(--space-lg);
    /* Two lines always, so the plot keeps its height as channels open. */
    min-height: 53px;
    margin: 0;
    padding: var(--space-xs) var(--space-sm) 0 52px;
    border-top: 1px solid var(--color-rule);
    font-size: 12px;
  }
  .measure div {
    display: flex;
    align-items: baseline;
    gap: var(--space-xs);
    white-space: nowrap;
  }
  .measure dt {
    color: var(--color-ink-2);
  }
  .measure dd {
    margin: 0;
    font-family: var(--font-outlier);
    font-variant-numeric: tabular-nums;
    color: var(--color-ink);
  }
  .unit {
    font-family: var(--font-body);
    color: var(--color-muted);
  }

  /* An opened result has two switches. They get a row of their own sooner, and
     the reset button moves down to the row of the colour bar. */
  @container (max-width: 42rem) {
    .overlay.top:has(:global(.groove ~ .groove)) {
      flex-direction: column-reverse;
      align-items: stretch;
      gap: var(--space-2xs);
    }
    .tools:has(> :global(.groove ~ .groove)) .icon {
      position: absolute;
      right: 0;
      bottom: 0;
    }
    .overlay.top:has(:global(.groove ~ .groove)) > :global(.bar) {
      width: min(100% - 52px, 320px);
    }
  }
  @container (max-width: 30rem) {
    .overlay.top {
      top: var(--space-xs);
      left: var(--space-xs);
      right: var(--space-xs);
      flex-direction: column-reverse;
      align-items: stretch;
      gap: var(--space-2xs);
    }
    .tools {
      justify-content: space-between;
    }
    .icon.reset {
      order: 0;
    }
    .legend-line {
      align-self: flex-start;
    }
    .readout {
      left: var(--space-xs);
      right: var(--space-xs);
      bottom: var(--space-xs);
      max-width: none;
    }
    .readout div {
      padding: 0 6px;
    }
    .readout .place dt,
    .readout .onsite,
    .size {
      display: none;
    }
    .channel-pick {
      top: auto;
      right: var(--space-xs);
      bottom: 48px;
    }
    .edit-hint {
      bottom: var(--space-xs);
      width: calc(100% - 16px);
      justify-content: space-between;
      border-radius: var(--radius-card);
      white-space: normal;
    }
  }
  @container (max-width: 21.25rem) {
    .readout .density dt {
      display: none;
    }
  }
  @container (max-width: 19rem) {
    .readout .place {
      display: none;
    }
    .readout .density dt {
      display: block;
    }
  }
  @media (pointer: coarse) {
    .icon {
      width: 44px;
      height: 44px;
    }
    .edit-hint button {
      min-height: 40px;
    }
  }

  /* The bar has less room, so the menu keeps its icon alone. */
  @media (max-width: 75rem) {
    .main-menu :global(.trigger) {
      padding: 0 var(--space-xs);
    }
    .main-menu :global(.trigger > span) {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
    .main-menu :global(.chev) {
      display: none;
    }
  }
  /* One column. The device stays in view while the plot and the settings
     scroll past under it, so every change shows on the atoms. */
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
    .work:not(.embed) {
      display: flex;
      flex-direction: column;
      height: auto;
      min-height: 0;
      gap: var(--space-sm);
      padding: var(--space-xs) var(--space-md) var(--space-lg);
    }
    .work:not(.embed) .stage {
      position: sticky;
      top: var(--space-xs);
      z-index: var(--z-raised);
      flex: none;
      height: max(270px, 41svh);
      box-shadow: inset 0 0 0 1px var(--color-rule), 0 0 0 var(--space-xs) var(--color-paper);
    }
    .work:not(.embed) .plots {
      order: 2;
      height: clamp(350px, calc(59svh - 28px), 560px);
      padding-top: var(--space-sm);
    }
    .controls {
      order: 3;
      padding-inline: var(--space-md);
    }
    /* A text about the device comes before its plot. */
    .controls.reading {
      order: 1;
      padding-block: var(--space-md);
    }
    .result,
    .example-note {
      min-height: 0;
      padding-top: 0;
    }
    .measure {
      padding-left: var(--space-sm);
    }
  }
  /* A phone on its side: the device on the left, the rest scrolls on the right. */
  @media (max-width: 60rem) and (max-height: 31rem) and (orientation: landscape) {
    .bar {
      grid-template-columns: auto minmax(0, 1fr) auto;
      padding-block: var(--space-2xs);
      min-height: 0;
    }
    .bar :global(.groove) {
      grid-column: 2;
      grid-row: 1;
    }
    .work:not(.embed) {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
      grid-template-rows: none;
      align-items: start;
    }
    .work:not(.embed) .stage {
      grid-column: 1;
      grid-row: 1 / span 3;
      height: calc(100svh - 16px);
      min-height: 240px;
    }
    .work:not(.embed) .plots {
      grid-column: 2;
      grid-row: 2;
      height: max(350px, calc(100svh - 16px));
    }
    .controls {
      grid-column: 2;
      grid-row: 3;
    }
    .controls.reading {
      grid-row: 1;
    }
  }

  /* Embedded: the stage and the plot only, for a course page or a slide. */
  .work.embed {
    grid-template-rows: minmax(0, 1fr);
    height: calc(100dvh - 57px);
    min-height: 360px;
  }
  .bar.embed {
    grid-template-columns: minmax(0, 1fr) auto;
    min-height: 56px;
  }
  @media (max-width: 60rem) {
    .bar.embed {
      padding-block: var(--space-xs);
    }
    .work.embed {
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
      gap: var(--space-sm);
      padding: var(--space-sm);
    }
    .work.embed .plots {
      grid-row: 1;
    }
  }
  @media (max-width: 36rem) {
    .work.embed {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: minmax(240px, 5fr) minmax(376px, 6fr);
      height: auto;
      min-height: calc(100dvh - 57px);
    }
    .work.embed .plots {
      grid-row: 2;
      grid-column: 1;
    }
  }
</style>
