import { formatBytes } from './formatBytes';

export const MAX_BATCH_FILES = 20;

const MB = 1024 * 1024;

export interface LimitBand {
  soft: number;
  hard: number;
}

export interface DynamicLimits {
  scale: number;
  media: LimitBand;
  pdfImage: LimitBand;
  modelSqlite: LimitBand;
  archive: LimitBand;
  textDoc: LimitBand;
}

export type FileValidationResult =
  | { status: 'ok' }
  | { status: 'warn'; reason: string }
  | { status: 'block'; reason: string };

export function getDynamicLimits(): DynamicLimits {
  let scale = 1.0;

  if (typeof navigator !== 'undefined') {
    const devMem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
    if (typeof devMem === 'number' && Number.isFinite(devMem)) {
      if (devMem >= 8) scale = 1.6;
      else if (devMem >= 4) scale = 1.0;
      else if (devMem >= 2) scale = 0.75;
      else scale = 0.6;
    }
  }

  if (typeof performance !== 'undefined') {
    const perfMem = (
      performance as Performance & { memory?: { jsHeapSizeLimit?: number } }
    ).memory;
    const heapLimit = perfMem?.jsHeapSizeLimit;
    if (typeof heapLimit === 'number' && heapLimit > 0) {
      if (heapLimit < 900 * MB) {
        scale = Math.min(scale, 0.65);
      } else if (heapLimit >= 3.5 * 1024 * MB) {
        scale = Math.max(scale, 1.5);
      }
    }
  }

  if (typeof window !== 'undefined' && window.innerWidth <= 768) {
    scale = Math.min(scale, 0.75);
  }

  const clampScale = Math.min(2.0, Math.max(0.6, scale));

  return {
    scale: clampScale,
    media: {
      soft: Math.min(2048 * MB, Math.round(1024 * clampScale) * MB),
      hard: 4096 * MB,
    },
    pdfImage: {
      soft: Math.min(300 * MB, Math.round(150 * clampScale) * MB),
      hard: 500 * MB,
    },
    modelSqlite: {
      soft: Math.min(150 * MB, Math.round(80 * clampScale) * MB),
      hard: 300 * MB,
    },
    archive: {
      soft: Math.min(150 * MB, Math.round(80 * clampScale) * MB),
      hard: 300 * MB,
    },
    textDoc: {
      soft: Math.min(100 * MB, Math.round(50 * clampScale) * MB),
      hard: 250 * MB,
    },
  };
}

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
  'xlsb',
  'ppt',
  'pages',
  'numbers',
  'key',
]);

const BLOCKED_PROPRIETARY_EXTS = new Set([
  'mdb',
  'accdb',
  'ai',
  'indd',
  'sketch',
  'fig',
  'xd',
  'dwg',
  'heic',
  'heif',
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

const ARCHIVE_EXTS = new Set(['zip', 'skill', 'tar', 'tgz', 'gz']);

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
  'mkv',
  'mov',
  'm4v',
  'ogv',
  '3gp',
  '3g2',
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
  'tif',
  'tiff',
  'raw',
  'dng',
  'cr2',
  'cr3',
  'nef',
  'arw',
  'orf',
  'raf',
  'rw2',
  'pef',
  'srw',
]);

const MODEL_SQLITE_EXTS = new Set([
  'psd',
  '3mf',
  'stl',
  'obj',
  'glb',
  'gltf',
  'ply',
  'fbx',
  'usdz',
  'usda',
  'usdc',
  'usd',
  'dae',
  '3ds',
  'gcode',
  'gco',
  'blend',
  'blend1',
  'blend2',
  'uasset',
  'umap',
  'sqlite',
  'sqlite3',
  'db',
]);

const ZERO_COPY_EXTS = new Set([
  'pdf',
  'psd',
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'bmp',
  'ico',
  'avif',
  'tif',
  'tiff',
  'raw',
  'dng',
  'cr2',
  'cr3',
  'nef',
  'arw',
  'orf',
  'raf',
  'rw2',
  'pef',
  'srw',
  'mp3',
  'wav',
  'ogg',
  'm4a',
  'flac',
  'aac',
  'opus',
  'mp4',
  'webm',
  'mkv',
  'mov',
  'm4v',
  'ogv',
  '3gp',
  '3g2',
  '3mf',
  'stl',
  'obj',
  'glb',
  'gltf',
  'ply',
  'fbx',
  'usdz',
  'usda',
  'usdc',
  'usd',
  'dae',
  '3ds',
  'gcode',
  'gco',
  'blend',
  'blend1',
  'blend2',
  'uasset',
  'umap',
  'csv',
  'tsv',
]);

const FONT_EXTS = new Set(['ttf', 'otf', 'woff', 'woff2']);

const ALLOWED_ZIP_CONTAINER_EXTS = new Set([
  'zip',
  'skill',
  'xmind',
  'epub',
  '3mf',
  'usdz',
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

export function isMediaExt(name: string): boolean {
  const { ext } = getBaseAndExt(name);
  return MEDIA_EXTS.has(ext);
}

export function isZeroCopyStreamingExt(name: string): boolean {
  const { ext } = getBaseAndExt(name);
  return ZERO_COPY_EXTS.has(ext);
}

function getLimitBandForName(name: string): { band: LimitBand; category: string } {
  const limits = getDynamicLimits();
  const { base, ext } = getBaseAndExt(name);

  if (base.endsWith('.tar.gz') || ARCHIVE_EXTS.has(ext)) {
    return { band: limits.archive, category: 'archives' };
  }
  if (MEDIA_EXTS.has(ext)) {
    return { band: limits.media, category: 'audio/video files' };
  }
  if (PDF_RASTER_EXTS.has(ext)) {
    return { band: limits.pdfImage, category: 'PDF/image files' };
  }
  if (MODEL_SQLITE_EXTS.has(ext)) {
    return { band: limits.modelSqlite, category: '3D model / SQLite files' };
  }
  return { band: limits.textDoc, category: 'text/spreadsheet/document files' };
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

  // PSD (8BPS)
  if (asciiAt(bytes, 0, 4) === '8BPS') return true;

  // TIFF & Camera RAW containers (CR2, DNG, NEF, ARW, ORF, RW2, RAF)
  if (
    matchBytesAt(bytes, 0, [0x49, 0x49, 0x2a, 0x00]) ||
    matchBytesAt(bytes, 0, [0x4d, 0x4d, 0x00, 0x2a]) ||
    matchBytesAt(bytes, 0, [0x49, 0x49, 0x52, 0x4f]) ||
    matchBytesAt(bytes, 0, [0x49, 0x49, 0x55, 0x00]) ||
    asciiAt(bytes, 0, 15) === 'FUJIFILMCCD-RAW'
  ) {
    return true;
  }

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
  if (asciiAt(bytes, 4, 4) === 'ftyp') return true;

  // WebM / Matroska
  if (matchBytesAt(bytes, 0, [0x1a, 0x45, 0xdf, 0xa3])) return true;

  // Audio
  if (asciiAt(bytes, 0, 3) === 'ID3') return true;
  if (
    bytes.length >= 2 &&
    bytes[0] === 0xff &&
    (bytes[1] & 0xe0) === 0xe0 &&
    (ext === 'mp3' || ext === 'aac')
  ) {
    return true;
  }
  if (asciiAt(bytes, 0, 4) === 'OggS') return true;
  if (asciiAt(bytes, 0, 4) === 'fLaC') return true;

  // Parquet, SQLite
  if (asciiAt(bytes, 0, 4) === 'PAR1') return true;
  if (asciiAt(bytes, 0, 15) === 'SQLite format 3') return true;

  // Supported Archives: GZIP, TAR
  if (matchBytesAt(bytes, 0, [0x1f, 0x8b])) return true;
  if (asciiAt(bytes, 257, 5) === 'ustar') return true;

  // Fonts: TTF, OTF, WOFF, WOFF2
  if (
    FONT_EXTS.has(ext) ||
    matchBytesAt(bytes, 0, [0x00, 0x01, 0x00, 0x00]) ||
    asciiAt(bytes, 0, 4) === 'OTTO' ||
    asciiAt(bytes, 0, 4) === 'wOFF' ||
    asciiAt(bytes, 0, 4) === 'wOF2'
  ) {
    if (
      ext === '' ||
      FONT_EXTS.has(ext)
    ) {
      return true;
    }
  }

  // Kindle / Mobipocket PalmDB e-books (.mobi, .azw, .azw3, .kf8, .prc)
  const pdbType = asciiAt(bytes, 60, 8);
  if (pdbType === 'BOOKMOBI' || pdbType === 'TEXtREAd') return true;
  if (ext === 'mobi' || ext === 'azw' || ext === 'azw3' || ext === 'kf8' || ext === 'prc') {
    return true;
  }

  // 3D binary formats: glTF (.glb), binary FBX, USD Crate (.usdc/.usd), 3DS, Blender (.blend), PLY, binary STL
  if (asciiAt(bytes, 0, 4) === 'glTF') return true;
  if (asciiAt(bytes, 0, 18) === 'Kaydara FBX Binary') return true;
  if (asciiAt(bytes, 0, 8) === 'PXR-USDC') return true;
  if (asciiAt(bytes, 0, 7) === 'BLENDER') return true;
  if ((ext === 'blend' || ext === 'blend1' || ext === 'blend2') && matchBytesAt(bytes, 0, [0x28, 0xb5, 0x2f, 0xfd])) {
    return true;
  }
  if (ext === '3ds' && matchBytesAt(bytes, 0, [0x4d, 0x4d])) return true;
  if (
    matchBytesAt(bytes, 0, [0xc1, 0x83, 0x2a, 0x9e]) ||
    matchBytesAt(bytes, 0, [0x9e, 0x2a, 0x83, 0xc1]) ||
    ext === 'uasset' ||
    ext === 'umap'
  ) {
    return true;
  }
  if (ext === 'stl' || ext === 'ply' || ext === 'fbx' || ext === 'usdc' || ext === 'usd' || ext === '3ds') return true;

  return false;
}

export function validateFilePreRead(name: string, size: number): FileValidationResult {
  const { base, ext } = getBaseAndExt(name);

  if (
    base.endsWith('.tar.bz2') ||
    base.endsWith('.tar.xz') ||
    base.endsWith('.tar.zst')
  ) {
    return {
      status: 'block',
      reason: 'Unsupported .tar compression — supported archives are .zip, .skill, .tar, .tar.gz, and .gz.',
    };
  }

  if (base === '.ds_store' || ext === 'ds_store') {
    return { status: 'block', reason: 'System metadata files are not supported.' };
  }

  if (ext && BLOCKED_EXEC_EXTS.has(ext)) {
    return {
      status: 'block',
      reason: `Executables, installers, and compiled packages (.${ext}) are not supported.`,
    };
  }

  if (ext && BLOCKED_ARCHIVE_EXTS.has(ext)) {
    return {
      status: 'block',
      reason: `Unsupported archive format (.${ext}) — supported archives are .zip, .skill, .tar, .tar.gz, and .gz.`,
    };
  }

  if (ext && BLOCKED_LEGACY_OFFICE_EXTS.has(ext)) {
    return {
      status: 'block',
      reason: `Legacy .${ext} files are not supported — convert to .xlsx, .pptx, or .ods to view.`,
    };
  }

  if (ext && BLOCKED_PROPRIETARY_EXTS.has(ext)) {
    return {
      status: 'block',
      reason: `Proprietary binary files (.${ext}) are not supported.`,
    };
  }

  const { band, category } = getLimitBandForName(name);
  if (size > band.hard) {
    return {
      status: 'block',
      reason: `File exceeds safety hard limit (${formatBytes(size)} > ${formatBytes(band.hard)} for ${category}).`,
    };
  }

  if (size > band.soft) {
    return {
      status: 'warn',
      reason: `Large file (${formatBytes(size)}) exceeds recommended ${formatBytes(band.soft)} soft limit for this device and may take a moment to parse.`,
    };
  }

  return { status: 'ok' };
}

export function validateFileHeader(name: string, headBytes: Uint8Array): FileValidationResult {
  const { ext } = getBaseAndExt(name);
  if (headBytes.length === 0) return { status: 'ok' };

  // Executables & object binaries
  if (matchBytesAt(headBytes, 0, [0x7f, 0x45, 0x4c, 0x46])) {
    return { status: 'block', reason: 'ELF executables and object files are not supported.' };
  }
  if (
    matchBytesAt(headBytes, 0, [0xfe, 0xed, 0xfa, 0xce]) ||
    matchBytesAt(headBytes, 0, [0xfe, 0xed, 0xfa, 0xcf]) ||
    matchBytesAt(headBytes, 0, [0xce, 0xfa, 0xed, 0xfe]) ||
    matchBytesAt(headBytes, 0, [0xcf, 0xfa, 0xed, 0xfe]) ||
    matchBytesAt(headBytes, 0, [0xca, 0xfe, 0xba, 0xbe])
  ) {
    return { status: 'block', reason: 'macOS binaries and Java class files are not supported.' };
  }
  if (matchBytesAt(headBytes, 0, [0x00, 0x61, 0x73, 0x6d])) {
    return { status: 'block', reason: 'WebAssembly (.wasm) binaries are not supported.' };
  }
  if (matchBytesAt(headBytes, 0, [0x4d, 0x5a])) {
    const pdbType = asciiAt(headBytes, 60, 8);
    if (pdbType !== 'BOOKMOBI' && pdbType !== 'TEXtREAd') {
      const checkLen = Math.min(headBytes.length, 4096);
      for (let i = 0; i < checkLen; i += 1) {
        if (headBytes[i] === 0x00) {
          return { status: 'block', reason: 'Windows executables (.exe/.dll) are not supported.' };
        }
      }
    }
  }

  // Disguised compressed archives we cannot decode natively
  if (matchBytesAt(headBytes, 0, [0x52, 0x61, 0x72, 0x21])) {
    return { status: 'block', reason: 'RAR archives are not supported.' };
  }
  if (matchBytesAt(headBytes, 0, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) {
    return { status: 'block', reason: '7z archives are not supported.' };
  }
  if (matchBytesAt(headBytes, 0, [0x42, 0x5a, 0x68])) {
    return { status: 'block', reason: 'BZIP2 archives are not supported.' };
  }
  if (matchBytesAt(headBytes, 0, [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00])) {
    return { status: 'block', reason: 'XZ archives are not supported.' };
  }
  if (matchBytesAt(headBytes, 0, [0x28, 0xb5, 0x2f, 0xfd])) {
    if (ext === 'blend' || ext === 'blend1' || ext === 'blend2') return { status: 'ok' };
    return { status: 'block', reason: 'ZSTD archives are not supported.' };
  }

  // Legacy OLE2 container: allow .doc and .xls
  if (matchBytesAt(headBytes, 0, [0xd0, 0xcf, 0x11, 0xe0])) {
    if (ext === 'doc' || ext === 'xls') return { status: 'ok' };
    return { status: 'block', reason: 'Unsupported legacy OLE2 binary container.' };
  }

  // Distinguish Wavefront text 3D .obj vs compiled COFF binary .obj
  if (ext === 'obj') {
    const scanLen = Math.min(headBytes.length, 4096);
    for (let i = 0; i < scanLen; i += 1) {
      if (headBytes[i] === 0x00) {
        return {
          status: 'block',
          reason: 'Compiled binary .obj files are not supported — only Wavefront 3D .obj text meshes.',
        };
      }
    }
    return { status: 'ok' };
  }

  // ZIP & OOXML/ODF/EPUB/XMind/3MF/Skill containers
  if (
    matchBytesAt(headBytes, 0, [0x50, 0x4b, 0x03, 0x04]) ||
    matchBytesAt(headBytes, 0, [0x50, 0x4b, 0x05, 0x06]) ||
    matchBytesAt(headBytes, 0, [0x50, 0x4b, 0x07, 0x08])
  ) {
    if (!ext || ALLOWED_ZIP_CONTAINER_EXTS.has(ext)) {
      return { status: 'ok' };
    }
    const ascii = new TextDecoder('latin1').decode(
      headBytes.subarray(0, Math.min(headBytes.length, 65536))
    );
    if (
      ascii.includes('word/') ||
      ascii.includes('xl/') ||
      ascii.includes('ppt/') ||
      ascii.includes('opendocument.') ||
      ascii.includes('3dmodel.model') ||
      ascii.includes('content.json') ||
      ascii.includes('META-INF/container.xml')
    ) {
      return { status: 'ok' };
    }
    return {
      status: 'block',
      reason: `Packaged binary archives (.${ext}) are not supported — rename or extract as .zip.`,
    };
  }

  // Unsupported RIFF containers (e.g. .avi)
  if (asciiAt(headBytes, 0, 4) === 'RIFF') {
    const fourcc = asciiAt(headBytes, 8, 4);
    if (fourcc !== 'WEBP' && fourcc !== 'WAVE') {
      return {
        status: 'block',
        reason: 'Unsupported RIFF media container — supported RIFF formats are WebP and WAV.',
      };
    }
  }

  // Known viewable binary formats
  if (hasSupportedBinaryMagic(headBytes, ext)) {
    return { status: 'ok' };
  }

  // UTF-16 BOM text files legitimately contain NUL bytes
  if (
    matchBytesAt(headBytes, 0, [0xff, 0xfe]) ||
    matchBytesAt(headBytes, 0, [0xfe, 0xff])
  ) {
    return { status: 'ok' };
  }

  // Media & raster extensions that may lack standard magic headers at byte 0
  if (MEDIA_EXTS.has(ext) || PDF_RASTER_EXTS.has(ext)) {
    return { status: 'ok' };
  }

  // Text safety check: reject arbitrary binary blobs
  const scanLimit = Math.min(headBytes.length, 8192);
  let controlCount = 0;
  for (let i = 0; i < scanLimit; i += 1) {
    const b = headBytes[i];
    if (b === 0x00) {
      return { status: 'block', reason: 'Binary files are not supported.' };
    }
    if ((b >= 1 && b <= 8) || (b >= 14 && b <= 31) || b === 127) {
      controlCount += 1;
    }
  }

  if (scanLimit >= 16 && controlCount / scanLimit > 0.12) {
    return { status: 'block', reason: 'Binary files are not supported.' };
  }

  return { status: 'ok' };
}

export function validateFileBuffer(name: string, buffer: ArrayBuffer): FileValidationResult {
  const pre = validateFilePreRead(name, buffer.byteLength);
  if (pre.status === 'block') return pre;
  const head = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 65536));
  const hdr = validateFileHeader(name, head);
  if (hdr.status !== 'ok') return hdr;
  return pre;
}
