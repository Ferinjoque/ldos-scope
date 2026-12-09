// Times the WASM solver in Node on the same devices as the native benchmark.
import { readFileSync } from 'node:fs';
import { initSync, Simulation } from '../src/wasm/negf_wasm.js';

initSync({ module: readFileSync(new URL('../src/wasm/negf_wasm_bg.wasm', import.meta.url)) });

const potential = { gate: { start: 0.4, end: 0.6, height: 0.3, smoothing: 2 }, disorder: 0.2, seed: 1 };
const cases = [
  ['zigzag N=20 x 100', { kind: 'zigzag', width: 20 }, 100, 200, [-3, 3]],
  ['armchair N=32 x 60', { kind: 'armchair', width: 32 }, 60, 200, [-3, 3]],
  ['cubic 10x10 x 50', { kind: 'cubic', width: 10, height: 10 }, 50, 100, [-6, 6]],
];
for (const [name, lattice, cells, nE, [lo, hi]] of cases) {
  const sim = new Simulation({ lattice, cells, potential });
  const t0 = performance.now();
  let sum = 0;
  for (let i = 0; i < nE; i++) {
    const p = sim.solve(lo + ((hi - lo) * i) / (nE - 1));
    sum += p.transmission;
    p.free();
  }
  const dt = (performance.now() - t0) / 1000;
  console.log(`${name}: ${sim.atomCount} atoms, ${nE} energies in ${dt.toFixed(2)} s, ${((1000 * dt) / nE).toFixed(1)} ms each (sum T ${sum.toFixed(1)})`);
  sim.free();
}
