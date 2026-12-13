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
  binary: LimitBand;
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
      soft: 32 * 1024 * MB,
      hard: 128 * 1024 * MB,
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
    binary: {
      soft: Math.min(250 * MB, Math.round(120 * clampScale) * MB),
      hard: 500 * MB,
    },
  };
}

const ARCHIVE_EXTS = new Set([
  'zip',
  'skill',
  'tar',
  'tgz',
  'gz',
  '7z',
  'rar',
  'bz2',
  'tbz2',
  'xz',
  'txz',
  'zst',
  'tzst',
  'cab',
]);

const BINARY_EXTS = new Set([
  'bin',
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
  'elf',
  'wasm',
  'class',
  'dex',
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
  'xlsb',
  'ppt',
  'pages',
  'numbers',
  'key',
  'mdb',
  'accdb',
  'ai',
  'indd',
  'sketch',
  'fig',
  'xd',
  'dwg',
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
  'mkv',
  'mov',
  'm4v',
  'ogv',
  '3gp',
  '3g2',
  'avi',
  'divx',
  'flv',
  'f4v',
  'wmv',
  'asf',
  'mpg',
  'mpeg',
  'm2ts',
  'mts',
  'vob',
  'rm',
  'rmvb',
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
  'heic',
  'heif',
  'hif',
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
  'heic',
  'heif',
  'hif',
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
  'avi',
  'divx',
  'flv',
  'f4v',
  'wmv',
  'asf',
  'mpg',
  'mpeg',
  'm2ts',
  'mts',
  'vob',
  'rm',
  'rmvb',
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
  ...BINARY_EXTS,
]);

export const ALLOWED_ZIP_CONTAINER_EXTS = new Set([
  'zip',
  'skill',
  'xmind',
  'epub',
  'ofd',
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

function getLimitBandForName(
  name: string,
  overrideCategory?: 'binary' | 'media'
): { band: LimitBand; category: string } {
  const limits = getDynamicLimits();
  if (overrideCategory === 'media') {
    return { band: limits.media, category: 'audio/video files' };
  }
  if (overrideCategory === 'binary') {
    return { band: limits.binary, category: 'binary files' };
  }
  const { base, ext } = getBaseAndExt(name);

  if (
    base.endsWith('.tar.gz') ||
    base.endsWith('.tar.bz2') ||
    base.endsWith('.tar.xz') ||
    base.endsWith('.tar.zst') ||
    ARCHIVE_EXTS.has(ext)
  ) {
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
  if (BINARY_EXTS.has(ext)) {
    return { band: limits.binary, category: 'binary files' };
  }
  return { band: limits.textDoc, category: 'text/spreadsheet/document files' };
}

export function validateFilePreRead(
  name: string,
  size: number,
  overrideCategory?: 'binary' | 'media'
): FileValidationResult {
  const { base, ext } = getBaseAndExt(name);

  if (base === '.ds_store' || ext === 'ds_store') {
    return { status: 'block', reason: 'System metadata files are not supported.' };
  }

  const { band, category } = getLimitBandForName(name, overrideCategory);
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

export function validateFileHeader(_name: string, _headBytes: Uint8Array): FileValidationResult {
  // All file payloads are read-only; unrecognized binaries route safely to the Hex Inspector.
  return { status: 'ok' };
}

export function validateFileBuffer(name: string, buffer: ArrayBuffer): FileValidationResult {
  return validateFilePreRead(name, buffer.byteLength);
}
