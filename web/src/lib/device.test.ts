import { describe, expect, it } from 'vitest';
import {
  PRESETS,
  clamp,
  coarseToFine,
  defaults,
  energyGrid,
  fromQuery,
  solverConfig,
  toQuery,
  type Kind,
} from './device';

const KINDS: Kind[] = ['zigzag', 'armchair', 'wire'];

describe('coarseToFine', () => {
  it.each([1, 2, 17, 100, 241, 256])('visits every index once for n=%i', (n) => {
    const order = coarseToFine(n);
    expect(order).toHaveLength(n);
    expect([...order].sort((a, b) => a - b)).toEqual(Array.from({ length: n }, (_, i) => i));
  });

  it('starts at 0 and spans the range early', () => {
    const n = 241;
    const head = coarseToFine(n).slice(0, 9);
    expect(head[0]).toBe(0);
    expect(Math.min(...head)).toBe(0);
    expect(head[1]).toBe(n - 1);
  });
});

describe('energyGrid', () => {
  it.each(KINDS)('%s endpoints match the preset window', (kind) => {
    const grid = energyGrid(kind);
    const [lo, hi] = PRESETS[kind].energy;
    expect(grid).toHaveLength(241);
    expect(grid[0]).toBe(lo);
    expect(grid[grid.length - 1]).toBeCloseTo(hi, 12);
  });
});

describe('query round trip', () => {
  it.each(KINDS)('%s defaults', (kind) => {
    const p = defaults(kind);
    const out = fromQuery(toQuery(p, 0.25));
    expect(out.params).toEqual(p);
    expect(out.energy).toBeCloseTo(0.25, 6);
  });

  it.each(KINDS)('%s non-default values', (kind) => {
    const p = {
      ...defaults(kind),
      width: 6,
      length: 33,
      gate: -0.75,
      gateLength: 0.4,
      disorder: 1.45,
      vacancies: 2.5,
      seed: 77,
    };
    if (kind === 'wire') p.height = 3;
    const out = fromQuery(toQuery(p, -1.234));
    expect(out.params).toEqual(p);
    expect(out.energy).toBeCloseTo(-1.234, 6);
  });

  it('omits the energy when absent', () => {
    expect(fromQuery('d=wire').energy).toBeNull();
  });
});

describe('fromQuery with garbage', () => {
  it('falls back to defaults', () => {
    const out = fromQuery('d=banana&width=abc&gate=xyz&seed=&e=nope');
    expect(out.params.kind).toBe('zigzag');
    // Non-numeric width/gate/seed/e: Number('') is 0, so seed clamps to 0 at worst.
    expect(out.params.width).toBe(defaults('zigzag').width);
    expect(out.params.gate).toBe(defaults('zigzag').gate);
    expect(out.energy).toBeNull();
  });

  it('clamps out-of-range values', () => {
    const out = fromQuery('d=armchair&width=999&length=-5&gate=50&gateLength=9&disorder=99&vacancies=-3&seed=-8');
    const pre = PRESETS.armchair;
    expect(out.params.width).toBe(pre.width.max);
    expect(out.params.length).toBe(pre.length.min);
    expect(out.params.gate).toBe(1.5);
    expect(out.params.gateLength).toBe(0.9);
    expect(out.params.disorder).toBe(3);
    expect(out.params.vacancies).toBe(0);
    expect(out.params.seed).toBe(0);
  });

  it('clamp keeps every field in range', () => {
    const c = clamp({ ...defaults('wire'), width: 0, height: 100, length: 1e6, seed: 1e9 });
    expect(c.width).toBe(PRESETS.wire.width.min);
    expect(c.height).toBe(PRESETS.wire.height!.max);
    expect(c.length).toBe(PRESETS.wire.length.max);
    expect(c.seed).toBeLessThan(100000);
  });
});

describe('solverConfig', () => {
  it('emits a null gate when the gate is zero', () => {
    expect(solverConfig({ ...defaults('zigzag'), gate: 0 }).potential.gate).toBeNull();
  });

  it('centres the gate on 0.5 otherwise', () => {
    const g = solverConfig({ ...defaults('armchair'), gate: 0.6, gateLength: 0.3 }).potential.gate!;
    expect(g.height).toBe(0.6);
    expect((g.start + g.end) / 2).toBeCloseTo(0.5, 12);
    expect(g.end - g.start).toBeCloseTo(0.3, 12);
  });

  it('maps the wire to a cubic lattice with height', () => {
    const cfg = solverConfig(defaults('wire'));
    expect(cfg.lattice).toEqual({ kind: 'cubic', width: 5, height: 5 });
  });
});

describe('v2 settings in the URL', () => {
  it('round-trips field, t-prime, roughness, removed atoms and measurement', async () => {
    const { toQuery, fromQuery, defaults } = await import('./device');
    const p = { ...defaults('zigzag'), field: 800, nnn: -0.12, roughness: 20, removed: [5, 300, 41] };
    const m = { temperature: 77, bias: 0.25, samples: 12 };
    const back = fromQuery('?' + toQuery(p, 0.4, m, { v: 'current' }));
    expect(back.params.field).toBe(800);
    expect(back.params.nnn).toBe(-0.12);
    expect(back.params.roughness).toBe(20);
    expect(back.params.removed).toEqual([5, 41, 300]);
    expect(back.measure).toEqual(m);
    expect(back.query.get('v')).toBe('current');
  });

  it('drops removed atoms that fall outside the device', async () => {
    const { fromQuery } = await import('./device');
    // Default zigzag: 28 atoms per cell, 40 cells.
    const back = fromQuery('?d=zigzag&cut=' + [3, 28 * 40, 99999].map((i) => i.toString(36)).join('.'));
    expect(back.params.removed).toEqual([3]);
  });

  it('keeps defaults out of the URL', async () => {
    const { toQuery, defaults } = await import('./device');
    expect(toQuery(defaults('wire'), 0)).toBe('d=wire&e=0.000');
  });
});
