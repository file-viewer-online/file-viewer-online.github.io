export interface SheetCellImage {
  bytes: Uint8Array;
  mime: string;
  label?: string;
}

export interface XlsxSheetRaw {
  name: string;
  rawRows: string[][];
  banners?: string[];
  colWidths?: number[];
  hyperlinks?: Record<string, string>; // key: `${rawRowIdx}:${colIdx}`
  images?: Record<string, SheetCellImage>; // key: `${rawRowIdx}:${colIdx}`
}

interface NumberStyleDescriptor {
  kind: 'general' | 'date' | 'percent' | 'number';
  decimals: number;
  useGrouping: boolean;
  prefix: string;
}

interface MergeRange {
  r1: number;
  c1: number;
  r2: number;
  c2: number;
}

interface ParsedCellRecord {
  rowNum: number; // 1-based Excel row
  colIdx: number; // 0-based col
  cellType: string;
  styleIdx: number;
  rawText: string;
  formula?: string;
  hasCachedValue: boolean;
}

interface ParsedSheetGrid {
  name: string;
  path: string;
  cells: Map<string, ParsedCellRecord>;
  maxRow: number;
  maxCol: number;
  merges: MergeRange[];
  colWidths: number[];
  hyperlinks: Map<string, string>;
}

type EvalVal = number | string | boolean;

const BUILTIN_FORMAT_CODES: Record<number, string> = {
  0: 'General',
  1: '0',
  2: '0.00',
  3: '#,##0',
  4: '#,##0.00',
  9: '0%',
  10: '0.00%',
  11: '0.00E+00',
  14: 'yyyy-mm-dd',
  15: 'd-mmm-yy',
  16: 'd-mmm',
  17: 'mmm-yy',
  18: 'h:mm AM/PM',
  19: 'h:mm:ss AM/PM',
  20: 'h:mm',
  21: 'h:mm:ss',
  22: 'm/d/yy h:mm',
  27: 'yyyy-mm-dd',
  28: 'yyyy-mm-dd',
  29: 'yyyy-mm-dd',
  30: 'yyyy-mm-dd',
  31: 'yyyy-mm-dd',
  32: 'h:mm',
  33: 'h:mm:ss',
  34: 'h:mm',
  35: 'h:mm',
  36: 'yyyy-mm-dd',
  37: '#,##0',
  38: '#,##0',
  39: '#,##0.00',
  40: '#,##0.00',
  45: 'mm:ss',
  46: '[h]:mm:ss',
  47: 'mmss.0',
  48: '##0.0E+0',
  49: '@',
};

function colRefToIndex(ref: string): number {
  const letters = ref.match(/^\$?([A-Za-z]+)/)?.[1]?.toUpperCase() ?? '';
  let idx = 0;
  for (let i = 0; i < letters.length; i += 1) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, idx - 1);
}

function parseCellCoords(ref: string): { rowNum: number; colIdx: number } | null {
  const m = ref.trim().match(/^\$?([A-Za-z]{1,3})\$?(\d+)$/);
  if (!m) return null;
  return {
    colIdx: colRefToIndex(m[1]),
    rowNum: Number(m[2]),
  };
}

function parseRangeRef(ref: string): MergeRange | null {
  const parts = ref.split(':');
  const start = parseCellCoords(parts[0] ?? '');
  if (!start) return null;
  const end = parts[1] ? parseCellCoords(parts[1]) : start;
  if (!end) return null;
  return {
    r1: Math.min(start.rowNum, end.rowNum),
    c1: Math.min(start.colIdx, end.colIdx),
    r2: Math.max(start.rowNum, end.rowNum),
    c2: Math.max(start.colIdx, end.colIdx),
  };
}

function isDateFormatCode(code: string): boolean {
  const stripped = code
    .replace(/"[^"]*"/g, '')
    .replace(/\\./g, '')
    .replace(/\[[^\]]*\]/g, '');
  return /[ymdhis]/i.test(stripped) && !/[#0]/.test(stripped);
}

function parseFormatCodeDescriptor(code: string): NumberStyleDescriptor {
  const primary = code.split(';')[0] ?? 'General';
  if (!primary || primary === 'General' || primary === '@') {
    return { kind: 'general', decimals: 0, useGrouping: false, prefix: '' };
  }

  if (isDateFormatCode(primary)) {
    return { kind: 'date', decimals: 0, useGrouping: false, prefix: '' };
  }

  const clean = primary
    .replace(/"[^"]*"/g, (m) => m.slice(1, -1))
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\\(.)/g, '$1');

  const dotIdx = clean.indexOf('.');
  let decimals = 0;
  if (dotIdx >= 0) {
    const afterDot = clean.slice(dotIdx + 1);
    const m = afterDot.match(/^[0#?]+/);
    decimals = m ? m[0].length : 0;
  }

  if (clean.includes('%')) {
    return { kind: 'percent', decimals, useGrouping: false, prefix: '' };
  }

  const prefixMatch = clean.match(/^([$€£¥])/);
  const prefix = prefixMatch ? prefixMatch[1] : '';
  const useGrouping = clean.includes(',');

  if (/[#0]/.test(clean)) {
    return { kind: 'number', decimals, useGrouping, prefix };
  }

  return { kind: 'general', decimals: 0, useGrouping: false, prefix: '' };
}

function formatExcelDate(serial: number): string {
  if (!Number.isFinite(serial) || serial < 1) return String(serial);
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

function formatNumericByStyle(num: number, style: NumberStyleDescriptor | undefined): string {
  if (!Number.isFinite(num)) return String(num);
  if (!style || style.kind === 'general') {
    return Object.is(num, -0) ? '0' : String(Number(num.toPrecision(15)));
  }
  if (style.kind === 'date') {
    return formatExcelDate(num);
  }
  if (style.kind === 'percent') {
    const pct = num * 100;
    return `${pct.toFixed(style.decimals)}%`;
  }
  const formatted = num.toLocaleString('en-US', {
    useGrouping: style.useGrouping,
    minimumFractionDigits: style.decimals,
    maximumFractionDigits: style.decimals,
  });
  return style.prefix ? `${style.prefix}${formatted}` : formatted;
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

function parseCellStyleMap(xmlText: string): NumberStyleDescriptor[] {
  const formatCodes = new Map<number, string>();
  for (const [idStr, code] of Object.entries(BUILTIN_FORMAT_CODES)) {
    formatCodes.set(Number(idStr), code);
  }

  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  Array.from(doc.getElementsByTagName('numFmt')).forEach((el) => {
    const idAttr = el.getAttribute('numFmtId');
    const code = el.getAttribute('formatCode') ?? '';
    if (idAttr && code) {
      formatCodes.set(Number(idAttr), code);
    }
  });

  const cellXfs = doc.getElementsByTagName('cellXfs')[0];
  if (!cellXfs) return [];

  return Array.from(cellXfs.getElementsByTagName('xf')).map((xf) => {
    const numFmtId = Number(xf.getAttribute('numFmtId') ?? '0');
    const code = formatCodes.get(numFmtId) ?? 'General';
    return parseFormatCodeDescriptor(code);
  });
}

function normalizeZipPath(baseDir: string, target: string): string {
  const clean = target.replace(/^\/+/, '');
  if (clean.startsWith('xl/')) return clean;
  if (clean.startsWith('../')) {
    return clean.replace(/^(\.\.\/)+/, '');
  }
  return baseDir ? `${baseDir}/${clean}` : clean;
}

function getWorksheetRelsPath(sheetPath: string): string {
  const idx = sheetPath.lastIndexOf('/');
  if (idx === -1) return `_rels/${sheetPath}.rels`;
  const dir = sheetPath.slice(0, idx);
  const file = sheetPath.slice(idx + 1);
  return `${dir}/_rels/${file}.rels`;
}

function isSafeExternalUrl(raw: string): boolean {
  const trimmed = raw.trim().toLowerCase();
  return trimmed.startsWith('https://') || trimmed.startsWith('http://') || trimmed.startsWith('mailto:');
}

function parseWorksheetGrid(
  name: string,
  path: string,
  xmlText: string,
  relsXmlText: string | null,
  sharedStrings: string[]
): ParsedSheetGrid {
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  const cells = new Map<string, ParsedCellRecord>();
  let maxRow = 0;
  let maxCol = 0;

  let prevRowNum = 0;
  for (const rowEl of Array.from(doc.getElementsByTagName('row'))) {
    const rAttr = rowEl.getAttribute('r');
    const rowNum = rAttr ? Number(rAttr) : prevRowNum + 1;
    prevRowNum = rowNum;
    if (rowNum > maxRow) maxRow = rowNum;

    let fallbackCol = 0;
    for (const c of Array.from(rowEl.getElementsByTagName('c'))) {
      const ref = c.getAttribute('r');
      const colIdx = ref ? colRefToIndex(ref) : fallbackCol;
      fallbackCol = colIdx + 1;
      if (colIdx > maxCol) maxCol = colIdx;

      const t = c.getAttribute('t') ?? '';
      const sAttr = c.getAttribute('s');
      const styleIdx = sAttr ? Number(sAttr) : 0;

      const fEl = c.getElementsByTagName('f')[0];
      const vEl = c.getElementsByTagName('v')[0];
      const formula = fEl?.textContent?.trim() || undefined;

      let rawText = '';
      let hasCachedValue = false;

      if (t === 'inlineStr') {
        const isEl = c.getElementsByTagName('is')[0];
        if (isEl) {
          rawText = Array.from(isEl.getElementsByTagName('t'))
            .map((n) => n.textContent ?? '')
            .join('');
          hasCachedValue = true;
        }
      } else if (vEl && vEl.textContent !== null && vEl.textContent !== '') {
        const rawVal = vEl.textContent;
        hasCachedValue = true;
        if (t === 's') {
          const sIdx = Number(rawVal);
          rawText = Number.isInteger(sIdx) ? (sharedStrings[sIdx] ?? '') : rawVal;
        } else if (t === 'b') {
          rawText = rawVal === '1' ? 'TRUE' : 'FALSE';
        } else {
          rawText = rawVal;
        }
      }

      if (hasCachedValue || formula) {
        cells.set(`${rowNum}:${colIdx}`, {
          rowNum,
          colIdx,
          cellType: t,
          styleIdx,
          rawText,
          formula,
          hasCachedValue,
        });
      }
    }
  }

  const merges: MergeRange[] = [];
  for (const mc of Array.from(doc.getElementsByTagName('mergeCell'))) {
    const ref = mc.getAttribute('ref');
    if (!ref) continue;
    const range = parseRangeRef(ref);
    if (range) merges.push(range);
  }

  const colWidths: number[] = [];
  for (const colEl of Array.from(doc.getElementsByTagName('col'))) {
    const min = Number(colEl.getAttribute('min') ?? '0');
    const max = Number(colEl.getAttribute('max') ?? String(min));
    const width = Number(colEl.getAttribute('width') ?? '0');
    if (min >= 1 && max >= min && Number.isFinite(width) && width > 0) {
      const px = Math.min(420, Math.max(72, Math.round(width * 7.8 + 18)));
      for (let i = min - 1; i <= Math.min(max - 1, 200); i += 1) {
        colWidths[i] = px;
      }
    }
  }

  const hyperlinks = new Map<string, string>();
  if (relsXmlText) {
    const relsDoc = new DOMParser().parseFromString(relsXmlText, 'application/xml');
    const hrefByRid = new Map<string, string>();
    for (const rel of Array.from(relsDoc.getElementsByTagName('Relationship'))) {
      const id = rel.getAttribute('Id');
      const target = rel.getAttribute('Target') ?? '';
      if (id && isSafeExternalUrl(target)) {
        hrefByRid.set(id, target);
      }
    }

    for (const h of Array.from(doc.getElementsByTagName('hyperlink'))) {
      const ref = h.getAttribute('ref');
      const rId =
        h.getAttribute('r:id') ??
        h.getAttributeNS(
          'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
          'id'
        ) ??
        '';
      const target = hrefByRid.get(rId);
      if (!ref || !target) continue;
      const startRef = ref.split(':')[0] ?? ref;
      const coords = parseCellCoords(startRef);
      if (coords) {
        hyperlinks.set(`${coords.rowNum}:${coords.colIdx}`, target);
      }
    }
  }

  return {
    name,
    path,
    cells,
    maxRow,
    maxCol,
    merges,
    colWidths,
    hyperlinks,
  };
}

// =====================================================================
// Safe Spreadsheet Formula Evaluator (no eval / new Function)
// =====================================================================

type Token =
  | { type: 'num'; value: number }
  | { type: 'str'; value: string }
  | { type: 'ident'; value: string }
  | { type: 'sheetRef'; value: string }
  | { type: 'op'; value: string }
  | { type: 'lparen' }
  | { type: 'rparen' }
  | { type: 'comma' }
  | { type: 'colon' }
  | { type: 'bang' };

function tokenizeFormula(expr: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const len = expr.length;

  while (i < len) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }

    if (ch === '"') {
      let str = '';
      i += 1;
      while (i < len) {
        if (expr[i] === '"') {
          if (expr[i + 1] === '"') {
            str += '"';
            i += 2;
          } else {
            i += 1;
            break;
          }
        } else {
          str += expr[i];
          i += 1;
        }
      }
      tokens.push({ type: 'str', value: str });
      continue;
    }

    if (ch === "'") {
      let sheetName = '';
      i += 1;
      while (i < len) {
        if (expr[i] === "'") {
          if (expr[i + 1] === "'") {
            sheetName += "'";
            i += 2;
          } else {
            i += 1;
            break;
          }
        } else {
          sheetName += expr[i];
          i += 1;
        }
      }
      tokens.push({ type: 'sheetRef', value: sheetName });
      continue;
    }

    if (/\d/.test(ch) || (ch === '.' && /\d/.test(expr[i + 1] ?? ''))) {
      let end = i;
      while (end < len && /[\d.]/.test(expr[end])) end += 1;
      if ((expr[end] === 'e' || expr[end] === 'E') && /[+-]?\d/.test(expr.slice(end + 1))) {
        end += 1;
        if (expr[end] === '+' || expr[end] === '-') end += 1;
        while (end < len && /\d/.test(expr[end])) end += 1;
      }
      tokens.push({ type: 'num', value: Number(expr.slice(i, end)) });
      i = end;
      continue;
    }

    if (ch === '(') {
      tokens.push({ type: 'lparen' });
      i += 1;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen' });
      i += 1;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'comma' });
      i += 1;
      continue;
    }
    if (ch === ':') {
      tokens.push({ type: 'colon' });
      i += 1;
      continue;
    }
    if (ch === '!') {
      tokens.push({ type: 'bang' });
      i += 1;
      continue;
    }

    const two = expr.slice(i, i + 2);
    if (two === '<=' || two === '>=' || two === '<>' || two === '!=') {
      tokens.push({ type: 'op', value: two });
      i += 2;
      continue;
    }

    if ('+-*/=<> &'.includes(ch) && ch !== ' ') {
      tokens.push({ type: 'op', value: ch });
      i += 1;
      continue;
    }

    // Identifiers & cell refs ($A$1, COUNTIF, TRUE)
    if (/[A-Za-z_$]/.test(ch)) {
      let end = i + 1;
      while (end < len && /[A-Za-z0-9_$.]/.test(expr[end])) end += 1;
      tokens.push({ type: 'ident', value: expr.slice(i, end) });
      i = end;
      continue;
    }

    throw new Error(`Unsupported token: ${ch}`);
  }

  return tokens;
}

function toNum(v: EvalVal): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const trimmed = v.trim();
  if (!trimmed) return 0;
  const n = Number(trimmed.replace(/,/g, ''));
  return Number.isFinite(n) ? n : NaN;
}

function matchesCriteria(cellVal: EvalVal, criteria: EvalVal): boolean {
  if (typeof criteria === 'number') {
    const n = typeof cellVal === 'number' ? cellVal : toNum(cellVal);
    return !Number.isNaN(n) && n === criteria;
  }
  if (typeof criteria === 'boolean') {
    return Boolean(cellVal) === criteria;
  }

  const critStr = String(criteria);
  const opMatch = critStr.match(/^(<=|>=|<>|!=|<|>|=)(.*)$/);
  if (opMatch) {
    const op = opMatch[1];
    const rhsRaw = opMatch[2].trim();
    const rhsNum = Number(rhsRaw);
    const lhsNum = typeof cellVal === 'number' ? cellVal : toNum(cellVal);

    if (rhsRaw !== '' && Number.isFinite(rhsNum) && Number.isFinite(lhsNum)) {
      if (op === '>') return lhsNum > rhsNum;
      if (op === '>=') return lhsNum >= rhsNum;
      if (op === '<') return lhsNum < rhsNum;
      if (op === '<=') return lhsNum <= rhsNum;
      if (op === '<>' || op === '!=') return lhsNum !== rhsNum;
      return lhsNum === rhsNum;
    }

    const lhsLower = String(cellVal).toLowerCase();
    const rhsLower = rhsRaw.toLowerCase();
    if (op === '<>' || op === '!=') return lhsLower !== rhsLower;
    if (op === '=') return lhsLower === rhsLower;
    return false;
  }

  if (critStr.includes('*') || critStr.includes('?')) {
    const escaped = critStr
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '.*')
      .replace(/\?/g, '.');
    const re = new RegExp(`^${escaped}$`, 'i');
    return re.test(String(cellVal));
  }

  return String(cellVal).trim().toLowerCase() === critStr.trim().toLowerCase();
}

function createWorkbookEvaluator(sheetsByName: Map<string, ParsedSheetGrid>) {
  const memo = new Map<string, EvalVal>();
  const visiting = new Set<string>();

  function getCellRawEval(sheetName: string, rowNum: number, colIdx: number): EvalVal {
    const cacheKey = `${sheetName}\0${rowNum}:${colIdx}`;
    if (memo.has(cacheKey)) {
      return memo.get(cacheKey)!;
    }

    const sheet = sheetsByName.get(sheetName);
    const cell = sheet?.cells.get(`${rowNum}:${colIdx}`);
    if (!cell) return '';

    if (cell.hasCachedValue) {
      if (cell.cellType === 'b') return cell.rawText === 'TRUE';
      if (
        cell.cellType !== 's' &&
        cell.cellType !== 'inlineStr' &&
        cell.cellType !== 'str' &&
        cell.cellType !== 'e' &&
        cell.rawText !== ''
      ) {
        const n = Number(cell.rawText);
        if (Number.isFinite(n)) return n;
      }
      return cell.rawText;
    }

    if (!cell.formula) return '';

    if (visiting.has(cacheKey)) {
      throw new Error('Circular reference');
    }
    visiting.add(cacheKey);
    try {
      const val = evalFormula(cell.formula, sheetName);
      memo.set(cacheKey, val);
      return val;
    } finally {
      visiting.delete(cacheKey);
    }
  }

  function resolveRangeValues(
    targetSheet: string,
    startRef: string,
    endRef: string
  ): EvalVal[] {
    const start = parseCellCoords(startRef);
    const end = parseCellCoords(endRef);
    if (!start || !end) throw new Error('Invalid range');
    const r1 = Math.min(start.rowNum, end.rowNum);
    const r2 = Math.max(start.rowNum, end.rowNum);
    const c1 = Math.min(start.colIdx, end.colIdx);
    const c2 = Math.max(start.colIdx, end.colIdx);

    const sheet = sheetsByName.get(targetSheet);
    if (!sheet) return [];

    const maxR = Math.min(r2, sheet.maxRow || r2);
    const maxC = Math.min(c2, sheet.maxCol || c2);
    if ((maxR - r1 + 1) * (maxC - c1 + 1) > 50_000) {
      throw new Error('Range too large');
    }

    const vals: EvalVal[] = [];
    for (let r = r1; r <= maxR; r += 1) {
      for (let c = c1; c <= maxC; c += 1) {
        vals.push(getCellRawEval(targetSheet, r, c));
      }
    }
    return vals;
  }

  function evalFormula(expr: string, currentSheet: string): EvalVal {
    const tokens = tokenizeFormula(expr);
    let pos = 0;

    const peek = (offset = 0) => tokens[pos + offset];
    const consume = () => tokens[pos++];

    function parseComparison(): EvalVal {
      let left = parseConcat();
      while (true) {
        const tok = peek();
        if (
          tok &&
          tok.type === 'op' &&
          (tok.value === '=' ||
            tok.value === '<>' ||
            tok.value === '!=' ||
            tok.value === '<' ||
            tok.value === '<=' ||
            tok.value === '>' ||
            tok.value === '>=')
        ) {
          consume();
          const right = parseConcat();
          const ln = typeof left === 'number' ? left : Number(left);
          const rn = typeof right === 'number' ? right : Number(right);
          const cmp =
            typeof left === 'number' && typeof right === 'number'
              ? ln - rn
              : String(left).localeCompare(String(right), undefined, { sensitivity: 'base' });
          if (tok.value === '=') left = cmp === 0;
          else if (tok.value === '<>' || tok.value === '!=') left = cmp !== 0;
          else if (tok.value === '<') left = cmp < 0;
          else if (tok.value === '<=') left = cmp <= 0;
          else if (tok.value === '>') left = cmp > 0;
          else left = cmp >= 0;
        } else {
          break;
        }
      }
      return left;
    }

    function parseConcat(): EvalVal {
      let left = parseAdditive();
      while (true) {
        const tok = peek();
        if (tok && tok.type === 'op' && tok.value === '&') {
          consume();
          const right = parseAdditive();
          left = `${left}${right}`;
        } else {
          break;
        }
      }
      return left;
    }

    function parseAdditive(): EvalVal {
      let left = parseMultiplicative();
      while (true) {
        const tok = peek();
        if (tok && tok.type === 'op' && (tok.value === '+' || tok.value === '-')) {
          consume();
          const right = parseMultiplicative();
          const a = toNum(left);
          const b = toNum(right);
          left = tok.value === '+' ? a + b : a - b;
        } else {
          break;
        }
      }
      return left;
    }

    function parseMultiplicative(): EvalVal {
      let left = parseUnary();
      while (true) {
        const tok = peek();
        if (tok && tok.type === 'op' && (tok.value === '*' || tok.value === '/')) {
          consume();
          const right = parseUnary();
          const a = toNum(left);
          const b = toNum(right);
          left = tok.value === '*' ? a * b : b === 0 ? 0 : a / b;
        } else {
          break;
        }
      }
      return left;
    }

    function parseUnary(): EvalVal {
      const tok = peek();
      if (tok && tok.type === 'op' && (tok.value === '+' || tok.value === '-')) {
        consume();
        const val = parseUnary();
        return tok.value === '-' ? -toNum(val) : toNum(val);
      }
      return parsePrimary();
    }

    function parseArgAsRangeOrScalar(): { isRange: true; values: EvalVal[] } | { isRange: false; value: EvalVal } {
      // Detect `[sheetRef !] cellRef : cellRef` or `ident(sheet) ! cellRef : cellRef`
      const t0 = peek(0);
      const t1 = peek(1);
      const t2 = peek(2);
      const t3 = peek(3);
      const t4 = peek(4);

      if (
        t0 &&
        (t0.type === 'sheetRef' || t0.type === 'ident') &&
        t1?.type === 'bang' &&
        t2?.type === 'ident' &&
        t3?.type === 'colon' &&
        t4?.type === 'ident'
      ) {
        consume();
        consume(); // !
        consume();
        consume(); // :
        consume();
        return { isRange: true, values: resolveRangeValues(t0.value, t2.value, t4.value) };
      }

      if (t0?.type === 'ident' && t1?.type === 'colon' && t2?.type === 'ident') {
        consume();
        consume(); // :
        consume();
        return { isRange: true, values: resolveRangeValues(currentSheet, t0.value, t2.value) };
      }

      return { isRange: false, value: parseComparison() };
    }

    function parsePrimary(): EvalVal {
      const tok = peek();
      if (!tok) throw new Error('Unexpected end of formula');

      if (tok.type === 'num') {
        consume();
        return tok.value;
      }
      if (tok.type === 'str') {
        consume();
        return tok.value;
      }
      if (tok.type === 'lparen') {
        consume();
        const val = parseComparison();
        if (peek()?.type !== 'rparen') throw new Error('Missing )');
        consume();
        return val;
      }

      // Sheet-qualified cell ref: 'Sheet'!A1 or Sheet1!A1
      if ((tok.type === 'sheetRef' || tok.type === 'ident') && peek(1)?.type === 'bang') {
        const sheetName = tok.value;
        consume();
        consume(); // !
        const cellTok = consume();
        if (!cellTok || cellTok.type !== 'ident') throw new Error('Expected cell reference');
        const coords = parseCellCoords(cellTok.value);
        if (!coords) throw new Error(`Bad ref ${cellTok.value}`);
        return getCellRawEval(sheetName, coords.rowNum, coords.colIdx);
      }

      if (tok.type === 'ident') {
        const name = tok.value.toUpperCase();

        // Function call
        if (peek(1)?.type === 'lparen') {
          consume(); // fn name
          consume(); // (
          const args: Array<{ isRange: true; values: EvalVal[] } | { isRange: false; value: EvalVal }> = [];
          if (peek()?.type !== 'rparen') {
            while (true) {
              args.push(parseArgAsRangeOrScalar());
              if (peek()?.type === 'comma') {
                consume();
              } else {
                break;
              }
            }
          }
          if (peek()?.type !== 'rparen') throw new Error('Missing )');
          consume();
          return evalFunction(name, args);
        }

        consume();
        if (name === 'TRUE') return true;
        if (name === 'FALSE') return false;

        const coords = parseCellCoords(tok.value);
        if (coords) {
          return getCellRawEval(currentSheet, coords.rowNum, coords.colIdx);
        }
      }

      throw new Error('Unsupported formula expression');
    }

    function flattenNumbers(
      args: Array<{ isRange: true; values: EvalVal[] } | { isRange: false; value: EvalVal }>
    ): number[] {
      const nums: number[] = [];
      for (const a of args) {
        if (a.isRange) {
          for (const v of a.values) {
            if (typeof v === 'number' && Number.isFinite(v)) nums.push(v);
          }
        } else {
          const n = toNum(a.value);
          if (Number.isFinite(n)) nums.push(n);
        }
      }
      return nums;
    }

    function evalFunction(
      fn: string,
      args: Array<{ isRange: true; values: EvalVal[] } | { isRange: false; value: EvalVal }>
    ): EvalVal {
      switch (fn) {
        case 'SUM':
          return flattenNumbers(args).reduce((s, n) => s + n, 0);
        case 'AVERAGE':
        case 'AVG': {
          const nums = flattenNumbers(args);
          return nums.length ? nums.reduce((s, n) => s + n, 0) / nums.length : 0;
        }
        case 'MIN': {
          const nums = flattenNumbers(args);
          return nums.length ? Math.min(...nums) : 0;
        }
        case 'MAX': {
          const nums = flattenNumbers(args);
          return nums.length ? Math.max(...nums) : 0;
        }
        case 'COUNT': {
          let count = 0;
          for (const a of args) {
            const list = a.isRange ? a.values : [a.value];
            for (const v of list) {
              if (typeof v === 'number' && Number.isFinite(v)) count += 1;
            }
          }
          return count;
        }
        case 'COUNTA': {
          let count = 0;
          for (const a of args) {
            const list = a.isRange ? a.values : [a.value];
            for (const v of list) {
              if (v !== '' && v !== undefined && v !== null) count += 1;
            }
          }
          return count;
        }
        case 'COUNTIF': {
          if (args.length < 2) throw new Error('COUNTIF args');
          const list = args[0].isRange ? args[0].values : [args[0].value];
          const crit = args[1].isRange ? args[1].values[0] ?? '' : args[1].value;
          let count = 0;
          for (const v of list) {
            if (matchesCriteria(v, crit)) count += 1;
          }
          return count;
        }
        case 'SUMIF': {
          if (args.length < 2) throw new Error('SUMIF args');
          const condList = args[0].isRange ? args[0].values : [args[0].value];
          const crit = args[1].isRange ? args[1].values[0] ?? '' : args[1].value;
          const sumList = args[2]
            ? args[2].isRange
              ? args[2].values
              : [args[2].value]
            : condList;
          let sum = 0;
          for (let idx = 0; idx < condList.length; idx += 1) {
            if (matchesCriteria(condList[idx], crit)) {
              const v = sumList[idx] ?? '';
              if (typeof v === 'number' && Number.isFinite(v)) sum += v;
            }
          }
          return sum;
        }
        case 'ABS': {
          const v = args[0]?.isRange ? args[0].values[0] ?? 0 : args[0]?.value ?? 0;
          return Math.abs(toNum(v));
        }
        case 'ROUND': {
          const val = toNum(args[0]?.isRange ? args[0].values[0] ?? 0 : args[0]?.value ?? 0);
          const digits = toNum(args[1]?.isRange ? args[1].values[0] ?? 0 : args[1]?.value ?? 0);
          const factor = 10 ** Math.trunc(digits);
          return Math.round(val * factor) / factor;
        }
        case 'IF': {
          const cond = args[0]?.isRange ? args[0].values[0] : args[0]?.value;
          const truthy = typeof cond === 'number' ? cond !== 0 : Boolean(cond);
          if (truthy) {
            return args[1]?.isRange ? args[1].values[0] ?? '' : args[1]?.value ?? '';
          }
          return args[2]?.isRange ? args[2].values[0] ?? '' : args[2]?.value ?? '';
        }
        case 'LEN': {
          const v = args[0]?.isRange ? args[0].values[0] ?? '' : args[0]?.value ?? '';
          return String(v).length;
        }
        case 'CONCAT':
        case 'CONCATENATE': {
          return args
            .flatMap((a) => (a.isRange ? a.values : [a.value]))
            .map((v) => String(v))
            .join('');
        }
        default:
          throw new Error(`Unsupported function ${fn}`);
      }
    }

    const res = parseComparison();
    if (pos < tokens.length) throw new Error('Trailing tokens');
    return res;
  }

  function formatCellValue(sheetName: string, cell: ParsedCellRecord, styles: NumberStyleDescriptor[]): string {
    const style = styles[cell.styleIdx];

    if (cell.hasCachedValue) {
      if (
        cell.cellType !== 's' &&
        cell.cellType !== 'inlineStr' &&
        cell.cellType !== 'str' &&
        cell.cellType !== 'e' &&
        cell.cellType !== 'b' &&
        cell.rawText !== ''
      ) {
        const num = Number(cell.rawText);
        if (!Number.isNaN(num)) {
          return formatNumericByStyle(num, style);
        }
      }
      return cell.rawText;
    }

    if (cell.formula) {
      try {
        const evaluated = getCellRawEval(sheetName, cell.rowNum, cell.colIdx);
        if (typeof evaluated === 'number') {
          return formatNumericByStyle(evaluated, style);
        }
        if (typeof evaluated === 'boolean') {
          return evaluated ? 'TRUE' : 'FALSE';
        }
        return String(evaluated);
      } catch {
        return `=${cell.formula}`;
      }
    }

    return '';
  }

  return { formatCellValue };
}

function finalizeSheet(
  grid: ParsedSheetGrid,
  styles: NumberStyleDescriptor[],
  formatCellValue: (sheetName: string, cell: ParsedCellRecord, styles: NumberStyleDescriptor[]) => string
): XlsxSheetRaw {
  if (grid.cells.size === 0) {
    return { name: grid.name, rawRows: [] };
  }

  const rowNums = Array.from(grid.cells.values()).map((c) => c.rowNum);
  const firstRow = Math.min(...rowNums);
  const lastRow = Math.max(...rowNums);
  const startR = firstRow <= 3 ? 1 : firstRow;

  const fullRows: string[][] = [];
  const rowIndexToExcelRow: number[] = [];

  for (let r = startR; r <= lastRow; r += 1) {
    const row: string[] = [];
    for (let c = 0; c <= grid.maxCol; c += 1) {
      const cell = grid.cells.get(`${r}:${c}`);
      row.push(cell ? formatCellValue(grid.name, cell, styles) : '');
    }
    fullRows.push(row);
    rowIndexToExcelRow.push(r);
  }

  // Trim trailing empty rows
  while (fullRows.length > 0 && fullRows[fullRows.length - 1].every((v) => v === '')) {
    fullRows.pop();
    rowIndexToExcelRow.pop();
  }

  // Extract leading horizontally-merged title/subtitle banner rows above the table header
  const banners: string[] = [];
  let sliceStart = 0;

  while (sliceStart < fullRows.length - 1) {
    const row = fullRows[sliceStart];
    const excelRow = rowIndexToExcelRow[sliceStart];
    const nonEmptyCols = row
      .map((val, idx) => (val.trim() ? idx : -1))
      .filter((idx) => idx >= 0);

    if (nonEmptyCols.length === 0) {
      sliceStart += 1;
      continue;
    }

    const isWideBanner =
      nonEmptyCols.length === 1 &&
      nonEmptyCols[0] === 0 &&
      (grid.merges.some((m) => m.r1 === excelRow && m.c1 === 0 && m.c2 >= 2) ||
        fullRows.slice(sliceStart + 1, sliceStart + 3).some((nextR) => {
          const nextNonEmpty = nextR.filter((v) => v.trim() !== '').length;
          return nextNonEmpty >= 2;
        }));

    if (isWideBanner && sliceStart < 4) {
      banners.push(row[0].trim());
      sliceStart += 1;
      continue;
    }
    break;
  }

  // Only consume banners cleanly if at least one non-empty table row remains
  const remainingNonEmpty = fullRows.slice(sliceStart).some((r) => r.some((v) => v.trim() !== ''));
  if (!remainingNonEmpty) {
    sliceStart = 0;
    banners.length = 0;
  }

  const rawRows = fullRows.slice(sliceStart);
  const excelRowToRawIdx = new Map<number, number>();
  for (let i = sliceStart; i < rowIndexToExcelRow.length; i += 1) {
    excelRowToRawIdx.set(rowIndexToExcelRow[i], i - sliceStart);
  }

  const remappedLinks: Record<string, string> = {};
  grid.hyperlinks.forEach((url, coordKey) => {
    const [rStr, cStr] = coordKey.split(':');
    const r = Number(rStr);
    const rawIdx = excelRowToRawIdx.get(r);
    if (rawIdx !== undefined) {
      remappedLinks[`${rawIdx}:${cStr}`] = url;
    }
  });

  return {
    name: grid.name,
    rawRows,
    banners: banners.length > 0 ? banners : undefined,
    colWidths: grid.colWidths.length > 0 ? grid.colWidths : undefined,
    hyperlinks: Object.keys(remappedLinks).length > 0 ? remappedLinks : undefined,
  };
}

// =====================================================================
// OpenDocument Spreadsheet (.ods) Support
// =====================================================================

function parseOdsContent(xmlText: string): XlsxSheetRaw[] {
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  const tables = Array.from(doc.getElementsByTagNameNS('*', 'table'));
  const sheets: XlsxSheetRaw[] = [];

  for (let idx = 0; idx < tables.length; idx += 1) {
    const table = tables[idx];
    const name =
      table.getAttribute('table:name') || table.getAttribute('name') || `Sheet ${idx + 1}`;
    const rawRows: string[][] = [];
    const hyperlinks: Record<string, string> = {};

    const rowEls = Array.from(table.children).filter((el) => el.localName === 'table-row');
    for (const rowEl of rowEls) {
      const repeatRows = Number(
        rowEl.getAttribute('table:number-rows-repeated') ??
          rowEl.getAttribute('number-rows-repeated') ??
          '1'
      );

      const row: string[] = [];
      const rowLinks: Array<{ colIdx: number; url: string }> = [];
      const cellEls = Array.from(rowEl.children).filter(
        (el) => el.localName === 'table-cell' || el.localName === 'covered-table-cell'
      );

      for (const cellEl of cellEls) {
        const repeatCols = Number(
          cellEl.getAttribute('table:number-columns-repeated') ??
            cellEl.getAttribute('number-columns-repeated') ??
            '1'
        );

        const paragraphs = Array.from(cellEl.getElementsByTagNameNS('*', 'p')).map(
          (p) => p.textContent ?? ''
        );
        let text = paragraphs.join('\n').trim();
        if (!text) {
          const valAttr =
            cellEl.getAttribute('office:value') ?? cellEl.getAttribute('office:date-value') ?? '';
          text = valAttr;
        }

        const anchor = cellEl.getElementsByTagNameNS('*', 'a')[0];
        const href =
          anchor?.getAttribute('xlink:href') ?? anchor?.getAttribute('href') ?? '';

        const cappedCols = text === '' ? Math.min(repeatCols, 64) : Math.min(repeatCols, 256);
        for (let k = 0; k < cappedCols; k += 1) {
          const colIdx = row.length;
          row.push(text);
          if (k === 0 && href && isSafeExternalUrl(href)) {
            rowLinks.push({ colIdx, url: href });
          }
        }
      }

      while (row.length > 0 && row[row.length - 1] === '') {
        row.pop();
      }

      if (row.length === 0) {
        // Only preserve small blank gaps inside content; skip giant empty tails
        const gap = Math.min(repeatRows, 8);
        for (let g = 0; g < gap; g += 1) rawRows.push([]);
      } else {
        const copyCount = Math.min(repeatRows, 500);
        for (let rCopy = 0; rCopy < copyCount; rCopy += 1) {
          const rIdx = rawRows.length;
          rawRows.push(row.slice());
          for (const link of rowLinks) {
            hyperlinks[`${rIdx}:${link.colIdx}`] = link.url;
          }
        }
      }
    }

    while (rawRows.length > 0 && rawRows[rawRows.length - 1].every((c) => c === '')) {
      rawRows.pop();
    }

    sheets.push({
      name,
      rawRows,
      hyperlinks: Object.keys(hyperlinks).length > 0 ? hyperlinks : undefined,
    });
  }

  return sheets;
}

export async function parseXlsxWorkbook(buffer: ArrayBuffer): Promise<XlsxSheetRaw[]> {
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(buffer);

  // OpenDocument Spreadsheet (.ods) path
  const odsContent = zip.file('content.xml');
  if (odsContent && !zip.file('xl/workbook.xml')) {
    const sheets = parseOdsContent(await odsContent.async('string'));
    if (sheets.length === 0) {
      throw new Error('No worksheets found in this .ods spreadsheet');
    }
    return sheets;
  }

  let sharedStrings: string[] = [];
  const ssFile = zip.file('xl/sharedStrings.xml');
  if (ssFile) {
    sharedStrings = parseSharedStrings(await ssFile.async('string'));
  }

  let styles: NumberStyleDescriptor[] = [];
  const stylesFile = zip.file('xl/styles.xml');
  if (stylesFile) {
    styles = parseCellStyleMap(await stylesFile.async('string'));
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

  const grids: ParsedSheetGrid[] = [];
  const sheetsByName = new Map<string, ParsedSheetGrid>();

  for (const spec of sheetSpecs) {
    const file = zip.file(spec.path);
    if (!file) continue;
    const xml = await file.async('string');
    const relsFileEntry = zip.file(getWorksheetRelsPath(spec.path));
    const relsXml = relsFileEntry ? await relsFileEntry.async('string') : null;
    const grid = parseWorksheetGrid(spec.name, spec.path, xml, relsXml, sharedStrings);
    grids.push(grid);
    sheetsByName.set(grid.name, grid);
  }

  if (grids.length === 0) {
    throw new Error('No worksheets found in this spreadsheet workbook');
  }

  const { formatCellValue } = createWorkbookEvaluator(sheetsByName);
  return grids.map((grid) => finalizeSheet(grid, styles, formatCellValue));
}
