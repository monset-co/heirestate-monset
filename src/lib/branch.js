// BE Uptown Park's hand: the bare tree printed on every one of its plan sheets, and the steel
// canopies of branches over its Escalade and Ripple Cove. A tree here is a trunk that forks, and
// each fork forks again, thinner and shorter; the same seed always grows the same tree.

const rng = (seed) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

// Segments of one tree in a 1000 x 600 box, trunk at (x, ground) rising `height`, ordered from
// the trunk out: { d, depth, w } with w the stroke width at that depth.
export function tree(seed = 1, { x = 500, ground = 600, height = 190, depth = 7, lean = 0 } = {}) {
  const r = rng(seed * 7919 + 1);
  const out = [];
  const grow = (x0, y0, angle, len, level) => {
    const x1 = x0 + Math.sin(angle) * len;
    const y1 = y0 - Math.cos(angle) * len;
    // a slight bow, so a branch reads as wood rather than a ruled line
    const bow = (r() - 0.5) * len * 0.22;
    const mx = (x0 + x1) / 2 + Math.cos(angle) * bow;
    const my = (y0 + y1) / 2 + Math.sin(angle) * bow;
    out.push({ d: `M${x0.toFixed(1)} ${y0.toFixed(1)}Q${mx.toFixed(1)} ${my.toFixed(1)} ${x1.toFixed(1)} ${y1.toFixed(1)}`, depth: level, w: Math.max(0.6, 3.4 * 0.72 ** level) });
    if (level >= depth) return;
    // mostly a Y fork, now and then a third shoot from the middle
    const spread = 0.32 + r() * 0.26;
    const kids = level > 1 && r() < 0.22 ? [-spread, (r() - 0.5) * 0.2, spread] : [-spread, spread];
    for (const k of kids) grow(x1, y1, angle + k + (r() - 0.5) * 0.16, len * (0.7 + r() * 0.12), level + 1);
  };
  grow(x, ground, lean, height, 0);
  return out.sort((a, b) => a.depth - b.depth);
}

// A row of young trees along the top edge of a dark section, in a 1000 x 60 box.
export function sprigs(seed = 3) {
  const r = rng(seed);
  const out = [];
  for (let x = 40; x < 1000; x += 90 + r() * 70)
    out.push(...tree(seed + Math.round(x), { x, ground: 60, height: 9 + r() * 9, depth: 4, lean: (r() - 0.5) * 0.3 }));
  return out.sort((a, b) => a.depth - b.depth);
}
