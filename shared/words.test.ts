import { describe, it, expect } from 'vitest';
import { WORDS } from './words';

describe('keyword list', () => {
  it('is large, unique and one plain word each', () => {
    expect(WORDS.length).toBeGreaterThanOrEqual(800);
    expect(WORDS.filter((w, i) => WORDS.indexOf(w) !== i)).toEqual([]);
    expect(WORDS.filter(w => !/^[A-Z]{2,12}$/.test(w))).toEqual([]);
  });

  it('has no plural or near duplicates (CAT and CATS)', () => {
    const set = new Set(WORDS);
    expect(WORDS.filter(w => set.has(w + 'S') || set.has(w + 'ES'))).toEqual([]);
  });
});
