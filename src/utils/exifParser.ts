export interface ExifMetadata {
  make?: string;
  model?: string;
  lens?: string;
  dateTime?: string;
  exposureTime?: string;
  fNumber?: string;
  iso?: string;
  focalLength?: string;
  software?: string;
  orientation?: number;
  cameraSummary?: string;
}

const TYPE_SIZE: Record<number, number> = {
  1: 1, // BYTE
  2: 1, // ASCII
  3: 2, // SHORT
  4: 4, // LONG
  5: 8, // RATIONAL
  7: 1, // UNDEFINED
  9: 4, // SLONG
  10: 8, // SRATIONAL
};

const ORIENTATION_LABELS: Record<number, string> = {
  1: 'Horizontal (Normal)',
  3: 'Rotated 180°',
  6: 'Rotated 90° CW',
  8: 'Rotated 270° CW',
};

export function formatExifOrientation(code: number | undefined): string | undefined {
  return code ? ORIENTATION_LABELS[code] : undefined;
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  const end = Math.min(bytes.length, offset + length);
  let out = '';
  for (let i = offset; i < end; i += 1) {
    const ch = bytes[i];
    if (ch === 0) break;
    if (ch >= 32 && ch <= 126) out += String.fromCharCode(ch);
  }
  return out.trim();
}

function parseIfd(
  view: DataView,
  bytes: Uint8Array,
  tiffStart: number,
  ifdRelOffset: number,
  le: boolean
): Map<number, string | number> {
  const out = new Map<number, string | number>();
  const dirPos = tiffStart + ifdRelOffset;
  if (dirPos + 2 > bytes.length || dirPos < tiffStart) return out;

  const entryCount = view.getUint16(dirPos, le);
  if (entryCount <= 0 || entryCount > 512) return out;

  for (let i = 0; i < entryCount; i += 1) {
    const entryPos = dirPos + 2 + i * 12;
    if (entryPos + 12 > bytes.length) break;

    const tag = view.getUint16(entryPos, le);
    const type = view.getUint16(entryPos + 2, le);
    const count = view.getUint32(entryPos + 4, le);
    const unitSize = TYPE_SIZE[type];
    if (!unitSize || count === 0 || count > 4096) continue;

    const byteLen = unitSize * count;
    const valueOffset =
      byteLen <= 4
        ? entryPos + 8
        : tiffStart + view.getUint32(entryPos + 8, le);

    if (valueOffset < tiffStart || valueOffset + byteLen > bytes.length) continue;

    if (type === 2) {
      const txt = readAscii(bytes, valueOffset, byteLen);
      if (txt) out.set(tag, txt);
    } else if (type === 3 && count >= 1) {
      out.set(tag, view.getUint16(valueOffset, le));
    } else if (type === 4 && count >= 1) {
      out.set(tag, view.getUint32(valueOffset, le));
    } else if ((type === 5 || type === 10) && count >= 1) {
      const num = type === 10 ? view.getInt32(valueOffset, le) : view.getUint32(valueOffset, le);
      const den = type === 10 ? view.getInt32(valueOffset + 4, le) : view.getUint32(valueOffset + 4, le);
      if (den !== 0) {
        out.set(tag, num / den);
      }
    }
  }

  return out;
}

function parseTiffBlock(view: DataView, bytes: Uint8Array, tiffStart: number): ExifMetadata | null {
  if (tiffStart + 8 > bytes.length) return null;

  const b0 = bytes[tiffStart];
  const b1 = bytes[tiffStart + 1];
  const le = b0 === 0x49 && b1 === 0x49;
  const be = b0 === 0x4d && b1 === 0x4d;
  if (!le && !be) return null;

  const magic = view.getUint16(tiffStart + 2, le);
  // 42 (standard TIFF/CR2/DNG/NEF/ARW) or 0x4f52 ('RO' Olympus ORF) or 85 (RW2)
  if (magic !== 42 && magic !== 0x4f52 && magic !== 85) return null;

  const ifd0Offset = view.getUint32(tiffStart + 4, le);
  const ifd0 = parseIfd(view, bytes, tiffStart, ifd0Offset, le);

  const exifPtr = ifd0.get(0x8769);
  const exifIfd =
    typeof exifPtr === 'number' && exifPtr > 0
      ? parseIfd(view, bytes, tiffStart, exifPtr, le)
      : new Map<number, string | number>();

  const make = typeof ifd0.get(0x010f) === 'string' ? (ifd0.get(0x010f) as string) : undefined;
  const model = typeof ifd0.get(0x0110) === 'string' ? (ifd0.get(0x0110) as string) : undefined;
  const software = typeof ifd0.get(0x0131) === 'string' ? (ifd0.get(0x0131) as string) : undefined;
  const orientation = typeof ifd0.get(0x0112) === 'number' ? (ifd0.get(0x0112) as number) : undefined;

  const rawDate =
    (typeof exifIfd.get(0x9003) === 'string' ? (exifIfd.get(0x9003) as string) : undefined) ??
    (typeof ifd0.get(0x0132) === 'string' ? (ifd0.get(0x0132) as string) : undefined);
  const dateTime = rawDate ? rawDate.replace(/^(\d{4}):(\d{2}):(\d{2})/, '$1-$2-$3') : undefined;

  const expVal = exifIfd.get(0x829a);
  let exposureTime: string | undefined;
  if (typeof expVal === 'number' && expVal > 0) {
    exposureTime =
      expVal < 1 ? `1/${Math.max(1, Math.round(1 / expVal))}s` : `${Number(expVal.toFixed(2))}s`;
  }

  const fVal = exifIfd.get(0x829d);
  const fNumber = typeof fVal === 'number' && fVal > 0 ? `f/${Number(fVal.toFixed(1))}` : undefined;

  const isoVal = exifIfd.get(0x8827) ?? exifIfd.get(0x8833);
  const iso = typeof isoVal === 'number' && isoVal > 0 ? `ISO ${isoVal}` : undefined;

  const flVal = exifIfd.get(0x920a);
  const focalLength =
    typeof flVal === 'number' && flVal > 0 ? `${Number(flVal.toFixed(1))}mm` : undefined;

  const lens = typeof exifIfd.get(0xa434) === 'string' ? (exifIfd.get(0xa434) as string) : undefined;

  const cameraSummary =
    make && model
      ? model.toLowerCase().startsWith(make.toLowerCase())
        ? model
        : `${make} ${model}`
      : model || make;

  if (
    !cameraSummary &&
    !lens &&
    !dateTime &&
    !exposureTime &&
    !fNumber &&
    !iso &&
    !focalLength &&
    !software
  ) {
    return null;
  }

  return {
    make,
    model,
    lens,
    dateTime,
    exposureTime,
    fNumber,
    iso,
    focalLength,
    software,
    orientation,
    cameraSummary,
  };
}

export function parseExifFromBuffer(buffer: ArrayBuffer): ExifMetadata | null {
  if (buffer.byteLength < 12) return null;
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);

  // TIFF / RAW header directly at offset 0
  if (
    (bytes[0] === 0x49 && bytes[1] === 0x49) ||
    (bytes[0] === 0x4d && bytes[1] === 0x4d)
  ) {
    const direct = parseTiffBlock(view, bytes, 0);
    if (direct) return direct;
  }

  // JPEG APP1 (FF E1) marker scan
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let pos = 2;
    let steps = 0;
    while (pos + 4 <= bytes.length && steps < 128) {
      steps += 1;
      if (bytes[pos] !== 0xff) break;
      const marker = bytes[pos + 1];
      if (marker === 0xda /* SOS */ || marker === 0xd9 /* EOI */) break;
      if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd8)) {
        pos += 2;
        continue;
      }
      const segLen = view.getUint16(pos + 2, false);
      if (segLen < 2 || pos + 2 + segLen > bytes.length) break;

      if (
        marker === 0xe1 &&
        pos + 10 <= bytes.length &&
        bytes[pos + 4] === 0x45 &&
        bytes[pos + 5] === 0x78 &&
        bytes[pos + 6] === 0x69 &&
        bytes[pos + 7] === 0x66 &&
        bytes[pos + 8] === 0x00 &&
        bytes[pos + 9] === 0x00
      ) {
        return parseTiffBlock(view, bytes, pos + 10);
      }
      pos += 2 + segLen;
    }
  }

  // ISO-BMFF (HEIC / HEIF / AVIF / CR3): scan for embedded Exif DataBlock
  // Per ISO/IEC 23008-12 Annex A.2.1, Exif item payload starts with 4-byte
  // big-endian `exif_tiff_header_offset` (commonly 6 with "Exif\0\0", or 0 directly before "II*\0" / "MM\0*").
  if (
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    const scanLimit = Math.min(bytes.length - 16, 32 * 1024 * 1024);
    for (let pos = 16; pos <= scanLimit; pos += 1) {
      if (
        bytes[pos] === 0x45 &&
        bytes[pos + 1] === 0x78 &&
        bytes[pos + 2] === 0x69 &&
        bytes[pos + 3] === 0x66 &&
        bytes[pos + 4] === 0x00 &&
        bytes[pos + 5] === 0x00
      ) {
        const parsed = parseTiffBlock(view, bytes, pos + 6);
        if (parsed) return parsed;
      }
      if (
        ((bytes[pos] === 0x4d &&
          bytes[pos + 1] === 0x4d &&
          bytes[pos + 2] === 0x00 &&
          bytes[pos + 3] === 0x2a) ||
          (bytes[pos] === 0x49 &&
            bytes[pos + 1] === 0x49 &&
            bytes[pos + 2] === 0x2a &&
            bytes[pos + 3] === 0x00)) &&
        pos >= 20 &&
        bytes[pos - 4] === 0x00 &&
        bytes[pos - 3] === 0x00 &&
        bytes[pos - 2] === 0x00 &&
        bytes[pos - 1] === 0x00
      ) {
        const parsed = parseTiffBlock(view, bytes, pos);
        if (parsed) return parsed;
      }
    }
  }

  return null;
}
