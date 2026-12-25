/** Fixed-window counter per key. `hit` counts and says whether the key is now over max; `over` only checks. */
export function limiter(max: number, windowMs: number, now = Date.now) {
  const hits = new Map<string, { n: number; reset: number }>();
  const get = (key: string) => {
    const t = now();
    let h = hits.get(key);
    if (!h || t >= h.reset) {
      if (hits.size > 10_000) for (const [k, v] of hits) if (t >= v.reset) hits.delete(k);
      hits.set(key, (h = { n: 0, reset: t + windowMs }));
    }
    return h;
  };
  return { hit: (key: string) => ++get(key).n > max, over: (key: string) => get(key).n >= max };
}
