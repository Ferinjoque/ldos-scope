import { describe, expect, it } from 'vitest';
import { LUT_LINEAR, colourScale, sharedScale, cssGradient } from './colormap';

describe('LUT_LINEAR', () => {
  it('has 256 rgb entries in [0, 1]', () => {
    expect(LUT_LINEAR).toHaveLength(256 * 3);
    for (const v of LUT_LINEAR) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it('lightness strictly decreases from first to last entry', () => {
    const lum = (i: number) =>
      0.2126 * LUT_LINEAR[i * 3] + 0.7152 * LUT_LINEAR[i * 3 + 1] + 0.0722 * LUT_LINEAR[i * 3 + 2];
    for (let i = 1; i < 256; i++) {
      expect(lum(i), `index ${i}`).toBeLessThan(lum(i - 1));
    }
  });
});

describe('cssGradient', () => {
  it('returns a linear-gradient string', () => {
    expect(cssGradient()).toMatch(/^linear-gradient\(to right, rgb\(/);
    expect(cssGradient('to top')).toMatch(/^linear-gradient\(to top, /);
  });
});


// The full sort, as a reference for colourScale.
function reference(values: ArrayLike<number>, vacancies: ArrayLike<number>): number {
  const live: number[] = [];
  for (let i = 0; i < values.length; i++) if (!vacancies[i]) live.push(values[i]);
  if (!live.length) return 0;
  live.sort((a, b) => a - b);
  return Math.max(live[Math.min(live.length - 1, Math.floor(live.length * 0.99))], 2.2 * live[Math.floor(live.length / 2)]);
}

function rng(seed: number) {
  return () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
}

describe('colourScale', () => {
  it('matches the sort-based definition on random LDOS of many sizes', () => {
    const r = rng(7);
    for (const n of [1, 2, 3, 10, 99, 100, 101, 1000, 16000]) {
      const values = Float32Array.from({ length: n }, () => (r() < 0.05 ? r() * 40 : r() * 0.3));
      const vac = Uint8Array.from({ length: n }, () => (r() < 0.1 ? 1 : 0));
      expect(colourScale(values, vac)).toBe(reference(values, vac));
    }
  });

  it('leaves vacancies out, however large their value', () => {
    const values = new Float32Array([0.1, 0.1, 0.1, 1e5]);
    expect(colourScale(values, new Uint8Array([0, 0, 0, 1]))).toBeCloseTo(0.22, 6);
  });

  it('is 0 when every atom is a vacancy or there are none', () => {
    expect(colourScale(new Float32Array([3, 4]), new Uint8Array([1, 1]))).toBe(0);
    expect(colourScale(new Float32Array(0), new Uint8Array(0))).toBe(0);
  });

  it('lets a localised peak saturate while a uniform spread sits mid-scale', () => {
    const uniform = new Float32Array(1000).fill(0.5);
    expect(colourScale(uniform, new Uint8Array(1000))).toBeCloseTo(1.1, 6);
    const edge = new Float32Array(1000).fill(0.01);
    edge.fill(2, 0, 20);
    expect(colourScale(edge, new Uint8Array(1000))).toBe(2);
  });

  it('remembers the answer per array', () => {
    const values = new Float32Array([1, 2, 3]);
    const vac = new Uint8Array(3);
    const first = colourScale(values, vac);
    values[0] = 100; // mutating is not how the app uses it; the cache shows
    expect(colourScale(values, vac)).toBe(first);
  });
});

describe('sharedScale', () => {
  it('takes the densest energy', () => {
    expect(sharedScale([0, 0.04, 0.11, 0.07])).toBe(0.11);
    expect(sharedScale([0.01, 0.01, 0.5])).toBe(0.5); // a sharp resonance counts
  });
  it('is not set by an energy on a band edge', () => {
    expect(sharedScale([0, 0.04, 0.11, 0.07, 9.6e5])).toBe(0.11);
    expect(sharedScale([0.04, 9.6e5])).toBe(0.04);
  });
  it('is 0 for a result with no states', () => {
    expect(sharedScale([0, 0])).toBe(0);
    expect(sharedScale([])).toBe(0);
  });
});
