import type { FileKind } from '../types';
import { decodeBuffer, detectEncodingLabel } from './encoding';

const EXT_MAP: Record<string, FileKind> = {
  // Spreadsheets & Columnar Tables
  csv: 'csv',
  tsv: 'csv',
  tab: 'csv',
  xlsx: 'xlsx',
  xlsm: 'xlsx',
  xls: 'xlsx',
  ods: 'xlsx',
  parquet: 'xlsx',

  // JSON & Structured Logs / DevTools
  json: 'json',
  jsonl: 'json',
  ndjson: 'json',
  geojson: 'json',
  har: 'har',

  // Notebooks & Mind Maps & E-Books
  ipynb: 'notebook',
  xmind: 'xmind',
  epub: 'epub',
  mobi: 'epub',
  azw: 'epub',
  azw3: 'epub',
  kf8: 'epub',
  prc: 'epub',
  fb2: 'epub',

  // Subtitles
  srt: 'subtitle',
  vtt: 'subtitle',

  // Databases
  sqlite: 'sqlite',
  sqlite3: 'sqlite',
  db: 'sqlite',

  // Fonts
  ttf: 'font',
  otf: 'font',
  woff: 'font',
  woff2: 'font',

  // 3D Models
  '3mf': 'model3d',
  stl: 'model3d',
  obj: 'model3d',
  glb: 'model3d',
  gltf: 'model3d',
  ply: 'model3d',
  fbx: 'model3d',
  usdz: 'model3d',
  usda: 'model3d',
  usdc: 'model3d',
  usd: 'model3d',
  dae: 'model3d',
  '3ds': 'model3d',
  gcode: 'model3d',
  gco: 'model3d',
  blend: 'model3d',
  blend1: 'model3d',
  blend2: 'model3d',

  // Unreal Engine Assets
  uasset: 'uasset',
  umap: 'uasset',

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
  qmd: 'markdown',
  rmd: 'markdown',

  // Images, PSD & Camera RAW
  psd: 'psd',
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  gif: 'image',
  webp: 'image',
  bmp: 'image',
  ico: 'image',
  avif: 'image',
  svg: 'image',
  tif: 'image',
  tiff: 'image',
  raw: 'image',
  dng: 'image',
  cr2: 'image',
  cr3: 'image',
  nef: 'image',
  arw: 'image',
  orf: 'image',
  raf: 'image',
  rw2: 'image',
  pef: 'image',
  srw: 'image',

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
  mkv: 'video',
  mov: 'video',
  m4v: 'video',
  ogv: 'video',
  '3gp': 'video',
  '3g2': 'video',

  // Email, Calendar, Contacts, Web Archives
  eml: 'record',
  mhtml: 'record',
  mht: 'record',
  ics: 'record',
  ical: 'record',
  vcf: 'record',
  vcard: 'record',

  // Archives & Skills
  zip: 'zip',
  skill: 'zip',
  tar: 'zip',
  tgz: 'zip',
  gz: 'zip',

  // Code, Config, Subtitles, Certificates & Plain Text
  txt: 'code',
  text: 'code',
  nfo: 'code',
  ass: 'code',
  ssa: 'code',
  lrc: 'code',
  m3u: 'code',
  m3u8: 'code',
  reg: 'code',
  lock: 'code',
  drawio: 'code',
  pem: 'code',
  crt: 'code',
  cer: 'code',
  pub: 'code',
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
  astro: 'code',
  php: 'code',
  rb: 'code',
  py: 'code',
  pyi: 'code',
  pyw: 'code',
  go: 'code',
  rs: 'code',
  java: 'code',
  kt: 'code',
  kts: 'code',
  swift: 'code',
  scala: 'code',
  dart: 'code',
  lua: 'code',
  r: 'code',
  pl: 'code',
  ex: 'code',
  exs: 'code',
  hs: 'code',
  sol: 'code',
  zig: 'code',
  c: 'code',
  h: 'code',
  cpp: 'code',
  cc: 'code',
  cxx: 'code',
  hpp: 'code',
  cs: 'code',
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

function sniffZipOfficeKind(
  bytes: Uint8Array
): 'docx' | 'xlsx' | 'pptx' | 'epub' | 'xmind' | 'model3d' | 'zip' {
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
  if (ascii.includes('application/epub+zip') || ascii.includes('META-INF/container.xml')) {
    return 'epub';
  }
  if (
    ascii.includes('3dmodel.model') ||
    ascii.includes('3D/') ||
    /\.usd[ac]?\b/i.test(ascii)
  ) {
    return 'model3d';
  }
  if (ascii.includes('content.json') && ascii.includes('metadata.json')) {
    return 'xmind';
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

  // FictionBook 2 XML e-book
  if (/^(?:<\?xml[\s\S]{0,200}?\?>\s*)?<FictionBook[\s>]/i.test(trimmedHead)) {
    return 'epub';
  }

  // RTF document
  if (trimmedHead.startsWith('{\\rtf')) {
    return 'docx';
  }

  // Subtitles (WebVTT / SubRip)
  if (/^WEBVTT(?:\s|$)/m.test(trimmedHead) || /^\d+\r?\n\d{2}:\d{2}:\d{2},\d{3}\s+-->\s+\d{2}:\d{2}:\d{2},\d{3}/m.test(trimmedHead)) {
    return 'subtitle';
  }

  // Calendar / vCard
  if (/^BEGIN:VCALENDAR\b/im.test(trimmedHead) || /^BEGIN:VCARD\b/im.test(trimmedHead)) {
    return 'record';
  }

  // RFC 5322 Email / MHTML
  if (
    /^(?:From|Return-Path|Delivered-To|MIME-Version|Message-ID):/m.test(trimmedHead) &&
    (/^(?:Subject|Date):/m.test(trimmedHead) || /^Content-Type:\s*multipart\/related/im.test(trimmedHead))
  ) {
    return 'record';
  }

  // JSON / Jupyter Notebook / HAR check (capped at 4 MB)
  if (text.length <= 4_000_000) {
    const trimmed = text.trim();
    if (
      (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
      (trimmed.startsWith('[') && trimmed.endsWith(']'))
    ) {
      try {
        const parsed = JSON.parse(trimmed) as Record<string, unknown>;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          if (Array.isArray(parsed.cells) && typeof parsed.nbformat === 'number') {
            return 'notebook';
          }
          const logObj = parsed.log as Record<string, unknown> | undefined;
          if (logObj && typeof logObj === 'object' && Array.isArray(logObj.entries)) {
            return 'har';
          }
        }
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
    case 'lock':
      return 'yaml';
    case 'toml':
    case 'ini':
    case 'conf':
    case 'cfg':
    case 'env':
    case 'properties':
    case 'tf':
    case 'hcl':
    case 'reg':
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
    case 'astro':
    case 'drawio':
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
    case 'pyw':
      return 'python';
    case 'go':
      return 'go';
    case 'rs':
    case 'sol':
    case 'zig':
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
    case 'ipynb':
    case 'har':
      return 'json';
    case 'md':
    case 'markdown':
    case 'mdx':
    case 'qmd':
    case 'rmd':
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
    case 'psd':
      return 'image/vnd.adobe.photoshop';
    case 'tif':
    case 'tiff':
      return 'image/tiff';
    case 'epub':
      return 'application/epub+zip';
    case 'mobi':
    case 'azw':
    case 'azw3':
    case 'kf8':
    case 'prc':
      return 'application/x-mobipocket-ebook';
    case 'fb2':
      return 'application/x-fictionbook+xml';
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
    case 'mkv':
      return 'video/x-matroska';
    case 'mov':
      return 'video/quicktime';
    case 'ogv':
      return 'video/ogg';
    case '3gp':
    case '3g2':
      return 'video/3gpp';
    case 'ttf':
      return 'font/ttf';
    case 'otf':
      return 'font/otf';
    case 'woff':
      return 'font/woff';
    case 'woff2':
      return 'font/woff2';
    case 'glb':
      return 'model/gltf-binary';
    case 'gltf':
      return 'model/gltf+json';
    case '3mf':
      return 'model/3mf';
    case 'stl':
      return 'model/stl';
    case 'usdz':
      return 'model/vnd.usdz+zip';
    case 'usd':
    case 'usda':
    case 'usdc':
      return 'model/vnd.usd';
    case 'dae':
      return 'model/vnd.collada+xml';
    case '3ds':
      return 'image/x-3ds';
    case 'gcode':
    case 'gco':
      return 'text/x.gcode;charset=utf-8';
    case 'blend':
    case 'blend1':
    case 'blend2':
      return 'application/x-blender';
    case 'html':
    case 'htm':
      return 'text/html;charset=utf-8';
    case 'csv':
      return 'text/csv;charset=utf-8';
    case 'json':
      return 'application/json;charset=utf-8';
    case 'zip':
    case 'skill':
      return 'application/zip';
    case 'gz':
    case 'tgz':
      return 'application/gzip';
    case 'tar':
      return 'application/x-tar';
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

  if (baseName.endsWith('.tar.gz')) {
    return { kind: 'zip', detectedEncoding: 'TAR.GZ Archive' };
  }

  // PDF magic bytes
  const pdfHead = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, 1024)));
  if (pdfHead.includes('%PDF-')) {
    return { kind: 'pdf', detectedEncoding: 'PDF' };
  }

  // Parquet / SQLite magic bytes
  if (asciiAt(head, 0, 4) === 'PAR1') {
    return { kind: 'xlsx', detectedEncoding: 'Parquet' };
  }
  if (asciiAt(head, 0, 15) === 'SQLite format 3') {
    return { kind: 'sqlite', detectedEncoding: 'SQLite 3' };
  }

  // Kindle / Mobipocket PalmDB e-books (.mobi, .azw, .azw3, .kf8, .prc)
  const pdbMagic = asciiAt(head, 60, 8);
  if (pdbMagic === 'BOOKMOBI' || pdbMagic === 'TEXtREAd') {
    const label =
      ext === 'azw3' || ext === 'kf8'
        ? 'AZW3 / KF8 Book'
        : ext === 'azw'
        ? 'Kindle AZW Book'
        : ext === 'prc'
        ? 'PRC Book'
        : 'MOBI Book';
    return { kind: 'epub', detectedEncoding: label };
  }

  // Blender (.blend / .blend1 / .blend2): raw BLENDER, Zstd (3.0+), or Gzip (2.x)
  const isBlendExt = ext === 'blend' || ext === 'blend1' || ext === 'blend2';
  if (asciiAt(head, 0, 7) === 'BLENDER') {
    return { kind: 'model3d', detectedEncoding: 'Blender Scene' };
  }
  if (isBlendExt && hasBytes(head, [0x28, 0xb5, 0x2f, 0xfd])) {
    return { kind: 'model3d', detectedEncoding: 'Blender Scene (Zstd)' };
  }
  if (isBlendExt && hasBytes(head, [0x1f, 0x8b])) {
    return { kind: 'model3d', detectedEncoding: 'Blender Scene (Gzip)' };
  }

  // Unreal Engine package (.uasset / .umap): 0x9E2A83C1 (LE) or 0xC1832A9E (BE)
  if (
    hasBytes(head, [0xc1, 0x83, 0x2a, 0x9e]) ||
    hasBytes(head, [0x9e, 0x2a, 0x83, 0xc1])
  ) {
    return { kind: 'uasset', detectedEncoding: ext === 'umap' ? 'Unreal Map' : 'Unreal Asset' };
  }

  // GZIP / TAR archives
  if (hasBytes(head, [0x1f, 0x8b])) {
    return { kind: 'zip', detectedEncoding: baseName.endsWith('.tgz') ? 'TAR.GZ Archive' : 'GZIP Archive' };
  }
  if (asciiAt(head, 257, 5) === 'ustar') {
    return { kind: 'zip', detectedEncoding: 'TAR Archive' };
  }

  // 3D binary magic bytes
  if (asciiAt(head, 0, 4) === 'glTF' || asciiAt(head, 0, 18) === 'Kaydara FBX Binary') {
    return { kind: 'model3d', detectedEncoding: '3D Binary' };
  }
  if (asciiAt(head, 0, 8) === 'PXR-USDC') {
    return { kind: 'model3d', detectedEncoding: 'USD Crate' };
  }
  if (ext === '3ds' && hasBytes(head, [0x4d, 0x4d])) {
    return { kind: 'model3d', detectedEncoding: '3DS Mesh' };
  }

  // PSD (8BPS)
  if (asciiAt(head, 0, 4) === '8BPS') {
    return { kind: 'psd', detectedEncoding: 'Photoshop PSD' };
  }

  // TIFF & Camera RAW magic bytes
  if (
    hasBytes(head, [0x49, 0x49, 0x2a, 0x00]) ||
    hasBytes(head, [0x4d, 0x4d, 0x00, 0x2a]) ||
    hasBytes(head, [0x49, 0x49, 0x52, 0x4f]) ||
    hasBytes(head, [0x49, 0x49, 0x55, 0x00]) ||
    asciiAt(head, 0, 15) === 'FUJIFILMCCD-RAW'
  ) {
    return { kind: 'image', detectedEncoding: ext ? ext.toUpperCase() : 'RAW / TIFF' };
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

  // Font magic bytes
  if (
    ext === 'ttf' ||
    ext === 'otf' ||
    ext === 'woff' ||
    ext === 'woff2' ||
    asciiAt(head, 0, 4) === 'wOFF' ||
    asciiAt(head, 0, 4) === 'wOF2' ||
    asciiAt(head, 0, 4) === 'OTTO'
  ) {
    return { kind: 'font', detectedEncoding: ext ? ext.toUpperCase() : 'Font' };
  }

  // OLE2 (.doc / .xls)
  if (hasBytes(head, [0xd0, 0xcf, 0x11, 0xe0])) {
    if (ext === 'xls') {
      return { kind: 'xlsx', detectedEncoding: 'Excel 97–2003 (.xls)' };
    }
    return { kind: 'doc', detectedEncoding: 'Binary OLE2' };
  }

  // ZIP / OOXML / ODF / EPUB / XMind / 3MF / Skill
  if (
    hasBytes(head, [0x50, 0x4b, 0x03, 0x04]) ||
    hasBytes(head, [0x50, 0x4b, 0x05, 0x06])
  ) {
    if (ext === 'docx' || ext === 'odt') return { kind: 'docx', detectedEncoding: 'ZIP Container' };
    if (ext === 'xlsx' || ext === 'xlsm' || ext === 'ods') {
      return { kind: 'xlsx', detectedEncoding: 'ZIP Container' };
    }
    if (ext === 'pptx') return { kind: 'pptx', detectedEncoding: 'ZIP Container' };
    if (ext === 'epub') return { kind: 'epub', detectedEncoding: 'EPUB Book' };
    if (ext === 'xmind') return { kind: 'xmind', detectedEncoding: 'XMind Map' };
    if (ext === '3mf') return { kind: 'model3d', detectedEncoding: '3MF Mesh' };
    if (ext === 'usdz') return { kind: 'model3d', detectedEncoding: 'USDZ Package' };
    if (ext === 'skill') return { kind: 'zip', detectedEncoding: 'Skill Package' };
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
      mapped === 'epub' ||
      mapped === 'xmind' ||
      mapped === 'sqlite' ||
      mapped === 'font' ||
      mapped === 'model3d' ||
      mapped === 'psd' ||
      mapped === 'zip' ||
      mapped === 'audio' ||
      mapped === 'video' ||
      (mapped === 'image' && ext !== 'svg')
    ) {
      return {
        kind: mapped,
        detectedEncoding:
          ext === 'parquet'
            ? 'Parquet'
            : ext === 'skill'
            ? 'Skill Package'
            : ext === 'usdz'
            ? 'USDZ Package'
            : ext === 'usda' || ext === 'usd'
            ? 'USD Scene'
            : ext === 'usdc'
            ? 'USD Crate'
            : ext === 'dae'
            ? 'Collada DAE'
            : ext === '3ds'
            ? '3DS Mesh'
            : ext === 'gcode' || ext === 'gco'
            ? 'G-Code'
            : mapped === 'zip'
            ? 'Archive'
            : mapped === 'pdf'
            ? 'PDF'
            : mapped === 'psd'
            ? 'Photoshop PSD'
            : 'Binary',
      };
    }
    return { kind: mapped, detectedEncoding: detectEncodingLabel(buffer) };
  }

  // Unknown extension: inspect only first 64 KB sample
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
  xlsx: { label: 'Spreadsheet (.xlsx/.xls/.ods/.parquet)', shortLabel: 'SHEET', description: 'Excel, OpenDocument and Parquet tables' },
  json: { label: 'JSON / JSONL', shortLabel: 'JSON', description: 'JSON and newline-delimited JSON' },
  log: { label: 'Log File', shortLabel: 'LOG', description: 'Application and system logs' },
  docx: { label: 'Document (.docx/.odt/.rtf)', shortLabel: 'DOCX', description: 'Word, OpenDocument and RTF documents' },
  doc: { label: 'Word (.doc)', shortLabel: 'DOC', description: 'Legacy Word binary documents' },
  pptx: { label: 'PowerPoint (.pptx)', shortLabel: 'PPTX', description: 'PowerPoint presentations' },
  pdf: { label: 'PDF Document', shortLabel: 'PDF', description: 'Portable Document Format' },
  epub: { label: 'E-Book (.epub/.mobi/.azw3/.fb2)', shortLabel: 'BOOK', description: 'EPUB, MOBI, AZW3/KF8 and FictionBook e-books' },
  markdown: { label: 'Markdown', shortLabel: 'MD', description: 'Markdown documents with math' },
  notebook: { label: 'Jupyter Notebook (.ipynb)', shortLabel: 'IPYNB', description: 'Jupyter code, markdown and outputs' },
  xmind: { label: 'XMind Map (.xmind)', shortLabel: 'XMIND', description: 'Interactive XMind mind maps & outlines' },
  subtitle: { label: 'Subtitles (.srt/.vtt)', shortLabel: 'SUB', description: 'SRT and WebVTT subtitle tracks' },
  har: { label: 'HTTP Archive (.har)', shortLabel: 'HAR', description: 'Browser network trace inspector' },
  sqlite: { label: 'SQLite Database', shortLabel: 'SQLITE', description: 'Local SQLite browser & query runner' },
  font: { label: 'Font Specimen', shortLabel: 'FONT', description: 'TTF, OTF, WOFF & WOFF2 font preview' },
  model3d: { label: '3D Model (.3mf/.stl/.obj/.glb/.fbx/.usdz/.dae/.3ds/.gcode/.blend)', shortLabel: '3D', description: 'Interactive Three.js 3D viewport' },
  uasset: { label: 'Unreal Asset (.uasset/.umap)', shortLabel: 'UE', description: 'Unreal Engine package inspector, thumbnails & dependencies' },
  psd: { label: 'Photoshop (.psd)', shortLabel: 'PSD', description: 'Photoshop composite preview & layer tree' },
  image: { label: 'Image / RAW / SVG', shortLabel: 'IMG', description: 'PNG, JPG, WebP, GIF, TIFF, Camera RAW and SVG' },
  audio: { label: 'Audio', shortLabel: 'AUD', description: 'MP3, WAV, OGG, M4A, FLAC and AAC' },
  video: { label: 'Video', shortLabel: 'VID', description: 'MP4, WebM, MKV, MOV and OGV' },
  record: { label: 'Email / Calendar / Contact / MHTML', shortLabel: 'MSG', description: 'EML, MHTML, ICS and VCF structured records' },
  code: { label: 'Code / Web / Text', shortLabel: 'CODE', description: 'HTML preview, source code, config and plain text' },
  zip: { label: 'Archive (.zip/.skill/.tar.gz/.gz)', shortLabel: 'ARC', description: 'ZIP, Skill, TAR, TAR.GZ & GZIP explorer' },
};

export const VALID_FILE_KINDS: ReadonlySet<string> = new Set(Object.keys(FORMAT_META));

export const SWITCHABLE_TEXT_KINDS: FileKind[] = [
  'csv',
  'json',
  'log',
  'markdown',
  'notebook',
  'subtitle',
  'har',
  'record',
  'code',
];
