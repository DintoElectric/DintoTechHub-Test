// Editable Word (.docx) version of a safety report.
import {
  Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, ShadingType,
  BorderStyle, ImageRun, Header, Footer, PageNumber, AlignmentType, VerticalAlign,
} from 'docx';

const MAROON = '6E1423';
const BRICK = 'A8352A';
const CREAM = 'F6EFE3';
const LINE = 'D9CDBA';
const INK = '2B2320';
const FONT = 'Arial';
const FULL = 10080; // content width in DXA (Letter, 0.75" margins)
const LABEL_W = 3000;

const border = (color = LINE, size = 4) => ({ style: BorderStyle.SINGLE, size, color });
const allBorders = { top: border(), bottom: border(), left: border(), right: border() };
const noBorders = {
  top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }, bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }, right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
};

const run = (text, opts = {}) => new TextRun({ text: String(text ?? ''), font: FONT, size: 20, color: INK, ...opts });

// Multi-line text: keep line breaks the user typed.
function textParas(text, opts = {}) {
  const lines = String(text ?? '').split(/\r?\n/);
  return lines.map((line) => new Paragraph({ spacing: { before: 20, after: 20 }, children: [run(line, opts)] }));
}

function sectionTitle(title) {
  return new Paragraph({
    spacing: { before: 260, after: 100 },
    keepNext: true,
    border: { bottom: { style: BorderStyle.SINGLE, size: 8, color: BRICK, space: 2 } },
    children: [run(title.toUpperCase(), { bold: true, size: 21, color: MAROON, characterSpacing: 10 })],
  });
}

function rowsTable(rows) {
  return new Table({
    width: { size: FULL, type: WidthType.DXA },
    columnWidths: [LABEL_W, FULL - LABEL_W],
    borders: { ...allBorders, insideHorizontal: border(), insideVertical: border() },
    rows: rows.map(([label, value]) => new TableRow({
      cantSplit: false,
      children: [
        new TableCell({
          width: { size: LABEL_W, type: WidthType.DXA },
          shading: { type: ShadingType.CLEAR, fill: CREAM, color: 'auto' },
          margins: { top: 60, bottom: 60, left: 110, right: 90 },
          children: [new Paragraph({ children: [run(label, { bold: true, size: 18, color: MAROON })] })],
        }),
        new TableCell({
          width: { size: FULL - LABEL_W, type: WidthType.DXA },
          margins: { top: 60, bottom: 60, left: 110, right: 110 },
          children: textParas(value),
        }),
      ],
    })),
  });
}

function fit(w, h, maxW, maxH) {
  const k = Math.min(maxW / w, maxH / h, 1);
  return { width: Math.round(w * k), height: Math.round(h * k) };
}

function photoGrid(photos) {
  const rows = [];
  for (let i = 0; i < photos.length; i += 2) {
    const pair = photos.slice(i, i + 2);
    const cells = pair.map((p) => {
      const size = fit(p.width, p.height, 300, 250);
      return new TableCell({
        width: { size: FULL / 2, type: WidthType.DXA },
        borders: noBorders,
        margins: { top: 80, bottom: 80, left: 80, right: 80 },
        verticalAlign: VerticalAlign.TOP,
        children: [
          new Paragraph({ children: [new ImageRun({ type: p.type, data: p.data, transformation: size })] }),
          new Paragraph({ spacing: { before: 40 }, children: [run(p.caption || p.name || '', { size: 17, italics: true, color: '6B5E55' })] }),
        ],
      });
    });
    if (cells.length === 1) cells.push(new TableCell({ width: { size: FULL / 2, type: WidthType.DXA }, borders: noBorders, children: [new Paragraph('')] }));
    rows.push(new TableRow({ cantSplit: true, children: cells }));
  }
  return new Table({ width: { size: FULL, type: WidthType.DXA }, columnWidths: [FULL / 2, FULL / 2], borders: { ...noBorders, insideHorizontal: noBorders.top, insideVertical: noBorders.top }, rows });
}

function signatureTable() {
  const cell = (label) => new TableCell({
    width: { size: FULL / 2, type: WidthType.DXA },
    borders: noBorders,
    margins: { top: 300, bottom: 40, left: 80, right: 200 },
    children: [
      new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: INK, space: 1 } }, children: [run(' ')] }),
      new Paragraph({ spacing: { before: 40 }, children: [run(label, { size: 17, color: '6B5E55' })] }),
    ],
  });
  return new Table({
    width: { size: FULL, type: WidthType.DXA }, columnWidths: [FULL / 2, FULL / 2],
    borders: { ...noBorders, insideHorizontal: noBorders.top, insideVertical: noBorders.top },
    rows: [
      new TableRow({ cantSplit: true, children: [cell('Safety manager signature'), cell('Date')] }),
      new TableRow({ cantSplit: true, children: [cell('Reviewed by'), cell('Date')] }),
    ],
  });
}

export async function renderDocx(model) {
  const children = [
    new Paragraph({ spacing: { after: 40 }, children: [run(model.company, { size: 18, color: '6B5E55' })] }),
    new Paragraph({ spacing: { after: 40 }, children: [run('SAFETY REPORT', { bold: true, size: 40, color: MAROON })] }),
    new Paragraph({ spacing: { after: 120 }, children: [run(`${model.title}  |  ${model.caseNo || ''}  |  ${model.status}`, { size: 24, color: BRICK, bold: true })] }),
  ];

  for (const s of model.sections) {
    children.push(sectionTitle(s.title), rowsTable(s.rows.map(([l, v]) => [l, v])));
  }

  if (model.photos.length) {
    children.push(sectionTitle(`Photos (${model.photos.length})`), photoGrid(model.photos));
    if (model.skippedPhotos) children.push(new Paragraph({ children: [run(`${model.skippedPhotos} additional photo(s) are stored in Dinto Safety but not shown here.`, { size: 17, italics: true })] }));
  }
  if (model.attachments.length) {
    children.push(sectionTitle('Other attachments'), ...model.attachments.map((n) => new Paragraph({ bullet: { level: 0 }, children: [run(n)] })));
  }

  children.push(sectionTitle('Review'), signatureTable());

  const doc = new Document({
    creator: 'Dinto Safety',
    title: `${model.title} ${model.caseNo || ''}`.trim(),
    description: 'Safety report generated by Dinto Safety',
    styles: { default: { document: { run: { font: FONT, size: 20 } } } },
    sections: [{
      properties: { page: { size: { width: 12240, height: 15840 }, margin: { top: 1100, bottom: 1000, left: 1080, right: 1080 } } },
      headers: { default: new Header({ children: [new Paragraph({
        border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: MAROON, space: 4 } },
        children: [run(model.company, { size: 16, color: MAROON, bold: true }), run(`      Safety Report ${model.caseNo || ''}`, { size: 16, color: '6B5E55' })],
      })] }) },
      footers: { default: new Footer({ children: [new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [
          run(`Confidential - safety and injury information.  Generated ${model.generated.toLocaleDateString('en-US')}.  Page `, { size: 15, color: '6B5E55' }),
          new TextRun({ children: [PageNumber.CURRENT], font: FONT, size: 15, color: '6B5E55' }),
          run(' of ', { size: 15, color: '6B5E55' }),
          new TextRun({ children: [PageNumber.TOTAL_PAGES], font: FONT, size: 15, color: '6B5E55' }),
        ],
      })] }) },
      children,
    }],
  });
  return Packer.toBuffer(doc);
}
