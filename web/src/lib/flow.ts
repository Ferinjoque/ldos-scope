import type { Geometry } from './solver/geometry';

/**
 * The current through each atom as a vector, x, y, z per atom.
 *
 * Every bond counts with its own direction and length. An atom inside the
 * device passes on what it receives, so half the sum over its bonds is what
 * flows through it. An atom next to a lead has lost the bonds on that side,
 * and there the side that carries more speaks for both, or the current would
 * seem to fade at the ends.
 */
export function atomFlow(g: Pick<Geometry, 'atoms' | 'positions' | 'bonds'>, flow: Float32Array): Float32Array {
  const { positions: p, bonds: b } = g;
  const out = new Float32Array(g.atoms * 3);
  const received = new Float64Array(g.atoms);
  const passed = new Float64Array(g.atoms);
  for (let k = 0; k < flow.length; k++) {
    const i = b[2 * k], j = b[2 * k + 1];
    for (let a = 0; a < 3; a++) {
      const v = flow[k] * (p[3 * j + a] - p[3 * i + a]);
      out[3 * i + a] += v;
      out[3 * j + a] += v;
    }
    const size = Math.abs(flow[k]);
    passed[flow[k] > 0 ? i : j] += size;
    received[flow[k] > 0 ? j : i] += size;
  }
  for (let i = 0; i < g.atoms; i++) {
    const total = received[i] + passed[i];
    const share = total > 0 ? Math.max(received[i], passed[i]) / total : 0;
    for (let a = 0; a < 3; a++) out[3 * i + a] *= share;
  }
  return out;
}
