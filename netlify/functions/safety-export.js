// Downloads: Word and PDF reports for one record, and a spreadsheet of many records.
//   /api/m/safety/export/record/12.docx?pii=1     editable Word document
//   /api/m/safety/export/record/12.pdf?pii=1      read-only PDF
//   /api/m/safety/export/records.xlsx?project=3&from=2026-01-01   spreadsheet (same filters as the list screen)
import { authenticate } from './lib/safety/auth.js';
import { q, audit } from './lib/safety/db.js';
import { HttpError, handleError } from './lib/safety/http.js';
import { listRecords } from './lib/safety/records.js';
import { loadRecordBundle, buildReportModel, reportFileName } from './lib/safety/report.js';
import { renderDocx } from './lib/safety/docx.js';
import { renderPdf } from './lib/safety/pdf.js';
import { buildWorkbook } from './lib/safety/workbook.js';
import { KINDS, statusLabel } from '../../public/safety/js/schema.js';

export const config = { path: '/api/m/safety/export/*' };

const TYPES = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

function download(buffer, filename, type) {
  return new Response(buffer, {
    headers: {
      'content-type': type,
      'content-disposition': `attachment; filename="${filename.replace(/[^\x20-\x7E]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      'cache-control': 'no-store',
    },
  });
}

export default async (req) => {
  try {
    const user = await authenticate(req);
    const url = new URL(req.url);
    const parts = url.pathname.replace(/^\/api\/m\/safety\/export\/?/, '').split('/').filter(Boolean);

    // Single record report
    if (parts[0] === 'record' && parts[1]) {
      const m = /^(\d+)\.(docx|pdf)$/.exec(parts[1]);
      if (!m) throw new HttpError(404, 'Not found');
      const bundle = await loadRecordBundle(Number(m[1]));
      if (!bundle) throw new HttpError(404, 'Record not found');
      const includePersonal = url.searchParams.get('pii') !== '0';
      const model = buildReportModel(bundle, { includePersonal });
      const buffer = m[2] === 'docx' ? await renderDocx(model) : await renderPdf(model);
      await audit(user, `export ${m[2]}`, 'record', bundle.record.id, includePersonal ? 'with personal info' : 'without personal info');
      return download(buffer, reportFileName(bundle.record, m[2]), TYPES[m[2]]);
    }

    // Spreadsheet
    if (parts[0] === 'records.xlsx') {
      const records = await listRecords(url.searchParams, { limit: 5000 });
      const employees = await q('SELECT id, first_name, middle_name, last_name, job_title FROM safety_employees');
      const bits = [];
      const p = url.searchParams;
      if (p.get('project')) bits.push(`project #${p.get('project')}`);
      if (p.get('kind') && KINDS[p.get('kind')]) bits.push(`type: ${KINDS[p.get('kind')].label}`);
      if (p.get('group')) bits.push(`group: ${p.get('group')}`);
      if (p.get('status')) bits.push(`status: ${p.get('status') === 'active' ? 'not closed' : statusLabel(p.get('status'))}`);
      if (p.get('tag')) bits.push(`category: ${p.get('tag')}`);
      if (p.get('from')) bits.push(`from ${p.get('from')}`);
      if (p.get('to')) bits.push(`to ${p.get('to')}`);
      if (p.get('q')) bits.push(`search: "${p.get('q')}"`);
      const buffer = await buildWorkbook({ records, employees, filterText: bits.join('; '), user });
      await audit(user, 'export xlsx', 'records', '', `${records.length} records${bits.length ? ` (${bits.join('; ')})` : ''}`);
      const stamp = new Date().toISOString().slice(0, 10);
      return download(buffer, `Dinto Safety Records ${stamp}.xlsx`, TYPES.xlsx);
    }

    throw new HttpError(404, 'Not found');
  } catch (err) {
    return handleError(err);
  }
};
