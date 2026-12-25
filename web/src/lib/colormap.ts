// The LDOS colormap: paper, coral, deep coral, ink. Lightness falls the whole
// way, so the map still reads in greyscale and for colour-blind viewers.

type Lch = [number, number, number];

export const STOPS: { at: number; lch: Lch }[] = [
  { at: 0, lch: [0.975, 0.006, 70] },
  { at: 0.38, lch: [0.8, 0.1, 38] },
  { at: 0.62, lch: [0.62, 0.165, 30] },
  { at: 0.84, lch: [0.42, 0.11, 28] },
  { at: 1, lch: [0.22, 0.02, 38] },
];

function toOklab([l, c, h]: Lch): [number, number, number] {
  const r = (h * Math.PI) / 180;
  return [l, c * Math.cos(r), c * Math.sin(r)];
}

function oklabToLinearSrgb([l, a, b]: [number, number, number]): [number, number, number] {
  const l_ = l + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = l - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = l - 0.0894841775 * a - 1.291485548 * b;
  const L = l_ ** 3, M = m_ ** 3, S = s_ ** 3;
  return [
    4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
    -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
    -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S,
  ];
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const encode = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

const SIZE = 256;

/** Linear-sRGB lookup, three floats per entry, for WebGL instance colours. */
export const LUT_LINEAR = new Float32Array(SIZE * 3);
/** sRGB lookup as CSS strings, for the colour bar. */
export const LUT_CSS: string[] = [];

for (let i = 0; i < SIZE; i++) {
  const t = i / (SIZE - 1);
  let k = 0;
  while (k < STOPS.length - 2 && t > STOPS[k + 1].at) k++;
  const a = STOPS[k], b = STOPS[k + 1];
  const f = (t - a.at) / (b.at - a.at);
  const la = toOklab(a.lch), lb = toOklab(b.lch);
  const lab: [number, number, number] = [0, 1, 2].map((j) => la[j] + (lb[j] - la[j]) * f) as never;
  const rgb = oklabToLinearSrgb(lab).map(clamp01);
  LUT_LINEAR.set(rgb, i * 3);
  const s = rgb.map((v) => Math.round(255 * encode(v)));
  LUT_CSS.push(`rgb(${s[0]} ${s[1]} ${s[2]})`);
}

export function lutIndex(t: number): number {
  return Math.round(clamp01(t) * (SIZE - 1));
}

/** CSS gradient through the map, for the colour bar. */
export function cssGradient(direction = 'to right'): string {
  const steps = 16;
  const parts: string[] = [];
  for (let i = 0; i <= steps; i++) parts.push(`${LUT_CSS[lutIndex(i / steps)]} ${((100 * i) / steps).toFixed(1)}%`);
  return `linear-gradient(${direction}, ${parts.join(', ')})`;
}

const scales = new WeakMap<ArrayLike<number>, number>();

/**
 * Top of the colour scale for one set of atom values: the 99th percentile,
 * but never below 2.2 times the median. A localised state (an edge, a
 * vacancy) saturates to ink while the bulk stays light; a uniform spread
 * lands mid-scale. Vacancies are left out. Remembered per array, so moving
 * back to an energy already seen costs nothing.
 */
export function colourScale(values: ArrayLike<number> & object, vacancies: ArrayLike<boolean | number>): number {
  const known = scales.get(values);
  if (known !== undefined) return known;
  const live = new Float64Array(values.length);
  let n = 0;
  for (let i = 0; i < values.length; i++) if (!vacancies[i]) live[n++] = values[i];
  let max = 0;
  if (n) {
    // A typed array sorts numerically, natively, with no comparator calls.
    const sorted = live.subarray(0, n).sort();
    max = Math.max(sorted[Math.min(n - 1, Math.floor(n * 0.99))], 2.2 * sorted[Math.floor(n / 2)]);
  }
  scales.set(values, max);
  return max;
}

/**
 * One top for every energy of a result, the largest of their own. At an exact
 * band edge the density diverges and would leave every other energy blank, so
 * energies over 100 times the median one are left out.
 */
export function sharedScale(tops: number[]): number {
  const lit = tops.filter((t) => t > 0).sort((a, b) => a - b);
  const limit = 100 * (lit[Math.floor((lit.length - 1) / 2)] ?? 0);
  return lit.filter((t) => t <= limit).at(-1) ?? 0;
}
