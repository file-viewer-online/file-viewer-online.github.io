import Papa from 'papaparse';

export interface ParsedCsv {
  headers: string[];
  rows: string[][];
  delimiter: string;
  delimiterLabel: string;
  numericCols: boolean[];
  defaultWidths: number[];
  warnings: string[];
}

function getDelimiterLabel(delimiter: string): string {
  switch (delimiter) {
    case ',':
      return 'Comma (,)';
    case '\t':
      return 'Tab';
    case ';':
      return 'Semicolon (;)';
    case '|':
      return 'Pipe (|)';
    default:
      return `"${delimiter}"`;
  }
}

function visualWidth(str: string): number {
  let w = 0;
  for (let i = 0; i < str.length; i += 1) {
    w += str.charCodeAt(i) > 255 ? 2 : 1;
  }
  return w;
}

export function isNumericValue(raw: string): boolean {
  const s = raw.trim();
  if (!s) return false;
  // Exclude leading-zero IDs like "00123" unless decimal "0.123"
  if (/^0\d+$/.test(s)) return false;
  const cleaned = s.replace(/,/g, '');
  return /^[+-]?(\d+(\.\d+)?|\.\d+)$/.test(cleaned);
}

export function buildTableFromRawRows(
  rawRowsInput: string[][],
  hasHeaderRow: boolean,
  delimiter = ',',
  delimiterLabel = getDelimiterLabel(delimiter),
  warnings: string[] = []
): ParsedCsv {
  // Strip leading empty rows if any while keeping structure clean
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

  let maxCols = 0;
  for (const r of rawRows) {
    if (r.length > maxCols) maxCols = r.length;
  }
  if (maxCols === 0) maxCols = 1;

  const headers = hasHeaderRow
    ? Array.from({ length: maxCols }, (_, i) => rawRows[0]?.[i]?.trim() || `Col ${i + 1}`)
    : Array.from({ length: maxCols }, (_, i) => `Col ${i + 1}`);

  const dataRows = (hasHeaderRow ? rawRows.slice(1) : rawRows).map((r) => {
    if (r.length === maxCols) return r;
    const padded = r.slice();
    while (padded.length < maxCols) padded.push('');
    return padded;
  });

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
    let maxVisual = visualWidth(headers[colIdx]);
    const checkRows = Math.min(dataRows.length, 40);
    for (let r = 0; r < checkRows; r += 1) {
      const val = dataRows[r][colIdx] ?? '';
      const firstLine = val.split(/\r?\n/, 1)[0] ?? '';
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
  const result = Papa.parse<string[]>(text, {
    skipEmptyLines: 'greedy',
    delimitersToGuess: [',', '\t', ';', '|'],
  });

  const rawRows = (result.data ?? []).map((row) =>
    Array.isArray(row) ? row.map((cell) => (cell == null ? '' : String(cell))) : []
  );

  const delimiter = result.meta?.delimiter || ',';
  const delimiterLabel = getDelimiterLabel(delimiter);
  const warnings = (result.errors ?? []).slice(0, 3).map((e) => e.message);

  return buildTableFromRawRows(rawRows, hasHeaderRow, delimiter, delimiterLabel, warnings);
}

export function serializeDelimited(rows: string[][], delimiter: string): string {
  return Papa.unparse(rows, { delimiter });
}
