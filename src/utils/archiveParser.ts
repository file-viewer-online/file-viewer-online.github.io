import type { FileKind } from '../types';
import { validateFilePreRead } from './fileGuard';

const MAX_DECOMPRESSED_BYTES = 250 * 1024 * 1024;

export class ArchivePasswordRequiredError extends Error {
  constructor(message = 'This archive is password-protected.') {
    super(message);
    this.name = 'ArchivePasswordRequiredError';
  }
}

export interface ArchiveEntryMeta {
  path: string;
  baseName: string;
  size: number;
  compressedSize?: number;
  inferredKind: FileKind;
  canOpen: boolean;
  openDisabledReason?: string;
}

export interface LoadedArchive {
  archiveType:
    | 'zip'
    | 'skill'
    | 'tar'
    | 'tar.gz'
    | 'gz'
    | '7z'
    | 'rar'
    | 'tar.bz2'
    | 'bz2'
    | 'tar.xz'
    | 'xz'
    | 'tar.zst'
    | 'zst'
    | 'cab';
  entries: ArchiveEntryMeta[];
  skillMdPath?: string;
  extractEntry: (path: string) => Promise<ArrayBuffer>;
  dispose?: () => void;
}

export function inferKindFromPath(path: string): FileKind {
  const lower = path.toLowerCase();
  if (
    lower.endsWith('.tar.gz') ||
    lower.endsWith('.tar.bz2') ||
    lower.endsWith('.tar.xz') ||
    lower.endsWith('.tar.zst')
  ) {
    return 'zip';
  }
  const base = lower.split('/').pop() ?? '';
  if (
    base === 'dockerfile' ||
    base.startsWith('dockerfile.') ||
    base === 'makefile' ||
    base.startsWith('.env')
  ) {
    return 'code';
  }
  const ext = base.includes('.') ? base.split('.').pop() ?? '' : '';
  switch (ext) {
    case 'csv':
    case 'tsv':
    case 'tab':
      return 'csv';
    case 'xlsx':
    case 'xlsm':
    case 'xls':
    case 'ods':
    case 'parquet':
      return 'xlsx';
    case 'json':
    case 'jsonl':
    case 'ndjson':
    case 'geojson':
      return 'json';
    case 'har':
      return 'har';
    case 'ipynb':
      return 'notebook';
    case 'xmind':
      return 'xmind';
    case 'epub':
    case 'mobi':
    case 'azw':
    case 'azw3':
    case 'kf8':
    case 'prc':
    case 'fb2':
      return 'epub';
    case 'srt':
    case 'vtt':
      return 'subtitle';
    case 'sqlite':
    case 'sqlite3':
    case 'db':
      return 'sqlite';
    case 'ttf':
    case 'otf':
    case 'woff':
    case 'woff2':
      return 'font';
    case '3mf':
    case 'stl':
    case 'obj':
    case 'glb':
    case 'gltf':
    case 'ply':
    case 'fbx':
    case 'usdz':
    case 'usda':
    case 'usdc':
    case 'usd':
    case 'dae':
    case '3ds':
    case 'gcode':
    case 'gco':
    case 'blend':
    case 'blend1':
    case 'blend2':
      return 'model3d';
    case 'uasset':
    case 'umap':
      return 'uasset';
    case 'gpx':
      return 'gpx';
    case 'log':
    case 'out':
    case 'err':
      return 'log';
    case 'docx':
    case 'odt':
    case 'rtf':
      return 'docx';
    case 'doc':
      return 'doc';
    case 'pptx':
      return 'pptx';
    case 'pdf':
      return 'pdf';
    case 'ofd':
      return 'ofd';
    case 'md':
    case 'markdown':
    case 'mdx':
    case 'qmd':
    case 'rmd':
      return 'markdown';
    case 'mmd':
    case 'mermaid':
      return 'mermaid';
    case 'tex':
    case 'latex':
    case 'ltx':
      return 'latex';
    case 'psd':
      return 'psd';
    case 'png':
    case 'jpg':
    case 'jpeg':
    case 'gif':
    case 'webp':
    case 'bmp':
    case 'ico':
    case 'avif':
    case 'heic':
    case 'heif':
    case 'hif':
    case 'svg':
    case 'tif':
    case 'tiff':
    case 'raw':
    case 'dng':
    case 'cr2':
    case 'cr3':
    case 'nef':
    case 'arw':
    case 'orf':
    case 'raf':
    case 'rw2':
    case 'pef':
    case 'srw':
      return 'image';
    case 'mp3':
    case 'wav':
    case 'ogg':
    case 'm4a':
    case 'flac':
    case 'aac':
    case 'opus':
      return 'audio';
    case 'mp4':
    case 'webm':
    case 'mkv':
    case 'mov':
    case 'm4v':
    case 'ogv':
    case '3gp':
    case '3g2':
    case 'avi':
    case 'divx':
    case 'flv':
    case 'f4v':
    case 'wmv':
    case 'asf':
    case 'mpg':
    case 'mpeg':
    case 'm2ts':
    case 'mts':
    case 'vob':
    case 'rm':
    case 'rmvb':
      return 'video';
    case 'eml':
    case 'mhtml':
    case 'mht':
    case 'ics':
    case 'ical':
    case 'vcf':
    case 'vcard':
      return 'record';
    case 'zip':
    case 'skill':
    case 'tar':
    case 'tgz':
    case 'gz':
    case '7z':
    case 'rar':
    case 'bz2':
    case 'tbz2':
    case 'xz':
    case 'txz':
    case 'zst':
    case 'tzst':
    case 'cab':
      return 'zip';
    case 'bin':
    case 'exe':
    case 'dll':
    case 'so':
    case 'dylib':
    case 'elf':
    case 'wasm':
    case 'class':
    case 'dex':
    case 'pyc':
    case 'pyo':
    case 'o':
    case 'a':
    case 'lib':
    case 'sys':
    case 'drv':
    case 'msi':
    case 'dmg':
    case 'pkg':
    case 'iso':
    case 'img':
    case 'vhd':
    case 'vhdx':
    case 'vmdk':
    case 'dat':
    case 'pak':
    case 'vpk':
    case 'sav':
    case 'rom':
    case 'dwg':
    case 'xlsb':
    case 'ppt':
    case 'pages':
    case 'numbers':
    case 'key':
    case 'mdb':
    case 'accdb':
    case 'ai':
    case 'indd':
    case 'sketch':
    case 'fig':
    case 'xd':
    case 'apk':
    case 'aab':
    case 'ipa':
    case 'jar':
    case 'war':
    case 'ear':
    case 'crx':
    case 'xpi':
    case 'whl':
    case 'nupkg':
      return 'binary';
    default:
      return 'code';
  }
}

async function gunzipWithLimit(
  buffer: ArrayBuffer,
  maxBytes = MAX_DECOMPRESSED_BYTES
): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('GZIP decompression is not supported in this browser.');
  }

  const ds = new DecompressionStream('gzip');
  const stream = new Blob([buffer]).stream().pipeThrough(ds);
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error(
          'Decompressed GZIP stream exceeds 250 MB browser memory limit.'
        );
      }
      chunks.push(value);
    }
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const ch of chunks) {
    out.set(ch, offset);
    offset += ch.byteLength;
  }
  return out;
}

function readTarString(bytes: Uint8Array, start: number, len: number): string {
  let end = start;
  const max = Math.min(bytes.length, start + len);
  while (end < max && bytes[end] !== 0) end += 1;
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(start, end));
}

function readTarSize(bytes: Uint8Array, start: number): number {
  if (start + 12 > bytes.length) return 0;
  // Base-256 binary encoding (GNU/star for large files)
  if ((bytes[start] & 0x80) !== 0) {
    let val = 0;
    for (let i = 1; i < 12; i += 1) {
      val = val * 256 + bytes[start + i];
    }
    return val;
  }
  const octal = readTarString(bytes, start, 12).trim();
  const parsed = parseInt(octal, 8);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function parsePaxPath(paxBytes: Uint8Array): string | null {
  const txt = new TextDecoder('utf-8', { fatal: false }).decode(paxBytes);
  const lines = txt.split('\n');
  for (const line of lines) {
    const eq = line.indexOf(' path=');
    if (eq > 0) {
      return line.slice(eq + 6);
    }
  }
  return null;
}

function parseTarBuffer(bytes: Uint8Array): {
  entries: ArchiveEntryMeta[];
  slices: Map<string, { offset: number; size: number }>;
} {
  const entries: ArchiveEntryMeta[] = [];
  const slices = new Map<string, { offset: number; size: number }>();

  let offset = 0;
  let gnuLongName: string | null = null;
  let paxPath: string | null = null;

  while (offset + 512 <= bytes.length) {
    let allZero = true;
    for (let i = 0; i < 512; i += 1) {
      if (bytes[offset + i] !== 0) {
        allZero = false;
        break;
      }
    }
    if (allZero) break;

    const rawName = readTarString(bytes, offset, 100);
    const size = readTarSize(bytes, offset + 124);
    const typeFlag = bytes[offset + 156];
    const prefix = readTarString(bytes, offset + 345, 155);

    const dataStart = offset + 512;
    const blocks = Math.ceil(size / 512);
    const nextOffset = dataStart + blocks * 512;

    if (typeFlag === 76 /* 'L' GNU LongLink */) {
      gnuLongName = readTarString(bytes, dataStart, size).replace(/\0+$/, '');
      offset = nextOffset;
      continue;
    }

    if (typeFlag === 120 /* 'x' PAX extended */) {
      paxPath = parsePaxPath(bytes.subarray(dataStart, Math.min(bytes.length, dataStart + size)));
      offset = nextOffset;
      continue;
    }

    if (typeFlag === 103 /* 'g' PAX global */) {
      offset = nextOffset;
      continue;
    }

    let fullPath = paxPath || gnuLongName || (prefix ? `${prefix}/${rawName}` : rawName);
    gnuLongName = null;
    paxPath = null;
    fullPath = fullPath.replace(/^\.\//, '');

    const isFile = typeFlag === 0 || typeFlag === 48 /* '0' */ || typeFlag === 55;
    if (
      isFile &&
      fullPath &&
      !fullPath.endsWith('/') &&
      !fullPath.startsWith('__MACOSX/') &&
      !(fullPath.split('/').pop() ?? '').startsWith('._')
    ) {
      const baseName = fullPath.split('/').pop() || fullPath;
      const safeSize = Math.max(0, Math.min(size, bytes.length - dataStart));
      const check = validateFilePreRead(baseName, safeSize);
      entries.push({
        path: fullPath,
        baseName,
        size: safeSize,
        inferredKind: inferKindFromPath(fullPath),
        canOpen: check.status !== 'block',
        openDisabledReason: check.status === 'block' ? check.reason : undefined,
      });
      slices.set(fullPath, { offset: dataStart, size: safeSize });
    }

    offset = nextOffset;
  }

  entries.sort((a, b) => a.path.localeCompare(b.path));
  return { entries, slices };
}

function findBestSkillMd(entries: ArchiveEntryMeta[]): string | undefined {
  const candidates = entries
    .filter((e) => e.baseName.toLowerCase() === 'skill.md')
    .sort((a, b) => a.path.split('/').length - b.path.split('/').length);
  return candidates[0]?.path;
}

function hasUstarMagic(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 262 &&
    String.fromCharCode(
      bytes[257],
      bytes[258],
      bytes[259],
      bytes[260],
      bytes[261]
    ) === 'ustar'
  );
}

let libarchiveInitialized = false;

interface LibarchiveCompressedFile {
  name: string;
  size: number;
  extract: () => Promise<File>;
}

async function loadWithLibarchive(
  name: string,
  buffer: ArrayBuffer,
  archiveType: LoadedArchive['archiveType'],
  password?: string
): Promise<LoadedArchive> {
  const { Archive } = await import('libarchive.js');
  if (!libarchiveInitialized) {
    const workerUrl =
      typeof window !== 'undefined'
        ? new URL('./libarchive/worker-bundle.js', window.location.href).href
        : './libarchive/worker-bundle.js';
    Archive.init({ workerUrl });
    libarchiveInitialized = true;
  }

  const archive = await Archive.open(new File([buffer], name));
  try {
    if (password) {
      await archive.usePassword(password);
    }

    const encrypted = await archive.hasEncryptedData().catch(() => null);
    if (encrypted === true && !password) {
      await archive.close().catch(() => {});
      throw new ArchivePasswordRequiredError();
    }

    const rawItems = (await archive.getFilesArray()) as Array<{
      file: LibarchiveCompressedFile | string;
      path: string;
    }>;

    const entries: ArchiveEntryMeta[] = [];
    const fileMap = new Map<string, LibarchiveCompressedFile>();
    const extractedCache = new Map<string, ArrayBuffer>();

    for (const item of rawItems) {
      if (!item.file || typeof item.file === 'string' || typeof item.file.extract !== 'function') {
        continue;
      }
      const cf = item.file;
      const relPath = `${item.path}${cf.name}`.replace(/^\.\//, '');
      if (
        !relPath ||
        relPath.endsWith('/') ||
        relPath.startsWith('__MACOSX/') ||
        cf.name.startsWith('._')
      ) {
        continue;
      }
      const size = Math.max(0, Number(cf.size) || 0);
      const check = validateFilePreRead(cf.name, size);
      fileMap.set(relPath, cf);
      entries.push({
        path: relPath,
        baseName: cf.name,
        size,
        inferredKind: inferKindFromPath(relPath),
        canOpen: check.status !== 'block',
        openDisabledReason: check.status === 'block' ? check.reason : undefined,
      });
    }

    if (entries.length === 0 && encrypted === true) {
      await archive.close().catch(() => {});
      throw new ArchivePasswordRequiredError(
        password ? 'Incorrect password or encrypted headers.' : undefined
      );
    }

    entries.sort((a, b) => a.path.localeCompare(b.path));

    return {
      archiveType,
      entries,
      skillMdPath: findBestSkillMd(entries),
      extractEntry: async (entryPath: string) => {
        const cached = extractedCache.get(entryPath);
        if (cached) return cached;
        const cf = fileMap.get(entryPath);
        if (!cf) throw new Error('Entry not found in archive');
        try {
          const file = await cf.extract();
          const ab = await file.arrayBuffer();
          extractedCache.set(entryPath, ab);
          return ab;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err ?? '');
          if (/passphrase|password|encrypt|wrong/i.test(msg)) {
            throw new ArchivePasswordRequiredError(
              password ? 'Incorrect archive password.' : 'Password required to decrypt entry.'
            );
          }
          throw err;
        }
      },
      dispose: () => {
        void archive.close().catch(() => {});
      },
    };
  } catch (err) {
    await archive.close().catch(() => {});
    throw err;
  }
}

export async function loadArchive(
  name: string,
  buffer: ArrayBuffer,
  password?: string
): Promise<LoadedArchive> {
  const lower = name.toLowerCase();
  const head = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 512));

  const is7z =
    (head.length >= 6 &&
      head[0] === 0x37 &&
      head[1] === 0x7a &&
      head[2] === 0xbc &&
      head[3] === 0xaf &&
      head[4] === 0x27 &&
      head[5] === 0x1c) ||
    lower.endsWith('.7z');

  const isRar =
    (head.length >= 4 &&
      head[0] === 0x52 &&
      head[1] === 0x61 &&
      head[2] === 0x72 &&
      head[3] === 0x21) ||
    lower.endsWith('.rar');

  const isBzip2 =
    (head.length >= 3 && head[0] === 0x42 && head[1] === 0x5a && head[2] === 0x68) ||
    lower.endsWith('.tar.bz2') ||
    lower.endsWith('.tbz2') ||
    lower.endsWith('.bz2');

  const isXz =
    (head.length >= 6 &&
      head[0] === 0xfd &&
      head[1] === 0x37 &&
      head[2] === 0x7a &&
      head[3] === 0x58 &&
      head[4] === 0x5a &&
      head[5] === 0x00) ||
    lower.endsWith('.tar.xz') ||
    lower.endsWith('.txz') ||
    lower.endsWith('.xz');

  const isZstd =
    (head.length >= 4 &&
      head[0] === 0x28 &&
      head[1] === 0xb5 &&
      head[2] === 0x2f &&
      head[3] === 0xfd) ||
    lower.endsWith('.tar.zst') ||
    lower.endsWith('.tzst') ||
    lower.endsWith('.zst');

  const isCab =
    (head.length >= 8 &&
      head[0] === 0x4d &&
      head[1] === 0x53 &&
      head[2] === 0x43 &&
      head[3] === 0x46 &&
      head[4] === 0 &&
      head[5] === 0 &&
      head[6] === 0 &&
      head[7] === 0) ||
    lower.endsWith('.cab');

  const isGzip = head.length >= 2 && head[0] === 0x1f && head[1] === 0x8b;
  const isUstarTar = hasUstarMagic(head);

  // Zstandard fast path via bundled fzstd
  if (isZstd && !isGzip && !isUstarTar) {
    const { decompress } = await import('fzstd');
    const decompressed = decompress(new Uint8Array(buffer));
    if (decompressed.byteLength > MAX_DECOMPRESSED_BYTES) {
      throw new Error('Decompressed Zstandard stream exceeds 250 MB browser memory limit.');
    }
    const tar = lower.endsWith('.tar.zst') || lower.endsWith('.tzst') || hasUstarMagic(decompressed);
    if (tar) {
      const { entries, slices } = parseTarBuffer(decompressed);
      return {
        archiveType: 'tar.zst',
        entries,
        skillMdPath: findBestSkillMd(entries),
        extractEntry: async (path) => {
          const sl = slices.get(path);
          if (!sl) throw new Error('Entry not found in archive');
          return decompressed.slice(sl.offset, sl.offset + sl.size).buffer;
        },
      };
    }

    const base =
      (name.split('/').pop() ?? 'decompressed.bin')
        .replace(/\.tzst$/i, '.tar')
        .replace(/\.zst$/i, '') || 'decompressed.bin';
    const check = validateFilePreRead(base, decompressed.byteLength);
    return {
      archiveType: 'zst',
      entries: [
        {
          path: base,
          baseName: base,
          size: decompressed.byteLength,
          compressedSize: buffer.byteLength,
          inferredKind: inferKindFromPath(base),
          canOpen: check.status !== 'block',
          openDisabledReason: check.status === 'block' ? check.reason : undefined,
        },
      ],
      extractEntry: async () =>
        decompressed.buffer.slice(
          decompressed.byteOffset,
          decompressed.byteOffset + decompressed.byteLength
        ) as ArrayBuffer,
    };
  }

  // 7z, RAR, BZIP2, XZ, CAB via libarchive.js WASM worker
  if (is7z || isRar || isBzip2 || isXz || isCab) {
    const type: LoadedArchive['archiveType'] = is7z
      ? '7z'
      : isRar
      ? 'rar'
      : isCab
      ? 'cab'
      : isBzip2
      ? lower.endsWith('.tar.bz2') || lower.endsWith('.tbz2')
        ? 'tar.bz2'
        : 'bz2'
      : lower.endsWith('.tar.xz') || lower.endsWith('.txz')
      ? 'tar.xz'
      : 'xz';

    try {
      return await loadWithLibarchive(name, buffer, type, password);
    } catch (err) {
      if (err instanceof ArchivePasswordRequiredError) throw err;
      const msg = err instanceof Error ? err.message : String(err ?? '');
      if ((type === 'bz2' || type === 'xz') && /unrecognized archive format/i.test(msg)) {
        throw new Error(
          `Single-file .${type} streams without a .tar container are not supported — package as .tar.${type}, .7z, .zip, or .zst.`
        );
      }
      throw err;
    }
  }

  if (isGzip || lower.endsWith('.gz') || lower.endsWith('.tgz')) {
    const decompressed = await gunzipWithLimit(buffer);
    if (lower.endsWith('.tar.gz') || lower.endsWith('.tgz') || hasUstarMagic(decompressed)) {
      const { entries, slices } = parseTarBuffer(decompressed);
      return {
        archiveType: 'tar.gz',
        entries,
        skillMdPath: findBestSkillMd(entries),
        extractEntry: async (path) => {
          const sl = slices.get(path);
          if (!sl) throw new Error('Entry not found in archive');
          return decompressed.slice(sl.offset, sl.offset + sl.size).buffer;
        },
      };
    }

    const rawBase =
      (name.split('/').pop() ?? 'decompressed.txt').replace(/\.gz$/i, '') || 'decompressed.txt';
    const check = validateFilePreRead(rawBase, decompressed.byteLength);
    return {
      archiveType: 'gz',
      entries: [
        {
          path: rawBase,
          baseName: rawBase,
          size: decompressed.byteLength,
          compressedSize: buffer.byteLength,
          inferredKind: inferKindFromPath(rawBase),
          canOpen: check.status !== 'block',
          openDisabledReason: check.status === 'block' ? check.reason : undefined,
        },
      ],
      extractEntry: async () =>
        decompressed.buffer.slice(
          decompressed.byteOffset,
          decompressed.byteOffset + decompressed.byteLength
        ) as ArrayBuffer,
    };
  }

  if (isUstarTar || lower.endsWith('.tar')) {
    const bytes = new Uint8Array(buffer);
    const { entries, slices } = parseTarBuffer(bytes);
    return {
      archiveType: 'tar',
      entries,
      skillMdPath: findBestSkillMd(entries),
      extractEntry: async (path) => {
        const sl = slices.get(path);
        if (!sl) throw new Error('Entry not found in archive');
        return buffer.slice(sl.offset, sl.offset + sl.size);
      },
    };
  }

  // ZIP / .skill container
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(buffer);
  const entries: ArchiveEntryMeta[] = [];

  zip.forEach((relPath, file) => {
    if (file.dir || relPath.startsWith('__MACOSX/')) return;
    const baseName = relPath.split('/').pop() || relPath;
    if (baseName.startsWith('._')) return;

    const internal = file as unknown as {
      _data?: { uncompressedSize?: number; compressedSize?: number };
    };
    const size = Math.max(0, internal._data?.uncompressedSize ?? 0);
    const compressedSize = Math.max(0, internal._data?.compressedSize ?? 0);
    const check = validateFilePreRead(baseName, size);

    entries.push({
      path: relPath,
      baseName,
      size,
      compressedSize,
      inferredKind: inferKindFromPath(relPath),
      canOpen: check.status !== 'block',
      openDisabledReason: check.status === 'block' ? check.reason : undefined,
    });
  });

  entries.sort((a, b) => a.path.localeCompare(b.path));

  return {
    archiveType: lower.endsWith('.skill') ? 'skill' : 'zip',
    entries,
    skillMdPath: findBestSkillMd(entries),
    extractEntry: async (path) => {
      const file = zip.file(path);
      if (!file) throw new Error('Entry not found in ZIP archive');
      return file.async('arraybuffer');
    },
  };
}
