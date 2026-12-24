/** Fixed decimals, or 1.3e−7 when the value would round to nothing. */
export function figure(v: number, digits: number): string {
  const sign = v < 0 ? '−' : '';
  const a = Math.abs(v);
  if (a === 0 || a >= 0.5 * 10 ** -digits) return sign + a.toFixed(digits);
  const [m, e] = a.toExponential(1).split('e');
  return `${sign}${m}e−${e.slice(1)}`;
}

/** Decimals that show two figures of half the scale, so its labels never repeat. */
export function scaleDigits(max: number): number {
  return Math.min(4, Math.max(0, 1 - Math.floor(Math.log10(max / 2))));
}

export interface Axis {
  lo: number;
  hi: number;
  step: number;
  digits: number;
}

/** A value axis from zero that holds the data, with at most five round ticks. */
export function fitAxis(min: number, max: number): Axis {
  const lo0 = Math.min(0, min);
  const span = Math.max(0, max) - lo0 || 1;
  const ten = 10 ** Math.floor(Math.log10(span / 4));
  const step = [1, 2, 5, 10].map((m) => m * ten).find((s) => span / s <= 4 + 1e-6)!;
  const lo = Math.floor(lo0 / step + 1e-6) * step;
  const hi = Math.max(lo + step, Math.ceil(Math.max(0, max) / step - 1e-6) * step);
  return { lo, hi, step, digits: Math.max(0, -Math.floor(Math.log10(step) + 1e-9)) };
}
