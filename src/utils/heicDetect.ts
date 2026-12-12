const HEIC_EXTS = new Set(['heic', 'heif', 'hif']);

const HEVC_BRANDS = new Set([
  'heic',
  'heix',
  'heim',
  'heis',
  'hevc',
  'hevx',
]);

const AVIF_BRANDS = new Set(['avif', 'avis']);

function readFourCCLower(bytes: Uint8Array, offset: number): string {
  if (offset + 4 > bytes.length) return '';
  return String.fromCharCode(
    bytes[offset],
    bytes[offset + 1],
    bytes[offset + 2],
    bytes[offset + 3]
  ).toLowerCase();
}

export function isHeicExtension(name: string): boolean {
  const base = name.split('/').pop() ?? '';
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return false;
  return HEIC_EXTS.has(base.slice(dot + 1).toLowerCase());
}

/**
 * Detect HEIC / HEIF ISO-BMFF containers by `ftyp` major and compatible brands,
 * distinguishing generic `mif1` / `msf1` HEIF containers from `avif` / `avis`.
 */
export function isHeicMagicBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 12) return false;
  if (readFourCCLower(bytes, 4) !== 'ftyp') return false;

  const major = readFourCCLower(bytes, 8);
  if (HEVC_BRANDS.has(major)) return true;
  if (AVIF_BRANDS.has(major)) return false;

  const rawBoxLen =
    ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0;
  const boxEnd = Math.min(
    bytes.length,
    rawBoxLen >= 16 ? Math.min(rawBoxLen, 128) : Math.min(bytes.length, 64)
  );

  let sawHevcCompat = false;
  let sawAvifCompat = false;
  for (let pos = 16; pos + 4 <= boxEnd; pos += 4) {
    const compat = readFourCCLower(bytes, pos);
    if (HEVC_BRANDS.has(compat)) sawHevcCompat = true;
    if (AVIF_BRANDS.has(compat)) sawAvifCompat = true;
  }

  if (sawHevcCompat) return true;
  if (sawAvifCompat) return false;

  return major === 'mif1' || major === 'msf1';
}
