// OpenPayCSV Local v1.0.1 — Strictly Idempotent CMS Open Payments Preflight Validator (General/Ownership/Research).
// Pure read-only: NEVER mutates, truncates, or normalizes input records (#2056 idempotency contract).
import {
  CMS_ALLOWED_CHAR_RE, CMS_COPYRIGHT_GUARD_TOKENS, FORM_OF_PAYMENT_OPTIONS, getFieldMaxLength,
  NATURE_OF_PAYMENT_OPTIONS, SUPPORTED_PROGRAM_YEARS, TEMPLATES, THIRD_PARTY_OPTIONS,
  VALID_COUNTRY_CODES, VALID_STATE_CODES
} from './cms-spec-data.mjs';
import {
  collectBatchPreserves, collectBatchSecrets, parseCmsDateStrict, parseMoneyCentsStrict,
  redactPiiInText, validateNpiLuhn
} from './cms-pii-math.mjs';
import {
  checkAddressBlock, checkLicenses, checkPrimaryType, checkProductsBlock, checkResearchPiBlocks
} from './openpay-validator-rules.mjs';

const FORM_SET = new Set(FORM_OF_PAYMENT_OPTIONS.map((o) => o.value));
const NATURE_SET = new Set(NATURE_OF_PAYMENT_OPTIONS.map((o) => o.value));
const TP_SET = new Set(THIRD_PARTY_OPTIONS.map((o) => o.value));

const LICENSE_COLS = [1, 2, 3, 4, 5].map((n) => `COVERED_RECIPIENT_LICENSE_STATE_AND_LICENSE_NUMBER_${n}`);
const GENERAL_TYPE2_FORBIDDEN = [
  'COVERED_RECIPIENT_FIRST_NAME', 'COVERED_RECIPIENT_MIDDLE_NAME',
  'COVERED_RECIPIENT_LAST_NAME', 'COVERED_RECIPIENT_NAME_SUFFIX',
  'COVERED_RECIPIENT_PRIMARY_TYPE', 'COVERED_RECIPIENT_NPI',
  'COVERED_RECIPIENT_SPECIALTY', ...LICENSE_COLS
];
const RESEARCH_TYPE2_FORBIDDEN = ['NON_COVERED_RECIPIENT_ENTITY_NAME', ...GENERAL_TYPE2_FORBIDDEN];
const RESEARCH_TYPE3_FORBIDDEN = [
  'COVERED_RECIPIENT_TEACHING_HOSPITAL_NAME', 'COVERED_RECIPIENT_TEACHING_HOSPITAL_TAX_ID_NUMBER',
  ...GENERAL_TYPE2_FORBIDDEN
];
const RESEARCH_TYPE4_FORBIDDEN = [
  'NON_COVERED_RECIPIENT_ENTITY_NAME',
  'COVERED_RECIPIENT_TEACHING_HOSPITAL_NAME', 'COVERED_RECIPIENT_TEACHING_HOSPITAL_TAX_ID_NUMBER',
  'COVERED_RECIPIENT_MIDDLE_NAME', 'COVERED_RECIPIENT_NAME_SUFFIX',
  'COVERED_RECIPIENT_PRIMARY_TYPE', 'COVERED_RECIPIENT_NPI',
  'COVERED_RECIPIENT_SPECIALTY', ...LICENSE_COLS
];

export function validateBatch({ templateId, programYear, records }) {
  const tpl = TEMPLATES[templateId];
  const rows = Array.isArray(records) ? records : [];
  const secrets = collectBatchSecrets(rows);
  const preserves = collectBatchPreserves(rows);
  const redactOpts = { secrets, ...preserves };
  const findings = [];
  let totalCents = 0n;

  const push = (severity, code, rowIdx, column, message) => {
    findings.push({
      severity,
      code,
      row: rowIdx == null ? 0 : rowIdx + 1,
      column: String(column || ''),
      message: redactPiiInText(message, redactOpts)
    });
  };

  if (!tpl) {
    push('FATAL', 'E-TEMPLATE', null, 'TEMPLATE', `Unsupported template "${templateId}".`);
    return finalize(findings, totalCents, 0, redactOpts);
  }
  if (!SUPPORTED_PROGRAM_YEARS.includes(String(programYear))) {
    push('FATAL', 'E-PY', null, 'PROGRAM_YEAR', `Program Year "${programYear}" is outside supported CMS PY2023-2026 range.`);
  }
  if (rows.length === 0) {
    push('FATAL', 'E-FILE-EMPTY', null, 'BATCH', 'Batch contains 0 records; at least 1 valid record is required to export.');
    return finalize(findings, totalCents, 0, redactOpts);
  }

  const refOrg = String(rows[0].APPLICABLE_MANUFACTURER_OR_APPLICABLE_GPO_NAME ?? '').trim();
  const refId = String(rows[0].APPLICABLE_MANUFACTURER_OR_APPLICABLE_GPO_ID ?? '').trim();
  const refCons = String(rows[0].CONSOLIDATED_REPORT_INDICATOR ?? '').trim();
  const refResub = String(rows[0].RESUBMISSION_FILE_INDICATOR ?? '').trim();
  const seenResubIds = new Set();

  for (let i = 0; i < rows.length; i += 1) {
    const rec = rows[i] || {};
    const org = String(rec.APPLICABLE_MANUFACTURER_OR_APPLICABLE_GPO_NAME ?? '').trim();
    const orgId = String(rec.APPLICABLE_MANUFACTURER_OR_APPLICABLE_GPO_ID ?? '').trim();
    const cons = String(rec.CONSOLIDATED_REPORT_INDICATOR ?? '').trim();
    const resub = String(rec.RESUBMISSION_FILE_INDICATOR ?? '').trim();

    // Global character, pipe, leading/trailing whitespace, max-length & copyright guard across every template column
    for (const col of tpl.headers) {
      const raw = String(rec[col] ?? '');
      if (!raw) continue;
      if (/^\s|\s$/.test(raw)) {
        push('FATAL', 'E-9005-SPACE', i, col, `Leading or trailing whitespace in ${col} is prohibited in CMS pipe exports. Run Auto-Rescue or trim manually.`);
      }
      if (raw.includes('|') || /[\r\n]/.test(raw) || !CMS_ALLOWED_CHAR_RE.test(raw)) {
        push('FATAL', 'E-9005', i, col, `Disallowed character, pipe (|), or line break in ${col}. Run Auto-Rescue or clean manually.`);
      }
      const maxLen = getFieldMaxLength(col);
      if (maxLen !== null && raw.length > maxLen) {
        push('FATAL', 'E-9006-LEN', i, col, `${col} exceeds CMS maximum length of ${maxLen} characters (got ${raw.length}).`);
      }
      const lo = raw.toLowerCase();
      if (CMS_COPYRIGHT_GUARD_TOKENS.some((tok) => lo.includes(tok.toLowerCase()))) {
        push('FATAL', 'E-9005-BRAND', i, col, `Forbidden tool watermark/copyright token detected in CMS payload field ${col}.`);
      }
    }

    if (!org || org.length > 100) push('FATAL', 'E-600', i, 'APPLICABLE_MANUFACTURER_OR_APPLICABLE_GPO_NAME', 'Submitting entity name is required (<= 100 chars).');
    if (!/^\d{1,38}$/.test(orgId)) push('FATAL', 'E-600', i, 'APPLICABLE_MANUFACTURER_OR_APPLICABLE_GPO_ID', 'Submitting entity CMS Registration ID must be numeric (1-38 digits).');
    if (cons !== 'Y' && cons !== 'N') push('FATAL', 'E-601', i, 'CONSOLIDATED_REPORT_INDICATOR', 'Consolidated Report Indicator must be Y or N.');
    if (!['Y', 'N', 'D'].includes(resub)) push('FATAL', 'E-602', i, 'RESUBMISSION_FILE_INDICATOR', 'Resubmission File Indicator must be N, Y, or D.');
    if (i > 0 && (org !== refOrg || orgId !== refId || cons !== refCons || resub !== refResub)) {
      push('FATAL', 'E-FILE-MISMATCH', i, 'APPLICABLE_MANUFACTURER_OR_APPLICABLE_GPO_ID', 'Submission file-level header values (Org, ID, Consolidated, Resubmission) must match Row 1 across all records.');
    }

    const resubId = String(rec.RESUBMITTED_PAYMENT_RECORD_ID ?? '').trim();
    if (resub === 'Y' || resub === 'D') {
      if (!/^\d{1,38}$/.test(resubId)) push('FATAL', 'E-652', i, 'RESUBMITTED_PAYMENT_RECORD_ID', 'Resubmitted Payment Record ID (numeric) is required when Resubmission is Y or D.');
      else if (seenResubIds.has(resubId)) push('FATAL', 'E-FILE-DUP-RESUB', i, 'RESUBMITTED_PAYMENT_RECORD_ID', `Duplicate Resubmitted Payment Record ID ${resubId} in batch.`);
      else seenResubIds.add(resubId);
    } else if (resub === 'N' && resubId) {
      push('FATAL', 'E-653', i, 'RESUBMITTED_PAYMENT_RECORD_ID', 'Resubmitted Payment Record ID must be blank for new submissions (N).');
    }

    if (resub === 'D') continue; // Delete records only require file info + Resubmitted Record ID

    const prevDel = String(rec.PREVIOUSLY_DELETED_INDICATOR ?? '').trim();
    const prevDelId = String(rec.PREVIOUSLY_DELETED_PAYMENT_RECORD_ID ?? '').trim();
    if (prevDel !== 'Y' && prevDel !== 'N') {
      push('FATAL', 'E-654', i, 'PREVIOUSLY_DELETED_INDICATOR', 'Previously Deleted Indicator is required and must be Y or N.');
    } else if (prevDel === 'Y') {
      if (!/^\d{1,38}$/.test(prevDelId)) {
        push('FATAL', 'E-655', i, 'PREVIOUSLY_DELETED_PAYMENT_RECORD_ID', 'Previously Deleted Payment Record ID (numeric 1-38 digits) is required when Previously Deleted Indicator is Y.');
      }
    } else if (prevDelId) {
      push('FATAL', 'E-656', i, 'PREVIOUSLY_DELETED_PAYMENT_RECORD_ID', 'Previously Deleted Payment Record ID must be blank when Previously Deleted Indicator is N.');
    }

    const mkIdCol = tpl.id === 'ownership'
      ? 'APPLICABLE_MANUFACTURER_OR_APPLICABLE_GPOREPORTING_OWNERSHIP_REGISTRATION_ID'
      : 'APPLICABLE_MANUFACTURER_OR_APPLICABLE_GPO_MAKING_PAYMENT_REGISTRATION_ID';
    const mkId = String(rec[mkIdCol] ?? '').trim();
    if (!/^\d{1,38}$/.test(mkId)) push('FATAL', 'E-603', i, mkIdCol, 'Making/Reporting Entity Registration ID must be numeric.');
    else if (cons === 'N' && orgId && mkId !== orgId) {
      push('FATAL', 'E-604', i, mkIdCol, 'Non-consolidated file requires Making/Reporting Entity Registration ID to equal Submitting Entity ID.');
    }

    if (tpl.id === 'general') totalCents += validateGeneralRow(rec, i, String(programYear), push);
    else if (tpl.id === 'ownership') totalCents += validateOwnershipRow(rec, i, push);
    else if (tpl.id === 'research') totalCents += validateResearchRow(rec, i, String(programYear), push);
  }

  return finalize(findings, totalCents, rows.length, redactOpts);
}

function validateGeneralRow(rec, i, py, push) {
  const rt = String(rec.COVERED_RECIPIENT_TYPE ?? '').trim();
  const thName = String(rec.TEACHING_HOSPITAL_NAME ?? '').trim();
  const thTin = String(rec.TEACHING_HOSPITAL_TAX_ID_NUMBER_TIN ?? '').trim();
  const fn = String(rec.COVERED_RECIPIENT_FIRST_NAME ?? '').trim();
  const ln = String(rec.COVERED_RECIPIENT_LAST_NAME ?? '').trim();
  const npi = String(rec.COVERED_RECIPIENT_NPI ?? '').trim();

  if (!['1', '2', '10'].includes(rt)) {
    push('FATAL', 'E-605', i, 'COVERED_RECIPIENT_TYPE', `Covered Recipient Type must be 1, 2, or 10 (got "${rt || '(blank)'}").`);
  } else if (rt === '2') {
    if (!thName) push('FATAL', 'E-606', i, 'TEACHING_HOSPITAL_NAME', 'Teaching Hospital Name is required for Recipient Type 2.');
    if (!/^\d{9}$/.test(thTin)) push('FATAL', 'E-606', i, 'TEACHING_HOSPITAL_TAX_ID_NUMBER_TIN', 'Teaching Hospital TIN must be exactly 9 numeric digits (no hyphens).');
    for (const col of GENERAL_TYPE2_FORBIDDEN) {
      if (String(rec[col] ?? '').trim()) {
        push('FATAL', 'E-9047', i, col, `${col} must be blank for Teaching Hospital (Type 2).`);
      }
    }
  } else {
    if (thName || thTin) push('FATAL', 'E-607', i, 'TEACHING_HOSPITAL_NAME', 'Teaching Hospital Name and TIN must be blank for Physician/NPP.');
    if (!fn || !ln) push('FATAL', 'E-608', i, 'COVERED_RECIPIENT_LAST_NAME', 'Covered Recipient First Name and Last Name are required.');
    checkPrimaryType(rec.COVERED_RECIPIENT_PRIMARY_TYPE, rt, i, 'COVERED_RECIPIENT_PRIMARY_TYPE', push);
    if (npi) {
      const nr = validateNpiLuhn(npi);
      if (!nr.ok) push('FATAL', 'E-917', i, 'COVERED_RECIPIENT_NPI', `Invalid Recipient NPI: ${nr.message}`);
    }
    checkLicenses(rec, 'COVERED_RECIPIENT_LICENSE_STATE_AND_LICENSE_NUMBER_', i, true, Boolean(npi), push);
  }

  checkAddressBlock(rec, {
    line1: 'RECIPIENT_PRIMARY_BUSINESS_STREET_ADDRESS_LINE_1', city: 'RECIPIENT_CITY', state: 'RECIPIENT_STATE',
    zip: 'RECIPIENT_ZIP_CODE', country: 'RECIPIENT_COUNTRY', prov: 'RECIPIENT_PROVINCE', postal: 'RECIPIENT_POSTAL_CODE'
  }, i, push);
  checkProductsBlock(rec, i, push);

  const amt = parseMoneyCentsStrict(rec.TOTAL_AMOUNT_OF_PAYMENT);
  if (!amt.ok || amt.cents <= 0n) push('FATAL', 'E-726', i, 'TOTAL_AMOUNT_OF_PAYMENT', 'Total Amount of Payment must be > $0.00 (up to 9999999999.99).');
  const dt = parseCmsDateStrict(rec.DATE_OF_PAYMENT);
  if (!dt.ok || dt.year !== py) push('FATAL', 'E-927', i, 'DATE_OF_PAYMENT', `Date of Payment must be YYYYMMDD within Program Year ${py}.`);
  const numPay = String(rec.NUMBER_OF_PAYMENTS_INCLUDED_IN_TOTAL_AMOUNT ?? '').trim();
  if (!/^[1-9]\d{0,5}$/.test(numPay)) push('FATAL', 'E-727', i, 'NUMBER_OF_PAYMENTS_INCLUDED_IN_TOTAL_AMOUNT', 'Number of Payments must be a positive integer.');
  const form = String(rec.FORM_OF_PAYMENT_OR_TRANSFER_OF_VALUE ?? '').trim();
  if (!FORM_SET.has(form)) push('FATAL', 'E-728', i, 'FORM_OF_PAYMENT_OR_TRANSFER_OF_VALUE', `Form of Payment "${form || '(blank)'}" must be 1..6.`);
  const nature = String(rec.NATURE_OF_PAYMENT_OR_TRANSFER_OF_VALUE ?? '').trim();
  if (!NATURE_SET.has(nature)) push('FATAL', 'E-729', i, 'NATURE_OF_PAYMENT_OR_TRANSFER_OF_VALUE', `Nature of Payment "${nature || '(blank)'}" is invalid.`);
  if (nature === '15' && rt !== '2') push('FATAL', 'E-730', i, 'NATURE_OF_PAYMENT_OR_TRANSFER_OF_VALUE', 'Nature 15 (Space rental/facility fees) is permitted only for Teaching Hospital (Type 2).');

  const tCity = String(rec.CITY_OF_TRAVEL ?? '').trim();
  const tState = String(rec.STATE_OF_TRAVEL ?? '').trim();
  const tCtry = String(rec.COUNTRY_OF_TRAVEL ?? '').trim();
  if (nature === '7') {
    if (!tCity) push('FATAL', 'E-631', i, 'CITY_OF_TRAVEL', 'City of Travel is required when Nature of Payment is 7 (Travel and Lodging).');
    if (!tCtry || !VALID_COUNTRY_CODES.has(tCtry)) push('FATAL', 'E-633', i, 'COUNTRY_OF_TRAVEL', 'Valid Country of Travel is required when Nature is 7.');
    else if (tCtry === 'US' && (!tState || !VALID_STATE_CODES.has(tState))) push('FATAL', 'E-9631', i, 'STATE_OF_TRAVEL', 'US Travel requires a valid 2-letter State of Travel.');
    else if (tCtry !== 'US' && tState) push('FATAL', 'E-9633', i, 'STATE_OF_TRAVEL', 'State of Travel must be blank for non-US travel.');
  } else if (tCity || tState || tCtry) {
    push('FATAL', 'E-634', i, 'CITY_OF_TRAVEL', 'Travel City/State/Country must be blank unless Nature of Payment is 7.');
  }

  const ctxTh = String(rec.CONTEXT_OF_TH_PAYMENT ?? '').trim();
  if (rt === '2') {
    if (!ctxTh) push('FATAL', 'E-731', i, 'CONTEXT_OF_TH_PAYMENT', 'Context of Teaching Hospital Payment is required when Covered Recipient Type is 2.');
  } else if (ctxTh) {
    push('FATAL', 'E-732', i, 'CONTEXT_OF_TH_PAYMENT', 'Context of Teaching Hospital Payment must be blank unless Covered Recipient Type is 2.');
  }

  const physOwn = String(rec.PHYSICIAN_OWNERSHIP_INDICATOR ?? '').trim();
  if (rt === '1') {
    if (physOwn !== 'Y' && physOwn !== 'N') {
      push('FATAL', 'E-733', i, 'PHYSICIAN_OWNERSHIP_INDICATOR', 'Physician Ownership Indicator must be Y or N when Covered Recipient Type is 1 (Physician).');
    }
  } else if ((rt === '2' || rt === '10') && physOwn) {
    push('FATAL', 'E-734', i, 'PHYSICIAN_OWNERSHIP_INDICATOR', 'Physician Ownership Indicator must be blank for Teaching Hospital (Type 2) or NPP (Type 10).');
  }

  const tp = String(rec.THIRD_PARTY_PAYMENT_RECIPIENT_INDICATOR ?? '').trim();
  const tpName = String(rec.NAME_OF_THIRD_PARTY_ENTITY_RECEIVING_PAYMENT_OR_TRANSFER_OF_VALUE ?? '').trim();
  const charity = String(rec.CHARITY_INDICATOR ?? '').trim();
  const tpEq = String(rec.THIRD_PARTY_EQUALS_COVERED_RECIPIENT_INDICATOR ?? '').trim();
  if (!TP_SET.has(tp)) {
    push('FATAL', 'E-735', i, 'THIRD_PARTY_PAYMENT_RECIPIENT_INDICATOR', 'Third Party Payment Recipient Indicator must be 1, 2, or 3.');
  } else if (tp === '1') {
    if (!tpName) push('FATAL', 'E-736', i, 'NAME_OF_THIRD_PARTY_ENTITY_RECEIVING_PAYMENT_OR_TRANSFER_OF_VALUE', 'Third Party Entity Name is required when Third Party Indicator is 1.');
    if (charity && charity !== 'Y' && charity !== 'N') push('FATAL', 'E-738', i, 'CHARITY_INDICATOR', 'Charity Indicator must be Y or N when reported.');
    if (tpEq !== 'Y' && tpEq !== 'N') push('FATAL', 'E-740', i, 'THIRD_PARTY_EQUALS_COVERED_RECIPIENT_INDICATOR', 'Third Party Equals Covered Recipient Indicator (Y/N) is required when Third Party Indicator is 1 or 2.');
  } else if (tp === '2') {
    if (tpName) push('FATAL', 'E-737', i, 'NAME_OF_THIRD_PARTY_ENTITY_RECEIVING_PAYMENT_OR_TRANSFER_OF_VALUE', 'Third Party Entity Name must be blank unless Third Party Indicator is 1 (Entity).');
    if (charity) push('FATAL', 'E-739', i, 'CHARITY_INDICATOR', 'Charity Indicator must be blank unless Third Party Indicator is 1 (Entity).');
    if (tpEq !== 'Y' && tpEq !== 'N') push('FATAL', 'E-740', i, 'THIRD_PARTY_EQUALS_COVERED_RECIPIENT_INDICATOR', 'Third Party Equals Covered Recipient Indicator (Y/N) is required when Third Party Indicator is 1 or 2.');
  } else if (tp === '3') {
    if (tpName) push('FATAL', 'E-737', i, 'NAME_OF_THIRD_PARTY_ENTITY_RECEIVING_PAYMENT_OR_TRANSFER_OF_VALUE', 'Third Party Entity Name must be blank when Third Party Indicator is 3 (No Third Party).');
    if (charity) push('FATAL', 'E-739', i, 'CHARITY_INDICATOR', 'Charity Indicator must be blank when Third Party Indicator is 3 (No Third Party).');
    if (tpEq) push('FATAL', 'E-741', i, 'THIRD_PARTY_EQUALS_COVERED_RECIPIENT_INDICATOR', 'Third Party Equals Covered Recipient Indicator must be blank when Third Party Indicator is 3 (No Third Party).');
  }
  return amt.ok ? amt.cents : 0n;
}

function validateOwnershipRow(rec, i, push) {
  if (!String(rec.OWNERSHIP_INVESTMENT_PHYSICIAN_S_FIRST_NAME ?? '').trim() || !String(rec.OWNERSHIP_INVESTMENT_PHYSICIAN_S_LAST_NAME ?? '').trim()) {
    push('FATAL', 'E-7001', i, 'OWNERSHIP_INVESTMENT_PHYSICIAN_S_LAST_NAME', 'Physician First and Last Name are required.');
  }
  checkPrimaryType(rec.OWNERSHIP_INVESTMENT_PHYSICIAN_S_PRIMARY_TYPE, '1', i, 'OWNERSHIP_INVESTMENT_PHYSICIAN_S_PRIMARY_TYPE', push);
  const npi = String(rec.OWNERSHIP_INVESTMENT_PHYSICIAN_S_OR_TEACHING_HOSPITAL_NPI ?? '').trim();
  if (npi) {
    const nr = validateNpiLuhn(npi);
    if (!nr.ok) push('FATAL', 'E-972', i, 'OWNERSHIP_INVESTMENT_PHYSICIAN_S_OR_TEACHING_HOSPITAL_NPI', `Invalid Physician NPI: ${nr.message}`);
  }
  checkAddressBlock(rec, {
    line1: 'OWNERSHIP_INVESTMENT_PHYSICIAN_S_BUSINESS_STREET_ADDRESS_LINE_1', city: 'OWNERSHIP_INVESTMENT_PHYSICIAN_S_CITY',
    state: 'OWNERSHIP_INVESTMENT_PHYSICIAN_S_STATE', zip: 'OWNERSHIP_INVESTMENT_PHYSICIAN_S_ZIP_CODE',
    country: 'OWNERSHIP_INVESTMENT_PHYSICIAN__S_COUNTRY', prov: 'OWNERSHIP_INVESTMENT_PHYSICIAN__PROVINCE',
    postal: 'OWNERSHIP_INVESTMENT_PHYSICIAN_S_POSTAL_CODE'
  }, i, push);
  checkLicenses(rec, 'OWNERSHIP_INVESTMENT_PHYSICIAN_S_LICENSE_STATE_AND_LICENSE_NUMBER_', i, true, Boolean(npi), push);
  const held = String(rec.INTEREST_HELD_BY_PHYSICIAN_OR_AN_IMMEDIATE_FAMILY_MEMBER ?? '').trim();
  if (held !== '1' && held !== '2') push('FATAL', 'E-7002', i, 'INTEREST_HELD_BY_PHYSICIAN_OR_AN_IMMEDIATE_FAMILY_MEMBER', 'Interest Held By must be 1 (Physician) or 2 (Immediate Family Member).');
  const inv = parseMoneyCentsStrict(rec.DOLLAR_AMOUNT_INVESTED);
  const val = parseMoneyCentsStrict(rec.VALUE_OF_INTEREST);
  if (!inv.ok) push('FATAL', 'E-7003', i, 'DOLLAR_AMOUNT_INVESTED', 'Dollar Amount Invested must be >= 0.00 (up to 2 decimals).');
  if (!val.ok) push('FATAL', 'E-7003', i, 'VALUE_OF_INTEREST', 'Value of Interest must be >= 0.00 (up to 2 decimals).');
  if (inv.ok && val.ok) {
    if (inv.cents === 0n && val.cents === 0n) push('FATAL', 'E-7003', i, 'VALUE_OF_INTEREST', 'Dollar Amount Invested and Value of Interest cannot both be 0.00.');
    if (val.cents < inv.cents) push('WARN', 'I-OWN-VAL', i, 'VALUE_OF_INTEREST', 'CMS Advisory: Value of Interest is less than Dollar Amount Invested; confirm valuation.');
  }
  return val.ok ? val.cents : 0n;
}

function validateResearchRow(rec, i, py, push) {
  const rt = String(rec.COVERED_RECIPIENT_TYPE ?? '').trim();
  const nce = String(rec.NON_COVERED_RECIPIENT_ENTITY_NAME ?? '').trim();
  const thName = String(rec.COVERED_RECIPIENT_TEACHING_HOSPITAL_NAME ?? '').trim();
  const thTin = String(rec.COVERED_RECIPIENT_TEACHING_HOSPITAL_TAX_ID_NUMBER ?? '').trim();
  const fn = String(rec.COVERED_RECIPIENT_FIRST_NAME ?? '').trim();
  const ln = String(rec.COVERED_RECIPIENT_LAST_NAME ?? '').trim();
  const npi = String(rec.COVERED_RECIPIENT_NPI ?? '').trim();

  if (!['1', '2', '3', '4', '10'].includes(rt)) {
    push('FATAL', 'E-820', i, 'COVERED_RECIPIENT_TYPE', `Research Recipient Type must be 1, 2, 3, 4, or 10 (got "${rt || '(blank)'}").`);
  } else if (rt === '2') {
    if (!thName) push('FATAL', 'E-822', i, 'COVERED_RECIPIENT_TEACHING_HOSPITAL_NAME', 'Teaching Hospital Name is required for Type 2.');
    if (!/^\d{9}$/.test(thTin)) push('FATAL', 'E-823', i, 'COVERED_RECIPIENT_TEACHING_HOSPITAL_TAX_ID_NUMBER', 'Teaching Hospital TIN must be 9 numeric digits.');
    for (const col of RESEARCH_TYPE2_FORBIDDEN) {
      if (String(rec[col] ?? '').trim()) push('FATAL', 'E-9047', i, col, `${col} must be blank for Teaching Hospital (Type 2).`);
    }
  } else if (rt === '3') {
    if (!nce) push('FATAL', 'E-824', i, 'NON_COVERED_RECIPIENT_ENTITY_NAME', 'Non-Covered Recipient Entity Name is required for Type 3.');
    for (const col of RESEARCH_TYPE3_FORBIDDEN) {
      if (String(rec[col] ?? '').trim()) push('FATAL', 'E-9047', i, col, `${col} must be blank for Non-Covered Entity (Type 3).`);
    }
  } else if (rt === '4') {
    if (!fn || !ln) push('FATAL', 'E-825', i, 'COVERED_RECIPIENT_LAST_NAME', 'First and Last Name required for Non-Covered Individual (Type 4).');
    for (const col of RESEARCH_TYPE4_FORBIDDEN) {
      if (String(rec[col] ?? '').trim()) push('FATAL', 'E-9047', i, col, `${col} must be blank for Non-Covered Individual (Type 4).`);
    }
  } else {
    if (nce || thName || thTin) push('FATAL', 'E-821', i, 'NON_COVERED_RECIPIENT_ENTITY_NAME', 'Entity/Hospital names must be blank for Covered Physician/NPP.');
    if (!fn || !ln) push('FATAL', 'E-826', i, 'COVERED_RECIPIENT_LAST_NAME', 'First and Last Name are required.');
    checkPrimaryType(rec.COVERED_RECIPIENT_PRIMARY_TYPE, rt, i, 'COVERED_RECIPIENT_PRIMARY_TYPE', push);
    if (npi) {
      const nr = validateNpiLuhn(npi);
      if (!nr.ok) push('FATAL', 'E-951', i, 'COVERED_RECIPIENT_NPI', `Invalid Research Recipient NPI: ${nr.message}`);
    }
    checkLicenses(rec, 'COVERED_RECIPIENT_LICENSE_STATE_AND_LICENSE_NUMBER_', i, true, Boolean(npi), push);
  }

  checkAddressBlock(rec, {
    line1: 'RECIPIENT_BUSINESS_STREET_ADDRESS_LINE_1', city: 'RECIPIENT_CITY', state: 'RECIPIENT_STATE',
    zip: 'RECIPIENT_ZIP_CODE', country: 'RECIPIENT_COUNTRY', prov: 'RECIPIENT_PROVINCE', postal: 'RECIPIENT_POSTAL_CODE'
  }, i, push);
  checkProductsBlock(rec, i, push);
  checkResearchPiBlocks(rec, i, push);

  const amt = parseMoneyCentsStrict(rec.TOTAL_AMOUNT_OF_RESEARCH_PAYMENT_U_S_DOLLARS);
  if (!amt.ok || amt.cents <= 0n) push('FATAL', 'E-926', i, 'TOTAL_AMOUNT_OF_RESEARCH_PAYMENT_U_S_DOLLARS', 'Research Payment amount must be > $0.00.');
  const dt = parseCmsDateStrict(rec.DATE_OF_PAYMENT);
  if (!dt.ok || dt.year !== py) push('FATAL', 'E-927', i, 'DATE_OF_PAYMENT', `Date of Payment must be YYYYMMDD within Program Year ${py}.`);
  const form = String(rec.FORM_OF_PAYMENT_OR_TRANSFER_OF_VALUE ?? '').trim();
  if (!FORM_SET.has(form)) push('FATAL', 'E-830', i, 'FORM_OF_PAYMENT_OR_TRANSFER_OF_VALUE', `Form of Payment "${form || '(blank)'}" must be 1..6.`);
  const ctxTh = String(rec.CONTEXT_OF_TH_PAYMENT ?? '').trim();
  if (rt === '2') {
    if (!ctxTh) push('FATAL', 'E-832', i, 'CONTEXT_OF_TH_PAYMENT', 'Context of Teaching Hospital Payment is required when Research Covered Recipient Type is 2.');
  } else if (ctxTh) {
    push('FATAL', 'E-833', i, 'CONTEXT_OF_TH_PAYMENT', 'Context of Teaching Hospital Payment must be blank unless Research Covered Recipient Type is 2.');
  }
  const preClin = String(rec.PRE_CLINICAL_RESEARCH_INDICATOR ?? '').trim();
  if (preClin !== 'Y' && preClin !== 'N') {
    push('FATAL', 'E-834', i, 'PRE_CLINICAL_RESEARCH_INDICATOR', 'Pre-clinical Research Indicator must be Y or N.');
  } else if (preClin === 'N' && !String(rec.NAME_OF_STUDY ?? '').trim()) {
    push('FATAL', 'E-834-STUDY', i, 'NAME_OF_STUDY', 'Name of Study is required when Pre-clinical Research Indicator is N.');
  }
  const delay = String(rec.DELAY_IN_PUBLICATION_OF_RESEARCH_PAYMENT_INDICATOR ?? '').trim();
  if (!['1', '2', '3'].includes(delay)) push('FATAL', 'E-831', i, 'DELAY_IN_PUBLICATION_OF_RESEARCH_PAYMENT_INDICATOR', 'Delay in Publication Indicator must be 1, 2, or 3.');
  return amt.ok ? amt.cents : 0n;
}

function finalize(findings, totalCents, recordCount, redactOpts) {
  const fatalCount = findings.filter((f) => f.severity === 'FATAL').length;
  const warnCount = findings.filter((f) => f.severity === 'WARN').length;
  return {
    status: fatalCount === 0 && recordCount > 0 ? 'READY' : 'BLOCKED',
    ready: fatalCount === 0 && recordCount > 0,
    recordCount,
    fatalCount,
    warnCount,
    totalCents,
    findings,
    redactOpts
  };
}
