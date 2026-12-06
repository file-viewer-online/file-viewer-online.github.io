import type { FileKind } from '../types';
import { decodeBuffer, detectEncodingLabel } from './encoding';

const EXT_MAP: Record<string, FileKind> = {
  // Spreadsheets & Tables
  csv: 'csv',
  tsv: 'csv',
  tab: 'csv',
  xlsx: 'xlsx',
  xlsm: 'xlsx',
  ods: 'xlsx',

  // JSON & Structured Data
  json: 'json',
  jsonl: 'json',
  ndjson: 'json',
  geojson: 'json',

  // Logs
  log: 'log',
  out: 'log',
  err: 'log',

  // Documents & Presentations
  pdf: 'pdf',
  docx: 'docx',
  odt: 'docx',
  rtf: 'docx',
  doc: 'doc',
  pptx: 'pptx',
  md: 'markdown',
  markdown: 'markdown',
  mdx: 'markdown',

  // Images
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  gif: 'image',
  webp: 'image',
  bmp: 'image',
  ico: 'image',
  avif: 'image',
  svg: 'image',

  // Audio
  mp3: 'audio',
  wav: 'audio',
  ogg: 'audio',
  m4a: 'audio',
  flac: 'audio',
  aac: 'audio',
  opus: 'audio',

  // Video
  mp4: 'video',
  webm: 'video',
  mov: 'video',
  m4v: 'video',
  ogv: 'video',

  // Email, Calendar, Contacts
  eml: 'record',
  ics: 'record',
  ical: 'record',
  vcf: 'record',
  vcard: 'record',

  // Archives
  zip: 'zip',

  // Code, Config, Subtitles & Plain Text
  txt: 'code',
  text: 'code',
  nfo: 'code',
  srt: 'code',
  vtt: 'code',
  ass: 'code',
  ssa: 'code',
  xml: 'code',
  xsd: 'code',
  xsl: 'code',
  plist: 'code',
  rss: 'code',
  atom: 'code',
  html: 'code',
  htm: 'code',
  xhtml: 'code',
  yaml: 'code',
  yml: 'code',
  toml: 'code',
  ini: 'code',
  conf: 'code',
  cfg: 'code',
  env: 'code',
  properties: 'code',
  css: 'code',
  scss: 'code',
  sass: 'code',
  less: 'code',
  js: 'code',
  jsx: 'code',
  mjs: 'code',
  cjs: 'code',
  ts: 'code',
  tsx: 'code',
  vue: 'code',
  svelte: 'code',
  php: 'code',
  rb: 'code',
  py: 'code',
  pyi: 'code',
  go: 'code',
  rs: 'code',
  java: 'code',
  kt: 'code',
  kts: 'code',
  swift: 'code',
  scala: 'code',
  c: 'code',
  h: 'code',
  cpp: 'code',
  cc: 'code',
  cxx: 'code',
  hpp: 'code',
  cs: 'code',
  dart: 'code',
  lua: 'code',
  r: 'code',
  pl: 'code',
  ex: 'code',
  exs: 'code',
  hs: 'code',
  sh: 'code',
  bash: 'code',
  zsh: 'code',
  fish: 'code',
  ps1: 'code',
  bat: 'code',
  cmd: 'code',
  sql: 'code',
  graphql: 'code',
  gql: 'code',
  proto: 'code',
  dockerfile: 'code',
  makefile: 'code',
  mk: 'code',
  cmake: 'code',
  gradle: 'code',
  groovy: 'code',
  diff: 'code',
  patch: 'code',
  tex: 'code',
  bib: 'code',
  gitignore: 'code',
  gitattributes: 'code',
  editorconfig: 'code',
  dockerignore: 'code',
  npmrc: 'code',
  tf: 'code',
  hcl: 'code',
  prisma: 'code',
};

const EXTENSIONLESS_TEXT_NAMES = new Set([
  'dockerfile',
  'makefile',
  'gnumakefile',
  'cmakelists.txt',
  'jenkinsfile',
  'vagrantfile',
  'procfile',
  'gemfile',
  'rakefile',
  'license',
  'licence',
  'readme',
  'changelog',
  'authors',
  'contributors',
  'notice',
  '.gitignore',
  '.gitattributes',
  '.editorconfig',
  '.dockerignore',
  '.npmrc',
  '.prettierrc',
  '.eslintrc',
  '.bashrc',
  '.zshrc',
  '.profile',
]);

function hasBytes(bytes: Uint8Array, prefix: number[]): boolean {
  if (bytes.length < prefix.length) return false;
  return prefix.every((b, idx) => bytes[idx] === b);
}

function asciiAt(bytes: Uint8Array, offset: number, len: number): string {
  if (bytes.length < offset + len) return '';
  let out = '';
  for (let i = 0; i < len; i += 1) {
    out += String.fromCharCode(bytes[offset + i]);
  }
  return out;
}

function sniffZipOfficeKind(bytes: Uint8Array): 'docx' | 'xlsx' | 'pptx' | 'zip' {
  const slice = bytes.subarray(0, Math.min(bytes.length, 65536));
  const ascii = new TextDecoder('latin1').decode(slice);
  if (ascii.includes('word/document.xml') || ascii.includes('word/')) {
    return 'docx';
  }
  if (ascii.includes('xl/workbook.xml') || ascii.includes('xl/')) {
    return 'xlsx';
  }
  if (ascii.includes('ppt/presentation.xml') || ascii.includes('ppt/')) {
    return 'pptx';
  }
  if (ascii.includes('opendocument.spreadsheet')) {
    return 'xlsx';
  }
  if (ascii.includes('opendocument.text')) {
    return 'docx';
  }
  return 'zip';
}

export function sniffTextKind(text: string): FileKind {
  const head = text.slice(0, 32768);
  const trimmedHead = head.trim();
  if (!trimmedHead) return 'code';

  // SVG XML
  if (/^(?:<\?xml[\s\S]{0,200}?\?>\s*)?<svg[\s>]/i.test(trimmedHead)) {
    return 'image';
  }

  // RTF document
  if (trimmedHead.startsWith('{\\rtf')) {
    return 'docx';
  }

  // Calendar / vCard
  if (/^BEGIN:VCALENDAR\b/im.test(trimmedHead) || /^BEGIN:VCARD\b/im.test(trimmedHead)) {
    return 'record';
  }

  // RFC 5322 Email (.eml)
  if (
    /^(?:From|Return-Path|Delivered-To|MIME-Version|Message-ID):/m.test(trimmedHead) &&
    /^(?:Subject|Date):/m.test(trimmedHead) &&
    /^To:/m.test(trimmedHead)
  ) {
    return 'record';
  }

  // JSON check (capped at 2 MB so giant blobs don't stall)
  if (text.length <= 2_000_000) {
    const trimmed = text.trim();
    if (
      (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
      (trimmed.startsWith('[') && trimmed.endsWith(']'))
    ) {
      try {
        JSON.parse(trimmed);
        return 'json';
      } catch {
        // Check JSONL below
      }
    }
  }

  // JSONL check
  const lines = trimmedHead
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

  // Log detection
  const logLineRegex =
    /^(?:\[?\d{4}[-/]\d{2}[-/]\d{2}[T\s]\d{2}:\d{2}:\d{2}|\d{2}:\d{2}:\d{2}|\s*\[(FATAL|ERROR|WARN|WARNING|INFO|DEBUG|TRACE)\]|.*\b(FATAL|ERROR|WARN|INFO|DEBUG)\b)/i;
  const logHits = lines.filter((l) => logLineRegex.test(l)).length;
  if (lines.length > 0 && logHits / lines.length >= 0.4) {
    return 'log';
  }

  // Delimited table detection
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
  if (mdRegex.test(trimmedHead)) {
    return 'markdown';
  }

  return 'code';
}

export function detectCodeLanguage(filename: string): string {
  const lower = filename.toLowerCase();
  const base = lower.split('/').pop() ?? lower;
  if (base === 'dockerfile' || base.startsWith('dockerfile.')) return 'dockerfile';
  if (base === 'makefile' || base === 'gnumakefile') return 'makefile';
  if (base === 'cmakelists.txt') return 'cmake';
  if (base === 'jenkinsfile' || base.endsWith('.gradle')) return 'groovy';
  if (base.startsWith('.env') || base === '.editorconfig' || base === '.npmrc') return 'ini';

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
    case 'tf':
    case 'hcl':
      return 'ini';
    case 'xml':
    case 'xsd':
    case 'xsl':
    case 'plist':
    case 'rss':
    case 'atom':
    case 'html':
    case 'htm':
    case 'xhtml':
    case 'svg':
    case 'vue':
    case 'svelte':
      return 'xml';
    case 'css':
      return 'css';
    case 'scss':
    case 'sass':
      return 'scss';
    case 'less':
      return 'less';
    case 'js':
    case 'jsx':
    case 'mjs':
    case 'cjs':
      return 'javascript';
    case 'ts':
    case 'tsx':
    case 'prisma':
      return 'typescript';
    case 'py':
    case 'pyi':
      return 'python';
    case 'go':
      return 'go';
    case 'rs':
      return 'rust';
    case 'java':
      return 'java';
    case 'kt':
    case 'kts':
      return 'kotlin';
    case 'swift':
      return 'swift';
    case 'scala':
      return 'scala';
    case 'dart':
      return 'dart';
    case 'lua':
      return 'lua';
    case 'r':
      return 'r';
    case 'pl':
      return 'perl';
    case 'php':
      return 'php';
    case 'rb':
      return 'ruby';
    case 'ex':
    case 'exs':
      return 'elixir';
    case 'hs':
      return 'haskell';
    case 'groovy':
      return 'groovy';
    case 'c':
    case 'h':
      return 'c';
    case 'cpp':
    case 'cc':
    case 'cxx':
    case 'hpp':
      return 'cpp';
    case 'cs':
      return 'csharp';
    case 'sh':
    case 'bash':
    case 'zsh':
    case 'fish':
    case 'gitignore':
    case 'gitattributes':
    case 'dockerignore':
      return 'bash';
    case 'ps1':
      return 'powershell';
    case 'bat':
    case 'cmd':
      return 'dos';
    case 'sql':
      return 'sql';
    case 'graphql':
    case 'gql':
      return 'graphql';
    case 'proto':
      return 'protobuf';
    case 'mk':
      return 'makefile';
    case 'cmake':
      return 'cmake';
    case 'tex':
    case 'bib':
      return 'latex';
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
    case 'mdx':
      return 'markdown';
    default:
      return 'plaintext';
  }
}

export function getMimeType(filename: string, kind: FileKind): string {
  const ext = (filename.split('/').pop() ?? '').toLowerCase().split('.').pop() ?? '';
  switch (ext) {
    case 'pdf':
      return 'application/pdf';
    case 'png':
      return 'image/png';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'gif':
      return 'image/gif';
    case 'webp':
      return 'image/webp';
    case 'bmp':
      return 'image/bmp';
    case 'ico':
      return 'image/x-icon';
    case 'avif':
      return 'image/avif';
    case 'svg':
      return 'image/svg+xml';
    case 'mp3':
      return 'audio/mpeg';
    case 'wav':
      return 'audio/wav';
    case 'ogg':
      return 'audio/ogg';
    case 'm4a':
      return 'audio/mp4';
    case 'flac':
      return 'audio/flac';
    case 'aac':
      return 'audio/aac';
    case 'opus':
      return 'audio/opus';
    case 'mp4':
    case 'm4v':
      return 'video/mp4';
    case 'webm':
      return 'video/webm';
    case 'mov':
      return 'video/quicktime';
    case 'ogv':
      return 'video/ogg';
    case 'html':
    case 'htm':
      return 'text/html;charset=utf-8';
    case 'csv':
      return 'text/csv;charset=utf-8';
    case 'json':
      return 'application/json;charset=utf-8';
    case 'zip':
      return 'application/zip';
    default:
      if (kind === 'pdf') return 'application/pdf';
      if (kind === 'image') return 'image/png';
      if (kind === 'audio') return 'audio/mpeg';
      if (kind === 'video') return 'video/mp4';
      return 'application/octet-stream';
  }
}

export function detectFileKind(name: string, buffer: ArrayBuffer): {
  kind: FileKind;
  detectedEncoding: string;
} {
  const bytes = new Uint8Array(buffer);
  const head = bytes.subarray(0, Math.min(bytes.length, 65536));
  const baseName = name.split('/').pop()?.toLowerCase() ?? '';
  const ext = baseName.includes('.') ? baseName.split('.').pop() ?? '' : '';

  // PDF magic bytes (%PDF-)
  const pdfHead = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, 1024)));
  if (pdfHead.includes('%PDF-')) {
    return { kind: 'pdf', detectedEncoding: 'PDF' };
  }

  // Image magic bytes
  if (
    hasBytes(head, [0x89, 0x50, 0x4e, 0x47]) ||
    hasBytes(head, [0xff, 0xd8, 0xff]) ||
    hasBytes(head, [0x47, 0x49, 0x46, 0x38]) ||
    hasBytes(head, [0x00, 0x00, 0x01, 0x00]) ||
    (hasBytes(head, [0x42, 0x4d]) && ext === 'bmp') ||
    (asciiAt(head, 0, 4) === 'RIFF' && asciiAt(head, 8, 4) === 'WEBP') ||
    (asciiAt(head, 4, 4) === 'ftyp' &&
      (asciiAt(head, 8, 4) === 'avif' || asciiAt(head, 8, 4) === 'avis'))
  ) {
    return { kind: 'image', detectedEncoding: 'Binary' };
  }

  // Video & Audio magic bytes
  if (hasBytes(head, [0x1a, 0x45, 0xdf, 0xa3])) {
    return { kind: 'video', detectedEncoding: 'Binary' };
  }
  if (asciiAt(head, 4, 4) === 'ftyp') {
    const major = asciiAt(head, 8, 4).toUpperCase();
    if (ext === 'm4a' || major === 'M4A ' || major === 'M4B ') {
      return { kind: 'audio', detectedEncoding: 'Binary' };
    }
    return { kind: 'video', detectedEncoding: 'Binary' };
  }
  if (
    asciiAt(head, 0, 3) === 'ID3' ||
    asciiAt(head, 0, 4) === 'fLaC' ||
    (asciiAt(head, 0, 4) === 'RIFF' && asciiAt(head, 8, 4) === 'WAVE') ||
    (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0 && (ext === 'mp3' || ext === 'aac'))
  ) {
    return { kind: 'audio', detectedEncoding: 'Binary' };
  }
  if (asciiAt(head, 0, 4) === 'OggS') {
    return { kind: ext === 'ogv' ? 'video' : 'audio', detectedEncoding: 'Binary' };
  }

  // OLE2 (.doc)
  if (hasBytes(head, [0xd0, 0xcf, 0x11, 0xe0])) {
    return { kind: 'doc', detectedEncoding: 'Binary OLE2' };
  }

  // ZIP / OOXML / ODF
  if (
    hasBytes(head, [0x50, 0x4b, 0x03, 0x04]) ||
    hasBytes(head, [0x50, 0x4b, 0x05, 0x06])
  ) {
    if (ext === 'docx' || ext === 'odt') return { kind: 'docx', detectedEncoding: 'ZIP Container' };
    if (ext === 'xlsx' || ext === 'xlsm' || ext === 'ods') {
      return { kind: 'xlsx', detectedEncoding: 'ZIP Container' };
    }
    if (ext === 'pptx') return { kind: 'pptx', detectedEncoding: 'ZIP Container' };
    if (ext === 'zip') return { kind: 'zip', detectedEncoding: 'ZIP Archive' };
    const zipKind = sniffZipOfficeKind(head);
    return {
      kind: zipKind,
      detectedEncoding: zipKind === 'zip' ? 'ZIP Archive' : 'ZIP Container',
    };
  }

  // RTF header
  if (asciiAt(head, 0, 5) === '{\\rtf') {
    return { kind: 'docx', detectedEncoding: 'RTF' };
  }

  if (
    EXTENSIONLESS_TEXT_NAMES.has(baseName) ||
    baseName.startsWith('dockerfile.') ||
    baseName.startsWith('.env')
  ) {
    return { kind: 'code', detectedEncoding: detectEncodingLabel(buffer) };
  }

  if (ext && EXT_MAP[ext]) {
    const mapped = EXT_MAP[ext];
    if (
      mapped === 'docx' ||
      mapped === 'doc' ||
      mapped === 'xlsx' ||
      mapped === 'pptx' ||
      mapped === 'pdf' ||
      mapped === 'zip' ||
      mapped === 'audio' ||
      mapped === 'video' ||
      (mapped === 'image' && ext !== 'svg')
    ) {
      return {
        kind: mapped,
        detectedEncoding:
          mapped === 'zip' ? 'ZIP Archive' : mapped === 'pdf' ? 'PDF' : 'Binary',
      };
    }
    return { kind: mapped, detectedEncoding: detectEncodingLabel(buffer) };
  }

  // Unknown extension: inspect only first 64 KB sample for fast sniffing
  const sampleBuf = buffer.byteLength > 65536 ? buffer.slice(0, 65536) : buffer;
  const { text, encoding } = decodeBuffer(sampleBuf, 'auto');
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
  xlsx: { label: 'Spreadsheet (.xlsx/.ods)', shortLabel: 'XLSX', description: 'Excel and OpenDocument spreadsheets' },
  json: { label: 'JSON / JSONL', shortLabel: 'JSON', description: 'JSON and newline-delimited JSON' },
  log: { label: 'Log File', shortLabel: 'LOG', description: 'Application and system logs' },
  docx: { label: 'Document (.docx/.odt/.rtf)', shortLabel: 'DOCX', description: 'Word, OpenDocument and RTF documents' },
  doc: { label: 'Word (.doc)', shortLabel: 'DOC', description: 'Legacy Word binary documents' },
  pptx: { label: 'PowerPoint (.pptx)', shortLabel: 'PPTX', description: 'PowerPoint presentations' },
  pdf: { label: 'PDF Document', shortLabel: 'PDF', description: 'Portable Document Format' },
  markdown: { label: 'Markdown', shortLabel: 'MD', description: 'Markdown documents with math' },
  image: { label: 'Image / SVG', shortLabel: 'IMG', description: 'PNG, JPG, WebP, GIF, BMP, ICO, AVIF and SVG' },
  audio: { label: 'Audio', shortLabel: 'AUD', description: 'MP3, WAV, OGG, M4A, FLAC and AAC' },
  video: { label: 'Video', shortLabel: 'VID', description: 'MP4, WebM, MOV and OGV' },
  record: { label: 'Email / Calendar / Contact', shortLabel: 'MSG', description: 'EML, ICS and VCF structured records' },
  code: { label: 'Code / Web / Text', shortLabel: 'CODE', description: 'HTML preview, source code, config and plain text' },
  zip: { label: 'ZIP Archive', shortLabel: 'ZIP', description: 'Compressed ZIP archive (up to 50 MB)' },
};

export const VALID_FILE_KINDS: ReadonlySet<string> = new Set(Object.keys(FORMAT_META));

export const SWITCHABLE_TEXT_KINDS: FileKind[] = [
  'csv',
  'json',
  'log',
  'markdown',
  'record',
  'code',
];
