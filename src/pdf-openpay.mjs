// OpenPayCSV Local v1.0.1 — Pure-JS A4 Vector Preflight Audit PDF (maxX1 <= 571 pt, 0 Overlaps, Full-Surface PII Redaction).
import { TEMPLATES } from './cms-spec-data.mjs';
import {
  formatCents, maskTin, redactPiiInText, safeProgramYearDisplay, safeTemplateDisplay
} from './cms-pii-math.mjs';
import {
  assemblePdf, clipTextToWidth, diagonalWatermarkCmd, lineCmd, PAGE_W, rectCmd,
  rightTxtCmd, txtCmd, wrapTextToWidth
} from './pdf-primitives.mjs';

const MARGIN_L = 28;
const MARGIN_R = 567;
const CONTENT_W = MARGIN_R - MARGIN_L; // 539 pt (strictly <= 571 pt)
const MAX_BODY_Y = 768;
const FOOTER_Y = 812;

export function buildAuditPdf({ templateId, programYear, records, validation, rescueLog = [], splitPlan = null }) {
  const tplDisp = safeTemplateDisplay(templateId);
  const pyDisp = safeProgramYearDisplay(programYear);
  const tpl = TEMPLATES[templateId];
  const ro = validation?.redactOpts || {};
  const rd = (v) => redactPiiInText(String(v ?? ''), ro);
  const status = validation?.ready ? 'READY' : 'BLOCKED';
  const pages = [];
  let cmds = [];
  let y = 30;

  const startPage = (isFirst = false) => {
    cmds = [];
    if (!validation?.ready) {
      cmds.push(diagonalWatermarkCmd(110, 560, 44, 'BLOCKED - DO NOT UPLOAD'));
    } else {
      cmds.push(diagonalWatermarkCmd(95, 560, 36, 'OFFLINE AUDIT WORKPAPER'));
    }
    cmds.push('0.06 0.14 0.27 rg', rectCmd(0, 0, PAGE_W, isFirst ? 64 : 40, true));
    cmds.push('1 1 1 rg', txtCmd('F2', isFirst ? 14 : 11, MARGIN_L, isFirst ? 27 : 24, 'OpenPayCSV Local v1.0.1 - CMS Open Payments Preflight Audit'));
    if (isFirst) {
      cmds.push('0.73 0.87 0.98 rg', txtCmd('F1', 8.5, MARGIN_L, 44, clipTextToWidth('F1', 8.5, `42 CFR 403.900-403.914 | Template: ${tplDisp.toUpperCase()} (${tpl ? tpl.colCount : 0} cols) | Program Year: ${pyDisp} | Offline Browser RAM`, 420)));
    }
    const badgeColor = status === 'READY' ? '0.06 0.65 0.48 rg' : '0.85 0.15 0.25 rg';
    cmds.push(badgeColor, rectCmd(478, isFirst ? 16 : 9, 89, 22, true));
    cmds.push('1 1 1 rg', txtCmd('F2', 9.5, 494, isFirst ? 31 : 24, status));
    cmds.push('0.10 0.14 0.20 rg');
    y = isFirst ? 82 : 58;
  };

  const ensureSpace = (needed) => {
    if (y + needed <= MAX_BODY_Y) return;
    pages.push(cmds.join('\n'));
    startPage(false);
  };

  const sectionHeader = (title) => {
    ensureSpace(34);
    cmds.push('0.92 0.95 0.98 rg', rectCmd(MARGIN_L, y, CONTENT_W, 18, true));
    cmds.push('0.06 0.24 0.43 rg', txtCmd('F2', 9.5, MARGIN_L + 6, y + 13, clipTextToWidth('F2', 9.5, title, CONTENT_W - 12)));
    cmds.push('0.10 0.14 0.20 rg');
    y += 26;
  };

  startPage(true);

  // KPI Summary Strip
  const kpis = [
    ['Template', `${tplDisp.toUpperCase()} (${tpl ? tpl.colCount : 0}c)`],
    ['Program Year', pyDisp],
    ['Records', String(validation?.recordCount ?? 0)],
    ['Fatal / Warn', `${validation?.fatalCount ?? 0} / ${validation?.warnCount ?? 0}`],
    ['Total USD', formatCents(validation?.totalCents ?? 0n)],
    ['Pipe Chunks', String(splitPlan?.chunks?.length ?? 0)]
  ];
  const kw = CONTENT_W / 3;
  for (let idx = 0; idx < kpis.length; idx += 1) {
    const col = idx % 3;
    const row = Math.floor(idx / 3);
    const bx = MARGIN_L + col * kw;
    const by = y + row * 34;
    cmds.push('0.96 0.97 0.99 rg', rectCmd(bx, by, kw - 6, 28, true));
    cmds.push('0.80 0.85 0.90 RG 0.5 w', rectCmd(bx, by, kw - 6, 28, false));
    cmds.push('0.36 0.43 0.52 rg', txtCmd('F1', 7.5, bx + 6, by + 11, kpis[idx][0]));
    cmds.push('0.07 0.12 0.20 rg', txtCmd('F2', 9.5, bx + 6, by + 23, clipTextToWidth('F2', 9.5, kpis[idx][1], kw - 18)));
  }
  y += 78;

  // Section 1: Redacted Record Summary
  sectionHeader('1. Redacted Submission Batch Summary (PII & TIN Scrubbed)');
  const recCols = [
    { x: MARGIN_L, w: 30, label: 'Row' },
    { x: MARGIN_L + 34, w: 120, label: 'Recipient (Redacted)' },
    { x: MARGIN_L + 158, w: 86, label: 'NPI / TIN' },
    { x: MARGIN_L + 248, w: 66, label: 'Date' },
    { x: MARGIN_L + 318, w: 80, label: 'Amount USD' },
    { x: MARGIN_L + 402, w: 137, label: 'Home ID / Notes' }
  ];
  cmds.push('0.18 0.25 0.35 rg');
  for (const c of recCols) cmds.push(txtCmd('F2', 8, c.x, y, c.label));
  y += 5;
  cmds.push('0.70 0.76 0.84 RG 0.6 w', lineCmd(MARGIN_L, y, MARGIN_R, y));
  y += 12;

  const list = Array.isArray(records) ? records : [];
  for (let i = 0; i < list.length; i += 1) {
    ensureSpace(16);
    const r = list[i] || {};
    const name = tplDisp === 'ownership'
      ? `${r.OWNERSHIP_INVESTMENT_PHYSICIAN_S_FIRST_NAME || ''} ${r.OWNERSHIP_INVESTMENT_PHYSICIAN_S_LAST_NAME || ''}`.trim()
      : (r.TEACHING_HOSPITAL_NAME || r.COVERED_RECIPIENT_TEACHING_HOSPITAL_NAME || r.NON_COVERED_RECIPIENT_ENTITY_NAME || `${r.COVERED_RECIPIENT_FIRST_NAME || ''} ${r.COVERED_RECIPIENT_LAST_NAME || ''}`.trim());
    const idVal = r.TEACHING_HOSPITAL_TAX_ID_NUMBER_TIN || r.COVERED_RECIPIENT_TEACHING_HOSPITAL_TAX_ID_NUMBER
      ? `TIN:${maskTin(r.TEACHING_HOSPITAL_TAX_ID_NUMBER_TIN || r.COVERED_RECIPIENT_TEACHING_HOSPITAL_TAX_ID_NUMBER)}`
      : (r.COVERED_RECIPIENT_NPI || r.OWNERSHIP_INVESTMENT_PHYSICIAN_S_OR_TEACHING_HOSPITAL_NPI || '-');
    const amtRaw = r.TOTAL_AMOUNT_OF_PAYMENT || r.TOTAL_AMOUNT_OF_RESEARCH_PAYMENT_U_S_DOLLARS || r.VALUE_OF_INTEREST || '0.00';
    const noteRaw = r.HOME_SYSTEM_PAYMENT_ID || r.CONTEXTUAL_INFORMATION || r.TERMS_OF_INTEREST || '-';
    const cells = [String(i + 1), rd(name || '-'), rd(idVal), rd(r.DATE_OF_PAYMENT || pyDisp), rd(amtRaw), rd(noteRaw)];
    cmds.push('0.10 0.14 0.20 rg');
    for (let c = 0; c < recCols.length; c += 1) {
      cmds.push(txtCmd('F1', 7.8, recCols[c].x, y, clipTextToWidth('F1', 7.8, cells[c], recCols[c].w - 4)));
    }
    y += 14;
  }
  y += 8;

  // Section 2: Validation Findings
  sectionHeader(`2. CMS Preflight Validation Findings (${validation?.findings?.length ?? 0} total)`);
  const fList = validation?.findings || [];
  if (fList.length === 0) {
    ensureSpace(16);
    cmds.push('0.05 0.50 0.35 rg', txtCmd('F2', 8.5, MARGIN_L, y, 'Zero FATAL or WARN findings. Batch passes offline CMS schema, Luhn NPI, 10-digit NDC & currency gates.'));
    y += 16;
  } else {
    for (const f of fList) {
      const msgLines = wrapTextToWidth('F1', 7.8, rd(f.message), 336);
      const rowH = Math.max(14, msgLines.length * 10.5 + 4);
      ensureSpace(rowH);
      const colRgb = f.severity === 'FATAL' ? '0.78 0.10 0.20 rg' : '0.68 0.44 0.02 rg';
      cmds.push(colRgb, txtCmd('F2', 7.8, MARGIN_L, y, clipTextToWidth('F2', 7.8, `${f.severity} ${f.code}`, 92)));
      cmds.push('0.20 0.28 0.38 rg', txtCmd('F3', 7.2, MARGIN_L + 96, y, clipTextToWidth('F3', 7.2, `R${f.row} ${f.column}`, 102)));
      cmds.push('0.10 0.14 0.20 rg');
      for (let li = 0; li < msgLines.length; li += 1) {
        cmds.push(txtCmd('F1', 7.8, MARGIN_L + 202, y + li * 10.5, msgLines[li]));
      }
      y += rowH;
    }
  }
  y += 8;

  // Section 3: Auto-Rescue Ledger & Scope Boundary
  sectionHeader(`3. Unicode & Delimiter Auto-Rescue Ledger (${rescueLog.length} change(s))`);
  if (rescueLog.length === 0) {
    ensureSpace(15);
    cmds.push('0.25 0.32 0.42 rg', txtCmd('F1', 8, MARGIN_L, y, 'No Auto-Rescue mutations recorded in this session.'));
    y += 15;
  } else {
    for (const item of rescueLog.slice(0, 40)) {
      const lineTxt = rd(`R${item.row} ${item.column}: "${item.before}" -> "${item.after}"`);
      const wrapped = wrapTextToWidth('F1', 7.5, lineTxt, CONTENT_W - 6);
      ensureSpace(wrapped.length * 10 + 4);
      cmds.push('0.15 0.20 0.28 rg');
      for (let li = 0; li < wrapped.length; li += 1) cmds.push(txtCmd('F1', 7.5, MARGIN_L, y + li * 10, wrapped[li]));
      y += wrapped.length * 10 + 3;
    }
    if (rescueLog.length > 40) {
      const omitted = rescueLog.length - 40;
      const omTxt = `... +${omitted} additional rescue entries omitted (see Redacted Audit CSV)`;
      ensureSpace(16);
      cmds.push('0.45 0.25 0.05 rg', txtCmd('F2', 7.8, MARGIN_L, y, clipTextToWidth('F2', 7.8, omTxt, CONTENT_W - 6)));
      y += 14;
    }
  }

  ensureSpace(34);
  y += 6;
  const scopeNote = 'Honest Scope Boundary: Offline preflight verifies CMS PY2023+ column order, 80840 Luhn NPIs, 10-digit FDA NDCs, BigInt currency & <=250 MB pipe splitting. It does not query live CMS NPPES/VPL/Teaching Hospital master registries.';
  const sLines = wrapTextToWidth('F1', 7.5, scopeNote, CONTENT_W - 8);
  cmds.push('0.30 0.36 0.44 rg');
  for (let li = 0; li < sLines.length; li += 1) cmds.push(txtCmd('F1', 7.5, MARGIN_L, y + li * 10, sLines[li]));

  pages.push(cmds.join('\n'));
  const total = pages.length;
  const finalized = [];
  for (let p = 0; p < total; p += 1) {
    const body = pages[p];
    const foot = [
      '0.78 0.83 0.89 RG 0.6 w', lineCmd(MARGIN_L, 792, MARGIN_R, 792),
      '0.35 0.42 0.50 rg',
      txtCmd('F1', 7.5, MARGIN_L, FOOTER_Y, 'Independent offline utility - not affiliated with CMS/HHS. Verify in CMS Open Payments Portal before attestation.'),
      rightTxtCmd('F1', 7.5, MARGIN_R, FOOTER_Y, `Page ${p + 1} of ${total}`),
      txtCmd('F1', 7, MARGIN_L, FOOTER_Y + 12, '(c) 2026 DeepFundAI - Original Work. All Rights Reserved. PII & TIN values redacted in audit output.')
    ].join('\n');
    finalized.push(`${body}\n${foot}`);
  }
  return assemblePdf(finalized);
}
