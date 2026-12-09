import { describe, expect, it, vi } from 'vitest';

// The pool module imports a Vite worker; the scheduling rule under test is
// static and never starts one.
vi.mock('./worker.ts?worker', () => ({ default: class {} }));
const { SolverPool } = await import('./pool');
type Task = import('./pool').Task;

const solve = (index: number): Task => ({ type: 'solve', index });

describe('SolverPool.pick', () => {
  it('gives each worker the energies it owns, in queue order', () => {
    const q = [0, 1, 2, 3, 4, 5, 6, 7].map(solve);
    expect(SolverPool.pick(q, 0, 4, null)).toBe(0);
    expect(SolverPool.pick(q, 1, 4, null)).toBe(1);
    expect(SolverPool.pick(q, 3, 4, null)).toBe(3);
  });

  it('keeps an energy on the same worker on every sweep', () => {
    // Drain a coarse-to-fine order twice with three workers taking turns and
    // record who solved each energy.
    const order = [0, 240, 120, 60, 180, 30, 90, 150, 210, 15, 45, 75];
    const owner = new Map<number, Set<number>>();
    for (let sweep = 0; sweep < 2; sweep++) {
      const q = order.map(solve);
      let w = 0;
      while (q.length) {
        const at = SolverPool.pick(q, w, 3, null);
        const [t] = q.splice(at, 1);
        if (!owner.has(t.index)) owner.set(t.index, new Set());
        owner.get(t.index)!.add(w);
        w = (w + 1) % 3;
      }
    }
    // Most energies stay home; the rest are taken by an idle worker.
    const stayed = [...owner.values()].filter((s) => s.size === 1).length;
    expect(stayed).toBeGreaterThanOrEqual(order.length - 2);
  });

  it('never leaves a worker idle while work waits', () => {
    const q = [4, 8, 12].map(solve); // all owned by worker 0 of 4
    expect(SolverPool.pick(q, 3, 4, null)).toBe(0);
  });

  it('sends details and urgent energies to the first free worker', () => {
    const detail: Task = { type: 'detail', index: 5, channel: 0 };
    expect(SolverPool.pick([detail, solve(2)], 2, 4, null)).toBe(0);
    const urgent = solve(7);
    expect(SolverPool.pick([urgent, solve(2)], 2, 4, urgent)).toBe(0);
  });

  it('reports an empty queue', () => {
    expect(SolverPool.pick([], 0, 4, null)).toBe(-1);
  });
});
