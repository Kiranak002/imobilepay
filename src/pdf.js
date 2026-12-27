/**
 * iMobile - tiny PDF writer (no dependencies).
 * Produces a simple, readable multi-page PDF using built-in Helvetica.
 * Used for customer account statements.
 */

const PAGE_W = 595.28; // A4 points
const PAGE_H = 841.89;
const MARGIN = 40;
const LINE_H = 14;
const LINES_PER_PAGE = 48;

function ascii(s) {
  return String(s ?? '')
    .replace(/₹/g, 'Rs. ')
    .replace(/[–—]/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[’]/g, "'")
    .replace(/[^\x20-\x7E]/g, '');
}

function esc(s) {
  return ascii(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function textOp(str, x, y, size = 9, bold = false, gray = 0) {
  const font = bold ? '/F2' : '/F1';
  return `BT ${gray ? `${gray} g ` : ''}${font} ${size} Tf ${x} ${y} Td (${esc(str)}) Tj ET\n`;
}

function fittedText(text, width, preferredSize = 8.5) {
  const value = String(text ?? '');
  const maxChars = Math.max(1, Math.floor((width - 3) / (preferredSize * 0.55)));
  return {
    text: value.length > maxChars ? `${value.slice(0, Math.max(1, maxChars - 1)).trimEnd()}...` : value,
    size: preferredSize,
  };
}

function lineOp(x1, y1, x2, y2, gray = 0.75) {
  return `${gray} G ${x1} ${y1} m ${x2} ${y2} l S\n`;
}

/**
 * Build a PDF byte buffer.
 * sections: array of blocks; each block is one of:
 *  { text, size, bold, gap, gray, indent }  -> a single line
 *  { rule: true }
 *  { table: { headers: [], widths: [], rows: [[]] } }
 */
export function buildPdf(sections) {
  // 1. flatten to drawing commands with page breaks
  const pages = [];
  let ops = [];
  let y = PAGE_H - MARGIN;
  let pageNo = 1;

  const newPage = () => {
    pages.push(ops);
    ops = [];
    y = PAGE_H - MARGIN;
    pageNo += 1;
  };
  const need = (n) => { if (y - n * LINE_H < MARGIN + 30) newPage(); };

  const addLine = (block) => {
    const size = block.size || 9;
    need(1);
    y -= size + (block.gap ?? 4);
    ops.push(textOp(block.text, MARGIN + (block.indent || 0), y, size, !!block.bold, block.gray || 0));
  };

  for (const block of sections) {
    if (block.rule) {
      need(1);
      y -= 8;
      ops.push(lineOp(MARGIN, y, PAGE_W - MARGIN, y));
      y -= 4;
      continue;
    }
    if (block.table) {
      const { headers, widths, rows, rightAlignIndices = [] } = block.table;
      // header
      need(2);
      y -= LINE_H;
      let x = MARGIN;
      headers.forEach((h, i) => {
        const size = 8;
        const text = String(h);
        const tx = rightAlignIndices.includes(i)
          ? x + widths[i] - (text.length * size * 0.55) - 2
          : x;
        ops.push(textOp(text, tx, y, size, true, 0.25));
        x += widths[i];
      });
      y -= 4;
      ops.push(lineOp(MARGIN, y, PAGE_W - MARGIN, y, 0.6));
      for (const row of rows) {
        need(1);
        y -= LINE_H;
        let cx = MARGIN;
        row.forEach((cell, i) => {
          const fitted = fittedText(cell, widths[i], 7.2);
          const size = fitted.size;
          const text = fitted.text;
          const tx = rightAlignIndices.includes(i)
            ? cx + widths[i] - (text.length * size * 0.55) - 2
            : cx;
          ops.push(textOp(text, tx, y, size, false, 0));
          cx += widths[i];
        });
      }
      continue;
    }
    if (Array.isArray(block)) { block.forEach(addLine); continue; }
    addLine(block);
  }
  pages.push(ops);

  // 2. add page footers
  const totalPages = pages.length;
  pages.forEach((pageOps, i) => {
    const yFooter = MARGIN - 10;
    pageOps.push(lineOp(MARGIN, yFooter + 14, PAGE_W - MARGIN, yFooter + 14, 0.8));
    pageOps.push(textOp('iMobile - Computer generated account statement ', MARGIN, yFooter, 7.5, false, 0.35));
    pageOps.push(textOp(`Page ${i + 1} of ${totalPages}`, PAGE_W - MARGIN - 60, yFooter, 7.5, false, 0.35));
  });

  // 3. assemble PDF objects
  const objects = [];
  const addObject = (body) => { objects.push(body); return objects.length; }; // 1-based ids

  const catalogId = addObject(''); // placeholder, filled later
  const pagesId = addObject('');
  const fontRegular = addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const fontBold = addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');

  const pageIds = [];
  for (const pageOps of pages) {
    const stream = pageOps.join('');
    const contentId = addObject(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}endstream`);
    const pageId = addObject(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] ` +
      `/Resources << /Font << /F1 ${fontRegular} 0 R /F2 ${fontBold} 0 R >> >> /Contents ${contentId} 0 R >>`
    );
    pageIds.push(pageId);
  }

  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

  // 4. serialize with xref
  let out = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const offsets = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefStart = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  offsets.forEach((off) => { out += `${String(off).padStart(10, '0')} 00000 n \n`; });
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

/** High-level statement PDF. */
export function statementPDF({ title, customer, account, ifsc, branch, period, opening, closing, rows, generatedAt }) {
  const money = (v) => (v === null || v === undefined ? '' : Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const openingText = money(opening);
  const sections = [
    { text: 'iMobile - Digital Banking', size: 14, bold: true },
    { text: 'This is a computer generated statement and does not require a signature.', size: 8, gray: 0.35 },
    { rule: true },
    { text: title, size: 12, bold: true },
    { text: `Customer: ${customer}`, size: 9.5 },
    { text: `Account number: ${account}`, size: 9.5 },
    { text: `Branch address: ${branch}`, size: 9.5 },
    { text: `IFSC: ${ifsc}`, size: 9.5 },
    { text: `Statement period: ${period}`, size: 9.5 },
    { text: `Generated: ${generatedAt} (local machine)`, size: 9.5 },
    { text: `Opening balance: Rs. ${openingText}    Closing balance: Rs. ${money(closing)}`, size: 9.5, bold: true },
    { rule: true },
    {
      table: {
        headers: ['Date', 'Reference', 'Type', 'Description', 'Debit', 'Credit', 'Status'],
        widths: [45, 75, 55, 145, 65, 65, 65],
        rightAlignIndices: [4, 5],
        rows: rows.map((r) => [
          r.date, r.ref, r.type, r.description, money(r.debit), money(r.credit), r.status,
        ]),
      },
    },
    { rule: true },
    { text: `Total entries: ${rows.length}`, size: 9 },
    { text: 'This document is generated by a local and has no monetary value.', size: 8.5, gray: 0.35 },
  ];
  return buildPdf(sections);
}
