// Read-only PDF version of a safety report. Editing, copying-page-assembly and annotation are
// switched off with PDF permissions (printing and text selection stay on).
import PDFDocument from 'pdfkit';
import crypto from 'node:crypto';

const MAROON = '#6E1423';
const BRICK = '#A8352A';
const CREAM = '#F6EFE3';
const LINE = '#D9CDBA';
const INK = '#2B2320';
const MUTED = '#6B5E55';
const M = 54;            // page margin
const LABEL_W = 150;

// Helvetica (built in) covers Windows-1252. Swap a few common characters and drop the rest.
function clean(text) {
  return String(text ?? '')
    .replace(/[‘’‛]/g, "'").replace(/[“”‟]/g, '"')
    .replace(/…/g, '...').replace(/[•●]/g, '*')
    .replace(/[^\n\x20-\x7E -ÿ–—]/g, '?');
}

export function renderPdf(model) {
  return new Promise((resolve, reject) => {
    const ownerPassword = process.env.PDF_OWNER_PASSWORD || crypto.randomBytes(16).toString('hex');
    const doc = new PDFDocument({
      size: 'LETTER',
      margins: { top: 70, bottom: 60, left: M, right: M },
      bufferPages: true,
      userPassword: '',
      ownerPassword,
      pdfVersion: '1.7ext3',
      permissions: {
        printing: 'highResolution', copying: true, contentAccessibility: true,
        modifying: false, annotating: false, fillingForms: false, documentAssembly: false,
      },
      info: { Title: `${model.title} ${model.caseNo || ''}`.trim(), Author: model.company, Creator: 'Dinto Safety', Subject: 'Safety report' },
    });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const width = doc.page.width - M * 2;
    const bottom = () => doc.page.height - doc.page.margins.bottom;
    const ensure = (h) => { if (doc.y + h > bottom()) doc.addPage(); };

    // Title block
    doc.font('Helvetica').fontSize(9).fillColor(MUTED).text(clean(model.company), M, doc.y);
    doc.moveDown(0.2).font('Helvetica-Bold').fontSize(24).fillColor(MAROON).text('SAFETY REPORT');
    doc.font('Helvetica-Bold').fontSize(12).fillColor(BRICK).text(clean(`${model.title}  |  ${model.caseNo || ''}  |  ${model.status}`));
    doc.moveDown(0.6);

    const sectionTitle = (title) => {
      ensure(60);
      doc.moveDown(0.5);
      doc.font('Helvetica-Bold').fontSize(10.5).fillColor(MAROON).text(clean(title.toUpperCase()), M, doc.y, { characterSpacing: 0.6 });
      const y = doc.y + 2;
      doc.moveTo(M, y).lineTo(M + width, y).lineWidth(1.2).strokeColor(BRICK).stroke();
      doc.y = y + 6;
    };

    const row = (label, value) => {
      const text = clean(value);
      doc.font('Helvetica').fontSize(10);
      const vh = doc.heightOfString(text, { width: width - LABEL_W - 16 });
      doc.font('Helvetica-Bold').fontSize(9);
      const lh = doc.heightOfString(clean(label), { width: LABEL_W - 14 });
      const h = Math.max(vh, lh) + 10;
      ensure(Math.min(h, 120));
      const y = doc.y;
      doc.rect(M, y, LABEL_W, h).fill(CREAM);
      doc.rect(M, y, width, h).lineWidth(0.5).strokeColor(LINE).stroke();
      doc.moveTo(M + LABEL_W, y).lineTo(M + LABEL_W, y + h).stroke();
      doc.fillColor(MAROON).font('Helvetica-Bold').fontSize(9).text(clean(label), M + 7, y + 5, { width: LABEL_W - 14 });
      doc.fillColor(INK).font('Helvetica').fontSize(10).text(text, M + LABEL_W + 8, y + 5, { width: width - LABEL_W - 16 });
      doc.y = y + h;
    };

    for (const s of model.sections) {
      sectionTitle(s.title);
      for (const [label, value] of s.rows) row(label, value);
    }

    if (model.photos.length) {
      sectionTitle(`Photos (${model.photos.length})`);
      const colW = (width - 14) / 2;
      const maxH = 200;
      for (let i = 0; i < model.photos.length; i += 2) {
        const pair = model.photos.slice(i, i + 2);
        const dims = pair.map((p) => {
          const k = Math.min(colW / p.width, maxH / p.height, 1);
          return { w: p.width * k, h: p.height * k };
        });
        const rowH = Math.max(...dims.map((d) => d.h)) + 26;
        ensure(rowH);
        const y = doc.y;
        pair.forEach((p, j) => {
          const x = M + j * (colW + 14);
          doc.image(p.data, x, y, { width: dims[j].w, height: dims[j].h });
          doc.font('Helvetica-Oblique').fontSize(8).fillColor(MUTED).text(clean(p.caption || p.name || ''), x, y + dims[j].h + 3, { width: colW, height: 20, ellipsis: true });
        });
        doc.y = y + rowH;
      }
      if (model.skippedPhotos) {
        doc.font('Helvetica-Oblique').fontSize(8).fillColor(MUTED).text(`${model.skippedPhotos} additional photo(s) are stored in Dinto Safety but not shown here.`, M, doc.y);
      }
    }

    if (model.attachments.length) {
      sectionTitle('Other attachments');
      doc.font('Helvetica').fontSize(10).fillColor(INK);
      for (const n of model.attachments) doc.text(`* ${clean(n)}`, M + 6, doc.y);
    }

    ensure(190);
    sectionTitle('Review');
    const sigY = doc.y + 30;
    [['Safety manager signature', 'Date'], ['Reviewed by', 'Date']].forEach(([a, b], i) => {
      const y = sigY + i * 46;
      doc.moveTo(M, y).lineTo(M + width * 0.62, y).lineWidth(0.8).strokeColor(INK).stroke();
      doc.moveTo(M + width * 0.68, y).lineTo(M + width, y).stroke();
      doc.font('Helvetica').fontSize(8).fillColor(MUTED).text(a, M, y + 3).text(b, M + width * 0.68, y + 3);
    });

    // Header and footer on every page
    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i++) {
      doc.switchToPage(range.start + i);
      const saved = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      doc.font('Helvetica-Bold').fontSize(8).fillColor(MAROON).text(clean(model.company), M, 30, { lineBreak: false });
      doc.font('Helvetica').fillColor(MUTED).text(clean(`Safety Report ${model.caseNo || ''}`), M, 30, { width, align: 'right', lineBreak: false });
      doc.moveTo(M, 44).lineTo(M + width, 44).lineWidth(0.8).strokeColor(MAROON).stroke();
      doc.font('Helvetica').fontSize(7.5).fillColor(MUTED).text(
        `Confidential - safety and injury information.  Generated ${model.generated.toLocaleDateString('en-US')}.  Page ${i + 1} of ${range.count}`,
        M, doc.page.height - 36, { width, align: 'center', lineBreak: false },
      );
      doc.page.margins.bottom = saved;
    }
    doc.end();
  });
}
