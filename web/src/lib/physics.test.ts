import { describe, expect, it } from 'vitest';
import { conductance, current, fano, localisation, sample, Ensemble, KB, resample } from './physics';

const grid = Float64Array.from({ length: 241 }, (_, i) => -3 + (6 * i) / 240);
const step = grid.map((e) => (e > 0 ? 1 : 0));
const flat = grid.map(() => 2);

describe('thermal readouts', () => {
  it('reduces to T(E) at zero temperature', () => {
    expect(conductance(grid, flat, 0.3, 0)).toBeCloseTo(2, 12);
    expect(sample(grid, step, 0.0125)).toBeCloseTo(0.5, 12);
  });

  it('gives half a step at the step edge when warm', () => {
    // Linear interpolation puts the step edge halfway between grid points.
    expect(conductance(grid, step, 0.0125, 300)).toBeCloseTo(0.5, 2);
    // Far above the step the curve is flat, so smearing changes nothing.
    expect(conductance(grid, step, 1, 300)).toBeCloseTo(1, 6);
  });

  it('smears a step over a few kT', () => {
    const kt = KB * 300;
    const g = conductance(grid, step, 0.0125 + 2 * kt, 300);
    expect(g).toBeGreaterThan(0.8);
    expect(g).toBeLessThan(0.95);
  });

  it('gives Landauer current for a flat T', () => {
    // I = (2e/h) T V: 77.48 uA per volt per channel.
    expect(current(grid, flat, 0, 0.1, 0)).toBeCloseTo(2 * 0.1 * 77.48092, 1);
    expect(current(grid, flat, 0, 0.1, 300)).toBeCloseTo(2 * 0.1 * 77.48092, 1);
    expect(current(grid, flat, 0, 0, 300)).toBe(0);
  });

  it('returns NaN while the window is unsolved', () => {
    const holes = Float64Array.from(flat);
    holes[120] = NaN;
    expect(conductance(grid, holes, 0, 300)).toBeNaN();
  });
});

describe('noise and averaging', () => {
  it('fano factor', () => {
    expect(fano([1, 1])).toBe(0);
    expect(fano([1 + 1e-12, 1])).toBe(0);
    expect(fano([0.5])).toBeCloseTo(0.5);
    expect(fano([])).toBeNaN();
  });

  it('ensemble mean and spread', () => {
    const e = new Ensemble(2);
    e.add(0, 1);
    e.add(0, 3);
    expect(e.mean(0)).toBe(2);
    expect(e.spread(0)).toBe(1);
    expect(e.complete()).toBe(0);
    e.add(1, 1);
    expect(e.complete()).toBe(1);
  });

  it('localisation length only when localised', () => {
    expect(localisation(-0.5, 100)).toBeNaN();
    expect(localisation(-4, 400)).toBeCloseTo(20, 9);
  });
});

describe('resample', () => {
  const from = Float64Array.from({ length: 7 }, (_, i) => -3 + i); // -3..3
  const line = from.map((e) => 2 * e + 1);

  it('reproduces a straight line exactly at any energy inside the range', () => {
    const to = Float64Array.from([-3, -2.5, -0.1, 0, 1.75, 3]);
    const out = resample(from, line, to);
    to.forEach((e, i) => expect(out[i]).toBeCloseTo(2 * e + 1, 12));
  });

  it('is the identity on the same grid', () => {
    expect(Array.from(resample(from, line, from))).toEqual(Array.from(line));
  });

  it('leaves energies outside the pinned range blank', () => {
    const out = resample(from, line, Float64Array.from([-6, -3.01, 3.01, 6]));
    expect(Array.from(out).every(Number.isNaN)).toBe(true);
  });

  it('does not bridge a missing value', () => {
    const gappy = line.slice();
    gappy[3] = NaN; // e = 0
    const out = resample(from, gappy, Float64Array.from([-0.5, 0.5, 1.5]));
    expect(Number.isNaN(out[0])).toBe(true);
    expect(Number.isNaN(out[1])).toBe(true);
    expect(out[2]).toBeCloseTo(4, 12);
  });

  it('maps a ribbon grid onto the wider wire grid, blank outside the ribbon range', () => {
    const ribbon = Float64Array.from({ length: 241 }, (_, i) => -3 + (6 * i) / 240);
    const wire = Float64Array.from({ length: 241 }, (_, i) => -6.5 + (13 * i) / 240);
    const t = ribbon.map((e) => 0.5 * e * e);
    const there = resample(ribbon, t, wire);
    wire.forEach((e, i) => {
      if (e < -3 || e > 3) expect(Number.isNaN(there[i])).toBe(true);
      // Linear interpolation of a parabola on a 0.025 eV grid errs by under h^2/8.
      else expect(Math.abs(there[i] - 0.5 * e * e)).toBeLessThan(0.025 ** 2 / 8 + 1e-12);
    });
  });

  it('copes with grids too short to interpolate', () => {
    expect(Number.isNaN(resample([0], [1], [0])[0])).toBe(true);
    expect(resample([], [], [0, 1]).length).toBe(2);
  });
});
