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
}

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
    defaults: { width: 14, height: 1, length: 40, gate: 0, gateLength: 0.3, disorder: 0, vacancies: 0, seed: 4 },
  },
  armchair: {
    label: 'Armchair ribbon',
    widthLabel: 'Width, dimer lines',
    width: { min: 3, max: 40, step: 1 },
    length: { min: 10, max: 200, step: 1 },
    energy: [-3, 3],
    defaults: { width: 17, height: 1, length: 24, gate: 0.6, gateLength: 0.3, disorder: 0, vacancies: 0, seed: 1 },
  },
  wire: {
    label: 'Nanowire',
    widthLabel: 'Width, atoms',
    width: { min: 1, max: 8, step: 1 },
    height: { min: 1, max: 8, step: 1 },
    length: { min: 5, max: 80, step: 1 },
    energy: [-6.5, 6.5],
    defaults: { width: 5, height: 5, length: 30, gate: 0, gateLength: 0.3, disorder: 1.2, vacancies: 0, seed: 2 },
  },
};

export const GATE: Range = { min: -1.5, max: 1.5, step: 0.05 };
export const GATE_LENGTH: Range = { min: 0.05, max: 0.9, step: 0.05 };
export const DISORDER: Range = { min: 0, max: 3, step: 0.05 };
export const VACANCIES: Range = { min: 0, max: 8, step: 0.5 };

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
      seed: p.seed,
    },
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

const KEYS: (keyof Omit<Params, 'kind'>)[] = [
  'width', 'height', 'length', 'gate', 'gateLength', 'disorder', 'vacancies', 'seed',
];

export function toQuery(p: Params, energy: number): string {
  const q = new URLSearchParams({ d: p.kind });
  const base = PRESETS[p.kind].defaults;
  for (const k of KEYS) if (p[k] !== base[k]) q.set(k, String(p[k]));
  q.set('e', energy.toFixed(3));
  return q.toString();
}

export function fromQuery(search: string): { params: Params; energy: number | null } {
  const q = new URLSearchParams(search);
  const d = q.get('d');
  const kind: Kind = d === 'armchair' || d === 'wire' ? d : 'zigzag';
  const params = defaults(kind);
  for (const k of KEYS) {
    const v = Number(q.get(k));
    if (q.has(k) && Number.isFinite(v)) params[k] = v;
  }
  const e = Number(q.get('e'));
  return { params: clamp(params), energy: q.has('e') && Number.isFinite(e) ? e : null };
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
  };
}
