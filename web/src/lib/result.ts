// Reads a result another code has solved, in the format of
// docs/result-format.md, so it opens in the same views as a device solved here.

import type { Geometry } from './solver/geometry';

export interface Result {
  title: string;
  note: string;
  source: string;
  energyUnit: string;
  lengthUnit: string;
  curveLabel: string;
  curveSymbol: string;
  /** Unit of the curve, empty for a pure number. */
  curveUnit: string;
  energies: Float64Array<ArrayBuffer>;
  curve: Float64Array<ArrayBuffer>;
  dos: Float64Array<ArrayBuffer>;
  /** Per energy, one value per site. */
  ldos: Float32Array[];
  /** Per energy, one signed value per bond. */
  current: Float32Array[] | null;
  channels: Float64Array[] | null;
  /** Positions here are scaled so the shortest bonds match the drawn atom size. */
  geometry: Geometry;
  /** Multiplies a drawn position back to the file's length unit. */
  lengthScale: number;
  hasOnsite: boolean;
  flat: boolean;
  start: number | null;
}

export const MAX_SITES = 50000;
export const MAX_ENERGIES = 5000;
/** Bond lengths the atom view draws flat and 3D devices with, Å. */
const DRAWN = { flat: 1.42, solid: 2.5 };

function bytes(text: unknown, name: string, count: number): ArrayBuffer {
  if (text === undefined || text === null) throw new Error(`The file has no ${name} data.`);
  if (typeof text !== 'string') throw new Error(`The ${name} data is not base64 text.`);
  let raw: string;
  try {
    raw = atob(text);
  } catch {
    throw new Error(`The ${name} data is damaged.`);
  }
  if (raw.length !== count * 4) throw new Error(`The ${name} data has ${raw.length / 4} values, expected ${count}.`);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out.buffer;
}

function floats(text: unknown, name: string, count: number): Float32Array {
  const out = new Float32Array(bytes(text, name, count));
  if (!out.every(Number.isFinite)) throw new Error(`The ${name} data has values that are not numbers.`);
  return out;
}

function numbers(list: unknown, name: string): Float64Array<ArrayBuffer> {
  if (!Array.isArray(list) || !list.every((v) => typeof v === 'number' && Number.isFinite(v))) throw new Error(`The ${name} list is missing or not all numbers.`);
  return Float64Array.from(list);
}

const rows = (all: Float32Array, count: number) =>
  Array.from({ length: all.length / Math.max(1, count) }, (_, k) => all.subarray(k * count, (k + 1) * count));

export function parseResult(text: string): Result {
  let d: Record<string, any>;
  try {
    d = JSON.parse(text);
  } catch {
    throw new Error('This is not a result file. Write one with ldos_export.');
  }
  if (d?.format !== 'ldos-scope-result') throw new Error('This is not a result file. Write one with ldos_export.');
  if (d.version !== 1) throw new Error(`The file uses format version ${d.version}. This page reads version 1.`);

  const energies = numbers(d.energies, 'energies');
  const ne = energies.length;
  if (ne < 2 || ne > MAX_ENERGIES) throw new Error(`The file has ${ne} energies. It needs 2 to ${MAX_ENERGIES}.`);
  for (let i = 1; i < ne; i++) if (energies[i] <= energies[i - 1]) throw new Error('The energies do not increase.');
  const curve = numbers(d.curve, 'curve');
  if (curve.length !== ne) throw new Error('The curve and the energies differ in length.');

  const n = typeof d.positions === 'string' ? Math.floor((d.positions.replace(/=+$/, '').length * 3) / 48) : 0;
  if (n < 1) throw new Error('The file has no positions.');
  if (n > MAX_SITES) throw new Error(`The file has ${n.toLocaleString('en')} sites, more than the ${MAX_SITES.toLocaleString('en')} this page draws.`);
  const positions = floats(d.positions, 'positions', 3 * n);
  const nb = typeof d.bonds === 'string' ? Math.floor((d.bonds.replace(/=+$/, '').length * 3) / 32) : 0;
  const bonds = new Uint32Array(bytes(d.bonds ?? '', 'bonds', 2 * nb));
  if (bonds.some((i) => i >= n)) throw new Error('A bond refers to a site that does not exist.');

  const ldos = rows(floats(d.ldos, 'LDOS', ne * n), n);
  const current = nb && d.current !== undefined ? rows(floats(d.current, 'current', ne * nb), nb) : null;
  let channels: Float64Array[] | null = null;
  if (d.channels !== undefined) {
    if (!Array.isArray(d.channels) || d.channels.length !== ne) throw new Error('The channels and the energies differ in length.');
    channels = d.channels.map((c: unknown) => numbers(c, 'channels').sort().reverse());
  }

  let zLo = Infinity, zHi = -Infinity;
  for (let i = 2; i < positions.length; i += 3) {
    zLo = Math.min(zLo, positions[i]);
    zHi = Math.max(zHi, positions[i]);
  }
  const bond = shortBond(positions, bonds);
  const flat = zHi - zLo < bond * 0.1;
  const lengthScale = bond / (flat ? DRAWN.flat : DRAWN.solid);
  for (let i = 0; i < positions.length; i++) positions[i] /= lengthScale;

  let bands = new Float64Array(0), nk = 0;
  if (d.bands !== undefined) {
    nk = d.bands?.nk;
    const size = typeof d.bands?.values === 'string' ? Math.floor((d.bands.values.replace(/=+$/, '').length * 3) / 16) : 0;
    if (!Number.isInteger(nk) || nk < 2 || size % nk) throw new Error('The lead bands are damaged.');
    bands = Float64Array.from(floats(d.bands.values, 'lead bands', size));
  }

  const word = (v: unknown, fallback: string) => (typeof v === 'string' && v.trim() ? v.trim() : fallback);
  return {
    title: word(d.title, 'Untitled result'),
    note: word(d.note, ''),
    source: word(d.source, ''),
    energyUnit: word(d.energyUnit, 'eV'),
    lengthUnit: word(d.lengthUnit, 'Å'),
    curveLabel: word(d.curveLabel, 'Transmission'),
    curveSymbol: word(d.curveSymbol, 'T'),
    curveUnit: word(d.curveUnit, ''),
    energies,
    curve,
    dos: Float64Array.from(ldos, (l) => l.reduce((a, b) => a + b, 0)),
    ldos,
    current,
    channels,
    geometry: {
      atoms: n,
      cellSize: n,
      cells: 1,
      positions,
      bonds,
      vacancies: new Uint8Array(n),
      onsite: d.onsite === undefined ? new Float32Array(n) : floats(d.onsite, 'onsite', n),
      bands,
      nk,
    },
    lengthScale,
    hasOnsite: d.onsite !== undefined,
    flat,
    start: typeof d.start === 'number' && Number.isFinite(d.start) ? d.start : null,
  };
}

/** A low quantile of the bond lengths, so a few long bonds do not shrink the atoms. */
function shortBond(p: Float32Array, bonds: Uint32Array): number {
  const len: number[] = [];
  for (let b = 0; b < bonds.length; b += 2) {
    const i = 3 * bonds[b], j = 3 * bonds[b + 1];
    const d = Math.hypot(p[i] - p[j], p[i + 1] - p[j + 1], p[i + 2] - p[j + 2]);
    if (d > 0) len.push(d);
  }
  if (!len.length) return 1;
  return len.sort((a, b) => a - b)[Math.floor(len.length * 0.1)];
}

/** Index of the energy closest to `e`, on any increasing grid. */
export function nearestIndex(grid: ArrayLike<number>, e: number): number {
  let lo = 0, hi = grid.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (grid[mid] <= e) lo = mid;
    else hi = mid;
  }
  return e - grid[lo] <= grid[hi] - e ? lo : hi;
}
