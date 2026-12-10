// A graphic Mons laid out as HTML and CSS (admin/worker/mons.js design_graphic), drawn here as an SVG
// image: inside an image nothing runs and nothing outside loads, so her markup can't touch the admin.
// The house fonts and the photos are built into it as data, which is also what lets a canvas turn it
// into a PNG, and that PNG into a PDF (pdf.js).
import { Download, Presentation } from "lucide-react";
import { useEffect, useState } from "react";
import { supabase, run } from "./supabase";
import { SkeletonRows } from "./motion";
import { ErrorNote, Modal, btn, btnGhost } from "./ui";
import { jpegPdf, jpegsPdf } from "./pdf";
import { toast } from "./motion";

const UPLOADS = "mons-uploads";
// px, as in mons.js FORMATS; the PNG is drawn `scale` times larger (an A4 at about 290 dpi)
const FORMATS = { post: [1080, 1350, 1], square: [1080, 1080, 1], story: [1080, 1920, 1], a4: [794, 1123, 3], card: [1200, 900, 1], slide: [1920, 1080, 1] };
export const isDesign = (f) => /\.html$/i.test(f.name);

const dataUrl = (blob) =>
  new Promise((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(r.result);
    r.onerror = () => no(r.error);
    r.readAsDataURL(blob);
  });
const signed = async (path, bucket = UPLOADS) => (await run(supabase.storage.from(bucket).createSignedUrl(path, 300))).signedUrl;
// upload:PATH is a file from the chat; listing:KEY a photo from a website listing's Photos tab;
// library:PATH a property's own photo in the Library
const REF = /(upload|listing|library):([^"')<>]+)/g;
const BUCKET = { upload: UPLOADS, listing: "listing-photos", library: "library" };

// the admin's own fonts (the fontsource sheets main.jsx loads), Latin only, as data, under the names
// she writes: "Bodoni Moda", "Hanken Grotesk", "Marcellus"
let fontCss;
async function fonts() {
  fontCss ??= (async () => {
    const rules = [...document.styleSheets]
      .flatMap((s) => {
        try {
          return [...s.cssRules];
        } catch {
          return [];
        }
      })
      .filter((r) => r instanceof CSSFontFaceRule && /Bodoni Moda|Hanken Grotesk|Marcellus/.test(r.style.fontFamily) && /-latin-/.test(r.style.getPropertyValue("src")));
    const faces = await Promise.all(
      rules.map(async (r) => {
        const url = r.style.getPropertyValue("src").match(/url\("?([^")]+\.woff2)"?\)/)?.[1];
        if (!url) return "";
        const data = await dataUrl(await (await fetch(new URL(url, r.parentStyleSheet.href ?? location.href))).blob());
        const family = r.style.fontFamily.replace(/["']/g, "").replace(/ Variable$/, "");
        const range = r.style.getPropertyValue("unicode-range");
        return `@font-face{font-family:"${family}";font-style:${r.style.fontStyle || "normal"};font-weight:${r.style.fontWeight || "400"};src:url(${data}) format("woff2");${range ? `unicode-range:${range};` : ""}}`;
      })
    );
    return faces.join("\n");
  })();
  return fontCss;
}

// the stored design as an SVG, its size, and how much larger its PNG is drawn; a deck (make_slides)
// as one of those for each slide, in `slides`
export async function build(file) {
  const text = await (await fetch(await signed(file.path))).text();
  const deck = /^<!-- deck/.test(text);
  const [w, h, scale] = deck ? FORMATS.slide : (FORMATS[text.match(/^<!-- design (\w+) -->/)?.[1]] ?? FORMATS.post);
  // her photos, as data: an image can't fetch them itself
  const refs = [...new Set([...text.matchAll(REF)].map((m) => m[0]))];
  const photos = Object.fromEntries(
    await Promise.all(
      refs.map(async (r) => {
        const [, kind, path] = r.match(/^(\w+):(.*)$/);
        return [r, await dataUrl(await (await fetch(await signed(path, BUCKET[kind]))).blob())];
      })
    )
  );
  const html = text.replace(REF, (r) => photos[r]);
  const css = `${await fonts()}\n*{box-sizing:border-box}.mons-canvas{position:relative;width:${w}px;height:${h}px;overflow:hidden;margin:0;background:#f6f1e8;color:#14213a;font-family:"Hanken Grotesk",sans-serif}`;
  const draw = (part) => ({ url: svgUrl(part, css, w, h), w, h, scale, html: part, css });
  if (!deck) return draw(html);
  const slides = html.split(/^<!-- slide -->$/m).slice(1).map(draw);
  return { ...slides[0], slides };
}

// one page of HTML as an SVG image's address
function svgUrl(html, css, w, h) {
  // parsed as HTML (forgiving), written back as XHTML (what an SVG needs); parsing runs nothing
  const doc = new DOMParser().parseFromString("<!doctype html><body></body>", "text/html");
  const root = doc.createElement("div");
  const base = doc.createElement("style");
  base.textContent = css;
  const canvas = doc.createElement("div");
  canvas.className = "mons-canvas";
  canvas.innerHTML = html;
  root.append(base, canvas);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><foreignObject x="0" y="0" width="${w}" height="${h}">${new XMLSerializer().serializeToString(root)}</foreignObject></svg>`;
  return URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
}
const forget = (d) => (d.slides ?? [d]).forEach((x) => URL.revokeObjectURL(x.url));

export async function raster({ url, w, h, scale }, type) {
  const img = new Image();
  img.src = url;
  await img.decode();
  const c = document.createElement("canvas");
  c.width = w * scale;
  c.height = h * scale;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff"; // a JPEG has no transparency
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, 0, 0, c.width, c.height);
  try {
    return await new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("empty"))), type, 0.92));
  } catch {
    throw new Error("This browser won't export the design. Try Chrome or Edge.");
  }
}

function save(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10e3);
}

const base = (f) => f.name.replace(/\.html$/i, "");
export async function downloadPng(file, made) {
  const d = made ?? (await build(file));
  // a deck downloads whole, as its PDF
  if (d.slides) save(await pdfOf(d), `${base(file)}.pdf`);
  else save(await raster(d, "image/png"), `${base(file)}.png`);
  if (!made) forget(d);
}
const jpegOf = async (d) => new Uint8Array(await (await raster(d, "image/jpeg")).arrayBuffer());
// every page (a deck's slides, or the one design) as one PDF
async function pdfOf(d) {
  const [pw, ph] = d.w === 794 ? [595.28, 841.89] : [d.w * 0.75, d.h * 0.75]; // A4, or 96 px to the inch
  const pages = await Promise.all((d.slides ?? [d]).map(async (x) => ({ jpeg: await jpegOf(x), px: x.w * x.scale, py: x.h * x.scale })));
  return new Blob([pages.length === 1 ? jpegPdf(pages[0].jpeg, pages[0].px, pages[0].py, pw, ph) : jpegsPdf(pages, pw, ph)], { type: "application/pdf" });
}
async function downloadPdf(file, d) {
  save(await pdfOf(d), `${base(file)}.pdf`);
}
// ── an editable PowerPoint: each slide's words as text boxes over a picture of the rest ─────────
// The slide is laid out for real, off-screen and in its own shadow root (her styles stay inside
// it), from HTML parsed inert and stripped of anything that could run; each block of words is
// measured where the browser put it, with its font, size, weight, colour and spacing.
const INLINE = /^(inline|contents)$/;
const hex = (c) => {
  const m = c.match(/rgba?\(([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:[,/ ]+([\d.]+%?))?/);
  if (!m) return { color: "14213A" };
  const a = m[4] == null ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : Number(m[4]);
  return { color: [m[1], m[2], m[3]].map((v) => Math.round(Number(v)).toString(16).padStart(2, "0")).join("").toUpperCase(), alpha: a };
};
const caseOf = (t, how) => (how === "uppercase" ? t.toUpperCase() : how === "lowercase" ? t.toLowerCase() : how === "capitalize" ? t.replace(/\b\p{L}/gu, (c) => c.toUpperCase()) : t);
const FAMILY = (f) => f.split(",")[0].replace(/["']/g, "").trim();
export function measure(root) {
  const top = root.getBoundingClientRect();
  const blocks = new Set();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    if (!t.data.trim()) continue;
    let el = t.parentElement;
    while (el !== root && INLINE.test(getComputedStyle(el).display)) el = el.parentElement;
    const st = getComputedStyle(el);
    if (st.display !== "none" && st.visibility !== "hidden" && st.opacity !== "0" && !/^(STYLE|SCRIPT|TITLE)$/.test(el.tagName)) blocks.add(el);
  }
  const boxes = [];
  for (const el of blocks) {
    const lines = [[]];
    const range = document.createRange();
    const rects = [];
    // its own words (a block inside it is its own box), in order; <br> starts a new line
    const walk = (node) => {
      for (const c of node.childNodes) {
        if (c.nodeType === 3) {
          const text = c.data.replace(/\s+/g, " ");
          if (!text.trim() && !lines.at(-1).length) continue;
          const st = getComputedStyle(c.parentElement);
          range.selectNodeContents(c);
          rects.push(...range.getClientRects());
          const px = parseFloat(st.fontSize);
          const spacing = parseFloat(st.letterSpacing);
          lines.at(-1).push({ text: caseOf(text, st.textTransform), font: FAMILY(st.fontFamily), px, bold: Number(st.fontWeight) >= 600, italic: st.fontStyle === "italic", underline: st.textDecorationLine.includes("underline"), spacing: Number.isFinite(spacing) ? spacing : 0, ...hex(st.color) });
        } else if (c.nodeType === 1) {
          if (c.tagName === "BR") lines.push([]);
          else if (!blocks.has(c) && INLINE.test(getComputedStyle(c).display)) walk(c);
        }
      }
    };
    walk(el);
    const kept = lines.map((l) => l.filter((r, i) => r.text.trim() || (i > 0 && i < l.length - 1))).filter((l) => l.length);
    if (!kept.length || !rects.length) continue;
    kept.forEach((l) => {
      l[0].text = l[0].text.trimStart();
      l.at(-1).text = l.at(-1).text.trimEnd();
    });
    const x = Math.min(...rects.map((r) => r.left)) - top.left;
    const y = Math.min(...rects.map((r) => r.top)) - top.top;
    const w = Math.max(...rects.map((r) => r.right)) - top.left - x;
    const h = Math.max(...rects.map((r) => r.bottom)) - top.top - y;
    const st = getComputedStyle(el);
    const lh = parseFloat(st.lineHeight);
    // a little wider than measured, so PowerPoint's own font metrics don't wrap a line early
    const room = w * 0.06 + 8;
    const align = st.textAlign;
    boxes.push({ x: align === "center" ? x - room / 2 : align === "right" || align === "end" ? x - room : x, y, w: w + room, h, align, lineHeight: Number.isFinite(lh) ? lh / parseFloat(st.fontSize) : null, lines: kept });
  }
  return boxes;
}

// her slide as a live, inert DOM to measure: parsed (nothing runs), then cleared of scripts,
// handlers and anything that loads from elsewhere
function inert(html) {
  const doc = new DOMParser().parseFromString(`<!doctype html><body>${html}</body>`, "text/html");
  doc.querySelectorAll("script,iframe,object,embed,link,meta,base,form").forEach((e) => e.remove());
  for (const e of doc.querySelectorAll("*")) for (const a of [...e.attributes]) if (/^on/i.test(a.name) || /^\s*javascript:/i.test(a.value)) e.removeAttribute(a.name);
  return doc.body.innerHTML.replace(/@import[^;]*;?/gi, "").replace(/url\((?!\s*['"]?\s*data:)[^)]*\)/gi, "none");
}
let fontsIn;
async function layers(x) {
  // her fonts, under the names she writes, for the measuring too
  fontsIn ??= fonts().then((css) => document.head.append(Object.assign(document.createElement("style"), { textContent: css.replace(/^\*\{.*$/m, "") })));
  await fontsIn;
  const host = Object.assign(document.createElement("div"), { inert: true });
  host.style.cssText = `position:fixed;left:-30000px;top:0;width:${x.w}px;height:${x.h}px;pointer-events:none`;
  const shadow = host.attachShadow({ mode: "open" });
  shadow.innerHTML = `<style>${x.css}</style><div class="mons-canvas">${inert(x.html)}</div>`;
  document.body.append(host);
  try {
    await document.fonts.ready;
    await Promise.all([...shadow.querySelectorAll("img")].map((i) => i.decode().catch(() => {})));
    const boxes = measure(shadow.querySelector(".mons-canvas"));
    // the same slide with its words see-through: the picture under the text boxes
    const bare = { ...x, url: svgUrl(x.html, `${x.css}\n.mons-canvas *,.mons-canvas *::before,.mons-canvas *::after{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;text-decoration-color:transparent!important;caret-color:transparent!important}`, x.w, x.h) };
    try {
      return { jpeg: await jpegOf(bare), boxes };
    } finally {
      URL.revokeObjectURL(bare.url);
    }
  } finally {
    host.remove();
  }
}
const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
async function pptxOf(file, d) {
  const { deckPptx } = await import("./pptx");
  const slides = [];
  for (const x of d.slides) slides.push(await layers(x)); // one at a time: each is laid out in the page
  return new Blob([deckPptx(slides, base(file))], { type: PPTX });
}
async function downloadPptx(file, d) {
  save(await pptxOf(file, d), `${base(file)}.pptx`);
}
// the same file into the business Google Drive as Google Slides (google.js slides), opened in a new tab
async function toGoogleSlides(file, d) {
  const tab = window.open("", "_blank"); // opened now, while the click still counts, so it isn't blocked
  try {
    const { data } = await supabase.auth.getSession();
    const r = await fetch(`/api/google/slides?name=${encodeURIComponent(base(file))}`, { method: "POST", headers: { Authorization: `Bearer ${data.session?.access_token ?? ""}`, "Content-Type": PPTX }, body: await pptxOf(file, d) });
    const out = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(out.error ?? "Google Slides didn't take it. Try again.");
    if (tab) tab.location.href = out.link;
    else location.assign(out.link);
    toast("Opened in Google Slides. It's in the business Google Drive too.");
  } catch (e) {
    tab?.close();
    throw e;
  }
}
// into the Library's Presentations, where Present plays it full screen
async function toPresentations(file, d) {
  const { addToLibrary } = await import("./pages/Library");
  await addToLibrary("presentations", await pdfOf(d), {}, `${base(file)}.pdf`);
  toast("Saved to Presentations");
}

export function DesignView({ file, onClose }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  useEffect(() => {
    let made;
    build(file).then((x) => setD((made = x)), (e) => setError(e.message || "The design couldn't be drawn"));
    return () => made && forget(made);
  }, [file.path]);
  const go = (kind, fn) => async () => {
    setBusy(kind);
    setError("");
    try {
      await fn(file, d);
    } catch (e) {
      setError(e.message);
    }
    setBusy("");
  };
  return (
    <Modal open onClose={onClose} title={base(file)} guard={false}>
      <div className="grid gap-3">
        <ErrorNote error={error} />
        {!d && !error && <SkeletonRows n={4} />}
        {d && !d.slides && (
          <div className="grid max-h-[65dvh] place-items-center overflow-auto rounded-lg border border-line bg-sunken p-3">
            <img src={d.url} alt={`Design: ${base(file)}`} width={d.w} height={d.h} className="h-auto max-h-[60dvh] w-auto max-w-full shadow-md" />
          </div>
        )}
        {/* a deck: every slide, in order, scrolled through */}
        {d?.slides && (
          <ol className="grid max-h-[65dvh] gap-3 overflow-auto rounded-lg border border-line bg-sunken p-3">
            {d.slides.map((x, i) => (
              <li key={x.url} className="grid gap-1">
                <img src={x.url} alt={`Slide ${i + 1} of ${base(file)}`} width={x.w} height={x.h} loading="lazy" className="h-auto w-full shadow-md" />
                <span className="text-xs text-muted tabular-nums">{i + 1} / {d.slides.length}</span>
              </li>
            ))}
          </ol>
        )}
        <div className="flex flex-wrap gap-2">
          {d?.slides ? (
            <>
              <button type="button" className={btn} disabled={!!busy} onClick={go("pdf", downloadPdf)}>
                <Download className="size-4" aria-hidden /> {busy === "pdf" ? "Saving…" : "Download PDF"}
              </button>
              <button type="button" className={btnGhost} disabled={!!busy} onClick={go("pptx", downloadPptx)}>
                <Download className="size-4" aria-hidden /> {busy === "pptx" ? "Saving…" : "PowerPoint"}
              </button>
              <button type="button" className={btnGhost} disabled={!!busy} onClick={go("gslides", toGoogleSlides)}>
                <Presentation className="size-4" aria-hidden /> {busy === "gslides" ? "Opening…" : "Google Slides"}
              </button>
              <button type="button" className={btnGhost} disabled={!!busy} onClick={go("lib", toPresentations)}>
                <Presentation className="size-4" aria-hidden /> {busy === "lib" ? "Saving…" : "Save to Presentations"}
              </button>
            </>
          ) : (
            <>
              <button type="button" className={btn} disabled={!d || !!busy} onClick={go("png", downloadPng)}>
                <Download className="size-4" aria-hidden /> {busy === "png" ? "Saving…" : "Download PNG"}
              </button>
              <button type="button" className={btnGhost} disabled={!d || !!busy} onClick={go("pdf", downloadPdf)}>
                <Download className="size-4" aria-hidden /> {busy === "pdf" ? "Saving…" : "Download PDF"}
              </button>
            </>
          )}
          <button type="button" className={btnGhost} onClick={onClose}>
            Close
          </button>
        </div>
        <p className="text-xs text-muted">Laid out by Mons. Check every price, size and date before it's posted, printed or shown.{d?.slides ? " In PowerPoint and Google Slides the words are editable text over a picture of the photos and shapes; to move a photo, ask Mons." : ""}</p>
      </div>
    </Modal>
  );
}
