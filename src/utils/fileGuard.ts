import { formatBytes } from './formatBytes';

export const MAX_BATCH_FILES = 20;
export const MAX_ZIP_BYTES = 50 * 1024 * 1024;
export const MAX_DOC_TEXT_BYTES = 40 * 1024 * 1024;
export const MAX_PDF_IMAGE_BYTES = 80 * 1024 * 1024;
export const MAX_MEDIA_BYTES = 150 * 1024 * 1024;

export type FileValidationResult = { ok: true } | { ok: false; reason: string };

const BLOCKED_EXEC_EXTS = new Set([
  'exe',
  'msi',
  'msp',
  'com',
  'scr',
  'cpl',
  'dll',
  'sys',
  'drv',
  'ocx',
  'so',
  'dylib',
  'a',
  'o',
  'obj',
  'lib',
  'bin',
  'elf',
  'wasm',
  'class',
  'pyc',
  'pyo',
  'dmg',
  'pkg',
  'app',
  'apk',
  'aab',
  'ipa',
  'deb',
  'rpm',
  'appimage',
  'iso',
  'img',
  'vhd',
  'vhdx',
  'vmdk',
  'toast',
  'lnk',
  'pif',
  'gadget',
  'jar',
  'war',
  'ear',
  'crx',
  'xpi',
  'whl',
  'egg',
  'nupkg',
]);

const BLOCKED_ARCHIVE_EXTS = new Set([
  'rar',
  '7z',
  'tar',
  'gz',
  'tgz',
  'bz2',
  'tbz2',
  'xz',
  'txz',
  'zst',
  'lz4',
  'lz',
  'lzma',
  'cab',
  'arj',
  'lzh',
]);

const BLOCKED_LEGACY_OFFICE_EXTS = new Set([
  'xls',
  'xlsb',
  'ppt',
  'pages',
  'numbers',
  'key',
]);

const BLOCKED_PROPRIETARY_EXTS = new Set([
  'sqlite',
  'sqlite3',
  'db',
  'mdb',
  'accdb',
  'psd',
  'ai',
  'indd',
  'sketch',
  'fig',
  'xd',
  'blend',
  'fbx',
  'unitypackage',
  'torrent',
  'dat',
  'pak',
  'vpk',
  'sav',
  'rom',
  'nes',
  'gba',
  'nds',
  'ds_store',
]);

const MEDIA_EXTS = new Set([
  'mp3',
  'wav',
  'ogg',
  'm4a',
  'flac',
  'aac',
  'opus',
  'mp4',
  'webm',
  'mov',
  'm4v',
  'ogv',
]);

const PDF_RASTER_EXTS = new Set([
  'pdf',
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'bmp',
  'ico',
  'avif',
]);

const ALLOWED_ZIP_CONTAINER_EXTS = new Set([
  'zip',
  'docx',
  'xlsx',
  'xlsm',
  'pptx',
  'ods',
  'odt',
]);

function getBaseAndExt(name: string): { base: string; ext: string } {
  const base = (name.split('/').pop() ?? name).toLowerCase().trim();
  const ext = base.includes('.') ? base.split('.').pop() ?? '' : '';
  return { base, ext };
}

function getSizeCapForName(name: string): { limit: number; category: string } {
  const { ext } = getBaseAndExt(name);
  if (ext === 'zip') {
    return { limit: MAX_ZIP_BYTES, category: '.zip archives' };
  }
  if (MEDIA_EXTS.has(ext)) {
    return { limit: MAX_MEDIA_BYTES, category: 'audio/video files' };
  }
  if (PDF_RASTER_EXTS.has(ext)) {
    return { limit: MAX_PDF_IMAGE_BYTES, category: 'PDF/image files' };
  }
  return { limit: MAX_DOC_TEXT_BYTES, category: 'text/document files' };
}

function matchBytesAt(bytes: Uint8Array, offset: number, sig: number[]): boolean {
  if (bytes.length < offset + sig.length) return false;
  for (let i = 0; i < sig.length; i += 1) {
    if (bytes[offset + i] !== sig[i]) return false;
  }
  return true;
}

function asciiAt(bytes: Uint8Array, offset: number, len: number): string {
  if (bytes.length < offset + len) return '';
  let out = '';
  for (let i = 0; i < len; i += 1) {
    out += String.fromCharCode(bytes[offset + i]);
  }
  return out;
}

function hasPdfHeader(bytes: Uint8Array): boolean {
  const limit = Math.min(bytes.length, 1024);
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, limit));
  return head.includes('%PDF-');
}

function hasSupportedBinaryMagic(bytes: Uint8Array, ext: string): boolean {
  if (hasPdfHeader(bytes)) return true;

  // Images
  if (matchBytesAt(bytes, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return true; // PNG
  if (matchBytesAt(bytes, 0, [0xff, 0xd8, 0xff])) return true; // JPEG
  if (matchBytesAt(bytes, 0, [0x47, 0x49, 0x46, 0x38])) return true; // GIF
  if (matchBytesAt(bytes, 0, [0x00, 0x00, 0x01, 0x00])) return true; // ICO
  if (matchBytesAt(bytes, 0, [0x42, 0x4d]) && ext === 'bmp') return true; // BMP

  // RIFF (WebP / WAVE)
  if (asciiAt(bytes, 0, 4) === 'RIFF') {
    const fourcc = asciiAt(bytes, 8, 4);
    if (fourcc === 'WEBP' || fourcc === 'WAVE') return true;
  }

  // ISO BMFF (MP4 / MOV / M4A / M4V / AVIF)
  if (asciiAt(bytes, 4, 4) === 'ftyp') {
    return true;
  }

  // WebM / Matroska
  if (matchBytesAt(bytes, 0, [0x1a, 0x45, 0xdf, 0xa3])) return true;

  // Audio: MP3 (ID3 or MPEG frame sync), OGG, FLAC, AAC ADTS
  if (asciiAt(bytes, 0, 3) === 'ID3') return true;
  if (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0 && (ext === 'mp3' || ext === 'aac')) {
    return true;
  }
  if (asciiAt(bytes, 0, 4) === 'OggS') return true;
  if (asciiAt(bytes, 0, 4) === 'fLaC') return true;

  return false;
}

export function validateFilePreRead(name: string, size: number): FileValidationResult {
  const { base, ext } = getBaseAndExt(name);

  if (
    base.endsWith('.tar.gz') ||
    base.endsWith('.tar.bz2') ||
    base.endsWith('.tar.xz') ||
    base.endsWith('.tar.zst')
  ) {
    return {
      ok: false,
      reason: 'Compressed .tar archives are not supported — only .zip archives are supported.',
    };
  }

  if (base === '.ds_store' || ext === 'ds_store') {
    return { ok: false, reason: 'System metadata files are not supported.' };
  }

  if (ext && BLOCKED_EXEC_EXTS.has(ext)) {
    return {
      ok: false,
      reason: `Executables, installers, and binary packages (.${ext}) are not supported.`,
    };
  }

  if (ext && BLOCKED_ARCHIVE_EXTS.has(ext)) {
    return {
      ok: false,
      reason: `Unsupported archive format (.${ext}) — only .zip archives are supported.`,
    };
  }

  if (ext && BLOCKED_LEGACY_OFFICE_EXTS.has(ext)) {
    return {
      ok: false,
      reason: `Legacy .${ext} files are not supported — save as .xlsx, .pptx, or .ods to view.`,
    };
  }

  if (ext && BLOCKED_PROPRIETARY_EXTS.has(ext)) {
    return {
      ok: false,
      reason: `Proprietary binary files (.${ext}) are not supported.`,
    };
  }

  const { limit, category } = getSizeCapForName(name);
  if (size > limit) {
    return {
      ok: false,
      reason: `File too large (${formatBytes(size)}) — max ${formatBytes(limit)} for ${category}.`,
    };
  }

  return { ok: true };
}

export function validateFileHeader(name: string, headBytes: Uint8Array): FileValidationResult {
  const { ext } = getBaseAndExt(name);
  if (headBytes.length === 0) return { ok: true };

  // Executables & object binaries
  if (matchBytesAt(headBytes, 0, [0x7f, 0x45, 0x4c, 0x46])) {
    return { ok: false, reason: 'ELF executables are not supported.' };
  }
  if (
    matchBytesAt(headBytes, 0, [0xfe, 0xed, 0xfa, 0xce]) ||
    matchBytesAt(headBytes, 0, [0xfe, 0xed, 0xfa, 0xcf]) ||
    matchBytesAt(headBytes, 0, [0xce, 0xfa, 0xed, 0xfe]) ||
    matchBytesAt(headBytes, 0, [0xcf, 0xfa, 0xed, 0xfe]) ||
    matchBytesAt(headBytes, 0, [0xca, 0xfe, 0xba, 0xbe])
  ) {
    return { ok: false, reason: 'macOS binaries and Java class files are not supported.' };
  }
  if (matchBytesAt(headBytes, 0, [0x00, 0x61, 0x73, 0x6d])) {
    return { ok: false, reason: 'WebAssembly (.wasm) binaries are not supported.' };
  }
  if (matchBytesAt(headBytes, 0, [0x4d, 0x5a])) {
    const checkLen = Math.min(headBytes.length, 4096);
    for (let i = 0; i < checkLen; i += 1) {
      if (headBytes[i] === 0x00) {
        return { ok: false, reason: 'Windows executables (.exe/.dll) are not supported.' };
      }
    }
  }

  // Non-ZIP compressed archives & SQLite databases
  if (matchBytesAt(headBytes, 0, [0x52, 0x61, 0x72, 0x21])) {
    return { ok: false, reason: 'RAR archives are not supported — only .zip archives are supported.' };
  }
  if (matchBytesAt(headBytes, 0, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) {
    return { ok: false, reason: '7z archives are not supported — only .zip archives are supported.' };
  }
  if (matchBytesAt(headBytes, 0, [0x1f, 0x8b])) {
    return { ok: false, reason: 'GZIP archives are not supported — only .zip archives are supported.' };
  }
  if (matchBytesAt(headBytes, 0, [0x42, 0x5a, 0x68])) {
    return { ok: false, reason: 'BZIP2 archives are not supported — only .zip archives are supported.' };
  }
  if (matchBytesAt(headBytes, 0, [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00])) {
    return { ok: false, reason: 'XZ archives are not supported — only .zip archives are supported.' };
  }
  if (matchBytesAt(headBytes, 0, [0x28, 0xb5, 0x2f, 0xfd])) {
    return { ok: false, reason: 'ZSTD archives are not supported — only .zip archives are supported.' };
  }
  if (asciiAt(headBytes, 257, 5) === 'ustar') {
    return { ok: false, reason: 'TAR archives are not supported — only .zip archives are supported.' };
  }
  if (asciiAt(headBytes, 0, 15) === 'SQLite format 3') {
    return { ok: false, reason: 'SQLite database files are not supported.' };
  }

  // Legacy OLE2 container: allow .doc only
  if (matchBytesAt(headBytes, 0, [0xd0, 0xcf, 0x11, 0xe0])) {
    if (ext === 'doc') return { ok: true };
    return { ok: false, reason: 'Unsupported legacy binary container file.' };
  }

  // ZIP & OOXML/ODF containers
  if (
    matchBytesAt(headBytes, 0, [0x50, 0x4b, 0x03, 0x04]) ||
    matchBytesAt(headBytes, 0, [0x50, 0x4b, 0x05, 0x06]) ||
    matchBytesAt(headBytes, 0, [0x50, 0x4b, 0x07, 0x08])
  ) {
    if (!ext || ALLOWED_ZIP_CONTAINER_EXTS.has(ext)) {
      return { ok: true };
    }
    const ascii = new TextDecoder('latin1').decode(
      headBytes.subarray(0, Math.min(headBytes.length, 65536))
    );
    if (
      ascii.includes('word/') ||
      ascii.includes('xl/') ||
      ascii.includes('ppt/') ||
      ascii.includes('opendocument.')
    ) {
      return { ok: true };
    }
    return {
      ok: false,
      reason: `Packaged binary archives (.${ext}) are not supported — rename or use .zip.`,
    };
  }

  // Unsupported RIFF containers (e.g. .avi)
  if (asciiAt(headBytes, 0, 4) === 'RIFF') {
    const fourcc = asciiAt(headBytes, 8, 4);
    if (fourcc !== 'WEBP' && fourcc !== 'WAVE') {
      return {
        ok: false,
        reason: 'Unsupported RIFF media container — supported RIFF formats are WebP and WAV.',
      };
    }
  }

  // Known viewable binary formats (PDF, Images, Audio, Video)
  if (hasSupportedBinaryMagic(headBytes, ext)) {
    return { ok: true };
  }

  // UTF-16 BOM text files legitimately contain NUL bytes
  if (
    matchBytesAt(headBytes, 0, [0xff, 0xfe]) ||
    matchBytesAt(headBytes, 0, [0xfe, 0xff])
  ) {
    return { ok: true };
  }

  // If extension explicitly belongs to audio/video/image that lacks simple magic header (e.g. raw .aac ADTS / .avif / .opus)
  if (MEDIA_EXTS.has(ext) || PDF_RASTER_EXTS.has(ext)) {
    return { ok: true };
  }

  // Text safety check: reject raw binary blobs before rendering as text/code
  const scanLimit = Math.min(headBytes.length, 8192);
  let controlCount = 0;
  for (let i = 0; i < scanLimit; i += 1) {
    const b = headBytes[i];
    if (b === 0x00) {
      return { ok: false, reason: 'Binary files are not supported.' };
    }
    if ((b >= 1 && b <= 8) || (b >= 14 && b <= 31) || b === 127) {
      controlCount += 1;
    }
  }

  if (scanLimit >= 16 && controlCount / scanLimit > 0.12) {
    return { ok: false, reason: 'Binary files are not supported.' };
  }

  return { ok: true };
}

export function validateFileBuffer(name: string, buffer: ArrayBuffer): FileValidationResult {
  const pre = validateFilePreRead(name, buffer.byteLength);
  if (!pre.ok) return pre;
  const head = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 65536));
  return validateFileHeader(name, head);
}
