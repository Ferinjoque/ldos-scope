// Device presets, their parameter ranges and the config the solver reads.

export type Kind = 'zigzag' | 'armchair' | 'wire';

export interface Params {
  kind: Kind;
  width: number;
  height: number;
  length: number;
  gate: number;
  gateLength: number;
  disorder: number;
  vacancies: number;
  seed: number;
  /** Second-neighbour hopping t', eV. */
  nnn: number;
  /** Edge atoms removed, percent. */
  roughness: number;
  /** Magnetic field along z, tesla. */
  field: number;
  /** Atoms removed by hand, by index. Cleared when the shape changes. */
  removed: number[];
}

/** How the measurement is read out. Lives in the URL too, but never re-solves the device. */
export interface Measure {
  temperature: number;
  bias: number;
  samples: number;
}

export const MEASURE_DEFAULTS: Measure = { temperature: 0, bias: 0, samples: 1 };

export interface Range {
  min: number;
  max: number;
  step: number;
}

export interface Preset {
  label: string;
  widthLabel: string;
  width: Range;
  height?: Range;
  length: Range;
  energy: [number, number];
  defaults: Omit<Params, 'kind'>;
}

export const PRESETS: Record<Kind, Preset> = {
  zigzag: {
    label: 'Zigzag ribbon',
    widthLabel: 'Width, zigzag chains',
    width: { min: 2, max: 30, step: 1 },
    length: { min: 10, max: 200, step: 1 },
    energy: [-3, 3],
    defaults: { width: 14, height: 1, length: 40, gate: 0, gateLength: 0.3, disorder: 0, vacancies: 0, seed: 4, nnn: 0, roughness: 0, field: 0, removed: [] },
  },
  armchair: {
    label: 'Armchair ribbon',
    widthLabel: 'Width, dimer lines',
    width: { min: 3, max: 40, step: 1 },
    length: { min: 10, max: 200, step: 1 },
    energy: [-3, 3],
    defaults: { width: 17, height: 1, length: 24, gate: 0.6, gateLength: 0.3, disorder: 0, vacancies: 0, seed: 1, nnn: 0, roughness: 0, field: 0, removed: [] },
  },
  wire: {
    label: 'Nanowire',
    widthLabel: 'Width, atoms',
    width: { min: 1, max: 8, step: 1 },
    height: { min: 1, max: 8, step: 1 },
    length: { min: 5, max: 80, step: 1 },
    energy: [-6.5, 6.5],
    defaults: { width: 5, height: 5, length: 30, gate: 0, gateLength: 0.3, disorder: 1.2, vacancies: 0, seed: 2, nnn: 0, roughness: 0, field: 0, removed: [] },
  },
};

export const GATE: Range = { min: -1.5, max: 1.5, step: 0.05 };
export const GATE_LENGTH: Range = { min: 0.05, max: 0.9, step: 0.05 };
export const DISORDER: Range = { min: 0, max: 3, step: 0.05 };
export const VACANCIES: Range = { min: 0, max: 8, step: 0.5 };
export const NNN: Range = { min: -0.4, max: 0.4, step: 0.01 };
export const ROUGHNESS: Range = { min: 0, max: 60, step: 1 };
export const FIELD: Range = { min: -1500, max: 1500, step: 10 };
export const TEMPERATURE: Range = { min: 0, max: 600, step: 5 };
export const BIAS: Range = { min: 0, max: 1, step: 0.01 };
export const SAMPLES: Range = { min: 1, max: 48, step: 1 };

/** Area of one plaquette, Å², for the flux readout: a hexagon or a cube face. */
export function plaquette(kind: Kind): number {
  return kind === 'wire' ? 2.5 * 2.5 : (3 * Math.sqrt(3) / 2) * 1.42 * 1.42;
}
/** Flux through one plaquette in flux quanta h/e. */
export function fluxPerPlaquette(p: Params): number {
  return (p.field * plaquette(p.kind)) / 4.135667e5;
}

export function defaults(kind: Kind): Params {
  return { kind, ...PRESETS[kind].defaults };
}

export function atomsPerCell(p: Params): number {
  if (p.kind === 'wire') return p.width * p.height;
  return 2 * p.width;
}

/** The plain object the WASM `Simulation` constructor reads. */
export function solverConfig(p: Params) {
  const lattice =
    p.kind === 'wire'
      ? { kind: 'cubic', width: p.width, height: p.height }
      : { kind: p.kind, width: p.width };
  if (p.nnn !== 0) Object.assign(lattice, { nnnHopping: p.nnn });
  return {
    lattice,
    cells: p.length,
    potential: {
      gate:
        p.gate === 0
          ? null
          : { start: 0.5 - p.gateLength / 2, end: 0.5 + p.gateLength / 2, height: p.gate, smoothing: 2 },
      disorder: p.disorder,
      vacancyFraction: p.vacancies / 100,
      vacancies: p.removed,
      edgeRoughness: p.roughness / 100,
      seed: p.seed,
    },
    field: p.field,
  };
}

/** Energies solved for a device: a fixed grid over the preset's window. */
export function energyGrid(kind: Kind, count = 241): Float64Array {
  const [lo, hi] = PRESETS[kind].energy;
  const out = new Float64Array(count);
  for (let i = 0; i < count; i++) out[i] = lo + ((hi - lo) * i) / (count - 1);
  return out;
}

/** Indices in coarse-to-fine order, so a partial sweep already spans the window. */
export function coarseToFine(count: number): number[] {
  const order: number[] = [];
  const seen = new Uint8Array(count);
  // Both ends first, so the window's edges never wait for the finest pass.
  if (count > 0) {
    order.push(0);
    seen[0] = 1;
  }
  if (count > 1) {
    order.push(count - 1);
    seen[count - 1] = 1;
  }
  for (let stride = 1 << Math.ceil(Math.log2(count)); stride >= 1; stride >>= 1) {
    for (let i = 0; i < count; i += stride) {
      if (!seen[i]) {
        seen[i] = 1;
        order.push(i);
      }
    }
  }
  return order;
}

type NumKey = Exclude<keyof Params, 'kind' | 'removed'>;
const KEYS: NumKey[] = [
  'width', 'height', 'length', 'gate', 'gateLength', 'disorder', 'vacancies', 'seed', 'nnn', 'roughness', 'field',
];
const MEASURE_KEYS: [keyof Measure, string][] = [['temperature', 'temp'], ['bias', 'bias'], ['samples', 'avg']];

/** The shape decides atom indices; hand-removed atoms only survive while it holds. */
export function sameShape(a: Params, b: Params): boolean {
  return a.kind === b.kind && a.width === b.width && a.height === b.height && a.length === b.length;
}

export function toQuery(p: Params, energy: number, m: Measure = MEASURE_DEFAULTS, extra: Record<string, string> = {}): string {
  const q = new URLSearchParams({ d: p.kind });
  const base = PRESETS[p.kind].defaults;
  for (const k of KEYS) if (p[k] !== base[k]) q.set(k, String(p[k]));
  if (p.removed.length) q.set('cut', p.removed.map((i) => i.toString(36)).join('.'));
  for (const [k, key] of MEASURE_KEYS) if (m[k] !== MEASURE_DEFAULTS[k]) q.set(key, String(m[k]));
  q.set('e', energy.toFixed(3));
  for (const [k, v] of Object.entries(extra)) q.set(k, v);
  return q.toString();
}

export function fromQuery(search: string): { params: Params; energy: number | null; measure: Measure; query: URLSearchParams } {
  const q = new URLSearchParams(search);
  const d = q.get('d');
  const kind: Kind = d === 'armchair' || d === 'wire' ? d : 'zigzag';
  const params = defaults(kind);
  for (const k of KEYS) {
    const v = Number(q.get(k));
    if (q.has(k) && Number.isFinite(v)) params[k] = v;
  }
  params.removed = (q.get('cut') ?? '')
    .split('.')
    .filter(Boolean)
    .map((s) => parseInt(s, 36))
    .filter((v) => Number.isInteger(v) && v >= 0);
  const measure = { ...MEASURE_DEFAULTS };
  for (const [k, key] of MEASURE_KEYS) {
    const v = Number(q.get(key));
    if (q.has(key) && Number.isFinite(v)) measure[k] = v;
  }
  const e = Number(q.get('e'));
  return { params: clamp(params), energy: q.has('e') && Number.isFinite(e) ? e : null, measure: clampMeasure(measure), query: q };
}

export function clampMeasure(m: Measure): Measure {
  return {
    temperature: within(m.temperature, TEMPERATURE),
    bias: within(m.bias, BIAS),
    samples: Math.round(within(m.samples, SAMPLES)),
  };
}

function within(v: number, r: Range): number {
  return Math.min(r.max, Math.max(r.min, v));
}

export function clamp(p: Params): Params {
  const pre = PRESETS[p.kind];
  return {
    ...p,
    width: Math.round(within(p.width, pre.width)),
    height: pre.height ? Math.round(within(p.height, pre.height)) : 1,
    length: Math.round(within(p.length, pre.length)),
    gate: within(p.gate, GATE),
    gateLength: within(p.gateLength, GATE_LENGTH),
    disorder: within(p.disorder, DISORDER),
    vacancies: within(p.vacancies, VACANCIES),
    seed: Math.max(0, Math.round(p.seed)) % 100000,
    nnn: within(p.nnn, NNN),
    roughness: within(p.roughness, ROUGHNESS),
    field: within(p.field, FIELD),
    removed: [...new Set(p.removed)].filter((i) => i < atomsPerCell(p) * p.length).sort((a, b) => a - b),
  };
}
