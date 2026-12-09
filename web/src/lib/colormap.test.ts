import { describe, expect, it } from 'vitest';
import { LUT_LINEAR, cssGradient } from './colormap';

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
