export interface XlsxSheetRaw {
  name: string;
  rawRows: string[][];
}

function colRefToIndex(ref: string): number {
  const letters = ref.match(/^[A-Za-z]+/)?.[0].toUpperCase() ?? '';
  let idx = 0;
  for (let i = 0; i < letters.length; i += 1) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, idx - 1);
}

function isDateFormatCode(code: string): boolean {
  // Strip quoted literals, escaped chars, colors/locales like [Red] or [$-409]
  const stripped = code
    .replace(/"[^"]*"/g, '')
    .replace(/\\./g, '')
    .replace(/\[[^\]]*\]/g, '');
  return /[ymdhis]/i.test(stripped) && !/[#0]/.test(stripped);
}

function formatExcelDate(serial: number): string {
  if (!Number.isFinite(serial) || serial < 1) return String(serial);
  // Excel epoch: 1899-12-30 (accounts for 1900 leap-year bug)
  const utcMs = Math.round((serial - 25569) * 86400 * 1000);
  const d = new Date(utcMs);
  if (Number.isNaN(d.getTime())) return String(serial);
  const frac = serial - Math.floor(serial);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  if (frac > 0.0001) {
    const hh = String(d.getUTCHours()).padStart(2, '0');
    const min = String(d.getUTCMinutes()).padStart(2, '0');
    const ss = String(d.getUTCSeconds()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd} ${hh}:${min}:${ss}`;
  }
  return `${yyyy}-${mm}-${dd}`;
}

function parseSharedStrings(xmlText: string): string[] {
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  const items = Array.from(doc.getElementsByTagName('si'));
  return items.map((si) => {
    const tNodes = Array.from(si.getElementsByTagName('t'));
    let out = '';
    for (const t of tNodes) {
      if (t.parentElement?.tagName === 'rPh') continue;
      out += t.textContent ?? '';
    }
    return out;
  });
}

function parseDateStyleIndices(xmlText: string): Set<number> {
  const dateFmtIds = new Set<number>([
    14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47,
  ]);
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');

  Array.from(doc.getElementsByTagName('numFmt')).forEach((el) => {
    const idAttr = el.getAttribute('numFmtId');
    const code = el.getAttribute('formatCode') ?? '';
    if (idAttr && isDateFormatCode(code)) {
      dateFmtIds.add(Number(idAttr));
    }
  });

  const dateStyles = new Set<number>();
  const cellXfs = doc.getElementsByTagName('cellXfs')[0];
  if (!cellXfs) return dateStyles;

  const xfs = Array.from(cellXfs.getElementsByTagName('xf'));
  xfs.forEach((xf, idx) => {
    const numFmtId = Number(xf.getAttribute('numFmtId') ?? '-1');
    if (dateFmtIds.has(numFmtId)) {
      dateStyles.add(idx);
    }
  });
  return dateStyles;
}

function normalizeZipPath(baseDir: string, target: string): string {
  const clean = target.replace(/^\/+/, '');
  if (clean.startsWith('xl/')) return clean;
  if (clean.startsWith('../')) {
    return clean.replace(/^(\.\.\/)+/, '');
  }
  return baseDir ? `${baseDir}/${clean}` : clean;
}

function parseWorksheetRows(
  xmlText: string,
  sharedStrings: string[],
  dateStyles: Set<number>
): string[][] {
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  const rowEls = Array.from(doc.getElementsByTagName('row'));
  const rawRows: string[][] = [];

  for (const rowEl of rowEls) {
    const cells = Array.from(rowEl.getElementsByTagName('c'));
    if (cells.length === 0) {
      rawRows.push([]);
      continue;
    }

    const row: string[] = [];
    let fallbackCol = 0;

    for (const c of cells) {
      const ref = c.getAttribute('r');
      const colIdx = ref ? colRefToIndex(ref) : fallbackCol;
      fallbackCol = colIdx + 1;

      while (row.length < colIdx) row.push('');

      const t = c.getAttribute('t') ?? '';
      const sAttr = c.getAttribute('s');
      const styleIdx = sAttr ? Number(sAttr) : -1;

      let value = '';
      if (t === 'inlineStr') {
        const isEl = c.getElementsByTagName('is')[0];
        if (isEl) {
          const tNodes = Array.from(isEl.getElementsByTagName('t'));
          value = tNodes.map((n) => n.textContent ?? '').join('');
        }
      } else {
        const vEl = c.getElementsByTagName('v')[0];
        const rawVal = vEl?.textContent ?? '';
        if (t === 's') {
          const sIdx = Number(rawVal);
          value = Number.isInteger(sIdx) ? (sharedStrings[sIdx] ?? '') : rawVal;
        } else if (t === 'b') {
          value = rawVal === '1' ? 'TRUE' : 'FALSE';
        } else if (t === 'str' || t === 'e') {
          value = rawVal;
        } else if (rawVal) {
          const num = Number(rawVal);
          if (!Number.isNaN(num) && dateStyles.has(styleIdx)) {
            value = formatExcelDate(num);
          } else {
            value = rawVal;
          }
        }
      }

      row[colIdx] = value;
    }

    rawRows.push(row);
  }

  // Trim trailing empty rows
  while (
    rawRows.length > 0 &&
    rawRows[rawRows.length - 1].every((cell) => cell === '')
  ) {
    rawRows.pop();
  }

  return rawRows;
}

export async function parseXlsxWorkbook(buffer: ArrayBuffer): Promise<XlsxSheetRaw[]> {
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(buffer);

  let sharedStrings: string[] = [];
  const ssFile = zip.file('xl/sharedStrings.xml');
  if (ssFile) {
    sharedStrings = parseSharedStrings(await ssFile.async('string'));
  }

  let dateStyles = new Set<number>();
  const stylesFile = zip.file('xl/styles.xml');
  if (stylesFile) {
    dateStyles = parseDateStyleIndices(await stylesFile.async('string'));
  }

  const relMap = new Map<string, string>();
  const relsFile = zip.file('xl/_rels/workbook.xml.rels');
  if (relsFile) {
    const relsDoc = new DOMParser().parseFromString(await relsFile.async('string'), 'application/xml');
    Array.from(relsDoc.getElementsByTagName('Relationship')).forEach((rel) => {
      const id = rel.getAttribute('Id');
      const target = rel.getAttribute('Target');
      if (id && target) {
        relMap.set(id, normalizeZipPath('xl', target));
      }
    });
  }

  const sheetSpecs: Array<{ name: string; path: string }> = [];
  const wbFile = zip.file('xl/workbook.xml');
  if (wbFile) {
    const wbDoc = new DOMParser().parseFromString(await wbFile.async('string'), 'application/xml');
    const sheets = Array.from(wbDoc.getElementsByTagName('sheet'));
    sheets.forEach((s, idx) => {
      const name = s.getAttribute('name') || `Sheet ${idx + 1}`;
      const rId =
        s.getAttribute('r:id') ??
        s.getAttributeNS(
          'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
          'id'
        ) ??
        '';
      const resolved = relMap.get(rId) ?? `xl/worksheets/sheet${idx + 1}.xml`;
      sheetSpecs.push({ name, path: resolved });
    });
  }

  if (sheetSpecs.length === 0) {
    const fallbackPaths = Object.keys(zip.files)
      .filter((p) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(p))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    fallbackPaths.forEach((path, idx) => {
      sheetSpecs.push({ name: `Sheet ${idx + 1}`, path });
    });
  }

  const results: XlsxSheetRaw[] = [];
  for (const spec of sheetSpecs) {
    const file = zip.file(spec.path);
    if (!file) continue;
    const xml = await file.async('string');
    results.push({
      name: spec.name,
      rawRows: parseWorksheetRows(xml, sharedStrings, dateStyles),
    });
  }

  if (results.length === 0) {
    throw new Error('No worksheets found in this .xlsx workbook');
  }

  return results;
}
