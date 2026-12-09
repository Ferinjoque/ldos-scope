import { describe, expect, it } from 'vitest';
import { layoutLegend } from './legend';

// Every character 6 px wide.
const measure = (s: string) => s.length * 6;

describe('layoutLegend', () => {
  it('puts entries on one row while they fit', () => {
    const { slots, rows } = layoutLegend(['Armchair', 'Zigzag'], 300, measure);
    expect(rows).toBe(1);
    expect(slots.map((s) => [s.x, s.row])).toEqual([[0, 0], [20 + 6 + 48 + 18, 0]]);
  });

  it('starts a new row when the next entry would overflow', () => {
    const { slots, rows } = layoutLegend(['Armchair, gate 0.30 eV', 'Armchair, gate 0.30 eV, W 0.50 eV', 'Wire'], 300, measure);
    expect(rows).toBe(2);
    expect(slots.map((s) => s.row)).toEqual([0, 1, 1]);
    for (const s of slots) expect(s.x + 26 + measure(s.text)).toBeLessThanOrEqual(300);
  });

  it('shortens a label wider than the strip and keeps it inside', () => {
    const long = 'Armchair, gate 0.30 eV, W 0.50 eV, width 21, length 40';
    const { slots } = layoutLegend([long], 200, measure);
    expect(slots[0].text.endsWith('…')).toBe(true);
    expect(26 + measure(slots[0].text)).toBeLessThanOrEqual(200);
    expect(long.startsWith(slots[0].text.slice(0, -1))).toBe(true);
  });

  it('takes no room when there is nothing to show', () => {
    expect(layoutLegend([], 300, measure).rows).toBe(0);
  });
});
