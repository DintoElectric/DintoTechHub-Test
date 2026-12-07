// Spreadsheet export: every record, plus summaries by project and by violation category.
import ExcelJS from 'exceljs';
import { KINDS, KIND_ORDER, kindLabel, statusShort, fmtTime, employeeName } from '../../../../public/safety/js/schema.js';

const MAROON = 'FF6E1423';
const CREAM = 'FFF6EFE3';
const LINE = 'FFD9CDBA';
const NONE = '(No project)';

const toDate = (v) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v || '');
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null;
};

function styleHeader(ws, rowNumber = 1) {
  const row = ws.getRow(rowNumber);
  row.height = 22;
  row.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, name: 'Arial', size: 10 };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: MAROON } };
    cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
    cell.border = { bottom: { style: 'thin', color: { argb: LINE } } };
  });
}

function baseFont(ws) {
  ws.eachRow((row, n) => {
    if (n === 1) return;
    row.eachCell((cell) => {
      cell.font = { ...(cell.font || {}), name: 'Arial', size: 10 };
      cell.border = { bottom: { style: 'hair', color: { argb: LINE } } };
    });
  });
}

const projectLabel = (r) => r.project_name || NONE;

export async function buildWorkbook({ records, employees, filterText, user }) {
  const emp = new Map(employees.map((e) => [e.id, e]));
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Dinto Safety';
  wb.created = new Date();

  // Organized by project, then date.
  const rows = [...records].sort((a, b) =>
    projectLabel(a).localeCompare(projectLabel(b)) || String(a.occurred_on || '').localeCompare(String(b.occurred_on || '')) || a.id - b.id);

  // ---------- Records ----------
  const ws = wb.addWorksheet('Records', { views: [{ state: 'frozen', xSplit: 1, ySplit: 1 }] });
  ws.columns = [
    { header: 'Case #', key: 'case_no', width: 13 },
    { header: 'Type', key: 'type', width: 26 },
    { header: 'Group', key: 'group', width: 9 },
    { header: 'Status', key: 'status', width: 12 },
    { header: 'Project #', key: 'project_number', width: 11 },
    { header: 'Project', key: 'project', width: 30 },
    { header: 'Date', key: 'date', width: 12, style: { numFmt: 'mm/dd/yyyy' } },
    { header: 'Time', key: 'time', width: 10 },
    { header: 'Location', key: 'location', width: 26 },
    { header: 'Summary', key: 'title', width: 32 },
    { header: 'Description', key: 'description', width: 60 },
    { header: 'Severity', key: 'severity', width: 10 },
    { header: 'Violation categories', key: 'tags', width: 34 },
    { header: 'Reported by', key: 'reported_by', width: 18 },
    { header: 'Reported on', key: 'reported_on', width: 12, style: { numFmt: 'mm/dd/yyyy' } },
    { header: 'Corrective action', key: 'corrective_action', width: 44 },
    { header: 'Action due', key: 'corrective_due', width: 12, style: { numFmt: 'mm/dd/yyyy' } },
    { header: 'Action completed', key: 'corrective_done', width: 14, style: { numFmt: 'mm/dd/yyyy' } },
    { header: 'Employee', key: 'employee', width: 22 },
    { header: 'Job title', key: 'job_title', width: 18 },
    { header: 'Days away', key: 'days_away', width: 10 },
    { header: 'Days restricted', key: 'days_restricted', width: 12 },
    { header: 'Total cost (USD)', key: 'cost', width: 15, style: { numFmt: '"$"#,##0.00' } },
    { header: 'Photos / files', key: 'files', width: 12 },
  ];
  for (const r of rows) {
    const e = emp.get(r.employee_id);
    ws.addRow({
      case_no: r.case_no, type: kindLabel(r.kind), group: r.grp === 'safety' ? 'Safety' : 'Other',
      status: statusShort(r.status), project_number: r.project_number || '', project: projectLabel(r),
      date: toDate(r.occurred_on), time: fmtTime(r.occurred_time), location: r.location_text,
      title: r.title, description: r.description, severity: r.severity, tags: (r.tags || []).join('; '),
      reported_by: r.reported_by, reported_on: toDate(r.reported_on), corrective_action: r.corrective_action,
      corrective_due: toDate(r.corrective_due), corrective_done: toDate(r.corrective_done),
      employee: e ? employeeName(e) : '', job_title: e?.job_title || '',
      days_away: r.data?.daysAway ?? null, days_restricted: r.data?.daysRestricted ?? null,
      cost: r.total_cost, files: r.file_count || 0,
    });
  }
  styleHeader(ws);
  baseFont(ws);
  ws.eachRow((row, n) => { if (n > 1) row.alignment = { vertical: 'top', wrapText: true }; });
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: ws.columnCount } };
  const col = (key) => ws.getColumn(key).letter;
  const last = Math.max(rows.length + 1, 2);
  const rng = (key) => `Records!$${col(key)}$2:$${col(key)}$${last}`;

  // ---------- By Project ----------
  const projects = [...new Set(rows.map(projectLabel))].sort();
  const kindsUsed = KIND_ORDER.filter((k) => rows.some((r) => r.kind === k));
  const wp = wb.addWorksheet('By Project', { views: [{ state: 'frozen', xSplit: 1, ySplit: 1 }] });
  wp.addRow(['Project', ...kindsUsed.map(kindLabel), 'Total', 'Open']);
  styleHeader(wp);
  projects.forEach((p, i) => {
    const rowNo = i + 2;
    const cells = [p];
    kindsUsed.forEach((k, j) => {
      const n = rows.filter((r) => projectLabel(r) === p && r.kind === k).length;
      const letter = wp.getColumn(j + 2).letter;
      cells.push({ formula: `COUNTIFS(${rng('project')},$A${rowNo},${rng('type')},${letter}$1)`, result: n });
    });
    const total = rows.filter((r) => projectLabel(r) === p).length;
    const first = wp.getColumn(2).letter;
    const lastK = wp.getColumn(kindsUsed.length + 1).letter;
    cells.push({ formula: kindsUsed.length ? `SUM(${first}${rowNo}:${lastK}${rowNo})` : '0', result: total });
    cells.push({ formula: `COUNTIFS(${rng('project')},$A${rowNo},${rng('status')},"<>Closed",${rng('status')},"<>Draft")`, result: rows.filter((r) => projectLabel(r) === p && r.status !== 'closed' && r.status !== 'draft').length });
    wp.addRow(cells);
  });
  if (projects.length) {
    const tot = ['All projects'];
    for (let c = 2; c <= kindsUsed.length + 3; c++) {
      const L = wp.getColumn(c).letter;
      let sum = 0;
      for (let r = 2; r < projects.length + 2; r++) {
        const v = wp.getCell(`${L}${r}`).value;
        sum += v?.result ?? 0;
      }
      tot.push({ formula: `SUM(${L}2:${L}${projects.length + 1})`, result: sum });
    }
    const tr = wp.addRow(tot);
    tr.font = { bold: true, name: 'Arial', size: 10 };
    tr.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: CREAM } }; });
  }
  wp.getColumn(1).width = 34;
  for (let c = 2; c <= kindsUsed.length + 3; c++) wp.getColumn(c).width = 16;
  wp.getRow(1).alignment = { wrapText: true, vertical: 'middle' };
  wp.getRow(1).height = 36;

  // ---------- By Violation (category x project) ----------
  const cats = [...new Set(rows.flatMap((r) => r.tags || []))].sort();
  const wv = wb.addWorksheet('By Violation', { views: [{ state: 'frozen', xSplit: 1, ySplit: 1 }] });
  wv.addRow(['Violation category', ...projects, 'Total']);
  styleHeader(wv);
  cats.forEach((c, i) => {
    const rowNo = i + 2;
    const cells = [c];
    projects.forEach((p, j) => {
      const letter = wv.getColumn(j + 2).letter;
      const n = rows.filter((r) => projectLabel(r) === p && (r.tags || []).includes(c)).length;
      cells.push({ formula: `COUNTIFS(${rng('tags')},"*"&$A${rowNo}&"*",${rng('project')},${letter}$1)`, result: n });
    });
    const first = wv.getColumn(2).letter;
    const lastL = wv.getColumn(projects.length + 1).letter;
    cells.push({ formula: `SUM(${first}${rowNo}:${lastL}${rowNo})`, result: rows.filter((r) => (r.tags || []).includes(c)).length });
    wv.addRow(cells);
  });
  wv.getColumn(1).width = 30;
  for (let c = 2; c <= projects.length + 2; c++) wv.getColumn(c).width = 18;
  wv.getRow(1).height = 36;

  // ---------- Violation detail (one row per record x category) ----------
  const wd = wb.addWorksheet('Violation Detail', { views: [{ state: 'frozen', ySplit: 1 }] });
  wd.columns = [
    { header: 'Violation category', key: 'cat', width: 28 },
    { header: 'Project', key: 'project', width: 30 },
    { header: 'Date', key: 'date', width: 12, style: { numFmt: 'mm/dd/yyyy' } },
    { header: 'Case #', key: 'case_no', width: 13 },
    { header: 'Type', key: 'type', width: 26 },
    { header: 'Severity', key: 'severity', width: 10 },
    { header: 'Status', key: 'status', width: 12 },
    { header: 'Summary', key: 'title', width: 50 },
  ];
  const detail = rows.flatMap((r) => (r.tags?.length ? r.tags : ['(Uncategorized)']).map((cat) => ({ r, cat })))
    .sort((a, b) => a.cat.localeCompare(b.cat) || projectLabel(a.r).localeCompare(projectLabel(b.r)) || String(a.r.occurred_on || '').localeCompare(String(b.r.occurred_on || '')));
  for (const { r, cat } of detail) {
    wd.addRow({ cat, project: projectLabel(r), date: toDate(r.occurred_on), case_no: r.case_no, type: kindLabel(r.kind), severity: r.severity, status: statusShort(r.status), title: r.title || r.description.slice(0, 120) });
  }
  styleHeader(wd);
  baseFont(wd);
  wd.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: 8 } };

  // ---------- OSHA 300-style working log ----------
  const wo = wb.addWorksheet('OSHA 300 Log', { views: [{ state: 'frozen', ySplit: 3 }] });
  wo.addRow(['Working log of serious (OSHA recordable) injuries and illnesses, built from Dinto Safety records. This is not an official OSHA form.']);
  wo.mergeCells(1, 1, 1, 15);
  wo.getRow(1).font = { italic: true, name: 'Arial', size: 9 };
  wo.addRow([]);
  wo.addRow(['Case #', 'Employee', 'Job title', 'Date of injury', 'Where event occurred', 'Describe injury or illness, parts of body affected, object / substance', 'Death', 'Days away from work', 'Days on job transfer / restriction', 'Injury', 'Skin disorder', 'Respiratory', 'Poisoning', 'Hearing loss', 'All other illnesses']);
  styleHeader(wo, 3);
  wo.getRow(3).height = 48;
  const typeCols = ['Injury', 'Skin disorder', 'Respiratory condition', 'Poisoning', 'Hearing loss', 'All other illnesses'];
  const serious = rows.filter((r) => r.kind === 'serious_injury').sort((a, b) => String(a.occurred_on).localeCompare(String(b.occurred_on)));
  for (const r of serious) {
    const e = emp.get(r.employee_id);
    const d = r.data || {};
    const desc = [d.summary300 || d.injuryDescription, (d.bodyPart || []).join(', '), d.objectSubstance].filter(Boolean).join(' - ');
    wo.addRow([
      r.case_no, e ? employeeName(e) : '', e?.job_title || '', toDate(r.occurred_on), r.location_text, desc,
      d.died ? 'X' : '', d.daysAway ?? '', d.daysRestricted ?? '', ...typeCols.map((t) => (d.injuryType === t ? 'X' : '')),
    ]);
  }
  if (serious.length) {
    const first = 4;
    const lastRow = 3 + serious.length;
    const sums = wo.addRow(['Totals', '', '', '', '', '',
      { formula: `COUNTIF(G${first}:G${lastRow},"X")`, result: serious.filter((r) => r.data?.died).length },
      { formula: `SUM(H${first}:H${lastRow})`, result: serious.reduce((n, r) => n + (Number(r.data?.daysAway) || 0), 0) },
      { formula: `SUM(I${first}:I${lastRow})`, result: serious.reduce((n, r) => n + (Number(r.data?.daysRestricted) || 0), 0) },
      ...['J', 'K', 'L', 'M', 'N', 'O'].map((L, i) => ({ formula: `COUNTIF(${L}${first}:${L}${lastRow},"X")`, result: serious.filter((r) => r.data?.injuryType === typeCols[i]).length })),
    ]);
    sums.font = { bold: true, name: 'Arial', size: 10 };
    sums.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: CREAM } }; });
  }
  [13, 22, 18, 13, 24, 60, 8, 12, 14, 9, 9, 11, 10, 10, 12].forEach((w, i) => { wo.getColumn(i + 1).width = w; });
  wo.getColumn(4).numFmt = 'mm/dd/yyyy';
  wo.eachRow((row, n) => { if (n > 3) { row.alignment = { vertical: 'top', wrapText: true }; row.eachCell((c) => { c.font = { ...(c.font || {}), name: 'Arial', size: 10 }; }); } });
  for (let n = 4; n <= 3 + serious.length; n++) for (let c = 7; c <= 15; c++) wo.getCell(n, c).alignment = { horizontal: 'center', vertical: 'top' };

  // ---------- About ----------
  const wa = wb.addWorksheet('About this export');
  wa.addRow(['Dinto Safety export']);
  wa.getRow(1).font = { bold: true, size: 14, name: 'Arial', color: { argb: MAROON } };
  wa.addRow(['Generated', new Date().toLocaleString('en-US', { timeZone: 'America/New_York' }) + ' (Eastern)']);
  wa.addRow(['Generated by', user.username]);
  wa.addRow(['Records included', rows.length]);
  wa.addRow(['Filters', filterText || 'None (all records)']);
  wa.addRow([]);
  wa.addRow(['Sheets']);
  wa.getRow(7).font = { bold: true, name: 'Arial' };
  wa.addRow(['Records', 'Every record, sorted by project then date. Use the filter arrows on the header row.']);
  wa.addRow(['By Project', 'Counts by project and record type.']);
  wa.addRow(['By Violation', 'Counts by violation category and project.']);
  wa.addRow(['Violation Detail', 'One row per record and violation category, sorted by category, project and date.']);
  wa.addRow(['OSHA 300 Log', 'Working log of serious injuries. Not an official OSHA form.']);
  wa.getColumn(1).width = 20;
  wa.getColumn(2).width = 90;
  wa.eachRow((row) => { row.eachCell((c) => { c.font = { ...(c.font || {}), name: 'Arial', size: c.font?.size || 10 }; }); });

  return Buffer.from(await wb.xlsx.writeBuffer());
}

export { KINDS };
