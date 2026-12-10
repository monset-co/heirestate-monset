// npm test: the one-page PDF's cross-reference table points at its objects, so readers open it
import { test } from "node:test";
import assert from "node:assert/strict";
import { jpegPdf, jpegsPdf } from "./pdf.js";

test("each xref offset lands on its object, and startxref on the table", () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  const pdf = jpegPdf(jpeg, 2, 3, 595.28, 841.89);
  const text = new TextDecoder("latin1").decode(pdf);
  const xref = Number(text.match(/startxref\n(\d+)/)[1]);
  assert.ok(text.startsWith("xref", xref));
  const offsets = [...text.slice(xref).matchAll(/(\d{10}) 00000 n/g)].map((m) => Number(m[1]));
  assert.equal(offsets.length, 5);
  offsets.forEach((o, i) => assert.ok(text.startsWith(`${i + 1} 0 obj`, o)));
  assert.match(text, /\/MediaBox \[0 0 595.28 841.89\]/);
  assert.match(text, /\/Width 2 \/Height 3 .* \/Length 4 >>/);
});

test("a deck's PDF has a page for each slide, every object where the table says", () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  const text = new TextDecoder("latin1").decode(jpegsPdf([1, 2, 3].map(() => ({ jpeg, px: 4, py: 3 })), 1440, 810));
  const xref = Number(text.match(/startxref\n(\d+)/)[1]);
  const offsets = [...text.slice(xref).matchAll(/(\d{10}) 00000 n/g)].map((m) => Number(m[1]));
  assert.equal(offsets.length, 2 + 3 * 3);
  offsets.forEach((o, i) => assert.ok(text.startsWith(`${i + 1} 0 obj`, o)));
  assert.match(text, /\/Kids \[3 0 R 6 0 R 9 0 R\] \/Count 3/);
  assert.match(text, /\/Size 12 /);
});
