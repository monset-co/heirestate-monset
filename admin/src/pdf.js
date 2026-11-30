// One JPEG as a one-page PDF, the page w × h points (1 pt = 1/72 inch), the image filling it.
// Enough for a design's print copy without a PDF library.
export function jpegPdf(jpeg, px, py, w, h) {
  const enc = new TextEncoder();
  const parts = [];
  const at = [];
  let len = 0;
  const put = (x) => {
    const b = typeof x === "string" ? enc.encode(x) : x;
    parts.push(b);
    len += b.length;
  };
  const obj = (n, dict, stream) => {
    at[n] = len;
    put(`${n} 0 obj\n${dict}\n`);
    if (stream) put("stream\n"), put(stream), put("\nendstream\n");
    put("endobj\n");
  };
  const draw = `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`;
  put("%PDF-1.4\n");
  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`);
  obj(4, `<< /Type /XObject /Subtype /Image /Width ${px} /Height ${py} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>`, jpeg);
  obj(5, `<< /Length ${draw.length} >>`, draw);
  const xref = len;
  put(`xref\n0 6\n0000000000 65535 f \n${at.slice(1).map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(len);
  let i = 0;
  for (const p of parts) out.set(p, i), (i += p.length);
  return out;
}
