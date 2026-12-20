// the pieces added with undo, booking changes, website drafts and fresh Word files
import test from "node:test";
import assert from "node:assert/strict";
import { booking, draftListing, persona, problemKind, undo } from "./mons.js";
import { newDocxXml } from "./drafts.js";
import { deckPptx } from "../src/pptx.js";
import { unzipSync, strFromU8 } from "fflate";

const was = { id: "abc123", title: "Viewing: Alto 2BR", start: "2026-12-12T14:00", end: "2026-12-12T15:30", allDay: false, location: "Alto", notes: "n", guests: [{ email: "a@b.co" }], color: "5", reminders: null, lead_id: 7 };

test("a booking moved keeps its length and everything not asked about", () => {
  const b = booking(was, { id: "abc123", start: "2026-12-13T10:00" });
  assert.equal(b.start, "2026-12-13T10:00");
  assert.equal(b.end, "2026-12-13T11:30");
  assert.equal(b.title, was.title);
  assert.deepEqual(b.guests, ["a@b.co"]);
  assert.equal(b.lead_id, 7);
  assert.equal(booking(was, { id: "abc123", location: "Office" }).start, "2026-12-12T14:00");
});

test("an all-day booking's end day comes back inclusive", () => {
  const b = booking({ ...was, allDay: true, start: "2026-12-12", end: "2026-12-14" }, { title: "Open house" });
  assert.equal(b.allDay, true);
  assert.equal(b.start, "2026-12-12");
  assert.equal(b.end, "2026-12-13");
});

test("a draft listing carries only public facts and ends its address in the inventory id", () => {
  const d = draftListing({ id: 42, type: "2BR Condo", building: "Alto", location: "Lahug, Cebu City", price: 8500000, status: ["For Sale"], summary: "", specs: "68 sqm", owner_name: "Secret", owner_mobile: "0917" });
  assert.equal(d.title, "2BR Condo at Alto");
  assert.match(d.slug, /-42$/);
  assert.equal(d.type, "resale");
  assert.equal(d.published, false);
  assert.ok(!JSON.stringify(d).includes("Secret") && !JSON.stringify(d).includes("0917"));
  assert.equal(draftListing({ id: 1, type: "Lot", status: ["For Rent"] }).type, "rental");
});

test("a Word file from blocks escapes what it's given", () => {
  const x = newDocxXml({ title: "A & B <c>", blocks: [{ heading: "H" }, { text: "one **bold** two" }, { bullets: ["x"] }, { table: [["a", "b"], ["1"]] }] });
  assert.match(x, /A &amp; B &lt;c&gt;/);
  assert.match(x, /<w:b\/>.*bold/);
  assert.match(x, /ListBullet/);
  assert.equal((x.match(/<w:tc>/g) ?? []).length, 4); // the short row is filled out
});

test("a deck's words become text boxes over its picture", () => {
  const zip = unzipSync(deckPptx([{ jpeg: new Uint8Array([255, 216, 255, 217]), boxes: [{ x: 100, y: 50, w: 800, h: 120, align: "center", lineHeight: 1.1, lines: [[{ text: "Alto <&> Lahug", font: "Bodoni Moda", px: 96, bold: true, color: "C49B4C", alpha: 0.5 }]] }] }], "T"));
  const s = strFromU8(zip["ppt/slides/slide1.xml"]);
  assert.match(s, /txBox="1"/);
  assert.match(s, /Alto &lt;&amp;&gt; Lahug/);
  assert.match(s, /sz="4800"/); // 96 px on a 1920 slide is 48 pt
  assert.match(s, /algn="ctr"/);
  assert.match(s, /<a:off x="635000" y="317500"\/>/);
  assert.match(s, /<a:alpha val="50000"\/>/);
});

test("a slide the browser couldn't picture is built from shapes and cropped photos", () => {
  const png = new Uint8Array([137, 80, 78, 71]);
  const zip = unzipSync(
    deckPptx([
      {
        shapes: [
          { kind: "rect", x: 0, y: 0, w: 1920, h: 1080, radius: 0, fill: { color: "F6F1E8", alpha: 1 } },
          { kind: "pic", bytes: png, ext: "png", d: { x: -100, y: 0, w: 2120, h: 1080 }, v: { x: 0, y: 0, w: 1920, h: 1080 }, opacity: 1 },
          { kind: "rect", x: 0, y: 600, w: 1920, h: 480, radius: 24, gradient: { angle: 180, stops: [{ color: "000000", alpha: 0, at: 0 }, { color: "000000", alpha: 0.6, at: 1 }] } },
        ],
        boxes: [{ x: 100, y: 800, w: 900, h: 120, align: "left", lines: [[{ text: "Alto", px: 96, color: "FFFFFF" }]] }],
      },
    ])
  );
  const s = strFromU8(zip["ppt/slides/slide1.xml"]);
  const rels = strFromU8(zip["ppt/slides/_rels/slide1.xml.rels"]);
  assert.ok(zip["ppt/media/s1-1.png"]);
  assert.match(rels, /media\/s1-1\.png/);
  assert.match(s, /<a:srcRect l="4717" t="0" r="4717" b="0"\/>/); // the photo's overhang cut off both sides
  assert.match(s, /<a:lin ang="5400000"/); // top to bottom
  assert.match(s, /prst="roundRect"/);
  assert.ok(s.indexOf("Photo 3") < s.indexOf("txBox")); // words above the pieces
  assert.match(strFromU8(zip["[Content_Types].xml"]), /Extension="png"/);
});

test("an Undo stopped partway finishes on the next press, without redoing what it did", async () => {
  const env = { SUPABASE_URL: "https://x", SUPABASE_PUBLISHABLE_KEY: "k", SUPABASE_SECRET_KEY: "s" };
  let msg = { id: 1, changes: [{ undo: [{ table: "listing_photos", id: 1, del: true }, { table: "leads", id: 2, set: { stage: "new" } }, { table: "listing_photos", id: 3, del: true }] }] };
  let leadBack = false;
  const calls = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const m = init.method ?? "GET";
    calls.push(`${m} ${url.split("/rest/v1/")[1]}`);
    const body = m === "GET" ? [msg] : m === "PATCH" && url.includes("mons_messages") ? ((msg = { ...msg, ...JSON.parse(init.body) }), [msg]) : url.includes("leads") ? (leadBack ? [{ id: 2 }] : []) : [{ id: 1 }];
    return new Response(JSON.stringify(body), { status: 200 });
  };
  const press = () => undo(new Request("https://a/api/mons/undo", { method: "POST", body: JSON.stringify({ id: 1, index: 0 }) }), env, { admin: { name: "Ana" } }, "t");
  try {
    const first = await press();
    assert.equal(first.status, 409);
    assert.deepEqual(msg.changes[0].undo_done, [0, 2]);
    assert.equal(msg.changes[0].undone, undefined);
    leadBack = true;
    calls.length = 0;
    const second = await press();
    assert.equal(second.status, 200);
    assert.equal(msg.changes[0].undone, "Ana");
    assert.ok(!calls.some((c) => c.startsWith("DELETE")), "the photos already removed aren't touched again");
  } finally {
    globalThis.fetch = real;
  }
});

test("a failure is told in plain words, with what to do", () => {
  assert.equal(problemKind(new Error("Too many subrequests.")).short, "too many steps for one message");
  assert.equal(problemKind(new Error("Gemini 503: The model is overloaded")).short, "Google was busy");
  assert.equal(problemKind(new Error("Gemini 429: RESOURCE_EXHAUSTED")).short, "Google's limit was reached");
  assert.equal(problemKind(new Error("Worker exceeded CPU time limit.")).short, "too much work for one message");
  assert.equal(problemKind(new Error("something odd")).short, "an unexpected error");
});

test("saved memories are in every chat's instructions, a personal one marked private", () => {
  const p = persona({ team: [], memories: [{ id: 3, owner: null, body: "Prices as ₱ with commas" }, { id: 4, owner: "a@b.co", body: "Call me Ate" }] });
  assert.match(p, /#3 \[team\] Prices as ₱ with commas/);
  assert.match(p, /#4 \[just for the person asking\] Call me Ate/);
  assert.match(persona({ team: [] }), /nothing saved yet/);
});
