import type { EncodingChoice } from '../types';

export interface DecodedText {
  text: string;
  encoding: string;
}

const SAMPLE_LIMIT = 65536;

function countCjk(text: string): number {
  let count = 0;
  const limit = Math.min(text.length, 4000);
  for (let i = 0; i < limit; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0x4e00 && code <= 0x9fff) {
      count += 1;
    }
  }
  return count;
}

function countReplacementChars(text: string): number {
  let count = 0;
  const limit = Math.min(text.length, 4000);
  for (let i = 0; i < limit; i += 1) {
    if (text.charCodeAt(i) === 0xfffd) {
      count += 1;
    }
  }
  return count;
}

function trimIncompleteUtf8Tail(bytes: Uint8Array): Uint8Array {
  let end = bytes.length;
  if (end === 0) return bytes;

  // Walk back up to 3 continuation bytes to see if there's an incomplete trailing char
  let back = 0;
  while (back < 3 && end - 1 - back >= 0 && (bytes[end - 1 - back] & 0xc0) === 0x80) {
    back += 1;
  }

  const leadIdx = end - 1 - back;
  if (leadIdx >= 0) {
    const lead = bytes[leadIdx];
    let expectedLen = 1;
    if ((lead & 0xe0) === 0xc0) expectedLen = 2;
    else if ((lead & 0xf0) === 0xe0) expectedLen = 3;
    else if ((lead & 0xf8) === 0xf0) expectedLen = 4;

    if (expectedLen > 1 && end - leadIdx < expectedLen) {
      end = leadIdx;
    }
  }

  return end === bytes.length ? bytes : bytes.subarray(0, end);
}

export function detectEncodingFromBytes(bytes: Uint8Array): {
  encoding: string;
  decoderLabel: string;
  bomOffset: number;
} {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { encoding: 'UTF-8 BOM', decoderLabel: 'utf-8', bomOffset: 3 };
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { encoding: 'UTF-16LE', decoderLabel: 'utf-16le', bomOffset: 2 };
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return { encoding: 'UTF-16BE', decoderLabel: 'utf-16be', bomOffset: 2 };
  }

  const isTruncated = bytes.length > SAMPLE_LIMIT;
  const rawSample = isTruncated ? bytes.subarray(0, SAMPLE_LIMIT) : bytes;
  const utf8Sample = isTruncated ? trimIncompleteUtf8Tail(rawSample) : rawSample;

  try {
    new TextDecoder('utf-8', { fatal: true }).decode(utf8Sample);
    return { encoding: 'UTF-8', decoderLabel: 'utf-8', bomOffset: 0 };
  } catch {
    // Fallback to GB18030 vs Windows-1252 heuristic on sample only
  }

  try {
    const gbText = new TextDecoder('gb18030', { fatal: false }).decode(rawSample);
    const gbCjk = countCjk(gbText);
    const gbBad = countReplacementChars(gbText);

    if (gbCjk > 0 && gbBad <= 2) {
      return { encoding: 'GB18030 / GBK', decoderLabel: 'gb18030', bomOffset: 0 };
    }
  } catch {
    // Ignore if gb18030 unsupported
  }

  return { encoding: 'Windows-1252', decoderLabel: 'windows-1252', bomOffset: 0 };
}

export function detectEncodingLabel(buffer: ArrayBuffer): string {
  const sample = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, SAMPLE_LIMIT));
  return detectEncodingFromBytes(sample).encoding;
}

const decodeCache = new WeakMap<ArrayBuffer, Map<EncodingChoice, DecodedText>>();
const DECODE_CACHE_MAX_BYTES = 20 * 1024 * 1024;

export function decodeBuffer(
  buffer: ArrayBuffer,
  choice: EncodingChoice = 'auto'
): DecodedText {
  const existing = decodeCache.get(buffer)?.get(choice);
  if (existing) return existing;

  const bytes = new Uint8Array(buffer);
  let result: DecodedText;

  if (choice !== 'auto') {
    const decoder = new TextDecoder(choice, { fatal: false });
    result = {
      text: decoder.decode(bytes),
      encoding: choice.toUpperCase(),
    };
  } else {
    const detected = detectEncodingFromBytes(bytes);
    const slice = detected.bomOffset > 0 ? bytes.subarray(detected.bomOffset) : bytes;
    result = {
      text: new TextDecoder(detected.decoderLabel, { fatal: false }).decode(slice),
      encoding: detected.encoding,
    };
  }

  if (buffer.byteLength <= DECODE_CACHE_MAX_BYTES) {
    let byChoice = decodeCache.get(buffer);
    if (!byChoice) {
      byChoice = new Map();
      decodeCache.set(buffer, byChoice);
    }
    byChoice.set(choice, result);
  }
  return result;
}

export const ENCODING_OPTIONS: Array<{ value: EncodingChoice; label: string }> = [
  { value: 'auto', label: 'Auto' },
  { value: 'utf-8', label: 'UTF-8' },
  { value: 'gb18030', label: 'GBK / GB18030' },
  { value: 'utf-16le', label: 'UTF-16LE' },
  { value: 'utf-16be', label: 'UTF-16BE' },
  { value: 'windows-1252', label: 'Windows-1252' },
];
