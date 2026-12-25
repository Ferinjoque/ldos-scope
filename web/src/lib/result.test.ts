import { describe, expect, it } from 'vitest';
import majorana from '../results/majorana.json?raw';
import ring from '../results/ring.json?raw';
import { nearestIndex, parseResult } from './result';

const pack = (a: Float32Array | Uint32Array) => btoa(String.fromCharCode(...new Uint8Array(a.buffer)));
const base = {
  format: 'ldos-scope-result',
  version: 1,
  energies: [0, 1, 3],
  curve: [0, 1, 2],
  positions: pack(Float32Array.of(0, 0, 0, 5, 0, 0)),
  bonds: pack(Uint32Array.of(0, 1)),
  ldos: pack(Float32Array.of(1, 2, 3, 4, 5, 6)),
};
const read = (change = {}) => parseResult(JSON.stringify({ ...base, ...change }));

describe('parseResult', () => {
  it('reads the arrays and keeps the true distances', () => {
    const r = read();
    expect(Array.from(r.ldos[1])).toEqual([3, 4]);
    expect(Array.from(r.dos)).toEqual([3, 7, 11]);
    expect(r.flat).toBe(true);
    expect(r.geometry.positions[3]).toBeCloseTo(1.42, 5);
    expect(r.geometry.positions[3] * r.lengthScale).toBeCloseTo(5, 5);
    expect(r.current).toBeNull();
  });

  it.each([
    ['another JSON file', { format: 'x' }, /not a result file/],
    ['a newer version', { version: 2 }, /version 2/],
    ['energies out of order', { energies: [0, 3, 1] }, /do not increase/],
    ['a short LDOS', { ldos: pack(Float32Array.of(1, 2)) }, /LDOS data has 2 values, expected 6/],
    ['a bond to nowhere', { bonds: pack(Uint32Array.of(0, 7)) }, /does not exist/],
    ['values that are not numbers', { ldos: pack(Float32Array.of(1, 2, NaN, 4, 5, 6)) }, /not numbers/],
    ['a short curve', { curve: [1] }, /differ in length/],
    ['onsite values of the wrong type', { onsite: [1, 2] }, /onsite data is not base64/],
  ])('refuses %s', (_name, change, message) => {
    expect(() => read(change)).toThrow(message);
  });

  it('refuses text that is not JSON', () => expect(() => parseResult('C 0 0 0')).toThrow(/not a result file/));
});

describe('the bundled Kwant results', () => {
  it('the Majorana wire has a 2 e²/h peak at zero energy with its density at the ends', () => {
    const r = parseResult(majorana);
    const i = nearestIndex(r.energies, 0);
    expect(r.curve[i]).toBeCloseTo(2, 3);
    const x = (k: number) => r.geometry.positions[3 * k] * r.lengthScale;
    let ends = 0, middle = 0;
    r.ldos[i].forEach((v, k) => (x(k) < 10 || x(k) > 69 ? (ends += v) : x(k) > 30 && x(k) < 50 ? (middle += v) : 0));
    expect(ends).toBeGreaterThan(1000 * middle);
  });

  it('the ring carries the same current through every cut', () => {
    const r = parseResult(ring);
    const { positions: p, bonds: b } = r.geometry;
    for (const i of [20, 60, 100])
      for (const cut of [-5.5, 0.5, 5.5]) {
        let sum = 0;
        for (let k = 0; k < b.length / 2; k++) {
          const a = p[3 * b[2 * k]] * r.lengthScale - cut, c = p[3 * b[2 * k + 1]] * r.lengthScale - cut;
          if (a * c < 0) sum += a < c ? r.current![i][k] : -r.current![i][k];
        }
        expect(sum).toBeCloseTo(r.curve[i], 3);
      }
  });
});

describe('nearestIndex', () => {
  it('works on an uneven grid', () => {
    const g = [0, 1, 3, 10];
    expect([-5, 0.4, 0.6, 2.1, 6, 7, 99].map((e) => nearestIndex(g, e))).toEqual([0, 0, 1, 2, 2, 3, 3]);
  });
});
