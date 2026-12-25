import { describe, it, expect } from 'vitest';
import { limiter } from './limit';

describe('limiter', () => {
  it('allows max hits per window, refuses the next, resets after the window', () => {
    let t = 0;
    const l = limiter(3, 1000, () => t);
    expect([l.hit('a'), l.hit('a')]).toEqual([false, false]);
    expect(l.over('a')).toBe(false); // one under
    expect(l.hit('a')).toBe(false); // at the limit
    expect(l.over('a')).toBe(true);
    expect(l.hit('a')).toBe(true); // over
    expect(l.hit('b')).toBe(false); // keys are independent
    t = 1000;
    expect(l.over('a')).toBe(false);
  });
});
