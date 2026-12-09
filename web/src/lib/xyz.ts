// Reads a graphene structure from an .xyz file and places it on a ribbon:
// the nearest zigzag or armchair lattice that covers it, with every site the
// file leaves empty turned into a vacancy. Transport runs along x.

import { buildGeometry } from './solver/geometry';
import { PRESETS, defaults, solverConfig, type Kind } from './device';

export interface Imported {
  kind: Kind;
  width: number;
  length: number;
  removed: number[];
  note: string;
}

const ACC = 1.42;

export function parseXyz(text: string): [number, number, number][] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const rows: { el: string; p: [number, number, number] }[] = [];
  for (const line of lines) {
    const f = line.split(/\s+/);
    if (f.length < 4) continue;
    const [x, y, z] = f.slice(1, 4).map(Number);
    if ([x, y, z].every(Number.isFinite) && /^[A-Za-z]{1,2}\d*$/.test(f[0])) rows.push({ el: f[0].replace(/\d+$/, ''), p: [x, y, z] });
  }
  if (!rows.length) throw new Error('No atoms found. Each line should read: element x y z, in ångström.');
  const carbon = rows.filter((r) => r.el.toUpperCase() === 'C');
  return (carbon.length ? carbon : rows).map((r) => r.p);
}

function nearestDistance(pts: [number, number, number][], i: number): number {
  let best = Infinity;
  for (let j = 0; j < pts.length; j++) {
    if (j === i) continue;
    const d = Math.hypot(pts[j][0] - pts[i][0], pts[j][1] - pts[i][1], pts[j][2] - pts[i][2]);
    if (d < best) best = d;
  }
  return best;
}

/** Bucketed lookup of lattice sites, half an ångström per bucket. */
class Sites {
  private map = new Map<string, number[]>();
  constructor(private pos: Float32Array) {
    for (let i = 0; i < pos.length / 3; i++) {
      const k = this.key(pos[3 * i], pos[3 * i + 1]);
      (this.map.get(k) ?? this.map.set(k, []).get(k)!).push(i);
    }
  }
  private key(x: number, y: number) {
    return `${Math.round(x * 2)}|${Math.round(y * 2)}`;
  }
  find(x: number, y: number, tol = 0.35): number {
    const cx = Math.round(x * 2), cy = Math.round(y * 2);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const i of this.map.get(`${cx + dx}|${cy + dy}`) ?? [])
          if (Math.hypot(this.pos[3 * i] - x, this.pos[3 * i + 1] - y) < tol) return i;
    return -1;
  }
}

async function positions(kind: Kind, width: number, cells: number) {
  const g = await buildGeometry(solverConfig({ ...defaults(kind), gate: 0, disorder: 0, width, length: cells }), 2);
  return g.positions;
}

function extent(pos: Float32Array, axis: number) {
  let lo = Infinity, hi = -Infinity;
  for (let i = axis; i < pos.length; i += 3) {
    lo = Math.min(lo, pos[i]);
    hi = Math.max(hi, pos[i]);
  }
  return { lo, hi, span: hi - lo };
}

export async function importXyz(text: string): Promise<Imported> {
  let pts = parseXyz(text);
  if (pts.length < 4) throw new Error('The file needs at least four atoms.');
  if (pts.length > 20000) throw new Error('The file has more than 20,000 atoms, too many for the browser solver.');

  // Bond length from the median nearest-neighbour distance, then scaled to graphene's.
  const probe = Array.from({ length: Math.min(200, pts.length) }, (_, k) => Math.floor((k * pts.length) / Math.min(200, pts.length)));
  const d = probe.map((i) => nearestDistance(pts, i)).sort((a, b) => a - b)[probe.length >> 1];
  if (!(d > 0.5 && d < 3)) throw new Error('Could not find a bond length. Is this a carbon sheet in ångström?');
  const s = ACC / d;
  pts = pts.map(([x, y, z]) => [x * s, y * s, z * s]);
  const zs = extent(Float32Array.from(pts.flat()), 2);
  if (zs.span > 1) throw new Error('The atoms are not flat. Only single-layer graphene in the x-y plane can be read.');

  // Zigzag ribbons along x have bonds along y; armchair ribbons have bonds along x.
  let alongX = 0, alongY = 0;
  for (const i of probe) {
    for (let j = 0; j < pts.length; j++) {
      const dx = pts[j][0] - pts[i][0], dy = pts[j][1] - pts[i][1];
      if (Math.abs(Math.hypot(dx, dy) - ACC) > 0.15) continue;
      if (Math.abs(dy) < 0.15) alongX++;
      if (Math.abs(dx) < 0.15) alongY++;
    }
  }
  if (!alongX && !alongY) throw new Error('No bonds run along x or y. Rotate the sheet so transport runs along x.');
  const kind: Kind = alongY >= alongX ? 'zigzag' : 'armchair';
  const pre = PRESETS[kind];

  const flat = Float32Array.from(pts.flat());
  const ix = extent(flat, 0), iy = extent(flat, 1);

  // Width: the narrowest ribbon whose height covers the file's.
  const h2 = extent(await positions(kind, pre.width.min, 1), 1).span;
  const h3 = extent(await positions(kind, pre.width.min + 1, 1), 1).span;
  const width = pre.width.min + Math.max(0, Math.ceil((iy.span - h2) / (h3 - h2) - 0.2));
  if (width > pre.width.max) throw new Error(`The sheet is ${(iy.span / 10).toFixed(1)} nm wide, wider than the ${pre.width.max}-row limit.`);

  // Length: whole cells along x.
  const one = extent(await positions(kind, width, 1), 0).span;
  const period = extent(await positions(kind, width, 2), 0).span - one;
  const length = Math.max(pre.length.min, Math.round((ix.span - one) / period) + 1);
  if (length > pre.length.max) throw new Error(`The sheet is ${(ix.span / 10).toFixed(1)} nm long, longer than the ${pre.length.max}-cell limit.`);

  const lattice = await positions(kind, width, length);
  const lx = extent(lattice, 0), ly = extent(lattice, 1);
  const sites = new Sites(lattice);

  // Line the sheet up on the lattice: try each site in the first cell as the
  // home of the file's leftmost atom, and keep the shift that matches most.
  const left = pts.reduce((a, p) => (p[0] < a[0] ? p : a));
  let best = { dx: 0, dy: 0, hits: -1 };
  for (let i = 0; i < lattice.length / 3; i++) {
    if (lattice[3 * i] > lx.lo + period) continue;
    const dx = lattice[3 * i] - left[0];
    const dy = lattice[3 * i + 1] - left[1] + 0;
    if (Math.abs(iy.lo + dy - ly.lo) > ly.span) continue;
    let hits = 0;
    for (let k = 0; k < pts.length; k += Math.max(1, Math.floor(pts.length / 400))) if (sites.find(pts[k][0] + dx, pts[k][1] + dy) >= 0) hits++;
    if (hits > best.hits) best = { dx, dy, hits };
  }

  const used = new Uint8Array(lattice.length / 3);
  let off = 0;
  for (const p of pts) {
    const i = sites.find(p[0] + best.dx, p[1] + best.dy);
    if (i >= 0) used[i] = 1;
    else off++;
  }
  if (off > pts.length / 2) throw new Error('Most atoms do not sit on a graphene lattice. Check the file is a flat graphene sheet.');
  const removed: number[] = [];
  used.forEach((u, i) => u || removed.push(i));

  const what = kind === 'zigzag' ? 'zigzag chains' : 'dimer lines';
  const parts = [
    `Read ${pts.length - off} atoms as ${kind === "armchair" ? "an" : "a"} ${kind} ribbon, ${width} ${what} by ${length} cells.`,
    removed.length ? `${removed.length} empty sites are vacancies.` : '',
    off ? `${off} atoms off the lattice were skipped.` : '',
    'Full ribbons serve as the leads.',
  ];
  return { kind, width, length, removed, note: parts.filter(Boolean).join(' ') };
}
