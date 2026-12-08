import type { FileKind } from '../types';
import { validateFilePreRead } from './fileGuard';

const MAX_DECOMPRESSED_BYTES = 250 * 1024 * 1024;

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
  archiveType: 'zip' | 'skill' | 'tar' | 'tar.gz' | 'gz';
  entries: ArchiveEntryMeta[];
  skillMdPath?: string;
  extractEntry: (path: string) => Promise<ArrayBuffer>;
}

export function inferKindFromPath(path: string): FileKind {
  const lower = path.toLowerCase();
  if (lower.endsWith('.tar.gz')) return 'zip';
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
    case 'md':
    case 'markdown':
    case 'mdx':
    case 'qmd':
    case 'rmd':
      return 'markdown';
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
    case 'mov':
    case 'm4v':
    case 'ogv':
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
      return 'zip';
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
    // Check for empty zero block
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
    .filter((e) => (e.baseName.toLowerCase() === 'skill.md'))
    .sort((a, b) => a.path.split('/').length - b.path.split('/').length);
  return candidates[0]?.path;
}

export async function loadArchive(name: string, buffer: ArrayBuffer): Promise<LoadedArchive> {
  const lower = name.toLowerCase();
  const head = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 512));
  const isGzip = head.length >= 2 && head[0] === 0x1f && head[1] === 0x8b;
  const isUstarTar =
    head.length >= 262 &&
    String.fromCharCode(head[257], head[258], head[259], head[260], head[261]) === 'ustar';

  if (isGzip || lower.endsWith('.gz') || lower.endsWith('.tgz')) {
    const decompressed = await gunzipWithLimit(buffer);
    const hasUstar =
      decompressed.length >= 262 &&
      String.fromCharCode(
        decompressed[257],
        decompressed[258],
        decompressed[259],
        decompressed[260],
        decompressed[261]
      ) === 'ustar';

    if (lower.endsWith('.tar.gz') || lower.endsWith('.tgz') || hasUstar) {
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

    // Single GZIP compressed file
    const rawBase = (name.split('/').pop() ?? 'decompressed.txt').replace(/\.gz$/i, '') || 'decompressed.txt';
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
