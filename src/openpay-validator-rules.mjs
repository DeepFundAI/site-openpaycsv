// OpenPayCSV Local v1.0.1 — Pure Read-Only Field-Group Rules (Address, Licenses, Primary Type, Products 1-5, PI 1-5).
// Strictly zero state mutation (#2056 idempotency guarantee).
import {
  NPP_PRIMARY_TYPES, PHYSICIAN_PRIMARY_TYPES, RESEARCH_HEADERS, VALID_COUNTRY_CODES, VALID_STATE_CODES
} from './cms-spec-data.mjs';
import { validateNdc10, validateNpiLuhn } from './cms-pii-math.mjs';

const PHYS_PT_SET = new Set(PHYSICIAN_PRIMARY_TYPES.map((o) => o.value));
const NPP_PT_SET = new Set(NPP_PRIMARY_TYPES.map((o) => o.value));

export function checkPrimaryType(val, recipientType, rowIdx, col, push) {
  const s = String(val ?? '').trim();
  if (!s) {
    push('FATAL', 'E-620', rowIdx, col, 'Primary Type is required for Physician / Non-Physician Practitioner.');
    return;
  }
  if (recipientType === '1') {
    if (!PHYS_PT_SET.has(s)) {
      push('FATAL', 'E-621', rowIdx, col, `Physician Primary Type "${s}" must be 1..6.`);
    }
  } else if (recipientType === '10') {
    const parts = s.split(',').map((x) => x.trim()).filter(Boolean);
    const uniq = new Set(parts);
    if (parts.length === 0 || parts.length > 6 || uniq.size !== parts.length) {
      push('FATAL', 'E-9055', rowIdx, col, 'NPP Primary Type must be 1 to 6 unique comma-separated codes (101..106).');
      return;
    }
    const bad = parts.filter((p) => !NPP_PT_SET.has(p));
    if (bad.length > 0) {
      push('FATAL', 'E-9057', rowIdx, col, `Invalid NPP Primary Type code(s): ${bad.join(', ')} (allowed 101..106).`);
    }
  }
}

export function checkAddressBlock(rec, cols, rowIdx, push) {
  const line1 = String(rec[cols.line1] ?? '').trim();
  const city = String(rec[cols.city] ?? '').trim();
  const state = String(rec[cols.state] ?? '').trim();
  const zip = String(rec[cols.zip] ?? '').trim();
  const country = String(rec[cols.country] ?? '').trim();
  const prov = String(rec[cols.prov] ?? '').trim();
  const postal = String(rec[cols.postal] ?? '').trim();

  if (!line1) push('FATAL', 'E-9038', rowIdx, cols.line1, 'Primary business street address line 1 is required.');
  if (!city) push('FATAL', 'E-9039', rowIdx, cols.city, 'Recipient city is required.');
  if (!country || !VALID_COUNTRY_CODES.has(country)) {
    push('FATAL', 'E-9040', rowIdx, cols.country, `Country "${country || '(blank)'}" is not a valid CMS country code.`);
    return;
  }
  if (country === 'US') {
    if (!state || !VALID_STATE_CODES.has(state)) {
      push('FATAL', 'E-9032', rowIdx, cols.state, `US address requires a valid 2-letter USPS state code (got "${state || '(blank)'}").`);
    }
    if (!/^\d{5}(?:-\d{4})?$/.test(zip)) {
      push('FATAL', 'E-9033', rowIdx, cols.zip, `US ZIP code "${zip || '(blank)'}" must be 5 digits or ZIP+4 (12345 or 12345-6789).`);
    }
    if (prov) push('FATAL', 'E-9034', rowIdx, cols.prov, 'Province must be blank when Country is US.');
    if (postal) push('FATAL', 'E-9035', rowIdx, cols.postal, 'Postal Code must be blank when Country is US.');
  } else {
    if (state) push('FATAL', 'E-9036', rowIdx, cols.state, 'US State must be blank for non-US addresses.');
    if (zip) push('FATAL', 'E-9037', rowIdx, cols.zip, 'US ZIP Code must be blank for non-US addresses.');
  }
}

export function checkLicenses(rec, prefix, rowIdx, requiredIfNoNpi, hasNpi, push) {
  const seen = new Set();
  let count = 0;
  for (let i = 1; i <= 5; i += 1) {
    const col = `${prefix}${i}`;
    const v = String(rec[col] ?? '').trim();
    if (!v) continue;
    count += 1;
    const m = /^([A-Z]{2})-([A-Za-z0-9-]+)$/.exec(v);
    if (!m || !VALID_STATE_CODES.has(m[1])) {
      push('FATAL', 'E-9009', rowIdx, col, `License "${v}" must use valid USPS state prefix AA-number (e.g., MA-248910).`);
    }
    const key = v.toUpperCase();
    if (seen.has(key)) push('FATAL', 'E-9009', rowIdx, col, `Duplicate state license "${v}" in record.`);
    seen.add(key);
  }
  if (requiredIfNoNpi && !hasNpi && count === 0) {
    push('FATAL', 'E-625', rowIdx, `${prefix}1`, 'At least one State License (AA-number) or valid 10-digit NPI is required.');
  }
}

export function checkProductsBlock(rec, rowIdx, push) {
  const rel = String(rec.RELATED_PRODUCT_INDICATOR ?? '').trim();
  if (rel !== 'Y' && rel !== 'N') {
    push('FATAL', 'E-9053', rowIdx, 'RELATED_PRODUCT_INDICATOR', `Related Product Indicator must be Y or N (got "${rel || '(blank)'}").`);
    return;
  }
  let sawEmpty = false;
  let activeSlots = 0;
  for (let s = 1; s <= 5; s += 1) {
    const cCov = `COVERED_OR_NONCOVERED_INDICATOR_${s}`;
    const cTyp = `INDICATE_DRUG_OR_BIOLOGICAL_OR_DEVICE_OR_MEDICAL_SUPPLY_${s}`;
    const cCat = `PRODUCT_CATEGORY_OR_THERAPEUTIC_AREA_${s}`;
    const cNam = `NAME_OF_DRUG_OR_BIOLOGICAL_OR_DEVICE_OR_MEDICAL_SUPPLY_${s}`;
    const cNdc = `ASSOCIATED_DRUG_OR_BIOLOGICAL_NDC_${s}`;
    const cPdi = `PRIMARY_DEVICE_IDENTIFIER_${s}`;
    const vals = [rec[cCov], rec[cTyp], rec[cCat], rec[cNam], rec[cNdc], rec[cPdi]].map((v) => String(v ?? '').trim());
    const any = vals.some(Boolean);

    if (rel === 'N') {
      if (any) push('FATAL', 'E-9054', rowIdx, cCov, `Product slot ${s} must be blank when RELATED_PRODUCT_INDICATOR is N.`);
      continue;
    }
    if (!any) { sawEmpty = true; continue; }
    if (sawEmpty) push('FATAL', 'E-9025', rowIdx, cCov, `Product slot ${s} populated after an empty earlier slot; CMS requires consecutive slots 1-5.`);
    activeSlots += 1;

    const [cov, typ, cat, nam, ndc, pdi] = vals;
    if (cov !== '1' && cov !== '2') push('FATAL', 'E-9021', rowIdx, cCov, `Product ${s} Covered indicator must be 1 or 2.`);
    if (!['1', '2', '3', '4'].includes(typ)) push('FATAL', 'E-9022', rowIdx, cTyp, `Product ${s} Type must be 1(Drug), 2(Device), 3(Biological), or 4(Supply).`);
    if (!cat) push('FATAL', 'E-9023', rowIdx, cCat, `Product ${s} Therapeutic Area / Category is required.`);
    if (!nam) push('FATAL', 'E-9023', rowIdx, cNam, `Product ${s} Name is required.`);

    if (typ === '1' || typ === '3') {
      if (pdi) push('FATAL', 'E-9052', rowIdx, cPdi, `Primary Device Identifier (PDI) is prohibited for Drug/Biological in slot ${s}.`);
      if (ndc) {
        const res = validateNdc10(ndc);
        if (!res.ok) push('FATAL', 'E-9031', rowIdx, cNdc, `Product ${s} NDC "${ndc}": ${res.message}`);
      }
    } else if (typ === '2' || typ === '4') {
      if (ndc) push('FATAL', 'E-9024', rowIdx, cNdc, `NDC is prohibited for Device/Medical Supply in slot ${s}.`);
    }
  }
  if (rel === 'Y' && activeSlots === 0) {
    push('FATAL', 'E-9025', rowIdx, 'COVERED_OR_NONCOVERED_INDICATOR_1', 'Product slot 1 is required when RELATED_PRODUCT_INDICATOR is Y.');
  }
}

export function checkResearchPiBlocks(rec, rowIdx, push) {
  const piInd = String(rec.PRINCIPAL_INVESTIGATOR_COVERED_RECIPIENT_INDICATOR ?? '').trim();
  if (piInd !== 'Y' && piInd !== 'N') {
    push('FATAL', 'E-835', rowIdx, 'PRINCIPAL_INVESTIGATOR_COVERED_RECIPIENT_INDICATOR', 'PI Covered Recipient Indicator is required and must be Y or N.');
  }
  let sawEmpty = false;
  let activeSlots = 0;
  for (let p = 1; p <= 5; p += 1) {
    const pre = `PRINCIPAL${p}_INVESTIGATOR_`;
    const slotCols = RESEARCH_HEADERS.filter((h) => h.startsWith(pre));
    const populatedCols = slotCols.filter((c) => String(rec[c] ?? '').trim() !== '');
    if (piInd === 'N') {
      if (populatedCols.length > 0) {
        push('FATAL', 'E-839', rowIdx, populatedCols[0], `PI ${p} fields must all be blank when PRINCIPAL_INVESTIGATOR_COVERED_RECIPIENT_INDICATOR is N.`);
      }
      continue;
    }
    if (populatedCols.length === 0) {
      sawEmpty = true;
      continue;
    }
    if (sawEmpty) {
      push('FATAL', 'E-840', rowIdx, populatedCols[0], `PI slot ${p} populated after an empty earlier PI slot; CMS requires consecutive PI slots 1-5.`);
    }
    activeSlots += 1;

    const rType = String(rec[`${pre}COVERED_RECIPIENT_TYPE`] ?? '').trim();
    const fn = String(rec[`${pre}FIRST_NAME`] ?? '').trim();
    const ln = String(rec[`${pre}LAST_NAME`] ?? '').trim();
    const npi = String(rec[`${pre}NPI`] ?? '').trim();
    const pt = String(rec[`${pre}PRIMARY_TYPE`] ?? '').trim();

    if (rType !== '1' && rType !== '10') {
      push('FATAL', 'E-837', rowIdx, `${pre}COVERED_RECIPIENT_TYPE`, `PI ${p} Recipient Type must be 1 (Physician) or 10 (NPP).`);
    }
    if (!fn || !ln) push('FATAL', 'E-838', rowIdx, `${pre}LAST_NAME`, `PI ${p} First Name and Last Name are required.`);
    if (rType === '1' || rType === '10') checkPrimaryType(pt, rType, rowIdx, `${pre}PRIMARY_TYPE`, push);
    if (npi) {
      const nr = validateNpiLuhn(npi);
      if (!nr.ok) push('FATAL', 'E-951', rowIdx, `${pre}NPI`, `PI ${p} NPI invalid: ${nr.message}`);
    }
    checkAddressBlock(rec, {
      line1: `${pre}BUSINESS_STREET_ADDRESS_LINE_1`, city: `${pre}CITY`, state: `${pre}STATE`,
      zip: `${pre}ZIP_CODE`, country: `${pre}COUNTRY`, prov: `${pre}PROVINCE`, postal: `${pre}POSTAL_CODE`
    }, rowIdx, push);
    checkLicenses(rec, `${pre}LICENSE_STATE_AND_LICENSE_NUMBER_`, rowIdx, true, Boolean(npi), push);
  }
  if (piInd === 'Y' && activeSlots === 0) {
    push('FATAL', 'E-836', rowIdx, 'PRINCIPAL1_INVESTIGATOR_COVERED_RECIPIENT_TYPE', 'Principal Investigator 1 is required when PI Indicator is Y.');
  }
}
