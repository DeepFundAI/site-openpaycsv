// OpenPayCSV Local v1.0.1 — NPI 80840 Luhn, 10-Digit NDC, Exact BigInt Cents, YYYYMMDD Dates, Auto-Rescue & Full-Surface PII Redaction.
import { CMS_ALLOWED_CHAR_RE, SUPPORTED_PROGRAM_YEARS, TEMPLATES } from './cms-spec-data.mjs';

export const MAX_CMS_CENTS = 999999999999n; // $9,999,999,999.99

export function validateNpiLuhn(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return { ok: false, reason: 'EMPTY' };
  if (!/^\d{10}$/.test(s)) return { ok: false, reason: 'FORMAT', message: 'Must be exactly 10 numeric digits.' };
  if (s[0] !== '1' && s[0] !== '2') return { ok: false, reason: 'PREFIX', message: 'CMS NPPES NPI must begin with 1 or 2.' };
  // ISO/IEC 7812-1 Luhn with 80840 health-industry prefix (constant sum = 24)
  let sum = 24;
  for (let i = 0; i < 9; i += 1) {
    let d = s.charCodeAt(i) - 48;
    if (i % 2 === 0) { // positions 0,2,4,6,8 from left are odd distances from check digit
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  const expected = (10 - (sum % 10)) % 10;
  const actual = s.charCodeAt(9) - 48;
  if (expected !== actual) {
    return { ok: false, reason: 'LUHN', expected, actual, message: `NPI 80840 Luhn check digit failed (got ${actual}, expected ${expected}).` };
  }
  return { ok: true, value: s };
}

export function validateNdc10(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return { ok: false, reason: 'EMPTY' };
  if (/^\d{5}-\d{4}-\d{2}$/.test(s)) {
    return { ok: false, reason: 'NDC11', message: '11-digit HIPAA 5-4-2 NDC detected; CMS Open Payments requires 10-digit FDA format (4-4-2, 5-3-2, or 5-4-1) without silent zero-stripping.' };
  }
  if (!/^(?:\d{4}-\d{4}-\d{2}|\d{5}-\d{3}-\d{2}|\d{5}-\d{4}-\d{1})$/.test(s)) {
    return { ok: false, reason: 'FORMAT', message: 'Must be 10-digit 3-segment NDC (9999-9999-99, 99999-999-99, or 99999-9999-9).' };
  }
  if (/^0+-0+-0+$/.test(s)) {
    return { ok: false, reason: 'ALL_ZEROS', message: 'NDC cannot consist solely of zeros.' };
  }
  return { ok: true, value: s };
}

export function parseMoneyCentsStrict(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return { ok: false, reason: 'EMPTY' };
  if (/^-/.test(s)) return { ok: false, reason: 'NEGATIVE', message: 'Negative currency amounts are prohibited.' };
  if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(s)) {
    return { ok: false, reason: 'FORMAT', message: 'Must be numeric US dollars up to 10 whole digits and at most 2 decimals (e.g., 14.14).' };
  }
  const [whole, frac = ''] = s.split('.');
  const cents = BigInt(whole) * 100n + BigInt(frac.padEnd(2, '0'));
  if (cents > MAX_CMS_CENTS) return { ok: false, reason: 'OVERFLOW', message: 'Exceeds CMS maximum 9999999999.99.' };
  return { ok: true, cents, canonical: `${BigInt(whole).toString()}.${frac.padEnd(2, '0')}` };
}

export function formatCents(cents) {
  const neg = cents < 0n;
  const abs = neg ? -cents : cents;
  const whole = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const frac = (abs % 100n).toString().padStart(2, '0');
  return `${neg ? '-' : ''}$${whole}.${frac}`;
}

export function isRealCalendarDate(y, m, d) {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false;
  if (y < 2013 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function parseCmsDateStrict(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return { ok: false, reason: 'EMPTY' };
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
  if (!m) return { ok: false, reason: 'FORMAT' };
  const yr = Number(m[1]), mo = Number(m[2]), da = Number(m[3]);
  if (!isRealCalendarDate(yr, mo, da)) return { ok: false, reason: 'CALENDAR' };
  return { ok: true, canonical: s, year: String(yr), y: yr, m: mo, d: da };
}

export function tryRescueCmsDate(raw) {
  const original = String(raw ?? '');
  const s = original.trim();
  if (!s) return { ok: false, reason: 'EMPTY' };
  const exact = parseCmsDateStrict(s);
  if (exact.ok) return { ok: true, canonical: exact.canonical, changed: exact.canonical !== original };
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s);
  if (iso) {
    const yr = Number(iso[1]), mo = Number(iso[2]), da = Number(iso[3]);
    if (!isRealCalendarDate(yr, mo, da)) return { ok: false, reason: 'CALENDAR' };
    const canonical = `${String(yr).padStart(4, '0')}${String(mo).padStart(2, '0')}${String(da).padStart(2, '0')}`;
    return { ok: true, canonical, changed: canonical !== original };
  }
  const us = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(s);
  if (us) {
    const mo = Number(us[1]), da = Number(us[2]), yr = Number(us[3]);
    if (!isRealCalendarDate(yr, mo, da)) return { ok: false, reason: 'CALENDAR' };
    const canonical = `${String(yr).padStart(4, '0')}${String(mo).padStart(2, '0')}${String(da).padStart(2, '0')}`;
    return { ok: true, canonical, changed: canonical !== original };
  }
  return { ok: false, reason: 'FORMAT' };
}

export function rescueCmsText(raw) {
  const before = String(raw ?? '');
  let after = before
    .replace(/\uFEFF/g, '')
    .replace(/[\u200B-\u200D\u2060]/g, '')
    .replace(/\u00A0/g, ' ')
    .replace(/[\u2018\u2019\u201A\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u2033]/g, '"')
    .replace(/[\u2013\u2014\u2212]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u00A7/g, 'Sec. ')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\|/g, '/')
    .trim();
  const hasResidual = !CMS_ALLOWED_CHAR_RE.test(after);
  return { before, after, changed: after !== before, hadPipe: before.includes('|'), hadNewline: /[\r\n]/.test(before), hasResidual };
}

export function maskTin(raw) {
  return String(raw ?? '').trim() ? '*********' : '';
}

export function collectBatchSecrets(records = []) {
  const out = new Set();
  const tinCols = [
    'TEACHING_HOSPITAL_TAX_ID_NUMBER_TIN',
    'COVERED_RECIPIENT_TEACHING_HOSPITAL_TAX_ID_NUMBER'
  ];
  for (const rec of records) {
    if (!rec || typeof rec !== 'object') continue;
    for (const col of tinCols) {
      const v = String(rec[col] ?? '').trim();
      if (!v) continue;
      if (v.length >= 6) out.add(v);
      const digits = v.replace(/\D/g, '');
      if (digits.length >= 6) {
        out.add(digits);
        if (digits.length === 9) {
          out.add(`${digits.slice(0, 2)}-${digits.slice(2)}`);
          out.add(`${digits.slice(0, 3)}-${digits.slice(3, 5)}-${digits.slice(5)}`);
        }
      }
    }
  }
  return Array.from(out);
}

export function collectBatchPreserves(records = []) {
  const npis = new Set();
  const regIds = new Set();
  const dates = new Set();
  const ndcs = new Set();
  for (const rec of records) {
    if (!rec || typeof rec !== 'object') continue;
    for (const [k, raw] of Object.entries(rec)) {
      const v = String(raw ?? '').trim();
      if (!v) continue;
      if (k.includes('NPI') && /^\d{10}$/.test(v)) npis.add(v);
      else if (k.includes('NDC') && /^(?:\d{4}-\d{4}-\d{2}|\d{5}-\d{3}-\d{2}|\d{5}-\d{4}-\d{1})$/.test(v)) ndcs.add(v);
      else if (k.startsWith('PRIMARY_DEVICE_IDENTIFIER_') && /^[A-Za-z0-9-]{8,40}$/.test(v)) regIds.add(v);
      else if (k.includes('DATE_OF_PAYMENT') && /^\d{8}$/.test(v)) dates.add(v);
      else if ((k.endsWith('_ID') || k.includes('REGISTRATION_ID')) && /^\d{1,38}$/.test(v)) regIds.add(v);
    }
  }
  return {
    preserveNpis: Array.from(npis),
    preserveRegIds: Array.from(regIds),
    preserveDates: Array.from(dates),
    preserveNdcs: Array.from(ndcs)
  };
}

export function redactPiiInText(input, opts = {}) {
  let s = String(input ?? '');
  if (!s) return s;
  const secretList = Array.from(new Set(
    (opts.secrets || []).map((x) => String(x || '').trim()).filter((x) => x.length >= 6)
  )).sort((a, b) => b.length - a.length);
  const secretSet = new Set(secretList);
  for (const sec of secretList) {
    s = s.replace(new RegExp(sec.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'), '*********');
  }

  const preserveExact = new Set([
    ...(opts.preserveNpis || []),
    ...(opts.preserveRegIds || []),
    ...(opts.preserveDates || []),
    ...(opts.preserveNdcs || [])
  ].map((x) => String(x ?? '').trim()).filter((x) => x && !secretSet.has(x)));
  const preserveDigits = new Set(Array.from(preserveExact).map((x) => x.replace(/\D/g, '')).filter(Boolean));

  const stashed = [];
  const stash = (m) => { const k = `\u0001OPKEEP_${stashed.length}_\u0002`; stashed.push(m); return k; };
  // Protect explicit whitelisted NPIs/NDCs/Dates/Registration IDs first, guarding against phone prefix hijack (+CC- / 00CC- / digit-)
  for (const tok of Array.from(preserveExact).sort((a, b) => b.length - a.length)) {
    if (tok.length >= 8) {
      const esc = tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      s = s.replace(new RegExp(`(?<!(?:\\+|00)\\d{1,3}[-./_\\s])(?<![\\d)-])${esc}(?![\\d-])`, 'g'), stash);
    }
  }
  // Protect standalone valid 10-digit 3-segment NDCs only when not preceded by +CC/00CC phone prefix or hyphen/digit
  s = s.replace(/(?<!(?:\+|00)\d{1,3}[-./_\s])(?<![\d)-])(?:\d{4}-\d{4}-\d{2}|\d{5}-\d{3}-\d{2}|\d{5}-\d{4}-\d{1})(?![\d-])/g, stash);

  // Emails (no vulnerable trailing \b so suffixes like doctor@clinic.org_v2 cannot bypass)
  s = s.replace(/(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}(?:_[A-Za-z0-9-]+)?(?![A-Za-z])/g, '[EMAIL-REDACTED]');
  s = s.replace(/(?<!\d)\d{3}[-\s]\d{2}[-\s]\d{4}(?![A-Za-z\d]|\.\d)/g, '***-**-****');
  // EIN / Teaching Hospital TIN in XX-XXXXXXX format
  s = s.replace(/(?<!\d)\d{2}-\d{7}(?![A-Za-z\d]|\.\d)/g, (m) => (preserveExact.has(m) ? m : '**-*******'));
  s = s.replace(/\b(?:DOB|Date of Birth)\s*[:=-]?\s*(?:\d{1,2}[-/]\d{1,2}[-/]\d{2,4}|\d{4}[-/]\d{1,2}[-/]\d{1,2})(?![A-Za-z\d]|\.\d)/gi, 'DOB: [DOB-REDACTED]');
  s = s.replace(/(?<!\d)(?:19\d{2}|20[0-2]\d)[-/](?:0?[1-9]|1[0-2])[-/](?:0?[1-9]|[12]\d|3[01])(?![A-Za-z\d]|\.\d)/g, (m) => (preserveExact.has(m) ? m : '[DOB-REDACTED]'));
  s = s.replace(/(?<!\d)(?:0?[1-9]|1[0-2])\/(?:0?[1-9]|[12]\d|3[01])\/(?:19\d{2}|20[0-2]\d)(?![A-Za-z\d]|\.\d)/g, (m) => (preserveExact.has(m) ? m : '[DOB-REDACTED]'));

  // International phones:
  // Pass A: Unseparated E.164 (+ / 00) & parenthesized +CC(area)num / 00CC(area)num (never bleeds across spaces into adjacent numbers)
  s = s.replace(/(?<![A-Za-z\d.])\+[1-9]\d{8,15}(?![A-Za-z\d]|\.\d)/g, (m) => {
    const d = m.replace(/\D/g, '');
    return (preserveExact.has(m) || preserveDigits.has(d)) ? m : '[PHONE-REDACTED]';
  });
  s = s.replace(/(?<![A-Za-z\d.])00[1-9]\d{8,15}(?![A-Za-z\d]|\.\d)/g, (m) => {
    const d = m.replace(/\D/g, '');
    return (preserveExact.has(m) || preserveDigits.has(d)) ? m : '[PHONE-REDACTED]';
  });
  s = s.replace(/(?<![A-Za-z\d.])(?:\+|00)[1-9]\d{0,2}[\s./_-]*\(\d{1,5}\)[\s./_-]*\d{2,10}(?:[-./_]\d{2,6}){0,3}(?![A-Za-z\d]|\.\d)/g, (m) => {
    const d = m.replace(/\D/g, '');
    const minLen = m.startsWith('00') ? 10 : 9;
    const maxLen = m.startsWith('00') ? 17 : 16;
    return (d.length < minLen || d.length > maxLen || preserveExact.has(m) || preserveDigits.has(d)) ? m : '[PHONE-REDACTED]';
  });
  // Pass B: Non-space delimited ([-./_]) international phones (+, 00, and non-+ country codes)
  s = s.replace(/(?<![A-Za-z\d.])\+[1-9]\d{0,2}(?:[-./_]\(?\d{1,12}\)?){1,5}(?![A-Za-z\d]|\.\d)/g, (m) => {
    const d = m.replace(/\D/g, '');
    return (d.length < 9 || d.length > 16 || preserveExact.has(m) || preserveDigits.has(d)) ? m : '[PHONE-REDACTED]';
  });
  s = s.replace(/(?<![A-Za-z\d.])00[1-9]\d{0,2}(?:[-./_]\(?\d{1,12}\)?){1,5}(?![A-Za-z\d]|\.\d)/g, (m) => {
    const d = m.replace(/\D/g, '');
    return (d.length < 10 || d.length > 17 || preserveExact.has(m) || preserveDigits.has(d)) ? m : '[PHONE-REDACTED]';
  });
  s = s.replace(/(?<![A-Za-z\d.])(?:44|49|33|41|31|32|34|39|43|45|46|47|48|52|55|61|64|65|81|82|86|91|351|353|358|852|886|971)(?:[-./_]*\(\d{1,5}\)[-./_]*\d{2,10}(?:[-./_]\d{2,6}){0,3}|(?:[-./_]\d{1,12}){2,5})(?![A-Za-z\d]|\.\d)/g, (m) => {
    const d = m.replace(/\D/g, '');
    return (d.length < 10 || d.length > 15 || preserveExact.has(m) || preserveDigits.has(d)) ? m : '[PHONE-REDACTED]';
  });
  // Pass C: Space-delimited international phones (stops before a new + / 00 / 07 / 015-017 phone prefix)
  s = s.replace(/(?<![A-Za-z\d.])\+[1-9]\d{0,2}(?:[\s./_-](?!00[1-9]|0[17]\d{2})\(?\d{1,12}\)?){1,4}(?![A-Za-z\d]|\.\d)/g, (m) => {
    const d = m.replace(/\D/g, '');
    return (d.length < 9 || d.length > 16 || preserveExact.has(m) || preserveDigits.has(d)) ? m : '[PHONE-REDACTED]';
  });
  s = s.replace(/(?<![A-Za-z\d.])00[1-9]\d{0,2}(?:[\s./_-](?!00[1-9]|0[17]\d{2})\(?\d{1,12}\)?){1,4}(?![A-Za-z\d]|\.\d)/g, (m) => {
    const d = m.replace(/\D/g, '');
    return (d.length < 10 || d.length > 17 || preserveExact.has(m) || preserveDigits.has(d)) ? m : '[PHONE-REDACTED]';
  });
  s = s.replace(/(?<![A-Za-z\d.])(?:44|49|33|41|31|32|34|39|43|45|46|47|48|52|55|61|64|65|81|82|86|91|351|353|358|852|886|971)(?:[\s./_-](?!00[1-9]|0[17]\d{2})\(?\d{1,12}\)?){2,4}(?![A-Za-z\d]|\.\d)/g, (m) => {
    const d = m.replace(/\D/g, '');
    return (d.length < 10 || d.length > 15 || preserveExact.has(m) || preserveDigits.has(d)) ? m : '[PHONE-REDACTED]';
  });
  // UK local mobile (07xxx xxx xxx) & DE local mobile (015x/016x/017x xxxxxxxx)
  s = s.replace(/(?<![A-Za-z\d.])07\d{3}(?:[\s./_-]?\d{3}){2}(?![A-Za-z\d]|\.\d)/g, (m) => {
    const d = m.replace(/\D/g, '');
    return (preserveExact.has(m) || preserveDigits.has(d)) ? m : '[PHONE-REDACTED]';
  });
  s = s.replace(/(?<![A-Za-z\d.])01[567]\d(?:[\s./_-]?\d{2,5}){1,4}(?![A-Za-z\d]|\.\d)/g, (m) => {
    const d = m.replace(/\D/g, '');
    return (d.length < 10 || d.length > 12 || preserveExact.has(m) || preserveDigits.has(d)) ? m : '[PHONE-REDACTED]';
  });
  // US/NANP phones
  s = s.replace(/(?<![A-Za-z\d.])(?:\+?1[\s./_-]?)?\(?[2-9]\d{2}\)?[\s./_-]?[2-9]\d{2}[\s./_-]?\d{4}(?![A-Za-z\d]|\.\d)/g, (m) => {
    const d = m.replace(/\D/g, '');
    return (preserveExact.has(m) || preserveDigits.has(d)) ? m : '[PHONE-REDACTED]';
  });
  // Bare 9-digit SSN/TIN
  s = s.replace(/(?<![A-Za-z\d.])\d{9}(?![A-Za-z\d]|\.\d)/g, (m) => (preserveExact.has(m) || preserveDigits.has(m) ? m : '***-**-****'));

  for (let i = 0; i < stashed.length; i += 1) s = s.replace(`\u0001OPKEEP_${i}_\u0002`, () => stashed[i]);
  return s;
}

export function csvCell(value) {
  let s = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function safeTemplateDisplay(id) { return TEMPLATES[id] ? id : 'INVALID'; }
export function safeProgramYearDisplay(yr) { return SUPPORTED_PROGRAM_YEARS.includes(String(yr)) ? String(yr) : 'INVALID'; }
export function safeFilenameTag(v, fallback = 'openpay') { return String(v ?? '').trim().replace(/[^A-Za-z0-9_-]/g, '') || fallback; }
