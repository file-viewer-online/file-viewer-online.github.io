import type { EncodingChoice } from '../types';

export interface DecodedText {
  text: string;
  encoding: string;
}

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

export function decodeBuffer(
  buffer: ArrayBuffer,
  choice: EncodingChoice = 'auto'
): DecodedText {
  const bytes = new Uint8Array(buffer);

  if (choice !== 'auto') {
    const decoder = new TextDecoder(choice, { fatal: false });
    return {
      text: decoder.decode(bytes),
      encoding: choice.toUpperCase(),
    };
  }

  // BOM checks
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return {
      text: new TextDecoder('utf-8').decode(bytes.subarray(3)),
      encoding: 'UTF-8 BOM',
    };
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return {
      text: new TextDecoder('utf-16le').decode(bytes.subarray(2)),
      encoding: 'UTF-16LE',
    };
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return {
      text: new TextDecoder('utf-16be').decode(bytes.subarray(2)),
      encoding: 'UTF-16BE',
    };
  }

  // Strict UTF-8 check
  try {
    const utf8Text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return {
      text: utf8Text,
      encoding: 'UTF-8',
    };
  } catch {
    // Fallback to GB18030 vs Windows-1252 heuristic
  }

  try {
    const gbText = new TextDecoder('gb18030', { fatal: false }).decode(bytes);
    const gbCjk = countCjk(gbText);
    const gbBad = countReplacementChars(gbText);

    if (gbCjk > 0 && gbBad <= 2) {
      return {
        text: gbText,
        encoding: 'GB18030 / GBK',
      };
    }
  } catch {
    // Ignore if gb18030 unsupported
  }

  return {
    text: new TextDecoder('windows-1252', { fatal: false }).decode(bytes),
    encoding: 'Windows-1252',
  };
}

export const ENCODING_OPTIONS: Array<{ value: EncodingChoice; label: string }> = [
  { value: 'auto', label: '自动编码' },
  { value: 'utf-8', label: 'UTF-8' },
  { value: 'gb18030', label: 'GBK / GB18030' },
  { value: 'utf-16le', label: 'UTF-16LE' },
  { value: 'utf-16be', label: 'UTF-16BE' },
  { value: 'windows-1252', label: 'Windows-1252' },
];
