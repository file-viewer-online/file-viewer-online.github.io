import { formatBytes } from './formatBytes';
import type { SheetCellImage, XlsxSheetRaw } from './xlsxParser';

const MAX_PARQUET_ROWS = 100_000;
const UTF8_FATAL_DECODER = new TextDecoder('utf-8', { fatal: true });

function sniffImageMime(bytes: Uint8Array): string | null {
  if (bytes.byteLength < 8) return null;
  // PNG
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  // JPEG
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  // GIF87a / GIF89a
  if (
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return 'image/gif';
  }
  // WebP (RIFF....WEBP)
  if (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  // BMP
  if (bytes.byteLength >= 26 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return 'image/bmp';
  }
  // AVIF (....ftypavif / ftypavis)
  if (
    bytes.byteLength >= 12 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    if (brand === 'avif' || brand === 'avis') return 'image/avif';
  }
  // SVG text snippet
  if (bytes[0] === 0x3c) {
    const head = new TextDecoder('utf-8', { fatal: false })
      .decode(bytes.subarray(0, Math.min(bytes.byteLength, 256)))
      .trimStart();
    if (/^(?:<\?xml[\s\S]{0,160}?\?>\s*)?<svg[\s>]/i.test(head)) {
      return 'image/svg+xml';
    }
  }
  return null;
}

function tryDecodePrintableUtf8(bytes: Uint8Array): string | null {
  if (bytes.byteLength === 0) return '';
  if (bytes.byteLength > 65536) return null;
  // Reject NUL or binary control bytes quickly
  const scanLimit = Math.min(bytes.byteLength, 512);
  let ctrl = 0;
  for (let i = 0; i < scanLimit; i += 1) {
    const b = bytes[i];
    if (b === 0) return null;
    if ((b >= 1 && b <= 8) || (b >= 14 && b <= 31) || b === 127) ctrl += 1;
  }
  if (ctrl / scanLimit > 0.05) return null;
  try {
    return UTF8_FATAL_DECODER.decode(bytes);
  } catch {
    return null;
  }
}

function toUint8Array(val: unknown): Uint8Array | null {
  if (val instanceof Uint8Array) return val;
  if (val instanceof ArrayBuffer) return new Uint8Array(val);
  if (ArrayBuffer.isView(val)) {
    return new Uint8Array(val.buffer, val.byteOffset, val.byteLength);
  }
  if (Array.isArray(val) && val.length >= 8 && typeof val[0] === 'number') {
    const checkLen = Math.min(val.length, 24);
    for (let i = 0; i < checkLen; i += 1) {
      const n = val[i];
      if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > 255) {
        return null;
      }
    }
    const head = new Uint8Array(checkLen);
    for (let i = 0; i < checkLen; i += 1) head[i] = val[i] as number;
    if (sniffImageMime(head)) {
      return Uint8Array.from(val as number[]);
    }
  }
  return null;
}

function decodeDataUrlImage(str: string): SheetCellImage | null {
  const m = str.match(/^data:(image\/(?:png|jpe?g|gif|webp|bmp|avif|svg\+xml));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!m) return null;
  try {
    const raw = atob(m[2].replace(/\s+/g, ''));
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
    return { bytes, mime: m[1].toLowerCase() };
  } catch {
    return null;
  }
}

function extractEmbeddedImage(val: unknown): SheetCellImage | null {
  if (val === null || val === undefined) return null;

  // 1. Bare binary image column (Uint8Array / ArrayBuffer)
  const directBytes = toUint8Array(val);
  if (directBytes) {
    const mime = sniffImageMime(directBytes);
    if (mime) return { bytes: directBytes, mime };
    return null;
  }

  // 2. Base64 data:image/... string
  if (typeof val === 'string' && val.startsWith('data:image/')) {
    return decodeDataUrlImage(val);
  }

  // 3. Hugging Face datasets.Image / Arrow struct: { bytes: Uint8Array, path?: string }
  if (typeof val === 'object' && !Array.isArray(val) && !(val instanceof Date)) {
    const rec = val as Record<string, unknown>;
    const candidate = rec.bytes ?? rec.data ?? rec.image ?? rec.content;
    const rawBytes = toUint8Array(candidate);
    if (rawBytes) {
      const mime = sniffImageMime(rawBytes);
      if (mime) {
        let label: string | undefined;
        if (typeof rec.path === 'string' && rec.path.trim()) {
          label = rec.path.split('/').pop() ?? rec.path.trim();
        } else if (rec.path instanceof Uint8Array) {
          const decodedPath = tryDecodePrintableUtf8(rec.path);
          if (decodedPath?.trim()) {
            label = decodedPath.split('/').pop() ?? decodedPath.trim();
          }
        }
        return { bytes: rawBytes, mime, label };
      }
    }
  }

  return null;
}

function shortImageType(mime: string): string {
  const sub = mime.split('/')[1]?.toUpperCase() ?? 'IMG';
  if (sub === 'JPEG') return 'JPG';
  if (sub === 'SVG+XML') return 'SVG';
  return sub;
}

function formatImageSummary(img: SheetCellImage): string {
  const extTag = shortImageType(img.mime);
  const sizeStr = formatBytes(img.bytes.byteLength);
  return img.label ? `${img.label} (${extTag} · ${sizeStr})` : `${extTag} · ${sizeStr}`;
}

function normalizeForJson(val: unknown, depth = 0): unknown {
  if (val === null || val === undefined) return val;
  if (typeof val === 'bigint') {
    const asNum = Number(val);
    return Number.isSafeInteger(asNum) ? asNum : val.toString();
  }
  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? null : val.toISOString();
  }
  const bytes = toUint8Array(val);
  if (bytes) {
    const mime = sniffImageMime(bytes);
    if (mime) return `<${shortImageType(mime)} ${formatBytes(bytes.byteLength)}>`;
    const asText = tryDecodePrintableUtf8(bytes);
    if (asText !== null) return asText;
    return `<Binary ${formatBytes(bytes.byteLength)}>`;
  }
  if (depth >= 8) return String(val);
  if (Array.isArray(val)) {
    return val.map((item) => normalizeForJson(item, depth + 1));
  }
  if (typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      out[k] = normalizeForJson(v, depth + 1);
    }
    return out;
  }
  return val;
}

function formatParquetValue(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'bigint') return val.toString();
  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? '' : val.toISOString();
  }
  const bytes = toUint8Array(val);
  if (bytes) {
    const asText = tryDecodePrintableUtf8(bytes);
    if (asText !== null) return asText;
    const preview = Array.from(bytes.subarray(0, 12))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join(' ');
    return bytes.byteLength > 12
      ? `0x${preview}… (${formatBytes(bytes.byteLength)})`
      : `0x${preview}`;
  }
  if (typeof val === 'object') {
    try {
      return JSON.stringify(normalizeForJson(val));
    } catch {
      return String(val);
    }
  }
  return String(val);
}

export async function parseParquetWorkbook(
  buffer: ArrayBuffer,
  fileName: string
): Promise<XlsxSheetRaw[]> {
  const [{ parquetMetadataAsync, parquetReadObjects }, { compressors }] = await Promise.all([
    import('hyparquet'),
    import('hyparquet-compressors'),
  ]);

  const asyncFile = {
    byteLength: buffer.byteLength,
    slice: (start: number, end?: number) => buffer.slice(start, end),
  };

  const metadata = await parquetMetadataAsync(asyncFile);
  const totalRows = Number(metadata.num_rows ?? 0);

  const schemaCols = (metadata.schema ?? [])
    .filter((s) => s.num_children === undefined || s.num_children === 0)
    .map((s) => s.name)
    .filter((n) => n && n !== 'schema');

  // utf8: false preserves raw binary BYTE_ARRAY columns (e.g. Hugging Face image.bytes)
  // while still decoding UTF8/STRING logical-type columns into normal strings.
  const records = await parquetReadObjects({
    file: asyncFile,
    rowStart: 0,
    rowEnd: MAX_PARQUET_ROWS,
    compressors,
    utf8: false,
  });

  const headers =
    records.length > 0
      ? Object.keys(records[0])
      : schemaCols.length > 0
      ? schemaCols
      : ['(empty)'];

  const images: Record<string, SheetCellImage> = {};
  const imageColHits = new Uint32Array(headers.length);
  const rawRows: string[][] = [headers];

  for (let r = 0; r < records.length; r += 1) {
    const rec = records[r] as Record<string, unknown>;
    const rowStrings = new Array<string>(headers.length);
    for (let c = 0; c < headers.length; c += 1) {
      const val = rec[headers[c]];
      const embedded = extractEmbeddedImage(val);
      if (embedded) {
        images[`${r + 1}:${c}`] = embedded;
        imageColHits[c] += 1;
        rowStrings[c] = formatImageSummary(embedded);
      } else {
        rowStrings[c] = formatParquetValue(val);
      }
    }
    rawRows.push(rowStrings);
  }

  const hasImages = Object.keys(images).length > 0;
  let colWidths: number[] | undefined;
  if (hasImages) {
    colWidths = headers.map((h, c) => {
      if (imageColHits[c] > 0) return 190;
      const sample = rawRows.slice(1, 25).map((row) => (row[c] ?? '').length);
      const maxLen = Math.max(h.length, ...sample, 8);
      return Math.min(340, Math.max(110, Math.round(maxLen * 7.8 + 26)));
    });
  }

  const banners: string[] = [];
  if (totalRows > MAX_PARQUET_ROWS) {
    banners.push(
      `Showing first ${MAX_PARQUET_ROWS.toLocaleString('en-US')} of ${totalRows.toLocaleString('en-US')} rows in ${fileName}`
    );
  }

  return [
    {
      name: 'Parquet Table',
      rawRows,
      banners: banners.length > 0 ? banners : undefined,
      colWidths,
      images: hasImages ? images : undefined,
    },
  ];
}
