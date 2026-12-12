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
const got = async (url) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error("The file is gone or its link expired. Try again.");
  return r;
};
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
    let missed = false;
    const rules = [...document.styleSheets]
      .flatMap((s) => {
        try {
          return [...s.cssRules];
        } catch {
          return [];
        }
      })
      .filter((r) => r instanceof CSSFontFaceRule && /Bodoni Moda|Hanken Grotesk|Marcellus/.test(r.style.fontFamily) && /-latin(-ext)?-/.test(r.style.getPropertyValue("src")));
    const faces = await Promise.all(
      rules.map(async (r) => {
        const url = r.style.getPropertyValue("src").match(/url\("?([^")]+\.woff2)"?\)/)?.[1];
        if (!url) return "";
        // one face that won't load (a tab left open across a deploy) is skipped, not the design
        const data = await got(new URL(url, r.parentStyleSheet.href ?? location.href))
          .then((x) => x.blob())
          .then(dataUrl)
          .catch(() => ((missed = true), null));
        if (!data) return "";
        const family = r.style.fontFamily.replace(/["']/g, "").replace(/ Variable$/, "");
        const range = r.style.getPropertyValue("unicode-range");
        return `@font-face{font-family:"${family}";font-style:${r.style.fontStyle || "normal"};font-weight:${r.style.fontWeight || "400"};src:url(${data}) format("woff2");${range ? `unicode-range:${range};` : ""}}`;
      })
    );
    if (missed) fontCss = undefined; // this export goes without that face; the next one tries it again
    return faces.join("\n");
  })().catch((e) => {
    fontCss = undefined; // a network blip isn't kept: the next try fetches again
    throw e;
  });
  return fontCss;
}

// the stored design as an SVG, its size, and how much larger its PNG is drawn; a deck (make_slides)
// as one of those for each slide, in `slides`
export async function build(file) {
  const text = await (await got(await signed(file.path))).text();
  const deck = /^<!-- deck/.test(text);
  const [w, h, scale] = deck ? FORMATS.slide : (FORMATS[text.match(/^<!-- design (\w+) -->/)?.[1]] ?? FORMATS.post);
  // her photos, as data: an image can't fetch them itself
  const refs = [...new Set([...text.matchAll(REF)].map((m) => m[0]))];
  const photos = Object.fromEntries(
    await Promise.all(
      refs.map(async (r) => {
        const [, kind, path] = r.match(/^(\w+):(.*)$/);
        return [r, await signed(path, BUCKET[kind]).then(got).then((x) => x.blob()).then(dataUrl).catch(() => "data:,")];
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

// the canvas's picture, then the canvas let go at once: iPhone Safari caps all canvases together
// (about 384 MB) and frees them late, so a deck's worth kept around crashes the tab
function blobOf(c, type, error = "The design couldn't be saved. Try again.") {
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error(error))), type, 0.92)).finally(() => (c.width = c.height = 0));
}
let tainted = false; // Safari won't give back an SVG's pixels: known after the first try, not retried per slide
export async function raster({ url, w, h, scale }, type) {
  if (tainted) throw new Error("This browser won't export the design. Try Chrome or Edge.");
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
    return await blobOf(c, type);
  } catch (e) {
    if (e.name === "SecurityError") tainted = true; // Safari: the SVG's pixels are off limits, every time
    throw new Error("This browser won't export the design. Try Chrome or Edge.");
  }
}

// on a phone, the share sheet (Save to Files, PowerPoint, Google Slides, WhatsApp…), as long as the
// tap still counts; else, and on a computer, a download
async function save(blob, name) {
  const file = new File([blob], name, { type: blob.type });
  if (matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] }) && navigator.userActivation?.isActive !== false)
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (e) {
      if (e.name === "AbortError") return; // they closed the sheet
    }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60e3); // Safari asks "Download?" first: the link must outlive the answer
}

const base = (f) => f.name.replace(/\.html$/i, "");
export async function downloadPng(file, made) {
  const d = made ?? (await build(file));
  try {
    // a deck downloads whole, as its PDF
    if (d.slides) await save(await pdfOf(d), `${base(file)}.pdf`);
    else await save(await pictureOf(d, "image/png"), `${base(file)}.png`);
  } finally {
    if (!made) forget(d);
  }
}
const jpegOf = async (d) => new Uint8Array(await (await pictureOf(d, "image/jpeg")).arrayBuffer());
// a picture of the design; where the browser won't picture it whole (Safari), drawn from its pieces
async function pictureOf(x, type) {
  try {
    return await raster(x, type);
  } catch {
    try {
      return await snapshot(x, type);
    } catch (e) {
      console.error("snapshot", e);
      return mounted(x, async (root) => drawPieces(await paint(root), measure(root), x, type));
    }
  }
}
// every page (a deck's slides, or the one design) as one PDF
async function pdfOf(d) {
  const [pw, ph] = d.w === 794 ? [595.28, 841.89] : [d.w * 0.75, d.h * 0.75]; // A4, or 96 px to the inch
  const pages = [];
  // one slide at a time: all at once is a canvas per slide in memory, which crashes an iPhone
  for (const x of d.slides ?? [d]) pages.push({ jpeg: await jpegOf(x), px: x.w * x.scale, py: x.h * x.scale });
  return new Blob([pages.length === 1 ? jpegPdf(pages[0].jpeg, pages[0].px, pages[0].py, pw, ph) : jpegsPdf(pages, pw, ph)], { type: "application/pdf" });
}
// the deck's files, handed back to DesignView to save (on a phone, after a fresh tap)
async function downloadPdf(file, d) {
  return { blob: await pdfOf(d), name: `${base(file)}.pdf` };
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
// ── when the browser won't make a picture of the slide ─────────────────────────────────────────
// Safari (every browser on an iPhone or iPad, the installed app included) refuses to let a canvas
// that drew HTML give its pixels back. The slide is then rebuilt from PowerPoint's own pieces, read
// off the laid-out page: each colour block, gradient and border a shape, each photo a picture
// cropped as it shows. The words are text boxes either way.
// ponytail: no ::before/::after boxes, filters, blend modes, rotations or radial gradients here;
// those show only where the browser can draw the whole slide (Chrome or Edge on a computer)
const layersOf = (v) => {
  const out = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < v.length; i++) {
    if (v[i] === "(") depth++;
    else if (v[i] === ")") depth--;
    else if (v[i] === "," && !depth) {
      out.push(v.slice(from, i).trim());
      from = i + 1;
    }
  }
  out.push(v.slice(from).trim());
  return out.filter(Boolean);
};
const SIDES = { "to top": 0, "to top right": 45, "to right top": 45, "to right": 90, "to bottom right": 135, "to right bottom": 135, "to bottom": 180, "to bottom left": 225, "to left bottom": 225, "to left": 270, "to top left": 315, "to left top": 315 };
function gradient(v) {
  const m = v.match(/^(?:-webkit-)?linear-gradient\((.*)\)$/s);
  if (!m) return null;
  const args = layersOf(m[1]);
  let angle = 180;
  if (/^to /.test(args[0])) angle = SIDES[args.shift().replace(/\s+/g, " ")] ?? 180;
  else if (/(deg|turn|rad|grad)$/.test(args[0])) {
    const a = args.shift();
    angle = a.endsWith("turn") ? parseFloat(a) * 360 : a.endsWith("grad") ? parseFloat(a) * 0.9 : a.endsWith("rad") ? (parseFloat(a) * 180) / Math.PI : parseFloat(a);
  }
  const stops = args.map((a) => {
    const c = a.match(/^(rgba?\([^)]*\)|#[0-9a-f]{3,8}|transparent)\s*([\d.]+%)?/i);
    return c && { ...(c[1] === "transparent" ? { color: "000000", alpha: 0 } : hex(c[1])), at: c[2] ? parseFloat(c[2]) / 100 : null };
  });
  if (stops.some((x) => !x) || stops.length < 2) return null;
  stops.forEach((x, i) => (x.at ??= i / (stops.length - 1)));
  return { angle, stops };
}
// where a whole picture of natural size nw × nh lands in a box (CSS object-fit / background-size)
function place(box, nw, nh, fit, pos) {
  let w = box.w;
  let h = box.h;
  const size = fit.trim().split(/\s+/);
  if (fit === "cover" || fit === "contain" || fit === "scale-down") {
    const k = fit === "cover" ? Math.max(box.w / nw, box.h / nh) : Math.min(box.w / nw, box.h / nh, fit === "scale-down" ? 1 : Infinity);
    [w, h] = [nw * k, nh * k];
  } else if (fit === "none" || fit === "auto" || fit === "auto auto") [w, h] = [nw, nh];
  else if (fit !== "fill") {
    const len = (v, full) => (!v || v === "auto" ? null : v.endsWith("%") ? (parseFloat(v) / 100) * full : parseFloat(v));
    w = len(size[0], box.w);
    h = len(size[1], box.h);
    if (w == null && h == null) [w, h] = [nw, nh];
    else if (w == null) w = (h * nw) / nh;
    else if (h == null) h = (w * nh) / nw;
  }
  const [px = "50%", py = "50%"] = (pos || "50% 50%").split(/\s+/);
  const at = (v, free) => (v.endsWith("%") ? (parseFloat(v) / 100) * free : parseFloat(v) || 0);
  return { x: box.x + at(px, box.w - w), y: box.y + at(py, box.h - h), w, h };
}
const cut = (a, b) => {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return { x, y, w: Math.min(a.x + a.w, b.x + b.w) - x, h: Math.min(a.y + a.h, b.y + b.h) - y };
};
// a photo's bytes as PowerPoint takes them (JPEG or PNG), and its size
async function picture(src) {
  const img = new Image();
  img.src = src;
  await img.decode();
  const [, type, data] = src.match(/^data:([^;,]+)(?:;[^,]*)?,(.*)$/s) ?? [];
  let bytes;
  let ext;
  if ((type === "image/jpeg" || type === "image/png") && /;base64,/.test(src)) {
    bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    ext = type === "image/png" ? "png" : "jpeg";
  } else {
    // WebP and the rest: through a canvas, which a plain photo leaves readable
    const c = Object.assign(document.createElement("canvas"), { width: img.naturalWidth, height: img.naturalHeight });
    c.getContext("2d").drawImage(img, 0, 0);
    const blob = await new Promise((ok) => c.toBlob(ok, "image/png"));
    if (!blob) return null;
    bytes = new Uint8Array(await blob.arrayBuffer());
    ext = "png";
  }
  return { bytes, ext, nw: img.naturalWidth, nh: img.naturalHeight, img }; // img: already decoded, for drawPieces
}
export async function paint(root) {
  const top = root.getBoundingClientRect();
  const slide = { x: 0, y: 0, w: top.width, h: top.height };
  const shapes = [];
  const boxOf = (el) => {
    const r = el.getBoundingClientRect();
    return { x: r.left - top.left, y: r.top - top.top, w: r.width, h: r.height };
  };
  // what the element's own and its ancestors' overflow let show, and how see-through it is
  const seen = (el) => {
    let clip = slide;
    let opacity = 1;
    for (let a = el; a && a !== root.parentNode; a = a.parentElement) {
      const st = getComputedStyle(a);
      opacity *= Number(st.opacity);
      if (a !== el && st.overflow !== "visible") clip = cut(clip, boxOf(a));
    }
    return { clip, opacity };
  };
  for (const el of [root, ...root.querySelectorAll("*")]) {
    const st = getComputedStyle(el);
    if (st.display === "none" || st.visibility === "hidden" || /^(STYLE|SCRIPT|TITLE|BR)$/.test(el.tagName)) continue;
    const box = boxOf(el);
    if (box.w < 1 || box.h < 1) continue;
    const { clip, opacity } = seen(el);
    const show = cut(box, clip);
    if (show.w < 1 || show.h < 1 || opacity <= 0.01) continue;
    const radius = Math.min(parseFloat(st.borderTopLeftRadius) || 0, box.w / 2, box.h / 2);
    const bg = hex(st.backgroundColor);
    if (st.backgroundColor !== "transparent" && bg.alpha > 0.01) shapes.push({ kind: "rect", ...show, radius, fill: { ...bg, alpha: bg.alpha * opacity } });
    // background layers, the last one painted first
    for (const layer of [...layersOf(st.backgroundImage === "none" ? "" : st.backgroundImage)].reverse()) {
      const g = gradient(layer);
      if (g) {
        shapes.push({ kind: "rect", ...show, radius, gradient: { ...g, stops: g.stops.map((x) => ({ ...x, alpha: (x.alpha ?? 1) * opacity })) } });
        continue;
      }
      const src = layer.match(/^url\(["']?(data:[^"')]+)["']?\)$/)?.[1];
      const pic = src && (await picture(src).catch(() => null));
      if (!pic) continue;
      const d = place(box, pic.nw, pic.nh, layersOf(st.backgroundSize)[0] ?? "auto", layersOf(st.backgroundPosition)[0]);
      shapes.push({ kind: "pic", ...pic, d, v: cut(d, show), opacity });
    }
    if (el.tagName === "IMG" && el.currentSrc?.startsWith("data:")) {
      const pic = await picture(el.currentSrc).catch(() => null);
      if (pic) {
        const d = place(box, pic.nw, pic.nh, st.objectFit, st.objectPosition);
        shapes.push({ kind: "pic", ...pic, d, v: cut(d, show), opacity });
      }
    }
    // each border side a thin bar
    for (const [side, bar] of [
      ["Top", (w) => ({ ...box, h: w })],
      ["Bottom", (w) => ({ ...box, y: box.y + box.h - w, h: w })],
      ["Left", (w) => ({ ...box, w })],
      ["Right", (w) => ({ ...box, x: box.x + box.w - w, w })],
    ]) {
      const w = parseFloat(st[`border${side}Width`]);
      const c = hex(st[`border${side}Color`]);
      if (w > 0 && st[`border${side}Style`] !== "none" && c.alpha > 0.01) {
        const b = cut(bar(w), clip);
        if (b.w > 0 && b.h > 0) shapes.push({ kind: "rect", ...b, radius: 0, fill: { ...c, alpha: c.alpha * opacity } });
      }
    }
  }
  return shapes.filter((x) => x.kind !== "pic" || (x.v.w >= 1 && x.v.h >= 1));
}

let fontsIn;
// the design laid out for real, off-screen in its own shadow root, for fn to read
async function mounted(x, fn) {
  // her fonts, under the names she writes, for the measuring too
  fontsIn ??= fonts()
    .then((css) => document.head.append(Object.assign(document.createElement("style"), { textContent: css })))
    .catch((e) => {
      fontsIn = undefined;
      throw e;
    });
  await fontsIn;
  const host = Object.assign(document.createElement("div"), { inert: true });
  host.style.cssText = `position:fixed;left:-30000px;top:0;width:${x.w}px;height:${x.h}px;pointer-events:none`;
  const shadow = host.attachShadow({ mode: "open" });
  shadow.innerHTML = `<style>${x.css}</style><div class="mons-canvas">${inert(x.html)}</div>`;
  document.body.append(host);
  try {
    await document.fonts.ready;
    await Promise.all([...shadow.querySelectorAll("img")].map((i) => i.decode().catch(() => {})));
    return await fn(shadow.querySelector(".mons-canvas"));
  } finally {
    host.remove();
  }
}
async function layers(x) {
  return mounted(x, async (root) => {
    const boxes = measure(root);
    // the same slide with its words see-through: the picture under the text boxes
    const bare = { ...x, url: svgUrl(x.html, `${x.css}\n${HIDE}`, x.w, x.h) };
    try {
      return { jpeg: new Uint8Array(await (await raster(bare, "image/jpeg")).arrayBuffer()), boxes };
    } catch {
      // Safari: the same picture painted by html2canvas-pro; failing that, the slide built from shapes
      try {
        return { jpeg: new Uint8Array(await (await snapshot(x, "image/jpeg", false)).arrayBuffer()), boxes };
      } catch (e) {
        console.error("snapshot", e);
        return { shapes: await paint(root), boxes };
      }
    } finally {
      URL.revokeObjectURL(bare.url);
    }
  });
}

// her words see-through: the picture under a PowerPoint's text boxes
const HIDE = ".mons-canvas *,.mons-canvas *::before,.mons-canvas *::after{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;text-decoration-color:transparent!important;caret-color:transparent!important}";

// Safari's way to a picture of the design: html2canvas-pro paints the laid-out page onto a plain
// canvas itself (no SVG), which Safari lets give its pixels back. The page is laid out in a hidden
// frame that can't run anything (sandbox), from her HTML cleared of scripts (inert).
async function snapshot(x, type, words = true) {
  const { default: html2canvas } = await import("html2canvas-pro");
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-same-origin");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = `position:fixed;left:-30000px;top:0;width:${x.w}px;height:${x.h}px;border:0;visibility:hidden`;
  frame.srcdoc = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0}${x.css}${words ? "" : `\n${HIDE}`}</style></head><body><div class="mons-canvas">${inert(x.html)}</div></body></html>`;
  const loaded = new Promise((ok) => (frame.onload = ok));
  document.body.append(frame);
  try {
    await loaded;
    const doc = frame.contentDocument;
    await doc.fonts.ready;
    await Promise.all([...doc.images].map((i) => i.decode().catch(() => {})));
    const c = await html2canvas(doc.querySelector(".mons-canvas"), { scale: x.scale, width: x.w, height: x.h, backgroundColor: "#ffffff", logging: false, useCORS: false });
    return await blobOf(c, type);
  } finally {
    frame.remove();
  }
}

// the pieces (paint, measure) drawn on a plain canvas, which Safari lets give its pixels back
const rgba = (c, a = 1) => `rgba(${parseInt(c.slice(0, 2), 16)},${parseInt(c.slice(2, 4), 16)},${parseInt(c.slice(4, 6), 16)},${a})`;
async function drawPieces(shapes, boxes, { w, h, scale }, type) {
  const c = Object.assign(document.createElement("canvas"), { width: w * scale, height: h * scale });
  const ctx = c.getContext("2d");
  ctx.scale(scale, scale);
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, w, h);
  for (const sh of shapes) {
    ctx.save();
    if (sh.kind === "pic") {
      const { d, v, img, nw, nh } = sh;
      ctx.globalAlpha = sh.opacity;
      ctx.drawImage(img, ((v.x - d.x) / d.w) * nw, ((v.y - d.y) / d.h) * nh, (v.w / d.w) * nw, (v.h / d.h) * nh, v.x, v.y, v.w, v.h);
    } else {
      if (sh.gradient) {
        const t = (sh.gradient.angle * Math.PI) / 180;
        const [dx, dy] = [Math.sin(t), -Math.cos(t)];
        const half = (Math.abs(sh.w * dx) + Math.abs(sh.h * dy)) / 2;
        const [cx, cy] = [sh.x + sh.w / 2, sh.y + sh.h / 2];
        const g = ctx.createLinearGradient(cx - dx * half, cy - dy * half, cx + dx * half, cy + dy * half);
        for (const s of sh.gradient.stops) g.addColorStop(Math.min(Math.max(s.at, 0), 1), rgba(s.color, s.alpha ?? 1));
        ctx.fillStyle = g;
      } else ctx.fillStyle = rgba(sh.fill.color, sh.fill.alpha ?? 1);
      ctx.beginPath();
      if (sh.radius > 0.5 && ctx.roundRect) ctx.roundRect(sh.x, sh.y, sh.w, sh.h, sh.radius);
      else ctx.rect(sh.x, sh.y, sh.w, sh.h);
      ctx.fill();
    }
    ctx.restore();
  }
  // the words, wrapped to their box as the page had them
  for (const b of boxes) {
    let y = b.y;
    for (const runs of b.lines) {
      const size = Math.max(...runs.map((r) => r.px));
      const lh = (b.lineHeight ?? 1.2) * size;
      const words = runs.flatMap((r) => r.text.split(/(?<=\s)/).map((t) => ({ ...r, text: t })));
      const font = (r) => `${r.italic ? "italic " : ""}${r.bold ? 700 : 400} ${r.px}px "${r.font}", sans-serif`;
      const width = (r) => {
        ctx.font = font(r);
        if ("letterSpacing" in ctx) ctx.letterSpacing = `${r.spacing || 0}px`;
        return ctx.measureText(r.text).width;
      };
      const rows = [[]];
      let used = 0;
      for (const wd of words) {
        const ww = width(wd);
        // a little slack: a line the page kept whole shouldn't break over a font's last pixels
        if (used + ww > b.w * 1.08 && rows.at(-1).length) {
          rows.push([]);
          used = 0;
        }
        rows.at(-1).push({ ...wd, ww });
        used += ww;
      }
      for (const row of rows) {
        const total = row.reduce((t, r) => t + r.ww, 0) - (row.length ? width({ ...row.at(-1), text: row.at(-1).text }) - width({ ...row.at(-1), text: row.at(-1).text.trimEnd() }) : 0);
        let x = b.align === "center" ? b.x + (b.w - total) / 2 : b.align === "right" || b.align === "end" ? b.x + b.w - total : b.x;
        for (const r of row) {
          width(r);
          ctx.fillStyle = rgba(r.color ?? "14213A", r.alpha ?? 1);
          ctx.textBaseline = "alphabetic";
          ctx.fillText(r.text, x, y + (lh - size) / 2 + size * 0.8);
          x += r.ww;
        }
        y += lh;
      }
    }
  }
  return blobOf(c, type);
}
const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
async function pptxOf(file, d) {
  const { deckPptx } = await import("./pptx");
  const slides = [];
  for (const x of d.slides) slides.push(await layers(x)); // one at a time: each is laid out in the page
  return new Blob([deckPptx(slides, base(file))], { type: PPTX });
}
async function downloadPptx(file, d) {
  return { blob: await pptxOf(file, d), name: `${base(file)}.pptx` };
}
// the same file into the business Google Drive as Google Slides (google.js slides), opened in a new tab
async function toGoogleSlides(file, d) {
  const tab = window.open("", "_blank"); // opened now, while the click still counts, so it isn't blocked
  if (tab) {
    tab.opener = null;
    tab.document.title = "Preparing slides…";
  }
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
  const [ready, setReady] = useState(null); // { blob, name } made on a phone, waiting for a tap to save
  // a single design on a phone: its PNG made while it's being looked at, so Download opens the share
  // sheet on the first tap (a deck isn't: all its slides at once is too much for an iPhone)
  const [png, setPng] = useState(null);
  const [preparing, setPreparing] = useState(false); // the PNG being made: one picture at a time on a phone
  useEffect(() => {
    if (!d || d.slides || !matchMedia("(pointer: coarse)").matches) return;
    let alive = true;
    setPreparing(true);
    pictureOf(d, "image/png")
      .then((blob) => alive && setPng({ blob, name: `${base(file)}.png` }), () => {})
      .finally(() => alive && setPreparing(false));
    return () => {
      alive = false;
    };
  }, [d]);
  useEffect(() => {
    let made;
    let alive = true;
    // closed before it was drawn: its slides are let go, not kept in memory
    build(file).then((x) => (alive ? setD((made = x)) : forget(x)), (e) => alive && setError(e.message || "The design couldn't be drawn"));
    // the heavy parts loaded now, not on the tap: a phone's tap stays fresh, and a stale build fails here
    import("html2canvas-pro").catch(() => {});
    return () => {
      alive = false;
      if (made) forget(made);
    };
  }, [file.path]);
  const go = (kind, fn) => async () => {
    setBusy(kind);
    setError("");
    setReady(null);
    try {
      const out = await fn(file, d);
      // a phone's share sheet needs a fresh tap: building the file may have outlasted this one
      if (out) matchMedia("(pointer: coarse)").matches && !navigator.userActivation?.isActive ? setReady(out) : await save(out.blob, out.name);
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
        {ready && (
          <button type="button" className={`${btn} w-full justify-center`} onClick={() => save(ready.blob, ready.name).then(() => setReady(null))}>
            <Download className="size-4" aria-hidden /> Save {ready.name}
          </button>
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
              <button type="button" className={btn} disabled={!d || !!busy || preparing} onClick={png ? () => save(png.blob, png.name).catch((e) => setError(e.message)) : go("png", async (f, x) => ({ blob: await pictureOf(x, "image/png"), name: `${base(f)}.png` }))}>
                <Download className="size-4" aria-hidden /> {busy === "png" ? "Saving…" : "Download PNG"}
              </button>
              <button type="button" className={btnGhost} disabled={!d || !!busy || preparing} onClick={go("pdf", downloadPdf)}>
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
