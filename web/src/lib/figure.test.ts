import { describe, expect, it } from 'vitest';
import { figure, fitAxis, scaleDigits } from './figure';

describe('figure', () => {
  it.each([
    [1, 2, '1.00'], [0.0104, 2, '0.01'], [0, 2, '0.00'], [-0.3, 2, '−0.30'],
    [1.7e-19, 2, '1.7e−19'], [0.0004, 3, '4.0e−4'], [-2e-5, 3, '−2.0e−5'],
  ])('%f with %i decimals reads %s', (v, d, text) => expect(figure(v, d)).toBe(text));
});

describe('scaleDigits', () => {
  it.each([0.0125, 0.034, 0.34, 2.4, 25])('gives a scale to %f different labels', (max) => {
    const d = scaleDigits(max);
    expect((max / 2).toFixed(d)).not.toBe(max.toFixed(d));
    expect((max / 2).toFixed(d)).not.toBe((0).toFixed(d));
  });
});

describe('fitAxis', () => {
  it.each([
    [0, 2, 0, 2, 0.5], [0, 1.74, 0, 2, 0.5], [-0.008, 0.026, -0.01, 0.03, 0.01], [0, 0, 0, 0.5, 0.5], [-1, -0.2, -1, 0, 0.5], [0, 37, 0, 40, 10],
  ])('holds %f to %f', (min, max, lo, hi, step) => {
    const a = fitAxis(min, max);
    expect(a.lo).toBeCloseTo(lo, 9);
    expect(a.hi).toBeCloseTo(hi, 9);
    expect(a.step).toBeCloseTo(step, 9);
  });
});

describe('exports and gaps', () => {
  it('keeps the digits of a small transmission in the CSV', async () => {
    const { curvesCsv } = await import('./export');
    const row = curvesCsv(Float64Array.of(0.5), [{ name: 'T', values: [1.7e-19] }], []).split('\n')[1];
    expect(Number(row.split(',')[1])).toBeCloseTo(1.7e-19, 24);
  });

  it('knows whether a lead has a band at an energy', async () => {
    const { leadOpen } = await import('./physics');
    // Two bands at two k points: 0.3 to 1 and -1 to -0.3.
    const bands = [0.3, -0.3, 1, -1];
    expect([0, 0.2, 0.5, -0.9, 1.1].map((e) => leadOpen(bands, 2, e))).toEqual([false, false, true, true, false]);
  });
});
