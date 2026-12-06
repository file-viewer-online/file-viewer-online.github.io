const RAW_TIFF_EXTS = new Set([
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

export function isRawOrTiffImage(name: string): boolean {
  const ext = (name.split('/').pop() ?? '').toLowerCase().split('.').pop() ?? '';
  return RAW_TIFF_EXTS.has(ext);
}

function tryMeasureJpegAt(bytes: Uint8Array, start: number): number | null {
  if (
    start + 6 >= bytes.length ||
    bytes[start] !== 0xff ||
    bytes[start + 1] !== 0xd8 ||
    bytes[start + 2] !== 0xff
  ) {
    return null;
  }

  const m3 = bytes[start + 3];
  const validInitial =
    (m3 >= 0xe0 && m3 <= 0xef) ||
    m3 === 0xdb ||
    m3 === 0xc0 ||
    m3 === 0xc2 ||
    m3 === 0xc4 ||
    m3 === 0xfe;
  if (!validInitial) return null;

  let pos = start + 2;
  let inScan = false;
  let steps = 0;

  while (pos + 1 < bytes.length && steps < 500_000) {
    steps += 1;
    if (!inScan) {
      if (bytes[pos] !== 0xff) return null;
      while (pos < bytes.length && bytes[pos] === 0xff) pos += 1;
      if (pos >= bytes.length) return null;

      const marker = bytes[pos];
      pos += 1;

      if (marker === 0xd9) {
        return pos;
      }
      if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
        continue;
      }
      if (pos + 2 > bytes.length) return null;
      const segLen = (bytes[pos] << 8) | bytes[pos + 1];
      if (segLen < 2 || pos + segLen > bytes.length) return null;
      pos += segLen;

      if (marker === 0xda /* SOS */) {
        inScan = true;
      }
    } else {
      // Scan until FF D9 outside stuffed FF 00 or restart FF D0..D7
      if (bytes[pos] === 0xff) {
        if (pos + 1 >= bytes.length) return null;
        const next = bytes[pos + 1];
        if (next === 0xd9) {
          return pos + 2;
        }
        if (next === 0x00 || (next >= 0xd0 && next <= 0xd7) || next === 0xff) {
          pos += next === 0xff ? 1 : 2;
          continue;
        }
        // Embedded marker restarts header parsing
        inScan = false;
        continue;
      }
      pos += 1;
    }
  }

  return null;
}

export function extractLargestEmbeddedJpeg(bytes: Uint8Array): Uint8Array | null {
  let bestStart = -1;
  let bestEnd = -1;
  let bestLen = 0;

  for (let i = 0; i + 10 < bytes.length; i += 1) {
    if (bytes[i] !== 0xff || bytes[i + 1] !== 0xd8 || bytes[i + 2] !== 0xff) continue;
    const end = tryMeasureJpegAt(bytes, i);
    if (end !== null) {
      const len = end - i;
      if (len >= 4096 && len > bestLen) {
        bestLen = len;
        bestStart = i;
        bestEnd = end;
      }
      if (len >= 4096) {
        i = end - 1;
      }
    }
  }

  if (bestStart >= 0 && bestEnd > bestStart) {
    return bytes.subarray(bestStart, bestEnd);
  }
  return null;
}

async function decodeWithUtifToPng(buffer: ArrayBuffer): Promise<{ blob: Blob; width: number; height: number }> {
  const mod = await import('utif2');
  const UTIF = mod.default;
  const ifds = UTIF.decode(buffer);
  if (!ifds || ifds.length === 0) {
    throw new Error('No image frames found in TIFF/RAW container');
  }

  // Prefer the largest IFD by dimension if multiple exist
  let chosen = ifds[0];
  UTIF.decodeImage(buffer, chosen);
  if ((!chosen.width || !chosen.height) && ifds.length > 1) {
    for (let i = 1; i < ifds.length; i += 1) {
      UTIF.decodeImage(buffer, ifds[i]);
      if (ifds[i].width * ifds[i].height > (chosen.width || 0) * (chosen.height || 0)) {
        chosen = ifds[i];
      }
    }
  }

  if (!chosen.width || !chosen.height) {
    throw new Error('Unable to decode image dimensions');
  }

  const rgba = UTIF.toRGBA8(chosen);
  const canvas = document.createElement('canvas');
  canvas.width = chosen.width;
  canvas.height = chosen.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  const clamped = new Uint8ClampedArray(rgba.byteLength);
  clamped.set(rgba);
  const imgData = new ImageData(clamped, chosen.width, chosen.height);
  ctx.putImageData(imgData, 0, 0);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Failed to encode PNG preview'))), 'image/png');
  });

  return { blob, width: chosen.width, height: chosen.height };
}

export async function decodeRawOrTiffToBlob(
  buffer: ArrayBuffer,
  name: string
): Promise<{ blob: Blob; note: string }> {
  const ext = (name.split('/').pop() ?? '').toLowerCase().split('.').pop() ?? '';

  if (ext === 'tif' || ext === 'tiff') {
    const res = await decodeWithUtifToPng(buffer);
    return { blob: res.blob, note: `TIFF decoded locally (${res.width} × ${res.height})` };
  }

  const bytes = new Uint8Array(buffer);
  const jpegSlice = extractLargestEmbeddedJpeg(bytes);
  if (jpegSlice) {
    const copy = new Uint8Array(jpegSlice.byteLength);
    copy.set(jpegSlice);
    return {
      blob: new Blob([copy.buffer], { type: 'image/jpeg' }),
      note: `Embedded JPEG preview extracted from .${ext.toUpperCase()} camera RAW container`,
    };
  }

  try {
    const res = await decodeWithUtifToPng(buffer);
    return {
      blob: res.blob,
      note: `Decoded TIFF-based .${ext.toUpperCase()} frame locally (${res.width} × ${res.height})`,
    };
  } catch {
    throw new Error(
      `No embedded JPEG preview or readable TIFF image found in this .${ext.toUpperCase()} file (headerless sensor dumps require camera-specific demosaicing).`
    );
  }
}
