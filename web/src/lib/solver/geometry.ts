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
// Lead bands depend only on the lattice, never on the potential, so a gate or
// disorder change reuses them.
const bandCache = new Map<string, { bands: Float64Array; nk: number }>();

export async function buildGeometry(config: unknown, nk = 81): Promise<Geometry> {
  ready ??= init({ module_or_path: wasmUrl });
  await ready;
  const sim = new Simulation(config);
  try {
    const n = sim.cellSize;
    const key = `${JSON.stringify((config as { lattice: unknown }).lattice)}|${nk}`;
    let bands = bandCache.get(key)?.bands;
    if (!bands) {
      // The solver samples k over [-pi, pi]; bands are even in k, so keep 0..pi.
      bands = sim.bands(2 * nk - 1).slice((nk - 1) * n);
      if (bandCache.size > 24) bandCache.clear();
      bandCache.set(key, { bands, nk });
    }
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
