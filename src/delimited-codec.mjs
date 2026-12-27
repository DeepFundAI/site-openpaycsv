// OpenPayCSV Local v1.0.1 — Strict RFC-4180 CSV/TSV Parser, Unquoted CMS Pipe(|) Parser, Header Whitelist & Byte-Exact Splitter.
import { CMS_COPYRIGHT_GUARD_TOKENS, CMS_MAX_FILE_BYTES, TEMPLATES } from './cms-spec-data.mjs';
import { safeFilenameTag } from './cms-pii-math.mjs';

export function detectDelimiter(text) {
  const src = String(text ?? '').replace(/^\uFEFF/, '');
  const firstNl = src.search(/\r|\n/);
  const headerLine = firstNl >= 0 ? src.slice(0, firstNl) : src;
  let inQ = false;
  const counts = { '|': 0, '\t': 0, ',': 0 };
  for (let i = 0; i < headerLine.length; i += 1) {
    const ch = headerLine[i];
    if (ch === '"') {
      if (inQ && headerLine[i + 1] === '"') { i += 1; continue; }
      inQ = !inQ;
    } else if (!inQ && counts[ch] !== undefined) {
      counts[ch] += 1;
    }
  }
  if (counts['|'] >= counts['\t'] && counts['|'] >= counts[','] && counts['|'] > 0) return '|';
  if (counts['\t'] >= counts[','] && counts['\t'] > 0) return '\t';
  return ',';
}

export function parseDelimitedStrict(text, forcedDelim = null) {
  const src = String(text ?? '').replace(/^\uFEFF/, '');
  if (!src.trim()) return { ok: false, errorCode: 'EMPTY_FILE', message: 'Input file is empty.' };
  const delim = forcedDelim || detectDelimiter(src);
  // CMS official pipe-delimited (|) format is strictly unquoted: literal double-quotes (") are legal payload characters.
  if (delim === '|') {
    const rawLines = src.split(/\r\n|\n|\r/);
    const pipeRows = [];
    for (const ln of rawLines) {
      if (ln.trim() === '' && !ln.includes('|')) continue;
      pipeRows.push(ln.split('|'));
    }
    return { ok: true, delimiter: '|', rows: pipeRows };
  }
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let atFieldStart = true;
  let line = 1;

  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i += 1; continue; }
        inQuotes = false;
        const next = src[i + 1];
        if (next !== undefined && next !== delim && next !== '\r' && next !== '\n') {
          return {
            ok: false, errorCode: 'RFC4180_TRAILING_AFTER_QUOTE', line,
            message: `RFC-4180 error at line ${line}: unexpected character "${next}" immediately after closing quote.`
          };
        }
      } else {
        if (ch === '\n') line += 1;
        field += ch;
      }
      continue;
    }

    if (atFieldStart && ch === '"') { inQuotes = true; atFieldStart = false; continue; }
    if (!atFieldStart && ch === '"') {
      return {
        ok: false, errorCode: 'RFC4180_BARE_QUOTE_UNQUOTED', line,
        message: `RFC-4180 error at line ${line}: bare quote character inside an unquoted field.`
      };
    }
    if (ch === delim) { row.push(field); field = ''; atFieldStart = true; continue; }
    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && src[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      atFieldStart = true;
      line += 1;
      continue;
    }
    field += ch;
    atFieldStart = false;
  }

  if (inQuotes) {
    return {
      ok: false, errorCode: 'RFC4180_UNCLOSED_QUOTE', line,
      message: `RFC-4180 error: unclosed double-quote reaching EOF (last line ${line}).`
    };
  }
  if (!atFieldStart || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  const nonEmpty = rows.filter((r) => !(r.length === 1 && r[0].trim() === ''));
  return { ok: true, delimiter: delim, rows: nonEmpty };
}

export function importRecordsFromText(text, templateId, forcedDelim = null) {
  const tpl = TEMPLATES[templateId];
  if (!tpl) return { ok: false, errorCode: 'INVALID_TEMPLATE', message: `Unsupported template: ${templateId}` };
  const parsed = parseDelimitedStrict(text, forcedDelim);
  if (!parsed.ok) return parsed;
  if (parsed.rows.length < 2) {
    return { ok: false, errorCode: 'NO_DATA_ROWS', message: 'File must contain a header row and at least 1 data record.' };
  }

  const officialSet = new Set(tpl.headers);
  const rawHeaders = parsed.rows[0].map((h) => String(h ?? '').trim());
  const unknownHeaders = [];
  const duplicates = [];
  const seen = new Set();

  for (const h of rawHeaders) {
    if (!officialSet.has(h)) unknownHeaders.push(h || '(blank)');
    else if (seen.has(h)) duplicates.push(h);
    seen.add(h);
  }
  if (unknownHeaders.length > 0) {
    return {
      ok: false, errorCode: 'UNKNOWN_HEADER', unknownHeaders,
      message: `Strict CMS header whitelist rejected ${unknownHeaders.length} unknown/misspelled column(s) for ${tpl.id}: ${unknownHeaders.slice(0, 5).join(', ')}`
    };
  }
  if (duplicates.length > 0) {
    return {
      ok: false, errorCode: 'DUPLICATE_HEADER', duplicates,
      message: `Duplicate official CMS column header(s) detected: ${duplicates.slice(0, 5).join(', ')}`
    };
  }

  const records = [];
  const badRows = [];
  for (let i = 1; i < parsed.rows.length; i += 1) {
    const cells = parsed.rows[i];
    if (cells.length !== rawHeaders.length) {
      badRows.push({ rowNumber: i + 1, expected: rawHeaders.length, actual: cells.length });
      continue;
    }
    const rec = {};
    for (const h of tpl.headers) rec[h] = '';
    for (let c = 0; c < rawHeaders.length; c += 1) rec[rawHeaders[c]] = cells[c];
    records.push(rec);
  }
  if (badRows.length > 0) {
    const first = badRows[0];
    return {
      ok: false, errorCode: 'COLUMN_COUNT_MISMATCH', badRows,
      message: `Row ${first.rowNumber} has ${first.actual} column(s) but header defines ${first.expected}.`
    };
  }
  return { ok: true, delimiter: parsed.delimiter, headerCount: rawHeaders.length, records };
}

export function serializePipeRecords(records, templateId) {
  const tpl = TEMPLATES[templateId];
  if (!tpl) throw new Error(`Invalid template: ${templateId}`);
  const headerLine = tpl.headers.join('|');
  const rowLines = records.map((rec) => tpl.headers.map((h) => String(rec?.[h] ?? '')).join('|'));
  const fullText = `${headerLine}\r\n${rowLines.join('\r\n')}\r\n`;
  const enc = new TextEncoder();
  const bytes = enc.encode(fullText);
  const lower = fullText.toLowerCase();
  const pollutionHits = CMS_COPYRIGHT_GUARD_TOKENS.filter((tok) => lower.includes(tok.toLowerCase()));
  return { headerLine, rowLines, fullText, bytes, byteLength: bytes.length, pollutionHits };
}

export function splitPipeIntoChunks(records, templateId, maxBytes = CMS_MAX_FILE_BYTES, baseName = 'openpay') {
  const tpl = TEMPLATES[templateId];
  if (!tpl) throw new Error(`Invalid template: ${templateId}`);
  const limit = Math.max(512, Number(maxBytes) || CMS_MAX_FILE_BYTES);
  const enc = new TextEncoder();
  const headerWithCrLf = `${tpl.headers.join('|')}\r\n`;
  const headerBytes = enc.encode(headerWithCrLf).length;
  const tag = safeFilenameTag(baseName, `cms_${tpl.id}`);
  const chunks = [];
  let curRows = [];
  let curBytes = headerBytes;
  let singleRowExceededLimit = false;

  const flush = () => {
    if (curRows.length === 0) return;
    const text = headerWithCrLf + curRows.join('');
    const data = enc.encode(text);
    chunks.push({
      part: chunks.length + 1,
      name: '',
      rowCount: curRows.length,
      bytes: data.length,
      text,
      data
    });
    curRows = [];
    curBytes = headerBytes;
  };

  for (const rec of records) {
    const line = `${tpl.headers.map((h) => String(rec?.[h] ?? '')).join('|')}\r\n`;
    const lineBytes = enc.encode(line).length;
    if (headerBytes + lineBytes > limit) singleRowExceededLimit = true;
    if (curRows.length > 0 && curBytes + lineBytes > limit) flush();
    curRows.push(line);
    curBytes += lineBytes;
  }
  flush();

  const pad = Math.max(2, String(chunks.length).length);
  for (const ch of chunks) {
    ch.name = chunks.length === 1
      ? `${tag}_${tpl.id}.csv`
      : `${tag}_${tpl.id}_part${String(ch.part).padStart(pad, '0')}_of_${String(chunks.length).padStart(pad, '0')}.csv`;
  }
  const totalBytes = chunks.reduce((s, c) => s + c.bytes, 0);
  const maxChunkBytes = chunks.reduce((m, c) => Math.max(m, c.bytes), 0);
  return { ok: true, templateId: tpl.id, limitBytes: limit, headerBytes, maxChunkBytes, singleRowExceededLimit, totalBytes, chunks };
}
