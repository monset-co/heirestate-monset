// A deck's slides as a PowerPoint file, 16:9: each slide's background is a picture of Mons's layout
// with its words taken out (photos, colours, shapes), under real text boxes holding the words, placed, sized and
// styled as she laid them out (admin/src/Design.jsx measures them). So the words can be edited in
// PowerPoint, Keynote or Google Slides; moving a photo means asking her. The smallest package those
// open: one master, one blank layout, a plain theme. No library: fflate zips it.
import { zipSync, strToU8 } from "fflate";

const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const CT = "application/vnd.openxmlformats-officedocument.presentationml";
const W = 12192000; // 13.333 in, in EMU
const H = 6858000; // 7.5 in
const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const rels = (list) => `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, type, target]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`).join("")}</Relationships>`;
const group = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const solid = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
const theme = `${head}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Heir Estates"><a:themeElements><a:clrScheme name="Heir Estates">${[
  ["dk1", "14213A"],
  ["lt1", "FFFFFF"],
  ["dk2", "14213A"],
  ["lt2", "F6F1E8"],
  ["accent1", "C49B4C"],
  ["accent2", "14213A"],
  ["accent3", "7A8A99"],
  ["accent4", "A8432F"],
  ["accent5", "3F6E5A"],
  ["accent6", "D9C9A3"],
  ["hlink", "C49B4C"],
  ["folHlink", "7A8A99"],
]
  .map(([k, v]) => `<a:${k}><a:srgbClr val="${v}"/></a:${k}>`)
  .join("")}</a:clrScheme><a:fontScheme name="Heir Estates">${["majorFont", "minorFont"].map((f) => `<a:${f}><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:${f}>`).join("")}</a:fontScheme><a:fmtScheme name="Heir Estates"><a:fillStyleLst>${solid.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${`<a:ln w="9525">${solid}</a:ln>`.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${"<a:effectStyle><a:effectLst/></a:effectStyle>".repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${solid.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;

const PX = 6350; // EMU per px of a 1920 × 1080 slide
const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
const ALIGN = { center: "ctr", right: "r", end: "r", justify: "just" };

// what kind of type a font is, so a computer without it (PowerPoint on most PCs) stands in a serif
// for a serif rather than Calibri for everything
const SERIF = /bodoni|marcellus|playfair|cormorant|garamond|georgia|times|serif$|didot|baskerville|lora|libre caslon/i;
const family = (f) => (!f ? "" : SERIF.test(f) && !/sans/i.test(f) ? ' pitchFamily="18" charset="0"' : ' pitchFamily="34" charset="0"');

// one run of text: { text, font, px (size), bold, italic, color "RRGGBB", alpha 0–1, spacing px, underline }
const runXml = (r) =>
  `<a:r><a:rPr lang="en-PH" sz="${Math.max(100, Math.round(r.px * 50))}"${r.bold ? ' b="1"' : ""}${r.italic ? ' i="1"' : ""}${r.underline ? ' u="sng"' : ""}${r.spacing ? ` spc="${Math.round(r.spacing * 50)}"` : ""} dirty="0"><a:solidFill><a:srgbClr val="${r.color ?? "000000"}">${r.alpha != null && r.alpha < 1 ? `<a:alpha val="${Math.round(r.alpha * 100000)}"/>` : ""}</a:srgbClr></a:solidFill><a:latin typeface="${esc(r.font ?? "Calibri")}"${family(r.font)}/><a:cs typeface="${esc(r.font ?? "Calibri")}"${family(r.font)}/></a:rPr><a:t>${esc(r.text)}</a:t></a:r>`;

// a text box: { x, y, w, h (px), align, lineHeight (× the font size), lines: [[run…]…] }
function boxXml(b, id) {
  const pct = b.lineHeight ? Math.round(Math.min(Math.max(b.lineHeight / 1.2, 0.5), 3) * 100000) : null;
  const paras = b.lines
    .map((runs) => `<a:p><a:pPr algn="${ALIGN[b.align] ?? "l"}">${pct ? `<a:lnSpc><a:spcPct val="${pct}"/></a:lnSpc>` : ""}<a:spcBef><a:spcPts val="0"/></a:spcBef><a:spcAft><a:spcPts val="0"/></a:spcAft></a:pPr>${runs.map(runXml).join("")}<a:endParaRPr lang="en-PH" sz="${Math.round((runs[0]?.px ?? 24) * 50)}" dirty="0"/></a:p>`)
    .join("");
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Text ${id - 1}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${Math.round(b.x * PX)}" y="${Math.round(b.y * PX)}"/><a:ext cx="${Math.max(PX, Math.round(b.w * PX))}" cy="${Math.max(PX, Math.round(b.h * PX))}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="t"><a:noAutofit/></a:bodyPr><a:lstStyle/>${paras}</p:txBody></p:sp>`;
}

// a slide built from pieces (Design.jsx paint, where the browser can't picture it): colour blocks,
// gradients and border bars as shapes, photos as pictures cropped to what showed
const clr = (c, a) => `<a:srgbClr val="${c ?? "000000"}">${a != null && a < 1 ? `<a:alpha val="${Math.round(Math.max(0, a) * 100000)}"/>` : ""}</a:srgbClr>`;
const at = (b) => `<a:xfrm><a:off x="${Math.round(b.x * PX)}" y="${Math.round(b.y * PX)}"/><a:ext cx="${Math.max(1, Math.round(b.w * PX))}" cy="${Math.max(1, Math.round(b.h * PX))}"/></a:xfrm>`;
function shapeXml(sh, id, rid) {
  if (sh.kind === "pic") {
    const { d, v } = sh;
    const k = (n) => Math.round(n * 100000);
    const crop = `l="${k((v.x - d.x) / d.w)}" t="${k((v.y - d.y) / d.h)}" r="${k((d.x + d.w - v.x - v.w) / d.w)}" b="${k((d.y + d.h - v.y - v.h) / d.h)}"`;
    return `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="Photo ${id}"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${rid}">${sh.opacity < 1 ? `<a:alphaModFix amt="${k(sh.opacity)}"/>` : ""}</a:blip><a:srcRect ${crop}/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${at(v)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
  }
  const fill = sh.gradient
    ? `<a:gradFill rotWithShape="1"><a:gsLst>${sh.gradient.stops.map((g) => `<a:gs pos="${Math.round(Math.min(Math.max(g.at, 0), 1) * 100000)}">${clr(g.color, g.alpha)}</a:gs>`).join("")}</a:gsLst><a:lin ang="${Math.round((((sh.gradient.angle - 90) % 360) + 360) % 360) * 60000}" scaled="0"/></a:gradFill>`
    : `<a:solidFill>${clr(sh.fill.color, sh.fill.alpha)}</a:solidFill>`;
  const round = sh.radius > 0.5 ? `<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val ${Math.round(Math.min(sh.radius / Math.min(sh.w, sh.h), 0.5) * 100000)}"/></a:avLst></a:prstGeom>` : '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>';
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Shape ${id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${at(sh)}${round}${fill}<a:ln><a:noFill/></a:ln></p:spPr></p:sp>`;
}

/** slides: [{ jpeg: Uint8Array (the slide without its words), boxes: [text box…] }], in order. Returns the .pptx bytes. */
export function deckPptx(slides, title = "Presentation") {
  // a slide without a picture of itself (jpeg) carries shapes, and its photos as media of its own
  const media = slides.map((sl, k) => (sl.shapes ?? []).filter((x) => x.kind === "pic").map((x, j) => ({ x, name: `s${k + 1}-${j + 1}.${x.ext}` })));
  const n = slides.length;
  const files = {
    "[Content_Types].xml": `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="png" ContentType="image/png"/><Override PartName="/ppt/presentation.xml" ContentType="${CT}.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="${CT}.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="${CT}.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>${slides.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="${CT}.slide+xml"/>`).join("")}</Types>`,
    "_rels/.rels": `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="ppt/presentation.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
    "docProps/core.xml": `${head}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${esc(title)}</dc:title><dc:creator>Heir Estates</dc:creator></cp:coreProperties>`,
    "ppt/presentation.xml": `${head}<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 3}"/>`).join("")}</p:sldIdLst><p:sldSz cx="${W}" cy="${H}"/><p:notesSz cx="${H}" cy="${W}"/></p:presentation>`,
    "ppt/_rels/presentation.xml.rels": rels([["rId1", "slideMaster", "slideMasters/slideMaster1.xml"], ["rId2", "theme", "theme/theme1.xml"], ...slides.map((_, i) => [`rId${i + 3}`, "slide", `slides/slide${i + 1}.xml`])]),
    "ppt/theme/theme1.xml": theme,
    "ppt/slideMasters/slideMaster1.xml": `${head}<p:sldMaster ${NS}><p:cSld><p:spTree>${group}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`,
    "ppt/slideMasters/_rels/slideMaster1.xml.rels": rels([["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"], ["rId2", "theme", "../theme/theme1.xml"]]),
    "ppt/slideLayouts/slideLayout1.xml": `${head}<p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>${group}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
    "ppt/slideLayouts/_rels/slideLayout1.xml.rels": rels([["rId1", "slideMaster", "../slideMasters/slideMaster1.xml"]]),
  };
  slides.forEach((sl, k) => {
    const i = k + 1;
    const pics = media[k];
    if (sl.jpeg) {
      // the picture as the slide's background: out of the way of a click, and kept by Google Slides
      const bg = '<p:bg><p:bgPr><a:blipFill dpi="0" rotWithShape="1"><a:blip r:embed="rId2"/><a:srcRect/><a:stretch><a:fillRect/></a:stretch></a:blipFill><a:effectLst/></p:bgPr></p:bg>';
      files[`ppt/slides/slide${i}.xml`] = `${head}<p:sld ${NS}><p:cSld>${bg}<p:spTree>${group}${(sl.boxes ?? []).map((b, j) => boxXml(b, j + 2)).join("")}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
      files[`ppt/slides/_rels/slide${i}.xml.rels`] = rels([["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"], ["rId2", "image", `../media/slide${i}.jpeg`]]);
    } else {
      let id = 2;
      let p = 0;
      const parts = (sl.shapes ?? []).map((sh) => shapeXml(sh, id++, sh.kind === "pic" ? `rId${2 + p++}` : null));
      files[`ppt/slides/slide${i}.xml`] = `${head}<p:sld ${NS}><p:cSld><p:spTree>${group}${parts.join("")}${(sl.boxes ?? []).map((b) => boxXml(b, id++)).join("")}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
      files[`ppt/slides/_rels/slide${i}.xml.rels`] = rels([["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"], ...pics.map((m, n) => [`rId${2 + n}`, "image", `../media/${m.name}`])]);
    }
  });
  const out = Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)]));
  slides.forEach((sl, i) => sl.jpeg && (out[`ppt/media/slide${i + 1}.jpeg`] = [sl.jpeg, { level: 0 }])); // already compressed
  media.flat().forEach((m) => (out[`ppt/media/${m.name}`] = [m.x.bytes, { level: 0 }]));
  return zipSync(out);
}
