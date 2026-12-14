import DOMPurify from 'dompurify';
import type { TocHeading } from '../types';
import { hljs } from './hljs';
import { renderLatexMath } from './markdownRenderer';

export interface LatexMetadata {
  documentClass: string;
  packages: string[];
  title: string;
  authors: string[];
  date: string;
}

export interface RenderedLatex {
  html: string;
  headings: TocHeading[];
  metadata: LatexMetadata;
  wordCount: number;
  readingMinutes: number;
  equationCount: number;
  macroCount: number;
}

interface LabelTarget {
  num: string;
  anchorId: string;
  kindLabel: string;
}

interface BibTarget {
  num: number;
  anchorId: string;
  displayLabel?: string;
}

interface RefPlaceholder {
  token: string;
  kind: 'ref' | 'eqref' | 'autoref' | 'cite' | 'citep' | 'citet';
  keys: string[];
  opt?: string;
}

interface FootnoteEntry {
  num: number;
  id: string;
  refId: string;
  html: string;
}

interface RenderContext {
  metadata: LatexMetadata;
  macros: Record<string, string>;
  headings: TocHeading[];
  usedSlugs: Map<string, number>;
  labels: Map<string, LabelTarget>;
  bibItems: Map<string, BibTarget>;
  footnotes: FootnoteEntry[];
  refPlaceholders: RefPlaceholder[];
  hasExplicitToc: boolean;
  hasRenderedMaketitle: boolean;
  equationCount: number;
  eqNum: number;
  figNum: number;
  tableNum: number;
  theoremCounters: Map<string, number>;
  sectionNums: {
    part: number;
    chapter: number;
    section: number;
    subsection: number;
    subsubsection: number;
  };
  lastLabelTarget: LabelTarget | null;
}

const COPY_SVG =
  '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M0 6.75C0 5.784.784 5 1.75 5h1.5a.75.75 0 0 1 0 1.5h-1.5a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-1.5a.75.75 0 0 1 1.5 0v1.5A1.75 1.75 0 0 1 9.25 16h-7.5A1.75 1.75 0 0 1 0 14.25Z"></path><path fill="currentColor" d="M5 1.75C5 .784 5.784 0 6.75 0h7.5C15.216 0 16 .784 16 1.75v7.5A1.75 1.75 0 0 1 14.25 11h-7.5A1.75 1.75 0 0 1 5 9.25Zm1.75-.25a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-7.5a.25.25 0 0 0-.25-.25Z"></path></svg>';

const HEADING_LEVELS: Record<
  string,
  { depth: number; key: keyof RenderContext['sectionNums'] | null }
> = {
  part: { depth: 1, key: 'part' },
  chapter: { depth: 1, key: 'chapter' },
  section: { depth: 2, key: 'section' },
  subsection: { depth: 3, key: 'subsection' },
  subsubsection: { depth: 4, key: 'subsubsection' },
  paragraph: { depth: 5, key: null },
  subparagraph: { depth: 6, key: null },
};

const MATH_ENVS = new Set([
  'equation',
  'equation*',
  'align',
  'align*',
  'gather',
  'gather*',
  'multline',
  'multline*',
  'eqnarray',
  'eqnarray*',
  'flalign',
  'flalign*',
  'alignat',
  'alignat*',
  'displaymath',
  'CD',
]);

const STARRED_MATH_ENVS = new Set([
  'equation*',
  'align*',
  'gather*',
  'multline*',
  'eqnarray*',
  'flalign*',
  'alignat*',
  'displaymath',
  'CD',
]);

const THEOREM_ENVS = new Set([
  'theorem',
  'lemma',
  'proposition',
  'corollary',
  'definition',
  'remark',
  'example',
  'conjecture',
  'claim',
  'assumption',
  'axiom',
  'note',
  'exercise',
  'problem',
  'solution',
]);

const CODE_ENVS = new Set(['verbatim', 'verbatim*', 'lstlisting', 'minted']);
const TABLE_ENVS = new Set(['tabular', 'tabular*', 'tabularx', 'longtable']);
const BLOCK_ENVS = new Set([
  ...MATH_ENVS,
  ...THEOREM_ENVS,
  ...CODE_ENVS,
  ...TABLE_ENVS,
  'abstract',
  'quote',
  'quotation',
  'verse',
  'itemize',
  'enumerate',
  'description',
  'figure',
  'figure*',
  'table',
  'table*',
  'center',
  'flushleft',
  'flushright',
  'minipage',
  'frame',
  'proof',
  'thebibliography',
  'tikzpicture',
  'pgfpicture',
  'titlepage',
]);

const DIACRITICS: Record<string, Record<string, string>> = {
  "'": { a: 'á', e: 'é', i: 'í', o: 'ó', u: 'ú', y: 'ý', A: 'Á', E: 'É', I: 'Í', O: 'Ó', U: 'Ú', Y: 'Ý', c: 'ć', n: 'ń', s: 'ś', z: 'ź' },
  '`': { a: 'à', e: 'è', i: 'ì', o: 'ò', u: 'ù', A: 'À', E: 'È', I: 'Ì', O: 'Ò', U: 'Ù' },
  '^': { a: 'â', e: 'ê', i: 'î', o: 'ô', u: 'û', A: 'Â', E: 'Ê', I: 'Î', O: 'Ô', U: 'Û' },
  '"': { a: 'ä', e: 'ë', i: 'ï', o: 'ö', u: 'ü', y: 'ÿ', A: 'Ä', E: 'Ë', I: 'Ï', O: 'Ö', U: 'Ü' },
  '~': { a: 'ã', n: 'ñ', o: 'õ', A: 'Ã', N: 'Ñ', O: 'Õ' },
  c: { c: 'ç', C: 'Ç', s: 'ş', S: 'Ş' },
  v: { c: 'č', s: 'š', z: 'ž', C: 'Č', S: 'Š', Z: 'Ž', r: 'ř', R: 'Ř' },
  u: { g: 'ğ', G: 'Ğ', a: 'ă', A: 'Ă' },
  r: { a: 'å', A: 'Å' },
  H: { o: 'ő', u: 'ű', O: 'Ő', U: 'Ű' },
};

const SPECIAL_TEXT_COMMANDS: Record<string, string> = {
  LaTeX: 'LaTeX',
  TeX: 'TeX',
  today: new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }),
  textbackslash: '\\',
  textasciitilde: '~',
  textasciicircum: '^',
  textbar: '|',
  textless: '<',
  textgreater: '>',
  textquotedblleft: '“',
  textquotedblright: '”',
  textquoteleft: '‘',
  textquoteright: '’',
  textemdash: '—',
  textendash: '–',
  ldots: '…',
  dots: '…',
  textellipsis: '…',
  textbullet: '•',
  cdot: '·',
  copyright: '©',
  textcopyright: '©',
  textregistered: '®',
  texttrademark: '™',
  P: '¶',
  S: '§',
  dag: '†',
  ddag: '‡',
  pounds: '£',
  euro: '€',
  ss: 'ß',
  ae: 'æ',
  AE: 'Æ',
  oe: 'œ',
  OE: 'Œ',
  aa: 'å',
  AA: 'Å',
  o: 'ø',
  O: 'Ø',
  l: 'ł',
  L: 'Ł',
  i: 'ı',
  quad: '\u2001',
  qquad: '\u2001\u2001',
  thinspace: '\u2009',
  enspace: '\u2002',
  space: ' ',
  noindent: '',
  newline: '<br />',
  linebreak: '<br />',
  pagebreak: '',
  newpage: '',
  clearpage: '',
  cleardoublepage: '',
  par: '\n',
  smallskip: '',
  medskip: '',
  bigskip: '',
  vfill: '',
  hfill: ' ',
  centering: '',
  raggedright: '',
  raggedleft: '',
  hline: '',
  toprule: '',
  midrule: '',
  bottomrule: '',
  item: '',
};

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function skipHorizontalSpace(src: string, pos: number): number {
  let i = pos;
  while (i < src.length && (src[i] === ' ' || src[i] === '\t')) i += 1;
  return i;
}

function skipArgGap(src: string, pos: number): number {
  let i = pos;
  while (i < src.length && (src[i] === ' ' || src[i] === '\t' || src[i] === '\r')) {
    i += 1;
  }
  if (src[i] === '\n') {
    const after = skipHorizontalSpace(src, i + 1);
    if (src[after] !== '\n' && src[after] !== '\r') {
      return after;
    }
  }
  return pos + (i - pos);
}

function readBracedArg(src: string, pos: number): { value: string; nextPos: number } | null {
  const start = skipArgGap(src, pos);
  if (src[start] !== '{') return null;
  let depth = 0;
  let i = start;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return {
          value: src.slice(start + 1, i),
          nextPos: i + 1,
        };
      }
    }
    i += 1;
  }
  return null;
}

function readOptionalArg(src: string, pos: number): { value: string; nextPos: number } | null {
  const start = skipArgGap(src, pos);
  if (src[start] !== '[') return null;
  let braceDepth = 0;
  let bracketDepth = 0;
  let i = start;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '{') {
      braceDepth += 1;
    } else if (ch === '}') {
      if (braceDepth > 0) braceDepth -= 1;
    } else if (braceDepth === 0) {
      if (ch === '[') {
        bracketDepth += 1;
      } else if (ch === ']') {
        bracketDepth -= 1;
        if (bracketDepth === 0) {
          return {
            value: src.slice(start + 1, i),
            nextPos: i + 1,
          };
        }
      }
    }
    i += 1;
  }
  return null;
}

function findMatchingEnd(src: string, startAfterBegin: number, envName: string): {
  content: string;
  nextPos: number;
} | null {
  let depth = 1;
  let i = startAfterBegin;
  while (i < src.length) {
    if (src[i] === '\\') {
      const rest = src.slice(i);
      if (rest.startsWith('\\begin{')) {
        const nameEnd = src.indexOf('}', i + 7);
        if (nameEnd !== -1 && src.slice(i + 7, nameEnd) === envName) {
          depth += 1;
          i = nameEnd + 1;
          continue;
        }
      } else if (rest.startsWith('\\end{')) {
        const nameEnd = src.indexOf('}', i + 5);
        if (nameEnd !== -1 && src.slice(i + 5, nameEnd) === envName) {
          depth -= 1;
          if (depth === 0) {
            return {
              content: src.slice(startAfterBegin, i),
              nextPos: nameEnd + 1,
            };
          }
          i = nameEnd + 1;
          continue;
        }
      }
      i += 2;
      continue;
    }
    i += 1;
  }
  return null;
}

function stripComments(raw: string): string {
  const normalized = raw.replace(/\r\n?/g, '\n');
  const out: string[] = [];
  let i = 0;

  while (i < normalized.length) {
    // Preserve raw verbatim/listing/minted blocks without stripping '%' inside code
    if (normalized[i] === '\\') {
      const envMatch = normalized
        .slice(i)
        .match(/^\\begin\{(verbatim\*?|lstlisting|minted)\}/);
      if (envMatch) {
        const endMarker = `\\end{${envMatch[1]}}`;
        const endIdx = normalized.indexOf(endMarker, i + envMatch[0].length);
        if (endIdx !== -1) {
          out.push(normalized.slice(i, endIdx + endMarker.length));
          i = endIdx + endMarker.length;
          continue;
        }
      }
      if (normalized.slice(i).startsWith('\\verb')) {
        const afterVerb = i + 5 + (normalized[i + 5] === '*' ? 1 : 0);
        const delim = normalized[afterVerb];
        if (delim && delim !== '\n') {
          const closeIdx = normalized.indexOf(delim, afterVerb + 1);
          if (closeIdx !== -1) {
            out.push(normalized.slice(i, closeIdx + 1));
            i = closeIdx + 1;
            continue;
          }
        }
      }
    }

    const lineEnd = normalized.indexOf('\n', i);
    const actualEnd = lineEnd === -1 ? normalized.length : lineEnd;
    const line = normalized.slice(i, actualEnd);

    let commentAt = -1;
    for (let j = 0; j < line.length; j += 1) {
      if (line[j] === '\\') {
        j += 1;
        continue;
      }
      if (line[j] === '%') {
        commentAt = j;
        break;
      }
    }

    if (commentAt === -1) {
      out.push(line);
      if (lineEnd !== -1) out.push('\n');
    } else {
      const before = line.slice(0, commentAt);
      if (before.trim().length > 0) {
        out.push(before.trimEnd());
        if (lineEnd !== -1) out.push('\n');
      }
      // Comment-only lines are omitted cleanly without creating fake blank paragraphs
    }

    i = lineEnd === -1 ? normalized.length : lineEnd + 1;
  }

  return out.join('');
}

function splitPreambleAndBody(cleaned: string): { preamble: string; body: string } {
  const beginMatch = cleaned.match(/\\begin\{document\}/);
  if (!beginMatch || beginMatch.index === undefined) {
    return { preamble: cleaned, body: cleaned };
  }
  const bodyStart = beginMatch.index + beginMatch[0].length;
  const preamble = cleaned.slice(0, beginMatch.index);
  const endIdx = cleaned.indexOf('\\end{document}', bodyStart);
  const body = endIdx === -1 ? cleaned.slice(bodyStart) : cleaned.slice(bodyStart, endIdx);
  return { preamble, body };
}

function parsePreamble(preamble: string): {
  metadata: LatexMetadata;
  macros: Record<string, string>;
} {
  let documentClass = '';
  const packages: string[] = [];
  let title = '';
  let authorRaw = '';
  let date = '';
  const macros: Record<string, string> = {};

  let i = 0;
  while (i < preamble.length) {
    if (preamble[i] !== '\\') {
      i += 1;
      continue;
    }

    const cmdMatch = preamble.slice(i + 1).match(/^([a-zA-Z]+\*?)/);
    if (!cmdMatch) {
      i += 2;
      continue;
    }

    const cmd = cmdMatch[1];
    let cursor = i + 1 + cmd.length;

    if (cmd === 'documentclass') {
      const opt = readOptionalArg(preamble, cursor);
      if (opt) cursor = opt.nextPos;
      const arg = readBracedArg(preamble, cursor);
      if (arg) {
        documentClass = arg.value.trim();
        cursor = arg.nextPos;
      }
    } else if (cmd === 'usepackage' || cmd === 'RequirePackage') {
      const opt = readOptionalArg(preamble, cursor);
      if (opt) cursor = opt.nextPos;
      const arg = readBracedArg(preamble, cursor);
      if (arg) {
        for (const p of arg.value.split(',')) {
          const pkg = p.trim();
          if (pkg) packages.push(pkg);
        }
        cursor = arg.nextPos;
      }
    } else if (cmd === 'title') {
      const opt = readOptionalArg(preamble, cursor);
      if (opt) cursor = opt.nextPos;
      const arg = readBracedArg(preamble, cursor);
      if (arg) {
        title = arg.value.trim();
        cursor = arg.nextPos;
      }
    } else if (cmd === 'author') {
      const opt = readOptionalArg(preamble, cursor);
      if (opt) cursor = opt.nextPos;
      const arg = readBracedArg(preamble, cursor);
      if (arg) {
        authorRaw = arg.value.trim();
        cursor = arg.nextPos;
      }
    } else if (cmd === 'date') {
      const arg = readBracedArg(preamble, cursor);
      if (arg) {
        date = arg.value.trim();
        cursor = arg.nextPos;
      }
    } else if (
      cmd === 'newcommand' ||
      cmd === 'newcommand*' ||
      cmd === 'renewcommand' ||
      cmd === 'renewcommand*' ||
      cmd === 'providecommand' ||
      cmd === 'providecommand*'
    ) {
      let nameArg = readBracedArg(preamble, cursor);
      let nameText = nameArg?.value.trim() ?? '';
      if (!nameArg) {
        const directMatch = preamble.slice(cursor).match(/^\s*(\\[a-zA-Z]+)/);
        if (directMatch) {
          nameText = directMatch[1];
          cursor += directMatch[0].length;
        }
      } else {
        cursor = nameArg.nextPos;
      }
      const numArgsOpt = readOptionalArg(preamble, cursor);
      if (numArgsOpt) cursor = numArgsOpt.nextPos;
      const defaultOpt = readOptionalArg(preamble, cursor);
      if (defaultOpt) cursor = defaultOpt.nextPos;
      const bodyArg = readBracedArg(preamble, cursor);
      if (bodyArg) {
        cursor = bodyArg.nextPos;
        if (
          nameText.startsWith('\\') &&
          !defaultOpt &&
          bodyArg.value.length <= 400
        ) {
          macros[nameText] = bodyArg.value.trim();
        }
      }
    } else if (cmd === 'DeclareMathOperator' || cmd === 'DeclareMathOperator*') {
      const starred = cmd.endsWith('*');
      const nameArg = readBracedArg(preamble, cursor);
      if (nameArg) cursor = nameArg.nextPos;
      const bodyArg = readBracedArg(preamble, cursor);
      if (bodyArg) cursor = bodyArg.nextPos;
      if (nameArg && bodyArg && nameArg.value.trim().startsWith('\\')) {
        macros[nameArg.value.trim()] = `${starred ? '\\operatorname*' : '\\operatorname'}{${bodyArg.value.trim()}}`;
      }
    } else if (cmd === 'begin') {
      const envArg = readBracedArg(preamble, cursor);
      if (envArg?.value === 'document') {
        break;
      }
    }

    i = cursor;
  }

  const authors = authorRaw
    ? authorRaw
        .split(/\\and\b|\n\s*\\\\\s*/)
        .map((a) => a.replace(/\\thanks\{[^{}]*\}/g, '').trim())
        .filter(Boolean)
    : [];

  return {
    metadata: {
      documentClass,
      packages,
      title,
      authors,
      date,
    },
    macros,
  };
}

function makeSlug(text: string, usedSlugs: Map<string, number>): string {
  const base =
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s-]/gu, '')
      .trim()
      .replace(/\s+/g, '-') || 'section';
  const count = usedSlugs.get(base) ?? 0;
  usedSlugs.set(base, count + 1);
  return count === 0 ? `tex-${base}` : `tex-${base}-${count}`;
}

function stripLatexToPlain(src: string): string {
  return src
    .replace(/\\(?:textbf|textit|emph|texttt|textrm|textsf|textsc|underline)\{([^{}]*)\}/g, '$1')
    .replace(/\\label\{[^{}]*\}/g, '')
    .replace(/\\[a-zA-Z]+\*?/g, ' ')
    .replace(/[{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function countWordsPlain(text: string): number {
  const plain = stripLatexToPlain(text);
  const cjk = (plain.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const latin = (plain.replace(/[\u4e00-\u9fff]/g, ' ').match(/[A-Za-z0-9_]+/g) ?? []).length;
  return cjk + latin;
}

function splitTopLevelItems(envBody: string): Array<{ opt?: string; content: string }> {
  const items: Array<{ opt?: string; content: string }> = [];
  let envDepth = 0;
  let braceDepth = 0;
  let curStart = -1;
  let curOpt: string | undefined;
  let i = 0;

  while (i < envBody.length) {
    const ch = envBody[i];
    if (ch === '{') {
      braceDepth += 1;
      i += 1;
      continue;
    }
    if (ch === '}') {
      if (braceDepth > 0) braceDepth -= 1;
      i += 1;
      continue;
    }
    if (ch === '\\') {
      const rest = envBody.slice(i);
      if (rest.startsWith('\\begin{')) {
        envDepth += 1;
        const end = envBody.indexOf('}', i + 7);
        i = end === -1 ? i + 7 : end + 1;
        continue;
      }
      if (rest.startsWith('\\end{')) {
        if (envDepth > 0) envDepth -= 1;
        const end = envBody.indexOf('}', i + 5);
        i = end === -1 ? i + 5 : end + 1;
        continue;
      }
      if (envDepth === 0 && braceDepth === 0 && /^\\item(?![a-zA-Z])/.test(rest)) {
        if (curStart !== -1) {
          items.push({ opt: curOpt, content: envBody.slice(curStart, i).trim() });
        }
        let next = i + 5;
        const opt = readOptionalArg(envBody, next);
        curOpt = opt?.value;
        if (opt) next = opt.nextPos;
        curStart = next;
        i = next;
        continue;
      }
      i += 2;
      continue;
    }
    i += 1;
  }

  if (curStart !== -1) {
    items.push({ opt: curOpt, content: envBody.slice(curStart).trim() });
  }
  return items;
}

function parseTabularAlignments(spec: string): Array<'left' | 'center' | 'right'> {
  const cols: Array<'left' | 'center' | 'right'> = [];
  let i = 0;
  while (i < spec.length) {
    const ch = spec[i];
    if (ch === '@' || ch === '!' || ch === '>' || ch === '<') {
      const arg = readBracedArg(spec, i + 1);
      i = arg ? arg.nextPos : i + 1;
      continue;
    }
    if (ch === 'p' || ch === 'm' || ch === 'b' || ch === 'X' || ch === 'S') {
      const arg = readBracedArg(spec, i + 1);
      i = arg ? arg.nextPos : i + 1;
      cols.push('left');
      continue;
    }
    if (ch === 'c') cols.push('center');
    else if (ch === 'r') cols.push('right');
    else if (ch === 'l') cols.push('left');
    i += 1;
  }
  return cols;
}

function splitLatexByTopLevelToken(src: string, sep: 'row' | 'col'): string[] {
  const parts: string[] = [];
  let braceDepth = 0;
  let mathDollar = false;
  let last = 0;
  let i = 0;

  while (i < src.length) {
    const ch = src[i];
    if (ch === '\\') {
      if (sep === 'row' && src[i + 1] === '\\' && braceDepth === 0 && !mathDollar) {
        parts.push(src.slice(last, i));
        i += 2;
        const optGap = readOptionalArg(src, i);
        if (optGap) i = optGap.nextPos;
        last = i;
        continue;
      }
      i += 2;
      continue;
    }
    if (ch === '$' && src[i - 1] !== '\\') {
      mathDollar = !mathDollar;
      i += 1;
      continue;
    }
    if (ch === '{') braceDepth += 1;
    else if (ch === '}' && braceDepth > 0) braceDepth -= 1;
    else if (sep === 'col' && ch === '&' && braceDepth === 0 && !mathDollar) {
      parts.push(src.slice(last, i));
      last = i + 1;
    }
    i += 1;
  }

  parts.push(src.slice(last));
  return parts;
}

function renderTabular(
  envName: string,
  restAfterBegin: string,
  ctx: RenderContext
): string {
  let cursor = 0;
  if (envName === 'tabular*' || envName === 'tabularx') {
    const widthArg = readBracedArg(restAfterBegin, cursor);
    if (widthArg) cursor = widthArg.nextPos;
  }
  const posOpt = readOptionalArg(restAfterBegin, cursor);
  if (posOpt) cursor = posOpt.nextPos;
  const colArg = readBracedArg(restAfterBegin, cursor);
  const alignments = parseTabularAlignments(colArg?.value ?? '');
  const tableBody = colArg ? restAfterBegin.slice(colArg.nextPos) : restAfterBegin;

  const rawRows = splitLatexByTopLevelToken(tableBody, 'row');
  const htmlRows: string[] = [];
  let rowIndex = 0;

  for (const rawRow of rawRows) {
    let cleanedRow = rawRow
      .replace(/\\(?:hline|toprule|midrule|bottomrule|endhead|endfirsthead|endfoot|endlastfoot)\b/g, '')
      .replace(/\\(?:cline|cmidrule)(?:\([^)]*\))?\{[^{}]*\}/g, '')
      .trim();
    if (!cleanedRow) continue;

    const rawCells = splitLatexByTopLevelToken(cleanedRow, 'col');
    const isHeaderRow =
      rowIndex === 0 &&
      (/\\toprule/.test(tableBody) || /\\hline/.test(rawRows[1] ?? '') || /\\midrule/.test(rawRows[1] ?? ''));

    const cellHtmls: string[] = [];
    let colCursor = 0;
    for (const rawCell of rawCells) {
      const trimmedCell = rawCell.trim();
      const mcMatch = trimmedCell.match(/^\\multicolumn\{(\d+)\}/);
      if (mcMatch) {
        const span = Math.max(1, Number.parseInt(mcMatch[1], 10) || 1);
        let p = mcMatch[0].length;
        const alignArg = readBracedArg(trimmedCell, p);
        if (alignArg) p = alignArg.nextPos;
        const bodyArg = readBracedArg(trimmedCell, p);
        const cellInner = renderInline(bodyArg?.value ?? trimmedCell, ctx);
        const mcAlign = parseTabularAlignments(alignArg?.value ?? '')[0] ?? 'center';
        const tag = isHeaderRow ? 'th' : 'td';
        cellHtmls.push(
          `<${tag} colspan="${span}" style="text-align:${mcAlign}">${cellInner}</${tag}>`
        );
        colCursor += span;
      } else {
        const align = alignments[colCursor] ?? 'left';
        const tag = isHeaderRow ? 'th' : 'td';
        cellHtmls.push(
          `<${tag} style="text-align:${align}">${renderInline(trimmedCell, ctx)}</${tag}>`
        );
        colCursor += 1;
      }
    }

    htmlRows.push(`<tr>${cellHtmls.join('')}</tr>`);
    rowIndex += 1;
  }

  return `<div class="dv-table-wrap gh-table-wrap"><table class="dv-tex-table"><tbody>${htmlRows.join('')}</tbody></table></div>\n`;
}

function registerHeading(
  cmdName: string,
  starred: boolean,
  rawTitle: string,
  ctx: RenderContext
): string {
  const levelInfo = HEADING_LEVELS[cmdName] ?? { depth: 3, key: null };
  let numberLabel = '';

  if (!starred && levelInfo.key) {
    ctx.sectionNums[levelInfo.key] += 1;
    if (levelInfo.key === 'part' || levelInfo.key === 'chapter') {
      ctx.sectionNums.section = 0;
      ctx.sectionNums.subsection = 0;
      ctx.sectionNums.subsubsection = 0;
    } else if (levelInfo.key === 'section') {
      ctx.sectionNums.subsection = 0;
      ctx.sectionNums.subsubsection = 0;
    } else if (levelInfo.key === 'subsection') {
      ctx.sectionNums.subsubsection = 0;
    }

    if (levelInfo.key === 'part') {
      numberLabel = `Part ${ctx.sectionNums.part}`;
    } else if (levelInfo.key === 'chapter') {
      numberLabel = `${ctx.sectionNums.chapter}`;
    } else if (levelInfo.key === 'section') {
      numberLabel =
        ctx.sectionNums.chapter > 0
          ? `${ctx.sectionNums.chapter}.${ctx.sectionNums.section}`
          : `${ctx.sectionNums.section}`;
    } else if (levelInfo.key === 'subsection') {
      const prefix = ctx.sectionNums.chapter > 0 ? `${ctx.sectionNums.chapter}.` : '';
      numberLabel = `${prefix}${ctx.sectionNums.section}.${ctx.sectionNums.subsection}`;
    } else if (levelInfo.key === 'subsubsection') {
      const prefix = ctx.sectionNums.chapter > 0 ? `${ctx.sectionNums.chapter}.` : '';
      numberLabel = `${prefix}${ctx.sectionNums.section}.${ctx.sectionNums.subsection}.${ctx.sectionNums.subsubsection}`;
    }
  }

  const renderedInner = renderInline(rawTitle, ctx);
  const plainText = stripLatexToPlain(rawTitle);
  const tocText = numberLabel ? `${numberLabel} ${plainText}` : plainText;
  const id = makeSlug(plainText || numberLabel || cmdName, ctx.usedSlugs);

  if (levelInfo.depth <= 4 && tocText.trim()) {
    ctx.headings.push({
      id,
      text: tocText,
      depth: levelInfo.depth,
    });
  }

  ctx.lastLabelTarget = {
    num: numberLabel || plainText,
    anchorId: id,
    kindLabel: cmdName.charAt(0).toUpperCase() + cmdName.slice(1),
  };

  const numSpan = numberLabel
    ? `<span class="dv-tex-sec-num">${escapeHtml(numberLabel)}</span> `
    : '';
  const tag = `h${Math.min(6, levelInfo.depth)}`;
  return `<${tag} id="${id}" class="gh-heading">${numSpan}${renderedInner}</${tag}>\n`;
}

function renderTitleBlock(ctx: RenderContext): string {
  const { title, authors, date, documentClass } = ctx.metadata;
  if (!title && authors.length === 0) return '';
  const titleHtml = title ? `<h1 class="dv-tex-doc-title">${renderInline(title, ctx)}</h1>` : '';
  const authorsHtml =
    authors.length > 0
      ? `<div class="dv-tex-doc-authors">${authors.map((a) => `<span>${renderInline(a, ctx)}</span>`).join('<span class="dv-tex-author-sep">·</span>')}</div>`
      : '';
  const effectiveDate = date === '\\today' ? SPECIAL_TEXT_COMMANDS.today : date;
  const metaParts: string[] = [];
  if (effectiveDate) metaParts.push(renderInline(effectiveDate, ctx));
  if (documentClass) metaParts.push(escapeHtml(documentClass));
  const dateHtml =
    metaParts.length > 0 ? `<div class="dv-tex-doc-date">${metaParts.join(' · ')}</div>` : '';
  return `<header class="dv-tex-maketitle">${titleHtml}${authorsHtml}${dateHtml}</header>\n`;
}

function renderMathEnvironment(envName: string, body: string, ctx: RenderContext): string {
  ctx.equationCount += 1;
  const labelMatches = Array.from(body.matchAll(/\\label\{([^{}]+)\}/g));
  const starred = STARRED_MATH_ENVS.has(envName);

  const mathSource =
    envName === 'displaymath'
      ? body
      : `\\begin{${envName}}${body}\\end{${envName}}`;
  const rendered = renderLatexMath(mathSource, true, ctx.macros);

  if (starred && labelMatches.length === 0) {
    return `<div class="katex-display-wrap">${rendered}</div>\n`;
  }

  ctx.eqNum += 1;
  const eqId = `tex-eq-${ctx.eqNum}`;
  for (const m of labelMatches) {
    ctx.labels.set(m[1].trim(), {
      num: String(ctx.eqNum),
      anchorId: eqId,
      kindLabel: 'Equation',
    });
  }

  return `<div class="dv-tex-eq-row" id="${eqId}"><div class="dv-tex-eq-math">${rendered}</div><span class="dv-tex-eq-num">(${ctx.eqNum})</span></div>\n`;
}

function renderFloatEnvironment(
  kind: 'figure' | 'table',
  body: string,
  ctx: RenderContext
): string {
  const num = kind === 'figure' ? ++ctx.figNum : ++ctx.tableNum;
  const anchorId = `tex-${kind}-${num}`;
  const kindLabel = kind === 'figure' ? 'Figure' : 'Table';

  let captionHtml = '';
  let bodyForContent = body;

  // Extract first \caption[short]{long} safely with balanced brace scanner
  const capIdx = body.search(/\\caption(?:\s*\[|\s*\{)/);
  if (capIdx !== -1) {
    let p = capIdx + '\\caption'.length;
    const shortOpt = readOptionalArg(body, p);
    if (shortOpt) p = shortOpt.nextPos;
    const capArg = readBracedArg(body, p);
    if (capArg) {
      captionHtml = `<figcaption class="dv-tex-figcaption"><strong>${kindLabel} ${num}:</strong> ${renderInline(capArg.value, ctx)}</figcaption>`;
      bodyForContent = `${body.slice(0, capIdx)}${body.slice(capArg.nextPos)}`;
    }
  }

  // Register any \label{...} inside the float
  const labelMatches = Array.from(body.matchAll(/\\label\{([^{}]+)\}/g));
  for (const lm of labelMatches) {
    ctx.labels.set(lm[1].trim(), {
      num: String(num),
      anchorId,
      kindLabel,
    });
  }

  ctx.lastLabelTarget = {
    num: String(num),
    anchorId,
    kindLabel,
  };

  const innerHtml = renderBlocks(bodyForContent, ctx);
  return `<figure class="dv-tex-float dv-tex-float--${kind}" id="${anchorId}">${kind === 'table' ? captionHtml : ''}${innerHtml}${kind === 'figure' ? captionHtml : ''}</figure>\n`;
}

function renderCodeEnvironment(
  envName: string,
  body: string,
  ctx: RenderContext
): string {
  let cursor = 0;
  let lang = '';
  let caption = '';

  if (envName === 'lstlisting') {
    const opt = readOptionalArg(body, cursor);
    if (opt) {
      cursor = opt.nextPos;
      const langMatch = opt.value.match(/\blanguage\s*=\s*([A-Za-z0-9_+-]+)/);
      if (langMatch) lang = langMatch[1].toLowerCase();
      const capMatch = opt.value.match(/\bcaption\s*=\s*\{([^{}]+)\}/);
      if (capMatch) caption = capMatch[1].trim();
    }
  } else if (envName === 'minted') {
    const opt = readOptionalArg(body, cursor);
    if (opt) cursor = opt.nextPos;
    const langArg = readBracedArg(body, cursor);
    if (langArg) {
      lang = langArg.value.trim().toLowerCase();
      cursor = langArg.nextPos;
    }
  }

  const codeText = body.slice(cursor).replace(/^\n+|\n+$/g, '');
  const hasLang = Boolean(lang && hljs.getLanguage(lang));
  const highlighted = hasLang
    ? hljs.highlight(codeText, { language: lang }).value
    : escapeHtml(codeText);
  const langTag = lang ? `<span class="gh-code-lang">${escapeHtml(lang)}</span>` : '';
  const captionHtml = caption
    ? `<div class="dv-tex-code-caption">${renderInline(caption, ctx)}</div>`
    : '';

  return `${captionHtml}<div class="dv-codeblock gh-codeblock">
    <div class="gh-code-actions">
      ${langTag}
      <button type="button" class="dv-code-copy gh-code-copy" title="Copy code" aria-label="Copy code">${COPY_SVG}</button>
    </div>
    <pre><code class="hljs${hasLang ? ` language-${escapeHtml(lang)}` : ''}">${highlighted}</code></pre>
  </div>\n`;
}

function renderTheoremEnvironment(
  envName: string,
  body: string,
  ctx: RenderContext
): string {
  const count = (ctx.theoremCounters.get(envName) ?? 0) + 1;
  ctx.theoremCounters.set(envName, count);
  const anchorId = `tex-${envName}-${count}`;
  const titleLabel = envName.charAt(0).toUpperCase() + envName.slice(1);

  let cursor = 0;
  const optName = readOptionalArg(body, cursor);
  if (optName) cursor = optName.nextPos;
  const envContent = body.slice(cursor);

  const labelMatches = Array.from(envContent.matchAll(/\\label\{([^{}]+)\}/g));
  for (const lm of labelMatches) {
    ctx.labels.set(lm[1].trim(), {
      num: String(count),
      anchorId,
      kindLabel: titleLabel,
    });
  }
  ctx.lastLabelTarget = {
    num: String(count),
    anchorId,
    kindLabel: titleLabel,
  };

  const optTitleHtml = optName
    ? ` <span class="dv-tex-theorem-opt">(${renderInline(optName.value, ctx)})</span>`
    : '';
  return `<div class="dv-tex-theorem dv-tex-theorem--${envName}" id="${anchorId}">
    <div class="dv-tex-theorem-head">${titleLabel} ${count}${optTitleHtml}</div>
    <div class="dv-tex-theorem-body">${renderBlocks(envContent, ctx)}</div>
  </div>\n`;
}

function renderEnvironment(envName: string, body: string, ctx: RenderContext): string {
  if (MATH_ENVS.has(envName)) {
    return renderMathEnvironment(envName, body, ctx);
  }
  if (CODE_ENVS.has(envName)) {
    return renderCodeEnvironment(envName, body, ctx);
  }
  if (TABLE_ENVS.has(envName)) {
    return renderTabular(envName, body, ctx);
  }
  if (THEOREM_ENVS.has(envName)) {
    return renderTheoremEnvironment(envName, body, ctx);
  }
  if (envName === 'proof') {
    let cursor = 0;
    const optTitle = readOptionalArg(body, cursor);
    if (optTitle) cursor = optTitle.nextPos;
    const heading = optTitle ? renderInline(optTitle.value, ctx) : 'Proof';
    const inner = renderBlocks(body.slice(cursor), ctx);
    return `<div class="dv-tex-proof"><span class="dv-tex-proof-label">${heading}.</span> ${inner}<span class="dv-tex-qed" aria-label="QED">□</span></div>\n`;
  }
  if (envName === 'abstract') {
    return `<section class="dv-tex-abstract"><div class="dv-tex-abstract-title">Abstract</div>${renderBlocks(body, ctx)}</section>\n`;
  }
  if (envName === 'quote' || envName === 'quotation' || envName === 'verse') {
    return `<blockquote>${renderBlocks(body, ctx)}</blockquote>\n`;
  }
  if (envName === 'itemize' || envName === 'enumerate') {
    const tag = envName === 'enumerate' ? 'ol' : 'ul';
    const items = splitTopLevelItems(body);
    const itemsHtml = items
      .map((item) => {
        const prefix = item.opt ? `<strong>[${renderInline(item.opt, ctx)}]</strong> ` : '';
        return `<li>${prefix}${renderBlocks(item.content, ctx)}</li>`;
      })
      .join('');
    return `<${tag}>${itemsHtml}</${tag}>\n`;
  }
  if (envName === 'description') {
    const items = splitTopLevelItems(body);
    const dlHtml = items
      .map((item) => {
        const dt = item.opt ? `<dt>${renderInline(item.opt, ctx)}</dt>` : '';
        const dd = `<dd>${renderBlocks(item.content, ctx)}</dd>`;
        return `${dt}${dd}`;
      })
      .join('');
    return `<dl class="dv-tex-dl">${dlHtml}</dl>\n`;
  }
  if (envName === 'figure' || envName === 'figure*') {
    return renderFloatEnvironment('figure', body, ctx);
  }
  if (envName === 'table' || envName === 'table*') {
    return renderFloatEnvironment('table', body, ctx);
  }
  if (envName === 'center') {
    return `<div class="dv-tex-align-center">${renderBlocks(body, ctx)}</div>\n`;
  }
  if (envName === 'flushleft') {
    return `<div class="dv-tex-align-left">${renderBlocks(body, ctx)}</div>\n`;
  }
  if (envName === 'flushright') {
    return `<div class="dv-tex-align-right">${renderBlocks(body, ctx)}</div>\n`;
  }
  if (envName === 'minipage') {
    let cursor = 0;
    const pos = readOptionalArg(body, cursor);
    if (pos) cursor = pos.nextPos;
    const widthArg = readBracedArg(body, cursor);
    if (widthArg) cursor = widthArg.nextPos;
    return `<div class="dv-tex-minipage">${renderBlocks(body.slice(cursor), ctx)}</div>\n`;
  }
  if (envName === 'frame') {
    let cursor = 0;
    const opt = readOptionalArg(body, cursor);
    if (opt) cursor = opt.nextPos;
    let frameTitle = '';
    const titleBrace = readBracedArg(body, cursor);
    if (titleBrace && !body.slice(0, titleBrace.nextPos).trim().startsWith('\\')) {
      frameTitle = titleBrace.value;
      cursor = titleBrace.nextPos;
    }
    let content = body.slice(cursor);
    if (!frameTitle) {
      const ftIdx = content.search(/\\frametitle\{/);
      if (ftIdx !== -1) {
        const ftArg = readBracedArg(content, ftIdx + '\\frametitle'.length);
        if (ftArg) {
          frameTitle = ftArg.value;
          content = `${content.slice(0, ftIdx)}${content.slice(ftArg.nextPos)}`;
        }
      }
    }
    const headerHtml = frameTitle
      ? `<div class="dv-tex-frame-title">${renderInline(frameTitle, ctx)}</div>`
      : '';
    return `<section class="dv-tex-frame">${headerHtml}<div class="dv-tex-frame-body">${renderBlocks(content, ctx)}</div></section>\n`;
  }
  if (envName === 'thebibliography') {
    let cursor = 0;
    const widthSample = readBracedArg(body, cursor);
    if (widthSample) cursor = widthSample.nextPos;
    const bibSrc = body.slice(cursor);
    const entries: string[] = [];
    let pos = 0;
    while (pos < bibSrc.length) {
      const biIdx = bibSrc.indexOf('\\bibitem', pos);
      if (biIdx === -1) break;
      let c = biIdx + '\\bibitem'.length;
      const opt = readOptionalArg(bibSrc, c);
      if (opt) c = opt.nextPos;
      const keyArg = readBracedArg(bibSrc, c);
      if (!keyArg) {
        pos = c;
        continue;
      }
      c = keyArg.nextPos;
      const nextBi = bibSrc.indexOf('\\bibitem', c);
      const entryEnd = nextBi === -1 ? bibSrc.length : nextBi;
      const num = ctx.bibItems.size + 1;
      const key = keyArg.value.trim();
      const anchorId = `tex-bib-${num}`;
      ctx.bibItems.set(key, {
        num,
        anchorId,
        displayLabel: opt?.value.trim(),
      });
      const entryText = renderInline(bibSrc.slice(c, entryEnd).trim(), ctx);
      const tag = opt?.value.trim() ? `[${escapeHtml(opt.value.trim())}]` : `[${num}]`;
      entries.push(`<li id="${anchorId}"><span class="dv-tex-bib-tag">${tag}</span> ${entryText}</li>`);
      pos = entryEnd;
    }
    return `<section class="dv-tex-bib"><h2>References</h2><ol class="dv-tex-bib-list">${entries.join('')}</ol></section>\n`;
  }
  if (envName === 'tikzpicture' || envName === 'pgfpicture') {
    return `<details class="dv-tex-unsupported"><summary>TikZ / PGF Diagram (click to inspect TeX source)</summary><pre><code>${escapeHtml(body.trim())}</code></pre></details>\n`;
  }
  if (envName === 'titlepage') {
    return `<div class="dv-tex-titlepage">${renderBlocks(body, ctx)}</div>\n`;
  }
  return `<div>${renderBlocks(body, ctx)}</div>\n`;
}

function flushParagraphs(textChunk: string, ctx: RenderContext): string {
  const trimmed = textChunk.trim();
  if (!trimmed) return '';
  const paras = trimmed.split(/\n\s*\n+/);
  const out: string[] = [];
  for (const para of paras) {
    const t = para.trim();
    if (!t) continue;
    // Check if paragraph is solely a standalone display math block $$...$$ or \[...\]
    const dollarOnly = t.match(/^\$\$([\s\S]+)\$\$$/);
    if (dollarOnly) {
      ctx.equationCount += 1;
      out.push(`<div class="katex-display-wrap">${renderLatexMath(dollarOnly[1], true, ctx.macros)}</div>\n`);
      continue;
    }
    const bracketOnly = t.match(/^\\\[([\s\S]+)\\\]$/);
    if (bracketOnly) {
      ctx.equationCount += 1;
      out.push(`<div class="katex-display-wrap">${renderLatexMath(bracketOnly[1], true, ctx.macros)}</div>\n`);
      continue;
    }
    const rendered = renderInline(t, ctx).trim();
    if (rendered) {
      out.push(`<p>${rendered}</p>\n`);
    }
  }
  return out.join('');
}

function renderBlocks(src: string, ctx: RenderContext): string {
  const chunks: string[] = [];
  let textStart = 0;
  let i = 0;

  while (i < src.length) {
    const ch = src[i];

    // Skip display math $$...$$ or \[...\] so commands inside math aren't treated as document headings
    if (ch === '$' && src[i + 1] === '$' && src[i - 1] !== '\\') {
      const close = src.indexOf('$$', i + 2);
      if (close !== -1) {
        i = close + 2;
        continue;
      }
    }

    if (ch !== '\\') {
      i += 1;
      continue;
    }

    if (src[i + 1] === '[') {
      const close = src.indexOf('\\]', i + 2);
      if (close !== -1) {
        i = close + 2;
        continue;
      }
    }

    if (src[i + 1] === '(') {
      const close = src.indexOf('\\)', i + 2);
      if (close !== -1) {
        i = close + 2;
        continue;
      }
    }

    const rest = src.slice(i + 1);
    const cmdMatch = rest.match(/^([a-zA-Z]+)(\*?)/);
    if (!cmdMatch) {
      i += 2;
      continue;
    }

    const cmdBase = cmdMatch[1];
    const starred = cmdMatch[2] === '*';
    const cmdEnd = i + 1 + cmdBase.length + (starred ? 1 : 0);

    // 1. \begin{env}...\end{env} for block environments
    if (cmdBase === 'begin' && !starred) {
      const envArg = readBracedArg(src, cmdEnd);
      if (envArg && BLOCK_ENVS.has(envArg.value)) {
        const matched = findMatchingEnd(src, envArg.nextPos, envArg.value);
        if (matched) {
          chunks.push(flushParagraphs(src.slice(textStart, i), ctx));
          chunks.push(renderEnvironment(envArg.value, matched.content, ctx));
          i = matched.nextPos;
          textStart = i;
          continue;
        }
      }
    }

    // 2. Headings (\section, \subsection, etc.)
    if (HEADING_LEVELS[cmdBase]) {
      let cursor = cmdEnd;
      const optShort = readOptionalArg(src, cursor);
      if (optShort) cursor = optShort.nextPos;
      const titleArg = readBracedArg(src, cursor);
      if (titleArg) {
        chunks.push(flushParagraphs(src.slice(textStart, i), ctx));
        chunks.push(registerHeading(cmdBase, starred, titleArg.value, ctx));
        i = titleArg.nextPos;
        textStart = i;
        continue;
      }
    }

    // 3. \maketitle
    if (cmdBase === 'maketitle' && !starred) {
      chunks.push(flushParagraphs(src.slice(textStart, i), ctx));
      ctx.hasRenderedMaketitle = true;
      chunks.push(renderTitleBlock(ctx));
      i = cmdEnd;
      textStart = i;
      continue;
    }

    // 4. \tableofcontents
    if (cmdBase === 'tableofcontents' && !starred) {
      chunks.push(flushParagraphs(src.slice(textStart, i), ctx));
      ctx.hasExplicitToc = true;
      chunks.push('@@DV_LATEX_TOC@@\n');
      i = cmdEnd;
      textStart = i;
      continue;
    }

    // 5. \hrule / \noindent\rule...
    if (cmdBase === 'hrule' && !starred) {
      chunks.push(flushParagraphs(src.slice(textStart, i), ctx));
      chunks.push('<hr />\n');
      i = cmdEnd;
      textStart = i;
      continue;
    }

    // 6. Top-level \label{...} binds to last section/float/theorem
    if (cmdBase === 'label' && !starred) {
      const labelArg = readBracedArg(src, cmdEnd);
      if (labelArg) {
        chunks.push(flushParagraphs(src.slice(textStart, i), ctx));
        const key = labelArg.value.trim();
        if (key && ctx.lastLabelTarget && !ctx.labels.has(key)) {
          ctx.labels.set(key, ctx.lastLabelTarget);
        }
        i = labelArg.nextPos;
        textStart = i;
        continue;
      }
    }

    // 7. Preamble/config declarations in body or bare .tex fragments
    const silentArity: Record<string, number> = {
      documentclass: 1,
      usepackage: 1,
      RequirePackage: 1,
      bibliographystyle: 1,
      bibliography: 1,
      pagestyle: 1,
      thispagestyle: 1,
      pagenumbering: 1,
      hypersetup: 1,
      graphicspath: 1,
      lstset: 1,
      title: 1,
      author: 1,
      date: 1,
      newcommand: 2,
      renewcommand: 2,
      providecommand: 2,
      DeclareMathOperator: 2,
      newtheorem: 2,
      setcounter: 2,
      setlength: 2,
      addtolength: 2,
      numberwithin: 2,
      definecolor: 3,
    };
    if (Object.prototype.hasOwnProperty.call(silentArity, cmdBase)) {
      let cursor = cmdEnd;
      if (
        cmdBase === 'newcommand' ||
        cmdBase === 'renewcommand' ||
        cmdBase === 'providecommand'
      ) {
        const arg1 = readBracedArg(src, cursor);
        if (arg1) {
          cursor = arg1.nextPos;
        } else {
          const direct = src.slice(cursor).match(/^\s*\\[a-zA-Z]+/);
          if (direct) cursor += direct[0].length;
        }
        const opt1 = readOptionalArg(src, cursor);
        if (opt1) cursor = opt1.nextPos;
        const opt2 = readOptionalArg(src, cursor);
        if (opt2) cursor = opt2.nextPos;
        const bodyArg = readBracedArg(src, cursor);
        if (bodyArg) cursor = bodyArg.nextPos;
      } else {
        const leadOpt = readOptionalArg(src, cursor);
        if (leadOpt) cursor = leadOpt.nextPos;
        const arity = silentArity[cmdBase];
        for (let k = 0; k < arity; k += 1) {
          const arg = readBracedArg(src, cursor);
          if (!arg) break;
          cursor = arg.nextPos;
        }
        const trailOpt = readOptionalArg(src, cursor);
        if (trailOpt) cursor = trailOpt.nextPos;
      }
      chunks.push(flushParagraphs(src.slice(textStart, i), ctx));
      i = cursor;
      textStart = i;
      continue;
    }

    i = cmdEnd;
  }

  chunks.push(flushParagraphs(src.slice(textStart), ctx));
  return chunks.join('');
}

function renderInline(src: string, ctx: RenderContext): string {
  const out: string[] = [];
  let i = 0;

  while (i < src.length) {
    const ch = src[i];

    // Display math inside inline paragraphs
    if (ch === '$' && src[i + 1] === '$') {
      const close = src.indexOf('$$', i + 2);
      if (close !== -1) {
        ctx.equationCount += 1;
        out.push(
          `<span class="katex-display-wrap">${renderLatexMath(src.slice(i + 2, close), true, ctx.macros)}</span>`
        );
        i = close + 2;
        continue;
      }
    }

    // Inline math $...$
    if (ch === '$') {
      let close = i + 1;
      let found = false;
      while (close < src.length) {
        if (src[close] === '\\') {
          close += 2;
          continue;
        }
        if (src[close] === '$') {
          found = true;
          break;
        }
        close += 1;
      }
      if (found) {
        out.push(renderLatexMath(src.slice(i + 1, close), false, ctx.macros));
        i = close + 1;
        continue;
      }
    }

    // Legacy braced style groups {\bf text}, {\it text}, {\em text}, {\tt text}, or plain {text}
    if (ch === '{') {
      const braceArg = readBracedArg(src, i);
      if (braceArg) {
        const inner = braceArg.value.trimStart();
        const legacyMatch = inner.match(/^\\(bf|bfseries|it|itshape|em|sl|tt|ttfamily|sc|scshape|sf|rm)\b\s*([\s\S]*)$/);
        if (legacyMatch) {
          const styleCmd = legacyMatch[1];
          const bodyHtml = renderInline(legacyMatch[2], ctx);
          if (styleCmd === 'bf' || styleCmd === 'bfseries') out.push(`<strong>${bodyHtml}</strong>`);
          else if (styleCmd === 'it' || styleCmd === 'itshape' || styleCmd === 'em' || styleCmd === 'sl') out.push(`<em>${bodyHtml}</em>`);
          else if (styleCmd === 'tt' || styleCmd === 'ttfamily') out.push(`<code>${bodyHtml}</code>`);
          else if (styleCmd === 'sc' || styleCmd === 'scshape') out.push(`<span class="dv-tex-sc">${bodyHtml}</span>`);
          else out.push(bodyHtml);
        } else {
          out.push(renderInline(braceArg.value, ctx));
        }
        i = braceArg.nextPos;
        continue;
      }
    }

    if (ch === '}') {
      i += 1;
      continue;
    }

    // Typography shorthands
    if (ch === '~') {
      out.push('&nbsp;');
      i += 1;
      continue;
    }
    if (ch === '-' && src[i + 1] === '-' && src[i + 2] === '-') {
      out.push('—');
      i += 3;
      continue;
    }
    if (ch === '-' && src[i + 1] === '-') {
      out.push('–');
      i += 2;
      continue;
    }
    if (ch === '`' && src[i + 1] === '`') {
      out.push('“');
      i += 2;
      continue;
    }
    if (ch === "'" && src[i + 1] === "'") {
      out.push('”');
      i += 2;
      continue;
    }

    if (ch !== '\\') {
      out.push(escapeHtml(ch));
      i += 1;
      continue;
    }

    // Backslash escape sequences
    const nextCh = src[i + 1];
    if (!nextCh) {
      i += 1;
      continue;
    }

    if (nextCh === '\\') {
      let advance = i + 2;
      const opt = readOptionalArg(src, advance);
      if (opt) advance = opt.nextPos;
      out.push('<br />');
      i = advance;
      continue;
    }

    if (nextCh === '(') {
      const close = src.indexOf('\\)', i + 2);
      if (close !== -1) {
        out.push(renderLatexMath(src.slice(i + 2, close), false, ctx.macros));
        i = close + 2;
        continue;
      }
    }

    if (nextCh === '[') {
      const close = src.indexOf('\\]', i + 2);
      if (close !== -1) {
        ctx.equationCount += 1;
        out.push(
          `<span class="katex-display-wrap">${renderLatexMath(src.slice(i + 2, close), true, ctx.macros)}</span>`
        );
        i = close + 2;
        continue;
      }
    }

    if ('%$&#_{}'.includes(nextCh)) {
      out.push(escapeHtml(nextCh));
      i += 2;
      continue;
    }

    if (nextCh === ',' || nextCh === ';' || nextCh === ':' || nextCh === ' ') {
      out.push(' ');
      i += 2;
      continue;
    }

    if (nextCh === '!' || nextCh === '/') {
      i += 2;
      continue;
    }

    // Symbol diacritics: \'e, \`e, \^e, \"e, \~n (non-alphabetic control symbols only;
    // alphabetic diacritics like \c{c}, \v{s}, \r{a}, \u{g}, \H{o} are handled below after reading full cmd)
    if (!/[a-zA-Z]/.test(nextCh) && Object.prototype.hasOwnProperty.call(DIACRITICS, nextCh)) {
      const table = DIACRITICS[nextCh];
      const braced = readBracedArg(src, i + 2);
      if (braced) {
        const chKey = braced.value.trim();
        out.push(escapeHtml(table[chKey] ?? chKey));
        i = braced.nextPos;
        continue;
      }
      const targetCh = src[i + 2];
      if (targetCh && targetCh !== ' ') {
        out.push(escapeHtml(table[targetCh] ?? targetCh));
        i += 3;
        continue;
      }
    }

    // Read command name
    const cmdMatch = src.slice(i + 1).match(/^([a-zA-Z]+)(\*?)/);
    if (!cmdMatch) {
      out.push(escapeHtml(nextCh));
      i += 2;
      continue;
    }

    const cmd = cmdMatch[1];
    const starred = cmdMatch[2] === '*';
    let cursor = i + 1 + cmd.length + (starred ? 1 : 0);

    // Check alphabetic diacritics like \c{c}, \v{s}, \r{a}
    if (cmd.length === 1 && Object.prototype.hasOwnProperty.call(DIACRITICS, cmd)) {
      const braced = readBracedArg(src, cursor);
      if (braced) {
        const key = braced.value.trim();
        out.push(escapeHtml(DIACRITICS[cmd][key] ?? key));
        i = braced.nextPos;
        continue;
      }
    }

    if (cmd === 'verb') {
      const delim = src[cursor];
      if (delim && delim !== '\n') {
        const close = src.indexOf(delim, cursor + 1);
        if (close !== -1) {
          out.push(`<code>${escapeHtml(src.slice(cursor + 1, close))}</code>`);
          i = close + 1;
          continue;
        }
      }
    }

    if (cmd === 'begin' && !starred) {
      const envArg = readBracedArg(src, cursor);
      if (envArg) {
        if (envArg.value === 'math') {
          const matched = findMatchingEnd(src, envArg.nextPos, 'math');
          if (matched) {
            out.push(renderLatexMath(matched.content, false, ctx.macros));
            i = matched.nextPos;
            continue;
          }
        }
        i = envArg.nextPos;
        continue;
      }
    }
    if (cmd === 'end' && !starred) {
      const envArg = readBracedArg(src, cursor);
      if (envArg) {
        i = envArg.nextPos;
        continue;
      }
    }

    // Styling commands
    if (cmd === 'textbf' || cmd === 'strong') {
      const arg = readBracedArg(src, cursor);
      if (arg) {
        out.push(`<strong>${renderInline(arg.value, ctx)}</strong>`);
        i = arg.nextPos;
        continue;
      }
    }
    if (cmd === 'textit' || cmd === 'emph' || cmd === 'textsl') {
      const arg = readBracedArg(src, cursor);
      if (arg) {
        out.push(`<em>${renderInline(arg.value, ctx)}</em>`);
        i = arg.nextPos;
        continue;
      }
    }
    if (cmd === 'underline' || cmd === 'uline') {
      const arg = readBracedArg(src, cursor);
      if (arg) {
        out.push(`<u>${renderInline(arg.value, ctx)}</u>`);
        i = arg.nextPos;
        continue;
      }
    }
    if (cmd === 'texttt' || cmd === 'code') {
      const arg = readBracedArg(src, cursor);
      if (arg) {
        out.push(`<code>${escapeHtml(arg.value)}</code>`);
        i = arg.nextPos;
        continue;
      }
    }
    if (cmd === 'textsc') {
      const arg = readBracedArg(src, cursor);
      if (arg) {
        out.push(`<span class="dv-tex-sc">${renderInline(arg.value, ctx)}</span>`);
        i = arg.nextPos;
        continue;
      }
    }
    if (cmd === 'sout' || cmd === 'st') {
      const arg = readBracedArg(src, cursor);
      if (arg) {
        out.push(`<del>${renderInline(arg.value, ctx)}</del>`);
        i = arg.nextPos;
        continue;
      }
    }
    if (cmd === 'textsuperscript') {
      const arg = readBracedArg(src, cursor);
      if (arg) {
        out.push(`<sup>${renderInline(arg.value, ctx)}</sup>`);
        i = arg.nextPos;
        continue;
      }
    }
    if (cmd === 'textsubscript') {
      const arg = readBracedArg(src, cursor);
      if (arg) {
        out.push(`<sub>${renderInline(arg.value, ctx)}</sub>`);
        i = arg.nextPos;
        continue;
      }
    }
    if (cmd === 'textcolor') {
      const colorArg = readBracedArg(src, cursor);
      if (colorArg) {
        const textArg = readBracedArg(src, colorArg.nextPos);
        if (textArg) {
          const safeColor = /^[a-zA-Z0-9#(),.\s%-]{1,40}$/.test(colorArg.value.trim())
            ? colorArg.value.trim()
            : '';
          const inner = renderInline(textArg.value, ctx);
          out.push(safeColor ? `<span style="color:${safeColor}">${inner}</span>` : inner);
          i = textArg.nextPos;
          continue;
        }
      }
    }

    // Hyperlinks
    if (cmd === 'href') {
      const urlArg = readBracedArg(src, cursor);
      if (urlArg) {
        const labelArg = readBracedArg(src, urlArg.nextPos);
        if (labelArg) {
          const href = urlArg.value.trim();
          const label = renderInline(labelArg.value, ctx);
          if (/^(?:https?:|mailto:|#)/i.test(href)) {
            out.push(
              `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${label}</a>`
            );
          } else {
            out.push(label);
          }
          i = labelArg.nextPos;
          continue;
        }
      }
    }
    if (cmd === 'url' || cmd === 'nolinkurl') {
      const urlArg = readBracedArg(src, cursor);
      if (urlArg) {
        const href = urlArg.value.trim();
        if (/^(?:https?:|mailto:)/i.test(href)) {
          out.push(
            `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer"><code>${escapeHtml(href)}</code></a>`
          );
        } else {
          out.push(`<code>${escapeHtml(href)}</code>`);
        }
        i = urlArg.nextPos;
        continue;
      }
    }

    // Graphics placeholder
    if (cmd === 'includegraphics') {
      const opt = readOptionalArg(src, cursor);
      if (opt) cursor = opt.nextPos;
      const pathArg = readBracedArg(src, cursor);
      if (pathArg) {
        const fileName = pathArg.value.trim();
        out.push(
          `<span class="dv-tex-img-placeholder" title="Local TeX graphic reference">🖼 ${escapeHtml(fileName)}${opt ? ` (${escapeHtml(opt.value.trim())})` : ''}</span>`
        );
        i = pathArg.nextPos;
        continue;
      }
    }

    // Footnotes
    if (cmd === 'footnote') {
      const opt = readOptionalArg(src, cursor);
      if (opt) cursor = opt.nextPos;
      const fnArg = readBracedArg(src, cursor);
      if (fnArg) {
        const num = ctx.footnotes.length + 1;
        const id = `tex-fn-${num}`;
        const refId = `tex-fnref-${num}`;
        const html = renderInline(fnArg.value, ctx);
        ctx.footnotes.push({ num, id, refId, html });
        out.push(
          `<sup class="dv-tex-fn-sup"><a class="dv-tex-fn-ref" id="${refId}" href="#${id}">[${num}]</a></sup>`
        );
        i = fnArg.nextPos;
        continue;
      }
    }

    // Cross-references & Citations (deferred to Pass 2 placeholder)
    if (cmd === 'ref' || cmd === 'eqref' || cmd === 'autoref' || cmd === 'cref' || cmd === 'Cref') {
      const keyArg = readBracedArg(src, cursor);
      if (keyArg) {
        const token = `@@DV_TEX_REF_${ctx.refPlaceholders.length}@@`;
        ctx.refPlaceholders.push({
          token,
          kind: cmd === 'eqref' ? 'eqref' : cmd === 'autoref' || cmd === 'cref' || cmd === 'Cref' ? 'autoref' : 'ref',
          keys: keyArg.value
            .split(',')
            .map((k) => k.trim())
            .filter(Boolean),
        });
        out.push(token);
        i = keyArg.nextPos;
        continue;
      }
    }
    if (cmd === 'cite' || cmd === 'citep' || cmd === 'citet' || cmd === 'autocite') {
      const opt1 = readOptionalArg(src, cursor);
      if (opt1) cursor = opt1.nextPos;
      const opt2 = readOptionalArg(src, cursor);
      if (opt2) cursor = opt2.nextPos;
      const keyArg = readBracedArg(src, cursor);
      if (keyArg) {
        const token = `@@DV_TEX_REF_${ctx.refPlaceholders.length}@@`;
        ctx.refPlaceholders.push({
          token,
          kind: cmd === 'citep' ? 'citep' : cmd === 'citet' ? 'citet' : 'cite',
          keys: keyArg.value
            .split(',')
            .map((k) => k.trim())
            .filter(Boolean),
          opt: opt2?.value ?? opt1?.value,
        });
        out.push(token);
        i = keyArg.nextPos;
        continue;
      }
    }

    if (cmd === 'label') {
      const labelArg = readBracedArg(src, cursor);
      if (labelArg) {
        const key = labelArg.value.trim();
        if (key && ctx.lastLabelTarget && !ctx.labels.has(key)) {
          ctx.labels.set(key, ctx.lastLabelTarget);
        }
        i = labelArg.nextPos;
        continue;
      }
    }

    // Known symbol/text constants
    if (Object.prototype.hasOwnProperty.call(SPECIAL_TEXT_COMMANDS, cmd)) {
      out.push(SPECIAL_TEXT_COMMANDS[cmd]);
      i = cursor;
      continue;
    }

    // Ignore pure spacing / font-switch directives
    if (cmd === 'hspace' || cmd === 'vspace') {
      const arg = readBracedArg(src, cursor);
      i = arg ? arg.nextPos : cursor;
      if (cmd === 'hspace') out.push(' ');
      continue;
    }
    if (
      cmd === 'textsf' ||
      cmd === 'textrm' ||
      cmd === 'textnormal' ||
      cmd === 'textmd' ||
      cmd === 'mbox' ||
      cmd === 'fbox' ||
      cmd === 'text'
    ) {
      const arg = readBracedArg(src, cursor);
      if (arg) {
        out.push(renderInline(arg.value, ctx));
        i = arg.nextPos;
        continue;
      }
    }

    // Fallback for unknown commands: gracefully unwrap 1st braced argument if present, else skip command
    const opt = readOptionalArg(src, cursor);
    if (opt) cursor = opt.nextPos;
    const fallbackArg = readBracedArg(src, cursor);
    if (fallbackArg) {
      out.push(renderInline(fallbackArg.value, ctx));
      i = fallbackArg.nextPos;
      continue;
    }

    i = cursor;
  }

  return out.join('');
}

function resolvePlaceholders(html: string, ctx: RenderContext): string {
  let out = html;

  for (const item of ctx.refPlaceholders) {
    let replacement = '';
    if (item.kind === 'cite' || item.kind === 'citep' || item.kind === 'citet') {
      const renderedKeys = item.keys.map((k) => {
        const bib = ctx.bibItems.get(k);
        if (!bib) return escapeHtml(k);
        const text = bib.displayLabel ? escapeHtml(bib.displayLabel) : String(bib.num);
        return `<a class="dv-tex-ref" href="#${bib.anchorId}">${text}</a>`;
      });
      const note = item.opt ? `, ${escapeHtml(item.opt.trim())}` : '';
      replacement = `[${renderedKeys.join(', ')}${note}]`;
    } else {
      const renderedRefs = item.keys.map((k) => {
        const target = ctx.labels.get(k);
        if (!target) {
          return item.kind === 'eqref' ? `(${escapeHtml(k)})` : escapeHtml(k);
        }
        const label =
          item.kind === 'eqref'
            ? `(${escapeHtml(target.num)})`
            : item.kind === 'autoref'
            ? `${escapeHtml(target.kindLabel)} ${escapeHtml(target.num)}`
            : escapeHtml(target.num);
        return `<a class="dv-tex-ref" href="#${target.anchorId}">${label}</a>`;
      });
      replacement = renderedRefs.join(', ');
    }
    out = out.replaceAll(item.token, replacement);
  }

  if (ctx.hasExplicitToc && ctx.headings.length > 0) {
    const tocList = ctx.headings
      .map(
        (h) =>
          `<li class="dv-tex-toc-d${h.depth}"><a href="#${h.id}">${escapeHtml(h.text)}</a></li>`
      )
      .join('');
    out = out.replaceAll(
      '@@DV_LATEX_TOC@@',
      `<nav class="dv-tex-toc" aria-label="Table of contents"><div class="dv-tex-toc-title">Contents</div><ul>${tocList}</ul></nav>`
    );
  } else {
    out = out.replaceAll('@@DV_LATEX_TOC@@', '');
  }

  return out;
}

export function renderLatex(raw: string): RenderedLatex {
  const cleaned = stripComments(raw);
  const { preamble, body } = splitPreambleAndBody(cleaned);
  const { metadata, macros } = parsePreamble(preamble);

  const ctx: RenderContext = {
    metadata,
    macros,
    headings: [],
    usedSlugs: new Map(),
    labels: new Map(),
    bibItems: new Map(),
    footnotes: [],
    refPlaceholders: [],
    hasExplicitToc: false,
    hasRenderedMaketitle: false,
    equationCount: 0,
    eqNum: 0,
    figNum: 0,
    tableNum: 0,
    theoremCounters: new Map(),
    sectionNums: { part: 0, chapter: 0, section: 0, subsection: 0, subsubsection: 0 },
    lastLabelTarget: null,
  };

  let bodyHtml = renderBlocks(body, ctx);
  if (!ctx.hasRenderedMaketitle && (metadata.title || metadata.authors.length > 0)) {
    bodyHtml = `${renderTitleBlock(ctx)}${bodyHtml}`;
  }

  bodyHtml = resolvePlaceholders(bodyHtml, ctx);

  if (ctx.footnotes.length > 0) {
    const fnList = ctx.footnotes
      .map(
        (fn) =>
          `<li id="${fn.id}">${fn.html} <a class="dv-tex-fn-back" href="#${fn.refId}" aria-label="Back to text">↩</a></li>`
      )
      .join('');
    bodyHtml += `<section class="dv-tex-footnotes"><h3>Footnotes</h3><ol>${fnList}</ol></section>\n`;
  }

  const sanitized = DOMPurify.sanitize(bodyHtml, {
    ADD_TAGS: ['button', 'details', 'summary', 'figure', 'figcaption', 'svg', 'path'],
    ADD_ATTR: [
      'type',
      'aria-hidden',
      'aria-label',
      'style',
      'target',
      'rel',
      'open',
      'colspan',
      'rowspan',
      'viewBox',
      'width',
      'height',
      'fill',
      'd',
      'title',
      'id',
    ],
  });

  const wordCount = countWordsPlain(body);
  const readingMinutes = Math.max(1, Math.ceil(wordCount / 280));

  return {
    html: sanitized,
    headings: ctx.headings,
    metadata,
    wordCount,
    readingMinutes,
    equationCount: ctx.equationCount,
    macroCount: Object.keys(macros).length,
  };
}
