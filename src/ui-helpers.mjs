// OpenPayCSV Local v1.0.1 — DOM Helpers, Non-Whitelist Select Builder, Redacted CSV Builder & Safe Mailto/Download.
import { csvCell, maskTin, redactPiiInText } from './cms-pii-math.mjs';

export function buildInquiryMailtoHref(cfg) {
  const email = String(cfg?.supportEmail || 'support@deepfundai.com').trim();
  const subject = encodeURIComponent(`OpenPayCSV Local v${cfg?.version || '1.0.1'} License Inquiry`);
  return `mailto:${email}?subject=${subject}`;
}

export function populateSelectWithWhitelist(selectEl, options, currentValue, { allowBlank = false, missingLabel = '[MISSING]' } = {}) {
  selectEl.textContent = '';
  const cur = String(currentValue ?? '');
  const validVals = new Set(options.map((o) => String(o.value)));

  if (!cur) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = allowBlank ? '(blank)' : missingLabel;
    selectEl.appendChild(opt);
  } else if (!validVals.has(cur)) {
    const opt = document.createElement('option');
    opt.value = cur;
    opt.textContent = `[INVALID: ${cur}]`;
    selectEl.appendChild(opt);
  } else if (allowBlank) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = '(blank)';
    selectEl.appendChild(opt);
  }

  for (const item of options) {
    const opt = document.createElement('option');
    opt.value = String(item.value);
    opt.textContent = String(item.label);
    selectEl.appendChild(opt);
  }
  selectEl.value = cur;
}

export function triggerBlobDownload(filename, bytesOrText, mime = 'application/octet-stream') {
  const blob = bytesOrText instanceof Uint8Array
    ? new Blob([bytesOrText], { type: mime })
    : new Blob([String(bytesOrText)], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function buildRedactedAuditCsv({ templateId, programYear, records, validation, rescueLog = [] }) {
  const ro = validation?.redactOpts || {};
  const rd = (v) => redactPiiInText(String(v ?? ''), ro);
  const lines = [];
  lines.push(['SECTION', 'SEVERITY', 'CODE', 'ROW', 'COLUMN', 'DETAIL_REDACTED'].map(csvCell).join(','));
  lines.push(['SUMMARY', validation?.ready ? 'READY' : 'BLOCKED', templateId, String(records.length), `PY${programYear}`, `Fatal=${validation?.fatalCount ?? 0} Warn=${validation?.warnCount ?? 0}`].map(csvCell).join(','));

  for (let i = 0; i < records.length; i += 1) {
    const r = records[i] || {};
    const tin = r.TEACHING_HOSPITAL_TAX_ID_NUMBER_TIN || r.COVERED_RECIPIENT_TEACHING_HOSPITAL_TAX_ID_NUMBER || '';
    const detail = `HomeID=${rd(r.HOME_SYSTEM_PAYMENT_ID || '-')} TIN=${maskTin(tin) || '-'} Context=${rd(r.CONTEXTUAL_INFORMATION || r.TERMS_OF_INTEREST || '-')}`;
    lines.push(['RECORD', 'INFO', 'ROW', String(i + 1), 'SUMMARY', detail].map(csvCell).join(','));
  }
  for (const f of (validation?.findings || [])) {
    lines.push(['FINDING', f.severity, f.code, String(f.row), f.column, rd(f.message)].map(csvCell).join(','));
  }
  for (const item of rescueLog) {
    lines.push(['AUTO_RESCUE', 'INFO', 'RESCUE', String(item.row), item.column, rd(`${item.before} -> ${item.after}`)].map(csvCell).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}

export function renderPricingModal(container, cfg) {
  container.textContent = '';
  const intro = document.createElement('p');
  intro.className = 'notice';
  intro.textContent = `Current Mode: Free Preview (checkoutEnabled=${Boolean(cfg?.checkoutEnabled)} · zero payment collection). All offline preflight, pipe conversion, 250 MB splitting & A4 PDF features work locally in browser RAM.`;
  container.appendChild(intro);

  const grid = document.createElement('div');
  grid.className = 'pricing-grid';
  for (const plan of (cfg?.plans || [])) {
    const card = document.createElement('div');
    card.className = 'price-tier';
    const h4 = document.createElement('h4');
    h4.textContent = plan.name;
    const price = document.createElement('div');
    price.className = 'price-num';
    price.textContent = `$${plan.priceUsd} ${plan.billing}`;
    const desc = document.createElement('p');
    desc.className = 'field-hint';
    desc.textContent = plan.summary;
    const ul = document.createElement('ul');
    for (const inc of (plan.includes || [])) {
      const li = document.createElement('li');
      li.textContent = inc;
      ul.appendChild(li);
    }
    card.append(h4, price, desc, ul);
    grid.appendChild(card);
  }
  container.appendChild(grid);

  const actions = document.createElement('div');
  actions.className = 'toolbar mt-12';
  const mail = document.createElement('a');
  mail.className = 'btn btn-primary';
  mail.href = buildInquiryMailtoHref(cfg);
  mail.textContent = `Email ${cfg?.supportEmail || 'support@deepfundai.com'} for License`;
  actions.appendChild(mail);
  container.appendChild(actions);
}
