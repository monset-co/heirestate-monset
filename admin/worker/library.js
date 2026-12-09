// The words inside the Library's files (supabase/migrations/20261218000000_library_content_search.sql),
// read by the cron so the Library's search and Mons find a document by what it says. Word, Excel,
// PowerPoint and CSV are read here, for free; PDFs and scans (a signed contract, a title, a photo of
// a receipt) go to Gemini to be transcribed, which counts toward Mons's monthly cap.
import { unzipSync, strFromU8 } from "fflate";
import { db, headers } from "./supabase.js";
import { docxText, xlsxText } from "./drafts.js";
import { gemini, monthlyCap } from "./mons.js";

const MAX_CHARS = 300000; // the column's limit
const TO_GEMINI = { pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
const MAX_GEMINI_BYTES = 15 * 1048576; // under its 20 MB per request
const PER_RUN = 6;

const unxml = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
// a deck's words, slide by slide
export function pptxText(bytes) {
  const z = unzipSync(bytes, { filter: (f) => /^ppt\/slides\/slide\d+\.xml$/.test(f.name) && f.originalSize < 30e6 });
  return Object.keys(z)
    .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]))
    .map((n, i) => `[slide ${i + 1}]\n${[...strFromU8(z[n]).matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => unxml(m[1])).join(" ")}`)
    .join("\n");
}

// what the file says, or "" when it has no words worth keeping (a photo of a view, an old .xls)
async function textOf(env, f, budget) {
  const ext = f.file_name.split(".").pop().toLowerCase();
  if (!["docx", "xlsx", "pptx", "csv", ...Object.keys(TO_GEMINI)].includes(ext)) return "";
  if (TO_GEMINI[ext] && (f.size > MAX_GEMINI_BYTES || !budget.ok)) return budget.ok ? "" : null; // over the cap: tried again next month
  const r = await fetch(`${env.SUPABASE_URL}/storage/v1/object/library/${f.file_path.split("/").map(encodeURIComponent).join("/")}`, { headers: headers(env.SUPABASE_SECRET_KEY) });
  if (!r.ok) throw new Error(`storage ${r.status}`);
  const bytes = new Uint8Array(await r.arrayBuffer());
  if (ext === "docx") return docxText(bytes);
  if (ext === "xlsx") return xlsxText(bytes);
  if (ext === "pptx") return pptxText(bytes);
  if (ext === "csv") return new TextDecoder().decode(bytes);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const out = await gemini(env, {
    contents: [
      {
        role: "user",
        parts: [
          { text: "Transcribe every word of this document as plain text, in reading order: headings, clauses, tables (one row per line, cells separated by tabs), handwriting, stamps. Nothing else: no comments, no summary. If it has no words (a photo of a room or a view), answer with nothing." },
          { inline_data: { mime_type: TO_GEMINI[ext], data: btoa(bin) } },
        ],
      },
    ],
    // ponytail: a very long PDF is cut at this many tokens (~100 pages); read_document still sends the whole file
    generationConfig: { maxOutputTokens: 32768, thinkingConfig: { thinkingLevel: "low" } },
  });
  await db(env).insert("mons_spend", { tokens: out.usageMetadata?.totalTokenCount ?? 0, what: `reading: ${f.file_name}`.slice(0, 200) });
  return (out.candidates?.[0]?.content?.parts ?? []).filter((p) => p.text && !p.thought).map((p) => p.text).join("").trim();
}

// the cron's part: read a few files not read yet. A file that fails is stored as read with no
// words, so a broken file isn't sent to Gemini every 15 minutes.
// ponytail: a passing Gemini outage marks those files read-empty; set content to null to read them again
export async function extractPending(env) {
  const s = db(env);
  // a window wider than a run: PDFs waiting for next month's cap don't hold up the Word files behind them
  const rows = await s.get("library_files?select=id,file_name,file_path,size&content=is.null&shelf=neq.photos&order=id&limit=200");
  if (!rows.length) return;
  const budget = { ok: false };
  if (env.GEMINI_API_KEY) {
    const [used, [cap]] = await Promise.all([s.call("rpc/mons_tokens_this_month", { method: "POST", body: "{}" }), s.get("settings?select=value&key=eq.mons_monthly_tokens")]);
    budget.ok = Number(used) < monthlyCap(cap?.value);
  }
  let done = 0;
  for (const f of rows) {
    if (done >= PER_RUN) return;
    let text;
    try {
      text = await textOf(env, f, budget);
    } catch (e) {
      console.error("library read", f.id, e);
      text = "";
    }
    if (text == null) continue;
    done++;
    await s.update(`library_files?id=eq.${f.id}`, { content: text.replace(/\u0000/g, "").slice(0, MAX_CHARS) });
  }
}
