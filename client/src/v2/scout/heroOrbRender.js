/* Renderer for the large idle hero orb. At 480px the default renderer mounts
   ~2,400 <circle> elements and writes four attributes to each one every frame,
   which costs about 8ms and drops the sphere under 60fps. The idle orb only
   varies size and opacity per dot, so batch the dots into a few opacity paths:
   each frame writes one `d` per bucket instead of thousands of attributes. */
const BUCKETS = 8;

export const heroDots = {
  mount: ({ make }) => {
    const paths = Array.from({ length: BUCKETS }, (_, bucket) => {
      const el = make('path');
      el.setAttribute('fill', 'currentColor');
      el.setAttribute('stroke', 'none');
      el.setAttribute('fill-opacity', ((bucket + 0.5) / BUCKETS).toFixed(3));
      return el;
    });
    const buckets = Array.from({ length: BUCKETS }, () => []);
    const last = new Array(BUCKETS).fill(null);
    return {
      dot(_i, x, y, r, a) {
        if (a < 0.02) return;
        const bucket = Math.min(BUCKETS - 1, Math.floor(a * BUCKETS));
        const rr = Math.max(0.45, r);
        const d = rr.toFixed(1);
        const span = (rr * 2).toFixed(1);
        buckets[bucket].push(
          `M${(x - rr).toFixed(1)} ${y.toFixed(1)}a${d} ${d} 0 1 0 ${span} 0a${d} ${d} 0 1 0 -${span} 0`,
        );
      },
      frame() {
        for (let bucket = 0; bucket < BUCKETS; bucket += 1) {
          const d = buckets[bucket].join('');
          buckets[bucket].length = 0;
          if (d === last[bucket]) continue;
          last[bucket] = d;
          paths[bucket].setAttribute('d', d);
        }
      },
    };
  },
};
