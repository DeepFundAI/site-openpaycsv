// OpenPayCSV Local v1.0.1 — Full-Column DOM Record Editor (100% of General 80 / Ownership 35 / Research 183 Columns).
import {
  COVERED_PRODUCT_OPTIONS, DELAY_PUBLICATION_OPTIONS, FORM_OF_PAYMENT_OPTIONS,
  INTEREST_HELD_BY_OPTIONS, NATURE_OF_PAYMENT_OPTIONS, PHYSICIAN_PRIMARY_TYPES,
  PI_RECIPIENT_TYPES, PRODUCT_TYPE_OPTIONS, RECIPIENT_TYPES_GENERAL,
  RECIPIENT_TYPES_RESEARCH, RESUBMISSION_OPTIONS, TEMPLATES, THIRD_PARTY_OPTIONS,
  VALID_COUNTRY_LIST, VALID_STATE_LIST, YN_OPTIONS
} from './cms-spec-data.mjs';
import { populateSelectWithWhitelist } from './ui-helpers.mjs';

const STATE_OPTS = VALID_STATE_LIST.map((s) => ({ value: s, label: s }));
const COUNTRY_OPTS = VALID_COUNTRY_LIST.map((c) => ({ value: c, label: c }));

function getColumnOptions(templateId, col) {
  if (col === 'CONSOLIDATED_REPORT_INDICATOR' || col === 'RELATED_PRODUCT_INDICATOR'
    || col === 'PREVIOUSLY_DELETED_INDICATOR' || col === 'PHYSICIAN_OWNERSHIP_INDICATOR'
    || col === 'CHARITY_INDICATOR' || col === 'THIRD_PARTY_EQUALS_COVERED_RECIPIENT_INDICATOR'
    || col === 'PRE_CLINICAL_RESEARCH_INDICATOR' || col === 'PRINCIPAL_INVESTIGATOR_COVERED_RECIPIENT_INDICATOR') {
    return {
      options: YN_OPTIONS,
      allowBlank: col === 'CHARITY_INDICATOR'
        || col === 'THIRD_PARTY_EQUALS_COVERED_RECIPIENT_INDICATOR'
        || col === 'PREVIOUSLY_DELETED_INDICATOR'
        || col === 'PHYSICIAN_OWNERSHIP_INDICATOR'
        || col === 'PRE_CLINICAL_RESEARCH_INDICATOR'
        || col === 'PRINCIPAL_INVESTIGATOR_COVERED_RECIPIENT_INDICATOR'
    };
  }
  if (col === 'RESUBMISSION_FILE_INDICATOR') return { options: RESUBMISSION_OPTIONS, allowBlank: false };
  if (col === 'COVERED_RECIPIENT_TYPE') {
    return { options: templateId === 'research' ? RECIPIENT_TYPES_RESEARCH : RECIPIENT_TYPES_GENERAL, allowBlank: false };
  }
  if (/^PRINCIPAL\d_INVESTIGATOR_COVERED_RECIPIENT_TYPE$/.test(col)) return { options: PI_RECIPIENT_TYPES, allowBlank: true };
  if (col === 'OWNERSHIP_INVESTMENT_PHYSICIAN_S_PRIMARY_TYPE') return { options: PHYSICIAN_PRIMARY_TYPES, allowBlank: false };
  if (/^COVERED_OR_NONCOVERED_INDICATOR_\d$/.test(col)) return { options: COVERED_PRODUCT_OPTIONS, allowBlank: true };
  if (/^INDICATE_DRUG_OR_BIOLOGICAL_OR_DEVICE_OR_MEDICAL_SUPPLY_\d$/.test(col)) return { options: PRODUCT_TYPE_OPTIONS, allowBlank: true };
  if (col === 'FORM_OF_PAYMENT_OR_TRANSFER_OF_VALUE') return { options: FORM_OF_PAYMENT_OPTIONS, allowBlank: false };
  if (col === 'NATURE_OF_PAYMENT_OR_TRANSFER_OF_VALUE') return { options: NATURE_OF_PAYMENT_OPTIONS, allowBlank: false };
  if (col === 'THIRD_PARTY_PAYMENT_RECIPIENT_INDICATOR') return { options: THIRD_PARTY_OPTIONS, allowBlank: false };
  if (col === 'INTEREST_HELD_BY_PHYSICIAN_OR_AN_IMMEDIATE_FAMILY_MEMBER') return { options: INTEREST_HELD_BY_OPTIONS, allowBlank: false };
  if (col === 'DELAY_IN_PUBLICATION_OF_RESEARCH_PAYMENT_INDICATOR') return { options: DELAY_PUBLICATION_OPTIONS, allowBlank: false };
  if (col.endsWith('_STATE') || col === 'STATE_OF_TRAVEL') return { options: STATE_OPTS, allowBlank: true };
  if (col.endsWith('_COUNTRY') || col === 'COUNTRY_OF_TRAVEL') return { options: COUNTRY_OPTS, allowBlank: true };
  return null;
}

function classifyGroup(col) {
  if (/^(APPLICABLE_MANUFACTURER_OR_APPLICABLE_GPO_(NAME|ID)|CONSOLIDATED_REPORT_INDICATOR|RESUBMISSION_FILE_INDICATOR)$/.test(col)) {
    return '1. Submission File Information (Repeated Per Row)';
  }
  if (/^PRINCIPAL(\d)_INVESTIGATOR_/.test(col)) {
    return `6. Principal Investigator ${RegExp.$1} Block`;
  }
  if (col === 'RELATED_PRODUCT_INDICATOR' || /_(1|2|3|4|5)$/.test(col) && !col.includes('LICENSE_STATE')) {
    return '4. Related Products (Slots 1-5: NDC & PDI)';
  }
  if (col.includes('LICENSE_STATE')) return '3. State Licenses (Slots 1-5)';
  if (/STREET_ADDRESS|CITY|STATE|ZIP_CODE|COUNTRY|PROVINCE|POSTAL_CODE|EMAIL_ADDRESS/.test(col) && !col.includes('TRAVEL')) {
    return '2B. Recipient Business Address & Contact';
  }
  if (/COVERED_RECIPIENT|TEACHING_HOSPITAL|NON_COVERED_RECIPIENT|OWNERSHIP_INVESTMENT_PHYSICIAN/.test(col)) {
    return '2A. Covered / Ownership Recipient Identity';
  }
  return '5. Payment, Transfer, Travel, Study & Ownership Terms';
}

export function renderRecordEditor(container, { templateId, record, filterText = '', onFieldChange }) {
  container.textContent = '';
  const tpl = TEMPLATES[templateId];
  if (!tpl || !record) {
    const p = document.createElement('p');
    p.className = 'notice';
    p.textContent = 'No record selected. Load a preset, import a CSV/TSV/Pipe file, or click Add Row.';
    container.appendChild(p);
    return;
  }

  const q = String(filterText || '').trim().toLowerCase();
  const groups = new Map();
  for (const col of tpl.headers) {
    if (q && !col.toLowerCase().includes(q)) continue;
    const g = classifyGroup(col);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(col);
  }

  if (groups.size === 0) {
    const p = document.createElement('p');
    p.className = 'notice';
    p.textContent = `No official ${tpl.id} columns match "${filterText}".`;
    container.appendChild(p);
    return;
  }

  for (const [groupName, cols] of groups.entries()) {
    const box = document.createElement('div');
    box.className = 'subcard';
    const h3 = document.createElement('h3');
    h3.className = 'group-title';
    h3.textContent = `${groupName} (${cols.length} cols)`;
    box.appendChild(h3);

    const grid = document.createElement('div');
    grid.className = 'form-grid';
    for (const col of cols) {
      const wrap = document.createElement('div');
      wrap.className = 'field';
      const id = `col_${col}`;
      const label = document.createElement('label');
      label.htmlFor = id;
      label.textContent = col;
      wrap.appendChild(label);

      const selSpec = getColumnOptions(templateId, col);
      const val = String(record[col] ?? '');
      if (selSpec) {
        const sel = document.createElement('select');
        sel.id = id;
        sel.dataset.col = col;
        populateSelectWithWhitelist(sel, selSpec.options, val, selSpec);
        sel.addEventListener('change', () => onFieldChange(col, sel.value));
        wrap.appendChild(sel);
      } else {
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.id = id;
        inp.dataset.col = col;
        inp.value = val;
        inp.autocomplete = 'off';
        inp.addEventListener('input', () => onFieldChange(col, inp.value));
        wrap.appendChild(inp);
      }
      grid.appendChild(wrap);
    }
    box.appendChild(grid);
    container.appendChild(box);
  }
}
