// npm test: the same seed grows the same tree, trunk first, inside its box
import { test } from "node:test";
import assert from "node:assert/strict";
import { sprigs, tree } from "./branch.js";

test("a tree grows the same from the same seed, trunk first", () => {
  const a = tree(5, { x: 170, height: 250 });
  assert.deepEqual(a, tree(5, { x: 170, height: 250 }));
  assert.equal(a[0].depth, 0);
  assert.ok(a[0].d.startsWith("M170.0 600.0"));
  assert.ok(a.every((s, i) => i === 0 || s.depth >= a[i - 1].depth));
  assert.ok(a.length > 200 && a.length < 1200, `${a.length} segments`);
});

test("sprigs stand on the 60-high edge", () => {
  const ys = sprigs(4).flatMap((s) => [...s.d.matchAll(/(-?\d+\.\d) (-?\d+\.\d)/g)].map((m) => Number(m[2])));
  assert.ok(Math.max(...ys) <= 60.01 && Math.min(...ys) > 0, `${Math.min(...ys)}..${Math.max(...ys)}`);
});
