// OpenPayCSV Local v1.0.1 — Main Workbench Controller (Zero External Network · Strictly Idempotent Preflight).
import { CHUNK_LIMIT_OPTIONS, CMS_MAX_FILE_BYTES, SUPPORTED_PROGRAM_YEARS, TEMPLATES } from './cms-spec-data.mjs';
import {
  collectBatchPreserves, collectBatchSecrets, formatCents, maskTin, redactPiiInText,
  rescueCmsText, safeFilenameTag, safeProgramYearDisplay, safeTemplateDisplay, tryRescueCmsDate
} from './cms-pii-math.mjs';
import { importRecordsFromText, serializePipeRecords, splitPipeIntoChunks } from './delimited-codec.mjs';
import { createBlankRecord, getPresetBatch } from './openpay-presets.mjs';
import { validateBatch } from './openpay-validator.mjs';
import { buildZipArchive } from './zip-writer.mjs';
import { buildAuditPdf } from './pdf-openpay.mjs';
import {
  buildInquiryMailtoHref, buildRedactedAuditCsv, populateSelectWithWhitelist,
  renderPricingModal, triggerBlobDownload
} from './ui-helpers.mjs';
import { renderRecordEditor } from './ui-record-editor.mjs';

export { buildInquiryMailtoHref };

const CHUNK_OPTS = [
  ...CHUNK_LIMIT_OPTIONS.slice(0, 3),
  { value: 10240, label: '10 KB (Strict Multi-Part QA Split)' },
  CHUNK_LIMIT_OPTIONS[3]
];

export function createInitialState() {
  const preset = getPresetBatch('general_clean');
  return {
    templateId: preset.templateId,
    programYear: preset.programYear,
    chunkLimitBytes: 250000000,
    maskPreview: true,
    activeTab: 'batch',
    activeRow: 0,
    columnFilter: '',
    records: preset.records,
    validation: null,
    rescueLog: [],
    notice: null
  };
}

export function applyAutoRescueToRecords(records, templateId) {
  const tpl = TEMPLATES[templateId];
  const log = [];
  if (!tpl) return log;
  for (let i = 0; i < records.length; i += 1) {
    const rec = records[i];
    for (const col of tpl.headers) {
      const raw = String(rec[col] ?? '');
      if (!raw) continue;
      if (col === 'DATE_OF_PAYMENT') {
        const dr = tryRescueCmsDate(raw);
        if (dr.ok && dr.changed) {
          log.push({ row: i + 1, column: col, before: raw, after: dr.canonical });
          rec[col] = dr.canonical;
          continue;
        }
      }
      const tr = rescueCmsText(raw);
      if (tr.changed) {
        log.push({ row: i + 1, column: col, before: raw, after: tr.after });
        rec[col] = tr.after;
      }
    }
  }
  return log;
}

function boot() {
  if (typeof document === 'undefined') return;
  const $ = (id) => document.getElementById(id);
  const state = createInitialState();
  const cfg = window.OPENPAYCSV_CHECKOUT_CONFIG || { version: '1.0.1', supportEmail: 'support@deepfundai.com', plans: [] };

  const invalidate = (msg = null, kind = 'notice') => {
    state.validation = null;
    if (msg !== null) state.notice = msg ? { text: msg, kind } : null;
  };

  const getRedactOpts = () => ({
    secrets: collectBatchSecrets(state.records),
    ...collectBatchPreserves(state.records)
  });

  const renderAll = () => {
    try {
      const tpl = TEMPLATES[state.templateId] || TEMPLATES.general;
      populateSelectWithWhitelist($('templateSelect'), Object.values(TEMPLATES).map((t) => ({ value: t.id, label: t.label })), state.templateId);
      populateSelectWithWhitelist($('programYearSelect'), SUPPORTED_PROGRAM_YEARS.map((y) => ({ value: y, label: `PY ${y}` })), state.programYear);
      populateSelectWithWhitelist($('chunkLimitSelect'), CHUNK_OPTS.map((c) => ({ value: String(c.value), label: c.label })), String(state.chunkLimitBytes));

      const pill = $('statusPill');
      if (!state.validation) { pill.textContent = 'UNVALIDATED'; pill.className = 'pill pill-warn'; }
      else if (state.validation.ready) { pill.textContent = `READY · ${state.validation.recordCount} ROWS`; pill.className = 'pill pill-ok'; }
      else { pill.textContent = `BLOCKED · ${state.validation.fatalCount} FATAL`; pill.className = 'pill pill-err'; }

      const nb = $('globalNotice');
      if (state.notice) { nb.hidden = false; nb.className = `notice ${state.notice.kind || ''}`; nb.textContent = state.notice.text; }
      else nb.hidden = true;

      for (const [k, btnId, panelId] of [['batch', 'tabBtnBatch', 'panelBatch'], ['editor', 'tabBtnEditor', 'panelEditor'], ['export', 'tabBtnExport', 'panelExport']]) {
        $(btnId).classList.toggle('active', state.activeTab === k);
        $(panelId).hidden = state.activeTab !== k;
      }

      const ro = state.validation?.redactOpts || getRedactOpts();
      const rd = (v) => redactPiiInText(String(v ?? ''), ro);
      const splitPlan = state.records.length > 0 ? splitPipeIntoChunks(state.records, state.templateId, state.chunkLimitBytes, `cms_py${state.programYear}`) : null;

      // KPIs
      const kpis = [
        ['Template Cols', `${tpl.colCount} cols`],
        ['Records', String(state.records.length)],
        ['Preflight Gate', state.validation ? (state.validation.ready ? 'READY' : `BLOCKED (${state.validation.fatalCount})`) : 'UNVALIDATED'],
        ['Batch Total', state.validation ? formatCents(state.validation.totalCents) : 'Pending'],
        ['Pipe Chunks', splitPlan ? `${splitPlan.chunks.length} part(s)` : '0']
      ];
      $('kpiGrid').textContent = '';
      for (const [lbl, val] of kpis) {
        const d = document.createElement('div'); d.className = 'kpi';
        const l = document.createElement('div'); l.className = 'kpi-label'; l.textContent = lbl;
        const v = document.createElement('div'); v.className = 'kpi-val'; v.textContent = val;
        d.append(l, v); $('kpiGrid').appendChild(d);
      }

      // Batch Table
      const bt = $('batchTableBody'); bt.textContent = '';
      state.records.forEach((r, idx) => {
        const tr = document.createElement('tr');
        if (idx === state.activeRow) tr.className = 'active-row';
        const name = state.templateId === 'ownership'
          ? `${r.OWNERSHIP_INVESTMENT_PHYSICIAN_S_FIRST_NAME || ''} ${r.OWNERSHIP_INVESTMENT_PHYSICIAN_S_LAST_NAME || ''}`.trim()
          : (r.TEACHING_HOSPITAL_NAME || r.COVERED_RECIPIENT_TEACHING_HOSPITAL_NAME || r.NON_COVERED_RECIPIENT_ENTITY_NAME || `${r.COVERED_RECIPIENT_FIRST_NAME || ''} ${r.COVERED_RECIPIENT_LAST_NAME || ''}`.trim());
        const tin = r.TEACHING_HOSPITAL_TAX_ID_NUMBER_TIN || r.COVERED_RECIPIENT_TEACHING_HOSPITAL_TAX_ID_NUMBER || '';
        const idDisp = tin ? `TIN:${maskTin(tin)}` : (r.COVERED_RECIPIENT_NPI || r.OWNERSHIP_INVESTMENT_PHYSICIAN_S_OR_TEACHING_HOSPITAL_NPI || '-');
        const amt = r.TOTAL_AMOUNT_OF_PAYMENT || r.TOTAL_AMOUNT_OF_RESEARCH_PAYMENT_U_S_DOLLARS || r.VALUE_OF_INTEREST || '0.00';
        const cols = [
          ['Row', String(idx + 1)], ['Recipient', rd(name || '(blank)')], ['NPI / TIN', rd(idDisp)],
          ['Date', rd(r.DATE_OF_PAYMENT || state.programYear)], ['Amount', `$${rd(amt)}`], ['Home ID', rd(r.HOME_SYSTEM_PAYMENT_ID || '-')]
        ];
        for (const [dl, txt] of cols) { const td = document.createElement('td'); td.dataset.label = dl; td.className = dl === 'Row' || dl === 'NPI / TIN' ? 'mono' : ''; td.textContent = txt; tr.appendChild(td); }
        const act = document.createElement('td'); act.dataset.label = 'Actions';
        const actWrap = document.createElement('div'); actWrap.className = 'toolbar';
        const bEdit = document.createElement('button'); bEdit.type = 'button'; bEdit.className = 'btn-sm'; bEdit.textContent = 'Edit';
        bEdit.addEventListener('click', () => { state.activeRow = idx; state.activeTab = 'editor'; renderAll(); });
        const bDel = document.createElement('button'); bDel.type = 'button'; bDel.className = 'btn-sm btn-danger'; bDel.textContent = 'Del';
        bDel.addEventListener('click', () => { state.records.splice(idx, 1); state.activeRow = Math.max(0, Math.min(state.activeRow, state.records.length - 1)); invalidate('Row removed; re-validate before export.'); renderAll(); });
        actWrap.append(bEdit, bDel); act.appendChild(actWrap); tr.appendChild(act); bt.appendChild(tr);
      });

      // Editor
      $('editorHeading').textContent = `Record Editor — ${tpl.label} (${tpl.colCount} DOM Columns)`;
      const rowSel = $('activeRowSelect'); rowSel.textContent = '';
      state.records.forEach((_, i) => { const o = document.createElement('option'); o.value = String(i); o.textContent = `Row ${i + 1} of ${state.records.length}`; rowSel.appendChild(o); });
      if (state.records.length > 0) rowSel.value = String(Math.min(state.activeRow, state.records.length - 1));
      renderRecordEditor($('editorFormContainer'), {
        templateId: state.templateId, record: state.records[state.activeRow] || null, filterText: state.columnFilter,
        onFieldChange: (col, val) => { if (state.records[state.activeRow]) { state.records[state.activeRow][col] = val; invalidate(); renderExportStateOnly(); } }
      });

      renderExportStateOnly(splitPlan, ro);
    } catch (err) {
      state.notice = { text: `Runtime safeguard caught error: ${err?.message || err}`, kind: 'notice-err' };
    }
  };

  const renderExportStateOnly = (splitPlanArg = null, roArg = null) => {
    const v = state.validation;
    const ro = roArg || v?.redactOpts || getRedactOpts();
    const rd = (x) => redactPiiInText(String(x ?? ''), ro);
    const pill = $('statusPill');
    if (!v) { pill.textContent = 'UNVALIDATED'; pill.className = 'pill pill-warn'; }
    else if (v.ready) { pill.textContent = `READY · ${v.recordCount} ROWS`; pill.className = 'pill pill-ok'; }
    else { pill.textContent = `BLOCKED · ${v.fatalCount} FATAL`; pill.className = 'pill pill-err'; }

    const splitPlan = splitPlanArg || (state.records.length > 0 ? splitPipeIntoChunks(state.records, state.templateId, state.chunkLimitBytes, `cms_py${state.programYear}`) : null);
    const fullSer = state.records.length > 0 ? serializePipeRecords(state.records, state.templateId) : null;
    const singleRowTooBig = Boolean(splitPlan && splitPlan.singleRowExceededLimit);
    const exceedsSingleFileCap = Boolean(fullSer && fullSer.byteLength > CMS_MAX_FILE_BYTES);

    const canPipe = Boolean(v && v.ready && state.records.length > 0 && !exceedsSingleFileCap);
    const canZip = Boolean(v && v.ready && state.records.length > 0 && !singleRowTooBig);
    const canAudit = Boolean(v && state.records.length > 0);
    $('btnDownloadPipe').disabled = !canPipe;
    $('btnDownloadZip').disabled = !canZip;
    $('btnDownloadAuditCsv').disabled = !canAudit;
    $('btnDownloadAuditPdf').disabled = !canAudit;

    const box = $('exportSummaryBox');
    if (!v) { box.className = 'notice'; box.textContent = 'State modified or unvalidated. Click Validate Batch to unlock exports.'; }
    else if (!v.ready) { box.className = 'notice notice-err'; box.textContent = `BLOCKED: ${v.fatalCount} FATAL error(s) and ${v.warnCount} WARN(s). CMS Pipe CSV & ZIP remain locked; redacted audit PDF/CSV available.`; }
    else if (singleRowTooBig) {
      box.className = 'notice notice-err';
      box.textContent = `SPLIT CAP EXCEEDED: A single ${safeTemplateDisplay(state.templateId)} row plus its ${splitPlan.headerBytes} B header (${splitPlan.maxChunkBytes} B) exceeds the selected Split Cap (${splitPlan.limitBytes} B). Multi-Part ZIP download is disabled — raise Split Cap (e.g., 10 KB / 10 MB / 250 MB) to export.`;
    } else if (exceedsSingleFileCap) {
      box.className = 'notice notice-warn';
      box.textContent = `READY (${v.recordCount} row(s), ${formatCents(v.totalCents)}): Full single Pipe CSV (${fullSer.byteLength} B) exceeds the 250 MB CMS portal ceiling — single CSV download is disabled; use Multi-Part ZIP (${splitPlan?.chunks.length || 0} chunk(s)).`;
    } else {
      box.className = 'notice notice-ok';
      box.textContent = `READY: ${v.recordCount} row(s), ${formatCents(v.totalCents)}, ${splitPlan?.chunks.length || 0} Pipe(|) chunk(s) (${splitPlan?.totalBytes || 0} B, zero copyright pollution).`;
    }

    $('findingsCount').textContent = String(v?.findings.length || 0);
    const ft = $('findingsTableBody'); ft.textContent = '';
    for (const f of (v?.findings || [])) {
      const tr = document.createElement('tr');
      for (const [dl, val, cls] of [['Severity', f.severity, f.severity === 'FATAL' ? 'sev-err' : 'sev-warn'], ['Code', f.code, 'mono'], ['Row', String(f.row), 'mono'], ['Column', f.column, 'mono'], ['Details', rd(f.message), '']]) {
        const td = document.createElement('td'); td.dataset.label = dl; if (cls) td.className = cls; td.textContent = val; tr.appendChild(td);
      }
      ft.appendChild(tr);
    }

    $('rescueCount').textContent = String(state.rescueLog.length);
    const rt = $('rescueTableBody'); rt.textContent = '';
    for (const item of state.rescueLog) {
      const tr = document.createElement('tr');
      for (const [dl, val] of [['Row', String(item.row)], ['Column', item.column], ['Before', rd(item.before)], ['After', rd(item.after)]]) {
        const td = document.createElement('td'); td.dataset.label = dl; td.textContent = val; tr.appendChild(td);
      }
      rt.appendChild(tr);
    }

    if (fullSer) {
      const previewLines = fullSer.fullText.split('\r\n').slice(0, 12).join('\n');
      $('pipePreview').textContent = state.maskPreview ? rd(previewLines) : previewLines;
    } else $('pipePreview').textContent = '(empty batch)';
  };

  $('templateSelect').addEventListener('change', (e) => { state.templateId = e.target.value; state.records = [createBlankRecord(state.templateId)]; state.activeRow = 0; state.rescueLog = []; invalidate(`Switched template to ${state.templateId}; re-validate before export.`); renderAll(); });
  $('programYearSelect').addEventListener('change', (e) => { state.programYear = e.target.value; invalidate(`Program Year set to ${state.programYear}; re-validate before export.`); renderAll(); });
  $('chunkLimitSelect').addEventListener('change', (e) => { state.chunkLimitBytes = Number(e.target.value) || 250000000; renderAll(); });
  $('chkMaskPreview').addEventListener('change', (e) => { state.maskPreview = e.target.checked; renderExportStateOnly(); });
  $('activeRowSelect').addEventListener('change', (e) => { state.activeRow = Number(e.target.value) || 0; renderAll(); });
  $('columnFilterInput').addEventListener('input', (e) => { state.columnFilter = e.target.value; renderAll(); });
  for (const btn of document.querySelectorAll('.tab-btn')) { btn.addEventListener('click', () => { state.activeTab = btn.dataset.tab; renderAll(); }); }

  $('btnLoadPreset').addEventListener('click', () => {
    const p = getPresetBatch($('presetSelect').value);
    state.templateId = p.templateId; state.programYear = p.programYear; state.records = p.records; state.activeRow = 0; state.rescueLog = [];
    invalidate(`Loaded preset (${p.records.length} rows). Click Validate Batch.`, 'notice'); renderAll();
  });
  $('btnAddRow').addEventListener('click', () => {
    const r0 = state.records[0] || {};
    state.records.push(createBlankRecord(state.templateId, { orgName: r0.APPLICABLE_MANUFACTURER_OR_APPLICABLE_GPO_NAME, orgId: r0.APPLICABLE_MANUFACTURER_OR_APPLICABLE_GPO_ID, consolidated: r0.CONSOLIDATED_REPORT_INDICATOR, resubmission: r0.RESUBMISSION_FILE_INDICATOR }));
    state.activeRow = state.records.length - 1; invalidate('Added new row; re-validate before export.'); renderAll();
  });
  $('fileImport').addEventListener('change', async (e) => {
    const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
    try {
      const txt = await f.text();
      const res = importRecordsFromText(txt, state.templateId);
      if (!res.ok) { invalidate(`Import rejected (${res.errorCode}): ${res.message}`, 'notice-err'); renderAll(); return; }
      state.records = res.records; state.activeRow = 0; state.rescueLog = [];
      invalidate(`Imported ${res.records.length} row(s) (${res.headerCount} verified CMS columns). Click Validate Batch.`, 'notice-ok'); renderAll();
    } catch (err) { invalidate(`Import failed: ${err?.message || err}`, 'notice-err'); renderAll(); }
  });
  $('btnAutoRescue').addEventListener('click', () => {
    const log = applyAutoRescueToRecords(state.records, state.templateId);
    state.rescueLog.push(...log); invalidate(`Auto-Rescue normalized ${log.length} cell(s). Re-run Validate Batch.`, log.length ? 'notice-ok' : 'notice'); renderAll();
  });
  $('btnValidate').addEventListener('click', () => {
    state.validation = validateBatch({ templateId: state.templateId, programYear: state.programYear, records: state.records });
    state.notice = state.validation.ready ? { text: 'Preflight READY: all offline CMS checks passed.', kind: 'notice-ok' } : { text: `Preflight BLOCKED: ${state.validation.fatalCount} FATAL error(s) require resolution.`, kind: 'notice-err' };
    state.activeTab = 'export'; renderAll();
  });
  $('btnClearRam').addEventListener('click', () => {
    state.records = []; state.activeRow = 0; state.rescueLog = []; invalidate('Browser RAM cleared and all exports locked.', 'notice-warn'); renderAll();
  });
  $('btnDownloadPipe').addEventListener('click', () => {
    if (!state.validation?.ready) return;
    const ser = serializePipeRecords(state.records, state.templateId);
    if (ser.pollutionHits.length > 0 || ser.byteLength > CMS_MAX_FILE_BYTES) return;
    const tTag = safeTemplateDisplay(state.templateId).toLowerCase();
    const yTag = safeProgramYearDisplay(state.programYear).toLowerCase();
    triggerBlobDownload(`${safeFilenameTag(`cms_${tTag}_py${yTag}`)}.csv`, ser.bytes, 'text/csv;charset=utf-8');
  });
  $('btnDownloadZip').addEventListener('click', () => {
    if (!state.validation?.ready) return;
    const tTag = safeTemplateDisplay(state.templateId).toLowerCase();
    const yTag = safeProgramYearDisplay(state.programYear).toLowerCase();
    const plan = splitPipeIntoChunks(state.records, state.templateId, state.chunkLimitBytes, `cms_py${yTag}`);
    if (plan.singleRowExceededLimit) return;
    const zipBytes = buildZipArchive(plan.chunks.map((c) => ({ name: c.name, data: c.data })));
    triggerBlobDownload(`${safeFilenameTag(`cms_${tTag}_py${yTag}_chunks`)}.zip`, zipBytes, 'application/zip');
  });
  $('btnDownloadAuditCsv').addEventListener('click', () => {
    if (!state.validation) return;
    const tTag = safeTemplateDisplay(state.templateId).toLowerCase();
    const yTag = safeProgramYearDisplay(state.programYear).toLowerCase();
    const csv = buildRedactedAuditCsv({ templateId: state.templateId, programYear: state.programYear, records: state.records, validation: state.validation, rescueLog: state.rescueLog });
    triggerBlobDownload(`${safeFilenameTag(`openpay_audit_${tTag}_py${yTag}`)}.csv`, csv, 'text/csv;charset=utf-8');
  });
  $('btnDownloadAuditPdf').addEventListener('click', () => {
    if (!state.validation) return;
    const tTag = safeTemplateDisplay(state.templateId).toLowerCase();
    const yTag = safeProgramYearDisplay(state.programYear).toLowerCase();
    const plan = splitPipeIntoChunks(state.records, state.templateId, state.chunkLimitBytes, `cms_py${yTag}`);
    const pdf = buildAuditPdf({ templateId: state.templateId, programYear: state.programYear, records: state.records, validation: state.validation, rescueLog: state.rescueLog, splitPlan: plan });
    triggerBlobDownload(`${safeFilenameTag(`openpay_audit_${tTag}_py${yTag}`)}.pdf`, pdf, 'application/pdf');
  });

  const modal = $('pricingModal');
  $('btnPricing').addEventListener('click', () => { renderPricingModal($('pricingModalBody'), cfg); modal.hidden = false; });
  $('btnCloseModal').addEventListener('click', () => { modal.hidden = true; });
  modal.addEventListener('click', (e) => { if (e.target === modal) modal.hidden = true; });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !modal.hidden) modal.hidden = true; });

  renderAll();
}

boot();
