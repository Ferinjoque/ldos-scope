import { describe, expect, it } from 'vitest';
import { atomFlow } from './flow';

const vec = (v: Float32Array, i: number) => [...v.slice(3 * i, 3 * i + 3)].map((x) => Math.round(x * 1e5) / 1e5 + 0);

describe('atomFlow', () => {
  it('gives a uniform chain the same current everywhere, ends included', () => {
    const g = { atoms: 4, positions: new Float32Array([0, 0, 0, 1, 0, 0, 2, 0, 0, 3, 0, 0]), bonds: new Uint32Array([0, 1, 1, 2, 2, 3]) };
    const f = atomFlow(g as never, new Float32Array([2, 2, 2]));
    for (let i = 0; i < 4; i++) expect(vec(f, i)).toEqual([2, 0, 0]);
  });

  it('does not depend on the order in which a bond names its atoms', () => {
    const g = { atoms: 3, positions: new Float32Array([0, 0, 0, 0, 0, 1, 0, 0, 2]), bonds: new Uint32Array([1, 0, 1, 2]) };
    const f = atomFlow(g as never, new Float32Array([-3, 3]));
    for (let i = 0; i < 3; i++) expect(vec(f, i)).toEqual([0, 0, 3]);
  });

  it('cancels the sideways parts of two equal diagonals', () => {
    const g = { atoms: 3, positions: new Float32Array([0, 0, 0, 1, 1, 0, 1, -1, 0]), bonds: new Uint32Array([0, 1, 0, 2]) };
    expect(vec(atomFlow(g as never, new Float32Array([1, 1])), 0)).toEqual([2, 0, 0]);
  });

  it('leaves an atom without current at zero', () => {
    const g = { atoms: 2, positions: new Float32Array([0, 0, 0, 1, 0, 0]), bonds: new Uint32Array([0, 1]) };
    expect([...atomFlow(g as never, new Float32Array([0]))]).toEqual([0, 0, 0, 0, 0, 0]);
  });
});
