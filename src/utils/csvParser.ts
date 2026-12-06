import { fastParseCsvRows, getDelimiterLabel } from './fastCsvScanner';

export interface ParsedCsv {
  headers: string[];
  rows: string[][];
  delimiter: string;
  delimiterLabel: string;
  numericCols: boolean[];
  defaultWidths: number[];
  warnings: string[];
}

function visualWidth(str: string): number {
  let w = 0;
  const limit = Math.min(str.length, 80);
  for (let i = 0; i < limit; i += 1) {
    w += str.charCodeAt(i) > 255 ? 2 : 1;
  }
  return w;
}

export function parseNumericValue(raw: string): number | null {
  let s = raw.trim();
  if (!s) return null;

  // Exclude leading-zero IDs like "00123" unless decimal "0.123"
  if (s.charCodeAt(0) === 48 && s.length > 1 && s.charCodeAt(1) >= 48 && s.charCodeAt(1) <= 57) {
    return null;
  }

  let isNegative = false;
  const first = s.charCodeAt(0);
  if (first === 45 /* - */) {
    isNegative = true;
    s = s.slice(1).trim();
  } else if (first === 43 /* + */) {
    s = s.slice(1).trim();
  }

  // Strip optional leading currency symbol ($, €, £, ¥)
  if (s.length > 0) {
    const c0 = s.charCodeAt(0);
    if (c0 === 36 || c0 === 8364 || c0 === 163 || c0 === 165) {
      s = s.slice(1).trim();
    }
  }
  if (s.startsWith('-')) {
    isNegative = !isNegative;
    s = s.slice(1).trim();
  }

  if (s.endsWith('%')) {
    s = s.slice(0, -1).trim();
  }

  if (!s) return null;
  const cleaned = s.includes(',') ? s.replace(/,/g, '') : s;
  // Fast digit check without allocating regex state on every cell
  let seenDot = false;
  let seenDigit = false;
  for (let i = 0; i < cleaned.length; i += 1) {
    const code = cleaned.charCodeAt(i);
    if (code >= 48 && code <= 57) {
      seenDigit = true;
    } else if (code === 46 && !seenDot) {
      seenDot = true;
    } else {
      return null;
    }
  }
  if (!seenDigit) return null;

  const num = Number(cleaned);
  if (!Number.isFinite(num)) return null;
  return isNegative ? -num : num;
}

export function isNumericValue(raw: string): boolean {
  return parseNumericValue(raw) !== null;
}

export function buildTableFromRawRows(
  rawRowsInput: string[][],
  hasHeaderRow: boolean,
  delimiter = ',',
  delimiterLabel = getDelimiterLabel(delimiter),
  warnings: string[] = [],
  colWidthHints?: number[]
): ParsedCsv {
  const rawRows = rawRowsInput;

  if (rawRows.length === 0) {
    return {
      headers: [],
      rows: [],
      delimiter,
      delimiterLabel,
      numericCols: [],
      defaultWidths: [],
      warnings,
    };
  }

  // Scan row lengths without cloning/padding every row (getCellValue handles short rows safely)
  let maxCols = 0;
  const lenScanLimit = rawRows.length;
  for (let i = 0; i < lenScanLimit; i += 1) {
    const rLen = rawRows[i].length;
    if (rLen > maxCols) maxCols = rLen;
  }
  if (maxCols === 0) maxCols = 1;

  const headers = hasHeaderRow
    ? Array.from({ length: maxCols }, (_, i) => rawRows[0]?.[i]?.trim() || `Col ${i + 1}`)
    : Array.from({ length: maxCols }, (_, i) => `Col ${i + 1}`);

  const dataRows = hasHeaderRow ? rawRows.slice(1) : rawRows;

  const sampleLimit = Math.min(dataRows.length, 60);
  const numericCols = Array.from({ length: maxCols }, (_, colIdx) => {
    let nonEmpty = 0;
    let numeric = 0;
    for (let r = 0; r < sampleLimit; r += 1) {
      const val = dataRows[r][colIdx]?.trim() ?? '';
      if (!val) continue;
      nonEmpty += 1;
      if (isNumericValue(val)) numeric += 1;
    }
    return nonEmpty > 0 && numeric / nonEmpty >= 0.8;
  });

  const defaultWidths = Array.from({ length: maxCols }, (_, colIdx) => {
    const hint = colWidthHints?.[colIdx];
    if (hint && Number.isFinite(hint) && hint > 0) {
      return Math.min(420, Math.max(72, hint));
    }
    let maxVisual = visualWidth(headers[colIdx]);
    const checkRows = Math.min(dataRows.length, 40);
    for (let r = 0; r < checkRows; r += 1) {
      const val = dataRows[r][colIdx] ?? '';
      const nlIdx = val.indexOf('\n');
      const firstLine = nlIdx >= 0 ? val.slice(0, nlIdx) : val;
      const vw = visualWidth(firstLine);
      if (vw > maxVisual) maxVisual = vw;
    }
    return Math.min(340, Math.max(96, maxVisual * 8 + 34));
  });

  return {
    headers,
    rows: dataRows,
    delimiter,
    delimiterLabel,
    numericCols,
    defaultWidths,
    warnings,
  };
}

export function parseCsvText(text: string, hasHeaderRow: boolean): ParsedCsv {
  const { rows, delimiter, delimiterLabel } = fastParseCsvRows(text);
  return buildTableFromRawRows(rows, hasHeaderRow, delimiter, delimiterLabel, []);
}

export function serializeDelimited(rows: string[][], delimiter: string): string {
  const out = new Array<string>(rows.length);
  for (let r = 0; r < rows.length; r += 1) {
    const row = rows[r];
    const cells = new Array<string>(row.length);
    for (let c = 0; c < row.length; c += 1) {
      const cell = row[c] ?? '';
      if (
        cell.includes(delimiter) ||
        cell.includes('"') ||
        cell.includes('\n') ||
        cell.includes('\r')
      ) {
        cells[c] = `"${cell.replace(/"/g, '""')}"`;
      } else {
        cells[c] = cell;
      }
    }
    out[r] = cells.join(delimiter);
  }
  return out.join('\r\n');
}
