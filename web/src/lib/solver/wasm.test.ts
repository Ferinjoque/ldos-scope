// Runs the built solver on the exact config object the app sends it, so a
// setting that never arrives fails here.
// @ts-expect-error The app has no Node types. Only this test touches a file.
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { initSync, Simulation } from '../../wasm/negf_wasm.js';
import { defaults, solverConfig, type Params } from '../device';
import { EXAMPLES, exampleState } from '../examples';

beforeAll(() => {
  initSync({ module: readFileSync(new URL('../../wasm/negf_wasm_bg.wasm', import.meta.url)) });
});

const small = { width: 6, length: 10, gate: 0, disorder: 0 };
const T = (p: Params, e: number) => new Simulation(solverConfig(p)).solveTransmission(e);

describe('settings reach the solver', () => {
  const base = { ...defaults('zigzag'), ...small };
  const changes: Partial<Params>[] = [
    { nnn: 0.2 }, { gate: 0.8 }, { disorder: 1 }, { vacancies: 5 }, { roughness: 20 }, { field: 900 }, { removed: [40] }, { width: 9 },
  ];
  // T alone can sit on the same step of the staircase, so compare the first
  // cell's LDOS as well.
  const answer = (p: Params) => {
    const point = new Simulation(solverConfig(p)).solve(2.1);
    return [point.transmission, ...point.takeLdos().slice(0, 12)];
  };
  it.each(changes)('%o changes the answer', (change) => {
    const before = answer(base);
    const moved = answer({ ...base, ...change }).map((v, i) => Math.abs(v - before[i]));
    expect(Math.max(...moved)).toBeGreaterThan(1e-3);
  });

  it('rejects a lattice setting it does not know', () => {
    const config = solverConfig(base);
    expect(() => new Simulation({ ...config, lattice: { ...config.lattice, nnn_hopping: 0.1 } })).toThrow();
  });
});

describe('what the worked examples say', () => {
  const params = (id: string) => exampleState(EXAMPLES.find((x) => x.id === id)!).params;

  it('zigzag: one full channel at zero energy, density on the edges, current in the middle', () => {
    const p = params('edges');
    const sim = new Simulation(solverConfig(p));
    expect(sim.solveTransmission(0)).toBeCloseTo(1, 3);
    const n = sim.cellSize, pos = sim.positions(), bonds = sim.bonds();
    const ldos = sim.solve(0.05).takeLdos(), flow = sim.detail(0.05, -1).takeBondCurrent();
    const width = Math.max(...pos.filter((_, i) => i % 3 === 1));
    const third = (y: number) => Math.min(2, Math.floor((3 * y) / width));
    const density = [0, 0, 0], current = [0, 0, 0];
    for (let i = 20 * n; i < 21 * n; i++) density[third(pos[3 * i + 1])] += ldos[i];
    flow.forEach((j, k) => {
      const a = bonds[2 * k], b = bonds[2 * k + 1];
      if (Math.floor(a / n) === 20 && Math.floor(b / n) === 21) current[third((pos[3 * a + 1] + pos[3 * b + 1]) / 2)] += j;
    });
    expect(density[0]).toBeGreaterThan(2 * density[1]);
    expect(current[1]).toBeGreaterThan(current[0]);
    expect(current[0] + current[1] + current[2]).toBeCloseTo(1, 3);
  });

  it('gate: half the length lets fifteen times more through', () => {
    const p = params('tunnel');
    const ratio = T({ ...p, gateLength: p.gateLength / 2 }, 0.5) / T(p, 0.5);
    expect(ratio).toBeGreaterThan(14);
    expect(ratio).toBeLessThan(16);
  });

  it('vacancy: blocks the channel except from every third row', () => {
    const p = params('vacancy');
    for (let row = 1; row <= 17; row++) {
      const t = T({ ...p, removed: [15 * 34 + 2 * (row - 1)] }, 0);
      if (row % 3 === 0) expect(t).toBeCloseTo(1, 3);
      else expect(t).toBeLessThan(1e-3);
    }
  });

  it('Hall: a plateau of 1 that ends near 1 eV', () => {
    const p = params('hall');
    for (const e of [0.2, 0.6, 0.9]) expect(T(p, e)).toBeCloseTo(1, 2);
    expect(T(p, 1.1)).toBeCloseTo(3, 1);
  });

  it('LDOS is never negative at any energy the page plots', () => {
    for (const id of ['tunnel', 'vacancy', 'edges']) {
      const sim = new Simulation(solverConfig(params(id)));
      for (const e of [-0.5, 0, 0.5]) expect(Math.min(...sim.solve(e).takeLdos())).toBeGreaterThan(-1e-6);
    }
  });
});
