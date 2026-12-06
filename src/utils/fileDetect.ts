import type { FileKind } from '../types';
import { decodeBuffer } from './encoding';

const EXT_MAP: Record<string, FileKind> = {
  csv: 'csv',
  tsv: 'csv',
  tab: 'csv',
  xlsx: 'xlsx',
  json: 'json',
  jsonl: 'json',
  ndjson: 'json',
  geojson: 'json',
  log: 'log',
  out: 'log',
  err: 'log',
  docx: 'docx',
  doc: 'doc',
  md: 'markdown',
  markdown: 'markdown',
  mdx: 'markdown',
  zip: 'zip',
  yaml: 'code',
  yml: 'code',
  toml: 'code',
  ini: 'code',
  conf: 'code',
  cfg: 'code',
  env: 'code',
  properties: 'code',
  xml: 'code',
  svg: 'code',
  html: 'code',
  htm: 'code',
  css: 'code',
  scss: 'code',
  less: 'code',
  js: 'code',
  jsx: 'code',
  mjs: 'code',
  cjs: 'code',
  ts: 'code',
  tsx: 'code',
  py: 'code',
  go: 'code',
  rs: 'code',
  java: 'code',
  c: 'code',
  h: 'code',
  cpp: 'code',
  hpp: 'code',
  cs: 'code',
  sh: 'code',
  bash: 'code',
  zsh: 'code',
  sql: 'code',
  dockerfile: 'code',
  diff: 'code',
  patch: 'code',
};

function hasBytes(bytes: Uint8Array, prefix: number[]): boolean {
  if (bytes.length < prefix.length) return false;
  return prefix.every((b, idx) => bytes[idx] === b);
}

function sniffZipOfficeKind(bytes: Uint8Array): 'docx' | 'xlsx' | 'zip' {
  // Inspect up to first 64 KB of zip header/central-directory names for Office markers
  const slice = bytes.subarray(0, Math.min(bytes.length, 65536));
  const ascii = new TextDecoder('latin1').decode(slice);
  if (ascii.includes('word/document.xml') || ascii.includes('word/')) {
    return 'docx';
  }
  if (ascii.includes('xl/workbook.xml') || ascii.includes('xl/')) {
    return 'xlsx';
  }
  return 'zip';
}

export function sniffTextKind(text: string): FileKind {
  const trimmed = text.trim();
  if (!trimmed) return 'code';

  // JSON check
  if (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    try {
      JSON.parse(trimmed);
      return 'json';
    } catch {
      // Check JSONL
    }
  }

  // JSONL check
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 8);
  if (lines.length >= 2 && lines.every((l) => l.startsWith('{') || l.startsWith('['))) {
    let validJsonLines = 0;
    for (const line of lines) {
      try {
        JSON.parse(line);
        validJsonLines += 1;
      } catch {
        break;
      }
    }
    if (validJsonLines === lines.length) {
      return 'json';
    }
  }

  // Log detection (timestamps or log levels on multiple lines)
  const logLineRegex =
    /^(?:\[?\d{4}[-/]\d{2}[-/]\d{2}[T\s]\d{2}:\d{2}:\d{2}|\d{2}:\d{2}:\d{2}|\s*\[(FATAL|ERROR|WARN|WARNING|INFO|DEBUG|TRACE)\]|.*\b(FATAL|ERROR|WARN|INFO|DEBUG)\b)/i;
  const logHits = lines.filter((l) => logLineRegex.test(l)).length;
  if (lines.length > 0 && logHits / lines.length >= 0.4) {
    return 'log';
  }

  // Delimited table detection (consistent delimiter counts across >=2 lines)
  if (lines.length >= 2) {
    for (const delim of [',', '\t', ';', '|']) {
      const counts = lines.slice(0, 6).map((l) => l.split(delim).length);
      if (counts[0] >= 2 && counts.every((c) => c === counts[0])) {
        return 'csv';
      }
    }
  }

  // Markdown detection
  const mdRegex = /^(?:#{1,6}\s+|```|---\s*$|>\s+|[-*+]\s+\[[ xX]\]|\|.+\|)/m;
  if (mdRegex.test(trimmed)) {
    return 'markdown';
  }

  return 'code';
}

export function detectCodeLanguage(filename: string): string {
  const lower = filename.toLowerCase();
  const base = lower.split('/').pop() ?? lower;
  if (base === 'dockerfile' || base.startsWith('dockerfile.')) return 'dockerfile';
  if (base.startsWith('.env')) return 'ini';

  const ext = base.includes('.') ? base.split('.').pop() ?? '' : '';
  switch (ext) {
    case 'yml':
    case 'yaml':
      return 'yaml';
    case 'toml':
    case 'ini':
    case 'conf':
    case 'cfg':
    case 'env':
    case 'properties':
      return 'ini';
    case 'xml':
    case 'html':
    case 'htm':
    case 'svg':
      return 'xml';
    case 'css':
    case 'scss':
    case 'less':
      return 'css';
    case 'js':
    case 'jsx':
    case 'mjs':
    case 'cjs':
      return 'javascript';
    case 'ts':
    case 'tsx':
      return 'typescript';
    case 'py':
      return 'python';
    case 'go':
      return 'go';
    case 'rs':
      return 'rust';
    case 'java':
      return 'java';
    case 'c':
    case 'h':
      return 'c';
    case 'cpp':
    case 'hpp':
      return 'cpp';
    case 'cs':
      return 'csharp';
    case 'sh':
    case 'bash':
    case 'zsh':
      return 'bash';
    case 'sql':
      return 'sql';
    case 'diff':
    case 'patch':
      return 'diff';
    case 'json':
    case 'jsonl':
    case 'ndjson':
    case 'geojson':
      return 'json';
    case 'md':
    case 'markdown':
      return 'markdown';
    default:
      return 'plaintext';
  }
}

export function detectFileKind(name: string, buffer: ArrayBuffer): {
  kind: FileKind;
  detectedEncoding: string;
} {
  const bytes = new Uint8Array(buffer);
  const baseName = name.split('/').pop()?.toLowerCase() ?? '';
  const ext = baseName.includes('.') ? baseName.split('.').pop() ?? '' : '';

  // Magic bytes for Office & ZIP archives
  if (hasBytes(bytes, [0xd0, 0xcf, 0x11, 0xe0])) {
    return { kind: 'doc', detectedEncoding: 'Binary OLE2' };
  }
  if (hasBytes(bytes, [0x50, 0x4b, 0x03, 0x04])) {
    if (ext === 'docx') return { kind: 'docx', detectedEncoding: 'ZIP / OOXML' };
    if (ext === 'xlsx') return { kind: 'xlsx', detectedEncoding: 'ZIP / OOXML' };
    if (ext === 'zip') return { kind: 'zip', detectedEncoding: 'ZIP Archive' };
    const zipKind = sniffZipOfficeKind(bytes);
    return {
      kind: zipKind,
      detectedEncoding: zipKind === 'zip' ? 'ZIP Archive' : 'ZIP / OOXML',
    };
  }

  if (baseName === 'dockerfile' || baseName.startsWith('dockerfile.') || baseName.startsWith('.env')) {
    const { encoding } = decodeBuffer(buffer, 'auto');
    return { kind: 'code', detectedEncoding: encoding };
  }

  if (ext && EXT_MAP[ext]) {
    const mapped = EXT_MAP[ext];
    if (mapped === 'docx' || mapped === 'doc' || mapped === 'xlsx') {
      return { kind: mapped, detectedEncoding: 'Binary' };
    }
    if (mapped === 'zip') {
      return { kind: 'zip', detectedEncoding: 'ZIP Archive' };
    }
    const { encoding } = decodeBuffer(buffer, 'auto');
    return { kind: mapped, detectedEncoding: encoding };
  }

  const { text, encoding } = decodeBuffer(buffer, 'auto');
  return {
    kind: sniffTextKind(text),
    detectedEncoding: encoding,
  };
}

export const FORMAT_META: Record<
  FileKind,
  { label: string; shortLabel: string; description: string }
> = {
  csv: { label: 'CSV / TSV Table', shortLabel: 'CSV', description: 'CSV, TSV and delimited tables' },
  xlsx: { label: 'Excel (.xlsx)', shortLabel: 'XLSX', description: 'Excel spreadsheets' },
  json: { label: 'JSON / JSONL', shortLabel: 'JSON', description: 'JSON and newline-delimited JSON' },
  log: { label: 'Log File', shortLabel: 'LOG', description: 'Application and system logs' },
  docx: { label: 'Word (.docx)', shortLabel: 'DOCX', description: 'Word documents' },
  doc: { label: 'Word (.doc)', shortLabel: 'DOC', description: 'Legacy Word binary documents' },
  markdown: { label: 'Markdown', shortLabel: 'MD', description: 'Markdown documents with math' },
  code: { label: 'Code / Text', shortLabel: 'CODE', description: 'Source code, config and text' },
  zip: { label: 'ZIP Archive', shortLabel: 'ZIP', description: 'Compressed ZIP archive' },
};

export const SWITCHABLE_TEXT_KINDS: FileKind[] = ['csv', 'json', 'log', 'markdown', 'code'];
