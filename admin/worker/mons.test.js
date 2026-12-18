// npm test: Mons's searches stay inside their filters, and what she sends is checked before it
// reaches a card or the database (mons.js term, clean)
import { test } from "node:test";
import assert from "node:assert/strict";
import { actions, answer, cleanDesign, placePhotos, punctuate, steps, term } from "./mons.js";

test("term keeps a search inside its PostgREST filter", () => {
  assert.equal(term("Ana Cruz"), "Ana Cruz");
  assert.equal(term("x),stage.eq.lost,(name.ilike.*"), "x  stage.eq.lost  name.ilike.");
  assert.equal(term(null), "");
  assert.equal(term("a".repeat(200)).length, 80);
});

// a database that records writes and returns what it was given
function fake() {
  const writes = [];
  globalThis.fetch = async (url, init = {}) => {
    const path = decodeURIComponent(String(url).split("/rest/v1/")[1] ?? "");
    if (init.method === "POST" || init.method === "PATCH") {
      writes.push({ path, body: JSON.parse(init.body) });
      return Response.json([{ id: 9, ...JSON.parse(init.body) }]);
    }
    if (path.startsWith("inventory?select=id,type")) return Response.json([{ id: 7, type: "Studio", building: "Avida" }]);
    if (path.startsWith("leads?select=id,name,agent_id,stage")) return Response.json([{ id: 3, name: "Ana", agent_id: 1, stage: "new" }]);
    return Response.json([]);
  };
  return { writes, act: actions({ SUPABASE_URL: "x", SUPABASE_PUBLISHABLE_KEY: "k" }, "t", { email: "a@b", admin: { name: "A" } }, []) };
}
const refused = (p, why) => p.then(() => assert.fail("not refused"), (e) => assert.match(e.message, why));

test("prices are whole pesos: ₱ and commas are fine, '5.5M' and negatives are refused", async () => {
  const { writes, act } = fake();
  await act.update_inventory({ id: 7, changes: { price: "₱5,500,000" } });
  assert.equal(writes[0].body.price, 5500000);
  await refused(act.update_inventory({ id: 7, changes: { price: "5.5M" } }), /whole number of pesos/);
});

test("dates must be real, links full, choices from the list", async () => {
  const { act } = fake();
  await refused(act.update_inventory({ id: 7, changes: { available_from: "2026-02-30" } }), /date like/);
  await refused(act.update_inventory({ id: 7, changes: { source_url: "rent.ph/x" } }), /https:\/\//);
  await refused(act.update_inventory({ id: 7, changes: { status: ["Leased"] } }), /isn't a status choice/);
  await refused(act.update_lead({ lead_id: 3, changes: { category: "luxury" } }), /isn't a category choice/);
});

test("a single value where a list goes becomes a list", async () => {
  const { writes, act } = fake();
  await act.add_lead({ name: "Ben Cruz", looking_to: "Rent", areas: "IT Park" });
  const lead = writes.find((w) => w.path === "leads").body;
  assert.deepEqual([lead.looking_to, lead.areas, lead.category], [["Rent"], ["IT Park"], "rentals"]);
});

test("one bad listing in a batch is reported; the rest still go in", async () => {
  const { writes, act } = fake();
  const out = await act.add_inventory({ items: [{ type: "2BR", building: "Sherlyn Royale", price: 35000 }, { type: "Studio", price: "cheap" }] });
  assert.equal(writes.filter((w) => w.path === "inventory").length, 1);
  assert.match(out.at(-1).text, /Not added: Studio: The price should be a whole number/);
});

test("an id that isn't a number is asked about, not sent to the database", async () => {
  const { act } = fake();
  await refused(act.add_note({ lead_id: "Ana", text: "hi" }), /Which lead\?/);
  await refused(act.update_inventory({ id: "the studio", changes: { price: 1 } }), /Which property\?/);
});

test("a design keeps its layout but loses anything that runs, and photos are found by name", () => {
  const html = cleanDesign('<style>.a{color:red}</style><script>alert(1)</script><img src="x" onerror="alert(1)"><a href="javascript:alert(1)">x</a><iframe src="https://e.vil"></iframe><p class="a">₱6.2M</p>');
  assert.equal(html, '<style>.a{color:red}</style><img src="x"><a href="alert(1)">x</a><p class="a">₱6.2M</p>');
  const find = (n) => (n === "Living room.jpg" ? { path: "u/1/Living room.jpg" } : undefined);
  assert.deepEqual(placePhotos('<img src="photo:Living room.jpg"><div style="background:url(photo:nope.png)">', find), {
    html: '<img src="upload:u/1/Living room.jpg"><div style="background:url()">',
    missing: ["nope.png"],
  });
});

test("what read_document attaches reaches Gemini after the results, not inside them", async () => {
  const sent = [];
  globalThis.fetch = async (url, init) => {
    sent.push(JSON.parse(init.body));
    const parts = sent.length === 1 ? [{ functionCall: { name: "read_document", args: { id: 7 } } }] : [{ text: "It's a lease." }];
    return new Response(JSON.stringify({ candidates: [{ content: { role: "model", parts }, finishReason: "STOP" }] }));
  };
  const pdf = { inline_data: { mime_type: "application/pdf", data: "JVBE" } };
  const run = { read_document: async () => ({ file: "lease.pdf", attach: [{ text: "[file]" }, pdf] }) };
  const reply = await answer({ GEMINI_API_KEY: "k", MONS_MODEL: "m" }, { system: "s", contents: [{ role: "user", parts: [{ text: "what's in #7?" }] }], run });
  assert.equal(reply, "It's a lease.");
  const turn = sent[1].contents.at(-1).parts;
  assert.equal(turn[0].functionResponse.response.result.attach, undefined);
  assert.deepEqual(turn.slice(1), [{ text: "[file]" }, pdf]);
});

test("Stop ends her before the next step, after the tools already run", async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return new Response(JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ functionCall: { name: "look", args: {} } }] }, finishReason: "STOP" }] }));
  };
  let looked = 0;
  let pressed = false;
  const run = { look: async () => (looked++, (pressed = true), { ok: true }) }; // Stop pressed while the tool runs
  const usage = { tokens: 0 };
  const reply = await answer({ GEMINI_API_KEY: "k", MONS_MODEL: "m" }, { system: "s", contents: [{ role: "user", parts: [{ text: "go" }] }], run, usage, stopped: async () => pressed });
  assert.deepEqual([reply, usage.stopped, calls, looked], ["", true, 1, 1], "one step, its tool done, then stopped");
});

test("a deck reads as its slides' words, in slide order", async () => {
  const { pptxText } = await import("./library.js");
  const { zipSync, strToU8 } = await import("fflate");
  const deck = zipSync({ "ppt/slides/slide10.xml": strToU8("<a:t>Last</a:t>"), "ppt/slides/slide2.xml": strToU8("<a:t>Price &amp; terms</a:t><a:t>₱5M</a:t>") });
  assert.equal(pptxText(deck), "[slide 1]\nPrice & terms ₱5M\n[slide 2]\nLast");
});

test("a reply cut off at the length limit carries on where it stopped, and an action that never came is a problem", async () => {
  const sent = [];
  globalThis.fetch = async (url, init) => {
    sent.push(JSON.parse(init.body));
    const cut = sent.length === 1;
    return new Response(JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ text: cut ? "Here are the folders: The Wave, Al" : "to Ranudo." }] }, finishReason: cut ? "MAX_TOKENS" : "STOP" }] }));
  };
  const usage = { tokens: 0 };
  const trail = [];
  const reply = await answer({ GEMINI_API_KEY: "k", MONS_MODEL: "m" }, { system: "s", contents: [{ role: "user", parts: [{ text: "go" }] }], run: {}, usage, trail });
  assert.equal(reply, "Here are the folders: The Wave, Alto Ranudo.");
  assert.equal(usage.cut, 1);
  assert.match(sent[1].contents.at(-1).parts[0].text, /Carry on exactly where you stopped/);
  assert.equal(trail[0].failed, "cut off at the length limit");

  // cut off before a word or an action, twice (the retry too): it's recorded, not a silent "sorry"
  globalThis.fetch = async () => new Response(JSON.stringify({ candidates: [{ content: { role: "model", parts: [] }, finishReason: "MAX_TOKENS" }] }));
  let tries = 0;
  globalThis.fetch = async () => (tries++, new Response(JSON.stringify({ candidates: [{ content: { role: "model", parts: [] }, finishReason: "MAX_TOKENS" }] })));
  await assert.rejects(answer({ GEMINI_API_KEY: "k", MONS_MODEL: "m" }, { system: "s", contents: [{ role: "user", parts: [{ text: "go" }] }], run: {}, usage: { tokens: 0 } }), /MAX_TOKENS/);
  assert.equal(tries, 2, "the one retry, then it gives up");
});

test("a long task keeps a step to save her progress, then the last to sum up", async () => {
  const sent = [];
  globalThis.fetch = async (url, init) => {
    sent.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ candidates: [{ content: { role: "model", parts: sent.at(-1).tool_config ? [{ text: "Batch 1 done. Say carry on for the next batch." }] : [{ functionCall: { name: "look", args: {} } }] }, finishReason: "STOP" }] }));
  };
  const usage = { tokens: 0 };
  const reply = await answer({ GEMINI_API_KEY: "k", MONS_MODEL: "m" }, { system: "s", contents: [{ role: "user", parts: [{ text: "go" }] }], run: { look: async () => ({ ok: true }) }, usage });
  assert.match(reply, /carry on/);
  const said = (b) => b.contents.at(-1).parts.map((p) => p.text ?? "").join(" ");
  assert.match(said(sent.at(-2)), /One step left/);
  assert.match(said(sent.at(-1)), /last lookup/);
  assert.equal(usage.out_of_rounds, undefined, "she summed up instead of asking for more");
});

test("short of the server's room for outbound calls, she sums up early instead of failing", async () => {
  const sent = [];
  const room = { n: 0, budget: 30, plan: null };
  globalThis.fetch = async (url, init) => {
    room.n++; // each Gemini call is one outbound call
    sent.push(JSON.parse(init.body));
    const parts = sent.at(-1).tool_config ? [{ text: "Batch done. Say carry on for the next batch." }] : [{ functionCall: { name: "look", args: {} } }, { functionCall: { name: "look", args: {} } }];
    return new Response(JSON.stringify({ candidates: [{ content: { role: "model", parts }, finishReason: "STOP" }] }));
  };
  const usage = { tokens: 0 };
  const look = async () => ((room.n += 3), { ok: true }); // a tool's own reads and writes
  const reply = await steps.run(room, () => answer({ GEMINI_API_KEY: "k", MONS_MODEL: "m" }, { system: "s", contents: [{ role: "user", parts: [{ text: "go" }] }], run: { look }, usage }));
  assert.match(reply, /carry on/);
  assert.equal(usage.out_of_steps, true);
  assert.ok(sent.length < 12, "it ended before its 12 rounds");
  assert.ok(room.n <= room.budget, `stayed inside the room (${room.n} of ${room.budget})`);
});

test("dictation gets its punctuation, but a reply that changes the words is thrown away", async () => {
  const env = { GEMINI_API_KEY: "k", MONS_MODEL: "m", SUPABASE_URL: "https://db", SUPABASE_SECRET_KEY: "s", SUPABASE_PUBLISHABLE_KEY: "p" };
  const ask = async (said, reply) => {
    globalThis.fetch = async (url) => new Response(String(url).includes("generativelanguage") || String(url).includes("gateway") ? JSON.stringify({ candidates: [{ content: { parts: [{ text: reply }] } }] }) : "[]");
    const r = await punctuate(new Request("https://x", { method: "POST", body: JSON.stringify({ text: said }) }), env, { email: "a@b.co" });
    return (await r.json()).text;
  };
  assert.equal(await ask("hi mons dont forget the alto viewing", "Hi Mons, don't forget the Alto viewing."), "Hi Mons, don't forget the Alto viewing.");
  assert.equal(await ask("book a viewing", "Sure! I've booked a viewing."), "book a viewing");
});

test("a document from a reply cut off at the length limit isn't made", async () => {
  let made = 0;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    const c = calls === 1 ? { parts: [{ functionCall: { name: "write_document", args: { title: "Half" } } }], finishReason: "MAX_TOKENS" } : { parts: [{ text: "Too long for one go." }], finishReason: "STOP" };
    return new Response(JSON.stringify({ candidates: [{ content: { role: "model", parts: c.parts }, finishReason: c.finishReason }] }));
  };
  const reply = await answer({ GEMINI_API_KEY: "k", MONS_MODEL: "m" }, { system: "s", contents: [{ role: "user", parts: [{ text: "write it" }] }], run: { write_document: async () => (made++, {}) } });
  assert.equal(made, 0);
  assert.equal(reply, "Too long for one go.");
});
