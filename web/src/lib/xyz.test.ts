import { describe, expect, it } from 'vitest';
import { parseXyz } from './xyz';

describe('parseXyz', () => {
  it('reads standard xyz and keeps carbon only', () => {
    const text = '3\ncomment line\nC 0 0 0\nH 1.1 0 0\nC 1.42 0 0\n';
    expect(parseXyz(text)).toEqual([[0, 0, 0], [1.42, 0, 0]]);
  });

  it('reads files without a header and numbered labels', () => {
    expect(parseXyz('C1 0 0 0\nC2 0 1.42 0')).toHaveLength(2);
  });

  it('rejects text without atoms', () => {
    expect(() => parseXyz('hello\nworld')).toThrow(/No atoms/);
  });
});
