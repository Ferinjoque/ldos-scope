// Readouts computed from a solved T(E) curve: no extra solving needed.

/** Boltzmann constant, eV per kelvin. */
export const KB = 8.617333e-5;
/** Current for T = 1 across a 1 eV window, microamps: 2e/h times 1 eV. */
const I_PER_EV = 77.48092;

/**
 * T(E) at energy e by linear interpolation on a uniform grid, NaN where a
 * neighbouring point is not solved yet.
 */
export function sample(grid: Float64Array, t: ArrayLike<number>, e: number): number {
  const n = grid.length;
  const h = (grid[n - 1] - grid[0]) / (n - 1);
  const x = (e - grid[0]) / h;
  if (x <= 0) return t[0];
  if (x >= n - 1) return t[n - 1];
  const i = Math.floor(x);
  const f = x - i;
  return t[i] * (1 - f) + t[i + 1] * f;
}

/** -df/dE for a Fermi function at mu and kT, per eV. */
function thermal(e: number, mu: number, kt: number): number {
  const x = (e - mu) / kt;
  if (Math.abs(x) > 40) return 0;
  const c = Math.cosh(x / 2);
  return 1 / (4 * kt * c * c);
}

function fermi(e: number, mu: number, kt: number): number {
  if (kt <= 0) return e < mu ? 1 : e > mu ? 0 : 0.5;
  const x = (e - mu) / kt;
  if (x > 40) return 0;
  if (x < -40) return 1;
  return 1 / (1 + Math.exp(x));
}

/** Trapezoid rule over [lo, hi] at a quarter of the grid step or a tenth of kT. */
function integrate(grid: Float64Array, kt: number, lo: number, hi: number, f: (e: number) => number): number {
  const h = (grid[grid.length - 1] - grid[0]) / (grid.length - 1);
  const target = Math.min(h / 4, kt > 0 ? kt / 10 : h / 4);
  const n = Math.max(1, Math.ceil((hi - lo) / target));
  const de = (hi - lo) / n;
  let s = 0;
  for (let k = 0; k <= n; k++) {
    const v = f(lo + k * de);
    if (Number.isNaN(v)) return NaN;
    s += k === 0 || k === n ? v / 2 : v;
  }
  return s * de;
}

/**
 * Linear-response conductance at the Fermi energy mu and temperature,
 * in units of the conductance quantum 2e^2/h. NaN while the window is not solved.
 */
export function conductance(grid: Float64Array, t: ArrayLike<number>, mu: number, kelvin: number): number {
  const kt = KB * kelvin;
  if (kt <= 0) return sample(grid, t, mu);
  return integrate(grid, kt, mu - 30 * kt, mu + 30 * kt, (e) => {
    const w = thermal(e, mu, kt);
    return w < 1e-12 ? 0 : w * sample(grid, t, e);
  });
}

/**
 * Current at a symmetric bias V (mu_L = mu + V/2, mu_R = mu - V/2), microamps.
 * The potential drop inside the device is not modelled: T(E) is the
 * zero-bias curve.
 */
export function current(grid: Float64Array, t: ArrayLike<number>, mu: number, bias: number, kelvin: number): number {
  if (bias <= 0) return 0;
  const kt = KB * kelvin;
  const lo = mu - bias / 2 - 30 * kt;
  const hi = mu + bias / 2 + 30 * kt;
  // At zero temperature the window is sharp: integrate T over it directly.
  if (kt <= 0) return integrate(grid, kt, lo, hi, (e) => sample(grid, t, e)) * I_PER_EV;
  const s = integrate(grid, kt, lo, hi, (e) => {
    const w = fermi(e, mu + bias / 2, kt) - fermi(e, mu - bias / 2, kt);
    return w < 1e-12 ? 0 : w * sample(grid, t, e);
  });
  return s * I_PER_EV;
}

/** The thermally smeared curve G(mu) over the whole grid, for drawing. */
export function smeared(grid: Float64Array, t: ArrayLike<number>, kelvin: number): Float64Array {
  const out = new Float64Array(grid.length);
  for (let i = 0; i < grid.length; i++) out[i] = conductance(grid, t, grid[i], kelvin);
  return out;
}

/** Fano factor sum T(1-T) / sum T from the transmission eigenvalues. */
export function fano(channels: ArrayLike<number>): number {
  let a = 0;
  let b = 0;
  for (let i = 0; i < channels.length; i++) {
    a += channels[i] * (1 - channels[i]);
    b += channels[i];
  }
  // Rounding can put an open channel a hair above 1.
  return b > 0 ? Math.max(0, a / b) : NaN;
}

/** Whether the lead has a band at energy e. `bands` is nk rows of energies, as drawn. */
export function leadOpen(bands: ArrayLike<number>, nk: number, e: number): boolean {
  const nb = bands.length / nk;
  for (let b = 0; b < nb; b++) {
    let lo = Infinity, hi = -Infinity;
    for (let k = 0; k < nk; k++) {
      lo = Math.min(lo, bands[k * nb + b]);
      hi = Math.max(hi, bands[k * nb + b]);
    }
    if (lo <= e && e <= hi) return true;
  }
  return false;
}

/** Running mean, spread and mean of ln T over disorder samples, per energy. */
export class Ensemble {
  readonly n: Float64Array;
  readonly sum: Float64Array;
  readonly sq: Float64Array;
  readonly log: Float64Array;

  constructor(size: number) {
    this.n = new Float64Array(size);
    this.sum = new Float64Array(size);
    this.sq = new Float64Array(size);
    this.log = new Float64Array(size);
  }

  add(i: number, t: number) {
    this.n[i] += 1;
    this.sum[i] += t;
    this.sq[i] += t * t;
    // A sample that blocks completely has no ln T, and so no localisation length.
    this.log[i] += t > 0 ? Math.log(t) : NaN;
  }

  mean(i: number): number {
    return this.n[i] ? this.sum[i] / this.n[i] : NaN;
  }

  spread(i: number): number {
    const k = this.n[i];
    if (k < 2) return NaN;
    const m = this.sum[i] / k;
    return Math.sqrt(Math.max(0, this.sq[i] / k - m * m));
  }

  meanLog(i: number): number {
    return this.n[i] ? this.log[i] / this.n[i] : NaN;
  }

  /** Samples finished at every energy. */
  complete(): number {
    let m = Infinity;
    for (let i = 0; i < this.n.length; i++) m = Math.min(m, this.n[i]);
    return Number.isFinite(m) ? m : 0;
  }
}

/**
 * Localisation length from <ln T> = -2L / xi, nanometres. Only meaningful
 * deep in the localised regime, so it returns NaN while <ln T> > -1.
 */
export function localisation(meanLog: number, lengthAngstrom: number): number {
  if (!(meanLog < -1)) return NaN;
  return (-2 * lengthAngstrom) / meanLog / 10;
}

/**
 * Linear interpolation of a curve sampled on `from` (ascending) onto `to`.
 * Points outside the sampled range, or next to a missing value, are NaN.
 */
export function resample(from: ArrayLike<number>, values: ArrayLike<number>, to: ArrayLike<number>): Float64Array {
  const out = new Float64Array(to.length).fill(NaN);
  const n = from.length;
  if (n < 2) return out;
  let j = 0;
  for (let i = 0; i < to.length; i++) {
    const e = to[i];
    if (e < from[0] || e > from[n - 1]) continue;
    while (j < n - 2 && from[j + 1] < e) j++;
    const a = values[j];
    const b = values[j + 1];
    if (Number.isNaN(a) || Number.isNaN(b)) continue;
    const t = (e - from[j]) / (from[j + 1] - from[j]);
    out[i] = a + t * (b - a);
  }
  return out;
}
