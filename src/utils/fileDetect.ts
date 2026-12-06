import type { FileKind } from '../types';
import { decodeBuffer } from './encoding';

const EXT_MAP: Record<string, FileKind> = {
  csv: 'csv',
  tsv: 'csv',
  tab: 'csv',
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
};

function hasBytes(bytes: Uint8Array, prefix: number[]): boolean {
  if (bytes.length < prefix.length) return false;
  return prefix.every((b, idx) => bytes[idx] === b);
}

export function sniffTextKind(text: string): FileKind {
  const trimmed = text.trim();
  if (!trimmed) return 'log';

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

  // JSONL check (first 5 non-empty lines all valid JSON objects/arrays)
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

  // Markdown detection (headings, code fences, lists, tables, frontmatter)
  const mdRegex = /^(?:#{1,6}\s+|```|---\s*$|>\s+|[-*+]\s+\[[ xX]\]|\|.+\|)/m;
  if (mdRegex.test(trimmed)) {
    return 'markdown';
  }

  return 'log';
}

export function detectFileKind(name: string, buffer: ArrayBuffer): {
  kind: FileKind;
  detectedEncoding: string;
} {
  const bytes = new Uint8Array(buffer);
  const ext = name.includes('.') ? name.split('.').pop()?.toLowerCase() ?? '' : '';

  // Magic bytes for Office documents
  if (hasBytes(bytes, [0xd0, 0xcf, 0x11, 0xe0])) {
    return { kind: 'doc', detectedEncoding: 'Binary OLE2' };
  }
  if (hasBytes(bytes, [0x50, 0x4b, 0x03, 0x04])) {
    return { kind: 'docx', detectedEncoding: 'ZIP / OOXML' };
  }

  if (ext && EXT_MAP[ext]) {
    const mapped = EXT_MAP[ext];
    if (mapped === 'docx' || mapped === 'doc') {
      return { kind: mapped, detectedEncoding: 'Binary' };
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
  json: { label: 'JSON / JSONL', shortLabel: 'JSON', description: 'JSON and newline-delimited JSON' },
  log: { label: 'Log File', shortLabel: 'LOG', description: 'Application and system logs' },
  docx: { label: 'Word (.docx)', shortLabel: 'DOCX', description: 'Word documents' },
  doc: { label: 'Word (.doc)', shortLabel: 'DOC', description: 'Legacy Word binary documents' },
  markdown: { label: 'Markdown', shortLabel: 'MD', description: 'Markdown documents with math' },
};

export const SWITCHABLE_TEXT_KINDS: FileKind[] = ['csv', 'json', 'log', 'markdown'];
