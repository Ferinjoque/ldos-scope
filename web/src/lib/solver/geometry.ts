// The main thread builds the same device once for its atoms, bonds and lead
// bands. Those are cheap; the energy sweep runs in the workers.

import init, { Simulation } from '../../wasm/negf_wasm.js';
import wasmUrl from '../../wasm/negf_wasm_bg.wasm?url';

export interface Geometry {
  atoms: number;
  cellSize: number;
  cells: number;
  positions: Float32Array;
  bonds: Uint32Array;
  vacancies: Uint8Array;
  onsite: Float32Array;
  /** Lead bands at `nk` k points from 0 to pi, row-major (k, band). */
  bands: Float64Array;
  nk: number;
}

let ready: Promise<unknown> | null = null;

export async function buildGeometry(config: unknown, nk = 81): Promise<Geometry> {
  ready ??= init({ module_or_path: wasmUrl });
  await ready;
  const sim = new Simulation(config);
  try {
    // The solver samples k over [-pi, pi]; bands are even in k, so keep 0..pi.
    const full = sim.bands(2 * nk - 1);
    const n = sim.cellSize;
    const bands = full.slice((nk - 1) * n);
    return {
      atoms: sim.atomCount,
      cellSize: n,
      cells: sim.cellCount,
      positions: sim.positions(),
      bonds: sim.bonds(),
      vacancies: sim.vacancies(),
      onsite: sim.onsite(),
      bands,
      nk,
    };
  } finally {
    sim.free();
  }
}
