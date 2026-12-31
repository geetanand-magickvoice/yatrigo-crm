// Minimal dependency-free PDF writer: plain text, Helvetica, A4, automatic line wrap and pagination.
// Text must be printable ASCII (Helvetica with WinAnsi encoding); other characters are replaced.

const PAGE_W = 595, PAGE_H = 842, MARGIN = 50, SIZE = 10, LEADING = 13;
const MAX_CHARS = 98; // about the width of a line at 10pt Helvetica inside the margins

function toAscii(s) {
  return s
    .replace(/[–—]/g, '-')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/₹/g, 'Rs. ')
    .replace(/[^\x20-\x7E]/g, '?');
}

function wrap(line) {
  if (line.length <= MAX_CHARS) return [line];
  const out = [];
  let cur = '';
  for (const word of line.split(' ')) {
    if ((cur + ' ' + word).trim().length > MAX_CHARS) { if (cur) out.push(cur); cur = word; }
    else cur = (cur ? cur + ' ' : '') + word;
  }
  if (cur) out.push(cur);
  return out;
}

const esc = s => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

export function textToPdf(text, { title = 'Document' } = {}) {
  const lines = text.split(/\r?\n/).map(toAscii).flatMap(wrap);
  const perPage = Math.floor((PAGE_H - 2 * MARGIN) / LEADING);
  const pages = [];
  for (let i = 0; i < lines.length; i += perPage) pages.push(lines.slice(i, i + perPage));
  if (!pages.length) pages.push(['']);

  const objects = []; // index 0 -> object 1
  const add = body => { objects.push(body); return objects.length; };
  const catalogId = add(null);
  const pagesId = add(null);
  const fontId = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const infoId = add(`<< /Title (${esc(toAscii(title))}) /Producer (yatrigo build-data) >>`);
  const pageIds = [];
  for (const pageLines of pages) {
    const ops = [`BT /F1 ${SIZE} Tf ${LEADING} TL ${MARGIN} ${PAGE_H - MARGIN} Td`];
    for (const l of pageLines) ops.push(`(${esc(l)}) Tj T*`);
    ops.push('ET');
    const stream = ops.join('\n');
    const contentId = add(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`);
    pageIds.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`));
  }
  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

  let out = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  out += offsets.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R /Info ${infoId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
