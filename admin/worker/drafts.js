// Documents Mons drafts from the team's Word templates (the Documents shelf, library bucket). A
// template marks its blanks like {{Client name}}; she fills them from the lead, the inventory and
// the chat, and the draft is the same Word file with only the blanks changed, so letterhead, tables
// and fonts stay as they are. Drafts go to the mons-uploads bucket under drafts/, attached to her
// reply, where they're previewed in the admin and downloaded.
import { unzipSync, zipSync, strFromU8, strToU8 } from "fflate";

const WORD = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const BLANK = /\{\{\s*([^{}]{1,80}?)\s*\}\}/g;
// the parts of a Word file that hold its words: the body, headers and footers
const TEXT_PART = /^word\/(document|header\d*|footer\d*)\.xml$/;

const unxml = (s) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const xml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export async function storage(env, token, bucket, path, init = {}) {
  const r = await fetch(`${env.SUPABASE_URL}/storage/v1/object/${bucket}/${path.split("/").map(encodeURIComponent).join("/")}`, {
    ...init,
    headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${token}`, ...init.headers },
  });
  if (!r.ok) throw new Error(`storage ${r.status} ${bucket}/${path}`);
  return r;
}

// One paragraph's text runs, with every {{blank}} replaced. Word often splits a blank over several
// runs ("{{Client" in one, " name}}" in the next), so the paragraph's runs are read as one string;
// a blank's value goes into the run it starts in (keeping that run's look), and its leftover
// characters are taken out of the runs after. Text outside blanks isn't touched.
// A blank with no value is left as it is, so the preview shows what's still missing.
export function fillParagraph(p, values) {
  return rewrite(p, (whole) => [...whole.matchAll(BLANK)].filter((m) => valueOf(values, m[1]) != null).map((m) => ({ index: m.index, length: m[0].length, value: String(valueOf(values, m[1])) })));
}

// a paragraph with some stretches of its text replaced, across however Word split it into runs;
// hitsOf(the paragraph's text) gives { index, length, value } for each, in order, not overlapping
function rewrite(p, hitsOf) {
  const runs = [...p.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)];
  if (!runs.length) return p;
  const texts = runs.map((m) => unxml(m[1]));
  const whole = texts.join("");
  const found = hitsOf(whole);
  if (!found.length) return p;
  const starts = [];
  texts.reduce((at, t) => (starts.push(at), at + t.length), 0);
  const runAt = (i) => starts.findLastIndex((s, k) => s <= i && (i < s + texts[k].length || k === texts.length - 1));
  for (const { index: from, length, value } of found.toReversed()) { // right to left: earlier offsets stay right
    const to = from + length;
    const a = runAt(from);
    const b = runAt(to - 1);
    if (a === b) texts[a] = texts[a].slice(0, from - starts[a]) + value + texts[a].slice(to - starts[a]);
    else {
      const tail = texts[b].slice(to - starts[b]);
      texts[a] = texts[a].slice(0, from - starts[a]) + value;
      for (let k = a + 1; k < b; k++) texts[k] = "";
      texts[b] = tail;
    }
  }
  let i = 0;
  // a value's line breaks become Word line breaks within its run
  return p.replace(/<w:t(?:\s[^>]*)?>[^<]*<\/w:t>/g, () => `<w:t xml:space="preserve">${xml(texts[i++]).replace(/\r?\n/g, '</w:t><w:br/><w:t xml:space="preserve">')}</w:t>`);
}

// blanks matched loosely: "{{ Client Name }}" takes the value given for "client name"
const key = (s) => s.toLowerCase().replace(/\s+/g, " ").trim();
const valueOf = (values, blank) => (Object.hasOwn(values, key(blank)) ? values[key(blank)] : undefined);

export function fillXml(doc, values) {
  return doc.replace(/<w:p[ >][\s\S]*?<\/w:p>/g, (p) => fillParagraph(p, values));
}

// Mons's edits: each { find, replace } swaps every place `find` appears within one paragraph, the
// rest of the file untouched (letterhead, tables, fonts). counts[i] says how often edit i was made.
export function editXml(doc, edits, counts) {
  edits.forEach(({ find, replace }, i) => {
    doc = doc.replace(/<w:p[ >][\s\S]*?<\/w:p>/g, (p) =>
      rewrite(p, (whole) => {
        const hits = [];
        for (let at = whole.indexOf(find); at >= 0; at = whole.indexOf(find, at + find.length)) hits.push({ index: at, length: find.length, value: replace });
        counts[i] += hits.length;
        return hits;
      })
    );
  });
  return doc;
}

// The same edits as Word tracked changes, by Mons: each found stretch is struck through (w:del) and
// the new words follow it (w:ins), so the person accepts or rejects each one in Word. Runs are split
// where an edit starts and ends, each piece keeping its run's look. A run holding more than text (a
// tab, a line break, a picture, a field) isn't split: an edit touching one is left out and counted
// in skipped[i] instead, so it can be made as a clean edit or by hand.
const RUN = /<w:r(?:\s[^>]*)?>[\s\S]*?<\/w:r>/g;
const T = /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g;
export function trackXml(doc, edits, counts, skipped, mark = { id: 9000, author: "Mons", date: new Date().toISOString().replace(/\.\d+Z$/, "Z") }) {
  const tag = () => `w:id="${mark.id++}" w:author="${xml(mark.author)}" w:date="${mark.date}"`;
  const piece = (open, rPr, text) => `${open}${rPr}<w:t xml:space="preserve">${xml(text)}</w:t></w:r>`;
  edits.forEach(({ find, replace }, e) => {
    doc = doc.replace(/<w:p[ >][\s\S]*?<\/w:p>/g, (p) => {
      const runs = [...p.matchAll(RUN)].map((m) => {
        const open = m[0].match(/^<w:r(?:\s[^>]*)?>/)[0];
        const rPr = m[0].match(/<w:rPr>[\s\S]*?<\/w:rPr>/)?.[0] ?? "";
        const inner = m[0].slice(open.length, -"</w:r>".length).replace(rPr, "");
        const text = [...inner.matchAll(T)].map((t) => unxml(t[1])).join("");
        const plain = !inner.replace(T, "").replace(/<w:lastRenderedPageBreak\/>/g, "").trim();
        return { at: m.index, xml: m[0], open, rPr, text, plain };
      });
      const whole = runs.map((r) => r.text).join("");
      let start = 0;
      for (const r of runs) (r.from = start), (start += r.text.length);
      // where it appears, and whether every run it touches can be split
      const hits = [];
      for (let at = whole.indexOf(find); at >= 0; at = whole.indexOf(find, at + find.length)) {
        const touched = runs.filter((r) => r.from < at + find.length && r.from + r.text.length > at);
        if (touched.every((r) => r.plain)) hits.push({ from: at, to: at + find.length, first: touched[0], last: touched.at(-1) });
        else skipped[e]++;
      }
      if (!hits.length) return p;
      counts[e] += hits.length;
      const out = runs.map((r) => {
        const mine = hits.filter((h) => h.from < r.from + r.text.length && h.to > r.from);
        if (!mine.length) return r.xml;
        let html = "";
        let at = r.from;
        for (const h of mine) {
          const a = Math.max(h.from, r.from);
          const b = Math.min(h.to, r.from + r.text.length);
          if (a > at) html += piece(r.open, r.rPr, whole.slice(at, a));
          html += `<w:del ${tag()}>${r.open}${r.rPr}<w:delText xml:space="preserve">${xml(whole.slice(a, b))}</w:delText></w:r></w:del>`;
          // the new words, once, after the last of what they replace, in the look of where it began
          if (h.last === r && replace) html += `<w:ins ${tag()}>${h.first.open}${h.first.rPr}<w:t xml:space="preserve">${xml(replace).replace(/\r?\n/g, '</w:t><w:br/><w:t xml:space="preserve">')}</w:t></w:r></w:ins>`;
          at = b;
        }
        if (at < r.from + r.text.length) html += piece(r.open, r.rPr, whole.slice(at, r.from + r.text.length));
        return html;
      });
      // put the paragraph back with its runs swapped, everything between them as it was
      let res = "";
      let prev = 0;
      runs.forEach((r, i) => {
        res += p.slice(prev, r.at) + out[i];
        prev = r.at + r.xml.length;
      });
      return res + p.slice(prev);
    });
  });
  return doc;
}

// an edited copy of a Word file in the Library, saved as a draft beside her reply; the original
// stays as it was
export async function edit(env, token, u, { id, edits, file_name, clean }) {
  const said = (m) => Object.assign(new Error(m), { said: true });
  const [t] = await u.get(`library_files?select=id,file_name,file_path,shelf,tags,inventory_id,listing_id&id=eq.${Number(id) || 0}`);
  if (!t) throw said(`There's no Library file #${id}`);
  if (!/\.docx$/i.test(t.file_name)) throw said(`${t.file_name} isn't a Word file: only .docx can be edited. Suggest the changes in words, or draft a new one from a template`);
  const list = (Array.isArray(edits) ? edits : [])
    .map((e) => ({ find: String(e?.find ?? ""), replace: String(e?.replace ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").slice(0, 4000) }))
    .filter((e) => e.find && e.find.length <= 2000)
    .slice(0, 40);
  if (!list.length) throw said("No edits: give each one the exact words to find and what replaces them");
  const files = unzipSync(new Uint8Array(await (await storage(env, token, "library", t.file_path)).arrayBuffer()));
  const counts = list.map(() => 0);
  const skipped = list.map(() => 0);
  const mark = { id: 9000, author: "Mons", date: new Date().toISOString().replace(/\.\d+Z$/, "Z") };
  const out = {};
  for (const [n, data] of Object.entries(files))
    out[n] = !TEXT_PART.test(n) ? data : strToU8(clean ? editXml(strFromU8(data), list, counts) : trackXml(strFromU8(data), list, counts, skipped, mark));
  const name = `${String(file_name || `${t.file_name.replace(/\.docx$/i, "")} (${clean ? "edited" : "Mons's changes"})`).replace(/\.docx$/i, "").replace(/[^\w .()-]+/g, "_").slice(0, 100)}.docx`;
  const bytes = zipSync(out);
  const path = `drafts/${crypto.randomUUID()}/${name}`;
  if (counts.some(Boolean)) await storage(env, token, "mons-uploads", path, { method: "POST", headers: { "Content-Type": WORD }, body: bytes });
  return { original: t, file: { path, name, type: WORD }, bytes, made: list.map((e, i) => ({ find: e.find.slice(0, 80), times: counts[i], ...(skipped[i] && { not_marked: skipped[i] }) })) };
}

// the words of a Word file, paragraph by paragraph (blanks show as typed)
export function wordsOf(files) {
  return Object.keys(files)
    .filter((n) => TEXT_PART.test(n))
    .sort((a, b) => (a === "word/document.xml" ? -1 : b === "word/document.xml" ? 1 : a.localeCompare(b)))
    .flatMap((n) => (strFromU8(files[n]).match(/<w:p[ >][\s\S]*?<\/w:p>/g) ?? []).map((p) => [...p.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map((m) => unxml(m[1])).join("")))
    .filter((t) => t.trim());
}

// ── Word and Excel files dropped into the chat, as text Gemini can read (it can't read them as they are)
// only their text parts, none over 30 MB unpacked: pictures (and zip bombs) stay packed
const textOnly = { filter: (f) => /\.(xml|rels)$/.test(f.name) && f.originalSize < 30e6 };
export const docxText = (bytes) => wordsOf(unzipSync(bytes, textOnly)).join("\n");

// every sheet of a workbook as tab-separated rows, under its name. Cells that are text point into
// sharedStrings; dates come as Excel's day numbers, which she's told about.
export function xlsxText(bytes) {
  const z = unzipSync(bytes, textOnly);
  const read = (n) => (z[n] ? strFromU8(z[n]) : "");
  const shared = [...read("xl/sharedStrings.xml").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => [...m[1].matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map((t) => unxml(t[1])).join(""));
  const rels = Object.fromEntries([...read("xl/_rels/workbook.xml.rels").matchAll(/<Relationship\b[^>]*>/g)].map((m) => [m[0].match(/Id="([^"]+)"/)?.[1], m[0].match(/Target="([^"]+)"/)?.[1]]));
  const sheets = [...read("xl/workbook.xml").matchAll(/<sheet\b[^>]*>/g)].map((m) => ({ name: unxml(m[0].match(/name="([^"]*)"/)?.[1] ?? "Sheet"), target: rels[m[0].match(/r:id="([^"]+)"/)?.[1]] }));
  const col = (ref) => [...ref.replace(/\d+/g, "")].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  return sheets
    .map(({ name, target }) => {
      const xml = read(`xl/${String(target ?? "").replace(/^\/?xl\//, "")}`);
      const rows = [...xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)].map((row) => {
        const cells = [];
        for (const c of row[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
          const ref = c[1].match(/r="([A-Z]+)\d+"/)?.[1];
          const type = c[1].match(/t="([^"]+)"/)?.[1];
          const v = c[2]?.match(/<v>([^<]*)<\/v>/)?.[1];
          const value = type === "s" ? shared[Number(v)] : type === "inlineStr" ? [...(c[2] ?? "").matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map((t) => unxml(t[1])).join("") : type === "b" ? (v === "1" ? "TRUE" : "FALSE") : v != null ? unxml(v) : "";
          // empty styled cells (a sheet formatted out to column XFD) aren't kept: no 16k-slot rows
          const text = String(value ?? "").replace(/\s+/g, " ").trim();
          if (text) cells[ref ? col(ref) : cells.length] = text;
        }
        return Array.from(cells, (x) => x ?? "").join("\t").replace(/\t+$/, "");
      });
      return `[sheet ${name}]\n${rows.filter((r) => r.trim()).join("\n")}`;
    })
    .join("\n\n");
}

const blanksIn = (words) => [...new Set([...words.join("\n").matchAll(BLANK)].map((m) => m[1].trim()))];

async function template(env, token, u, id) {
  const [t] = await u.get(`library_files?select=id,file_name,file_path&shelf=eq.documents&id=eq.${Number(id) || 0}`);
  if (!t || !/\.docx$/i.test(t.file_name)) throw Object.assign(new Error(`There's no Word template #${id} in Documents`), { said: true });
  const files = unzipSync(new Uint8Array(await (await storage(env, token, "library", t.file_path)).arrayBuffer()));
  return { t, files };
}

// her tools
// the Templates folder in Documents (library_templates: it and the folders inside it). A template
// swapped for a new version keeps its id, so this is always the latest.
// each slot (a kind of document: "Acknowledgement receipt") with its file, or none yet
export async function listTemplates(u) {
  const rows = await u.get("library_templates?select=slot_id,slot,id,file_name,version,replaced_at&order=slot&limit=200");
  if (!rows.length) return { note: "There are no templates yet: the team adds them in Documents › Templates." };
  const how = (n) => (/\.docx$/i.test(n) ? "draft_document" : /\.(jpe?g|png|webp)$/i.test(n) ? "look at it with read_template, then design_graphic or edit_image to match it" : "write_document, following it");
  return rows.map((r) => (r.id ? { ...r, fill: how(r.file_name) } : { slot_id: r.slot_id, slot: r.slot, note: "No file in this slot yet" }));
}

export async function readTemplate(env, token, u, id) {
  // a PDF or a scan can't be filled: its words (read by the cron) are the pattern to follow
  if (!/^\d+$/.test(String(id))) throw Object.assign(new Error("Which template? I need its id from list_templates"), { said: true });
  const [p] = await u.get(`library_templates?select=file_name,content,version&id=eq.${id}`);
  if (p && !/\.docx$/i.test(p.file_name)) {
    if (p.content == null) return { template: p.file_name, note: "Its words haven't been read yet: use read_document on it instead." };
    return { template: p.file_name, version: p.version, note: "Not a Word file, so it has no blanks: follow its structure, clauses and wording with write_document, filling in the facts.", text: p.content.slice(0, 20000) };
  }
  const { t, files } = await template(env, token, u, id);
  const words = wordsOf(files);
  const blanks = blanksIn(words);
  return {
    template: t.file_name,
    blanks,
    ...(!blanks.length && { note: "This file has no {{blanks}}: it can't be filled in. Ask for a version with blanks typed like {{Client name}}." }),
    text: words.join("\n").slice(0, 8000),
  };
}

// fills it, saves the draft, and says which blanks are still empty
export async function draft(env, token, u, { template_id, values, file_name }) {
  const { t, files } = await template(env, token, u, template_id);
  // [{ blank, value }], as the model sends them
  const given = Object.fromEntries((Array.isArray(values) ? values : []).map((v) => [key(String(v?.blank ?? "")), String(v?.value ?? "").replace(/[ --]/g, "").slice(0, 4000)]).filter(([k, v]) => k && v.trim()));
  const out = {};
  for (const [n, data] of Object.entries(files)) out[n] = TEXT_PART.test(n) ? strToU8(fillXml(strFromU8(data), given)) : data;
  const left = blanksIn(wordsOf(out));
  const name = `${String(file_name || t.file_name.replace(/\.docx$/i, "")).replace(/[^\w .()-]+/g, "_").slice(0, 100)}.docx`;
  const path = `drafts/${crypto.randomUUID()}/${name}`;
  await storage(env, token, "mons-uploads", path, { method: "POST", headers: { "Content-Type": WORD }, body: zipSync(out) });
  return { file: { path, name, type: WORD }, blanks_left: left };
}

// ── a Word file from scratch (no template): a proposal, a letter, a summary for a client ──────────
// Mons sends the content as blocks; this lays it out in plain, editable Word: a title, headings,
// paragraphs, bullet points (as real Word bullets) and simple tables, in Calibri with the house navy.
const W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const NAVY = "14213A";
const run = (text, props = "") => `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ""}<w:t xml:space="preserve">${xml(text)}</w:t></w:r>`;
// **bold** inside a line becomes bold runs; the rest is plain
const runs = (line) =>
  String(line)
    .split(/(\*\*[^*]+\*\*)/)
    .filter(Boolean)
    .map((part) => (/^\*\*[^*]+\*\*$/.test(part) ? run(part.slice(2, -2), "<w:b/>") : run(part)))
    .join("");
const para = (text, style) => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ""}${runs(text)}</w:p>`;
const clean = (v, max = 4000) => String(v ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").slice(0, max);

export function newDocxXml({ title, blocks }) {
  const body = [title && para(clean(title, 200), "Title")];
  for (const b of (Array.isArray(blocks) ? blocks : []).slice(0, 300)) {
    if (b?.heading) body.push(para(clean(b.heading, 200), b.level === 2 ? "Heading2" : "Heading1"));
    else if (Array.isArray(b?.bullets)) for (const item of b.bullets.slice(0, 100)) body.push(`<w:p><w:pPr><w:pStyle w:val="ListBullet"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>${runs(clean(item))}</w:p>`);
    else if (Array.isArray(b?.table) && b.table.length) {
      const rows = b.table.slice(0, 100).map((r) => (Array.isArray(r) ? r : [r]).slice(0, 10));
      const cols = Math.max(...rows.map((r) => r.length));
      const cell = (v, head) => `<w:tc><w:tcPr><w:tcW w:w="${Math.floor(9000 / cols)}" w:type="dxa"/>${head ? `<w:shd w:val="clear" w:color="auto" w:fill="${NAVY}"/>` : ""}</w:tcPr><w:p>${run(clean(v, 1000), head ? `<w:b/><w:color w:val="FFFFFF"/>` : "")}</w:p></w:tc>`;
      body.push(
        `<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map((s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>`).join("")}</w:tblBorders></w:tblPr><w:tblGrid>${`<w:gridCol w:w="${Math.floor(9000 / cols)}"/>`.repeat(cols)}</w:tblGrid>${rows
          .map((r, i) => `<w:tr>${Array.from({ length: cols }, (_, k) => cell(r[k] ?? "", i === 0 && b.header !== false)).join("")}</w:tr>`)
          .join("")}</w:tbl>`,
        "<w:p/>"
      );
    } else if (b?.text != null) for (const line of clean(b.text).split(/\n{2,}/)) body.push(para(line.replace(/\n/g, " ")));
  }
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document ${W_NS}><w:body>${body.filter(Boolean).join("")}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1300" w:right="1300" w:bottom="1300" w:left="1300" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
}

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles ${W_NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-PH"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="240"/><w:pBdr><w:bottom w:val="single" w:sz="8" w:space="6" w:color="C49B4C"/></w:pBdr></w:pPr><w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/><w:color w:val="${NAVY}"/><w:sz w:val="44"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="320" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/><w:color w:val="${NAVY}"/><w:sz w:val="30"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="200" w:after="80"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:color w:val="${NAVY}"/><w:sz w:val="24"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="ListBullet"><w:name w:val="List Bullet"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="60"/><w:ind w:left="720" w:hanging="360"/></w:pPr></w:style>
<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:tblPr><w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>
</w:styles>`;
const NUMBERING = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering ${W_NS}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="singleLevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`;

export function newDocx(content) {
  const rel = (id, type, target) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`;
  return zipSync({
    "[Content_Types].xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>`),
    "_rels/.rels": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rel("rId1", "officeDocument", "word/document.xml")}</Relationships>`),
    "word/_rels/document.xml.rels": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rel("rId1", "styles", "styles.xml")}${rel("rId2", "numbering", "numbering.xml")}</Relationships>`),
    "word/document.xml": strToU8(newDocxXml(content)),
    "word/styles.xml": strToU8(STYLES),
    "word/numbering.xml": strToU8(NUMBERING),
  });
}

// her write_document tool: the new file saved as a draft beside her reply
export async function write(env, token, { title, blocks, file_name }) {
  const name = `${String(file_name || title || "Document").replace(/\.docx$/i, "").replace(/[^\w .()-]+/g, "_").trim().slice(0, 100) || "Document"}.docx`;
  const path = `drafts/${crypto.randomUUID()}/${name}`;
  await storage(env, token, "mons-uploads", path, { method: "POST", headers: { "Content-Type": WORD }, body: newDocx({ title, blocks }) });
  return { path, name, type: WORD };
}
