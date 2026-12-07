import type { ParsedEbook } from './ebookTypes';

export type {
  EbookChapterMeta,
  EbookFormat,
  EbookTocItem,
  LoadedEbookChapter,
  ParsedEbook,
} from './ebookTypes';

function asciiSlice(bytes: Uint8Array, offset: number, len: number): string {
  if (bytes.length < offset + len) return '';
  let out = '';
  for (let i = 0; i < len; i += 1) {
    out += String.fromCharCode(bytes[offset + i]);
  }
  return out;
}

export async function parseEbookBuffer(
  buffer: ArrayBuffer,
  filename: string
): Promise<ParsedEbook> {
  const bytes = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 2048));
  const ext = (filename.split('/').pop() ?? '').toLowerCase().split('.').pop() ?? '';

  // PalmDB / Mobipocket / Kindle (.mobi, .azw, .azw3, .kf8, .prc)
  const pdbMagic = asciiSlice(bytes, 60, 8);
  if (
    pdbMagic === 'BOOKMOBI' ||
    pdbMagic === 'TEXtREAd' ||
    ext === 'mobi' ||
    ext === 'azw' ||
    ext === 'azw3' ||
    ext === 'kf8' ||
    ext === 'prc'
  ) {
    const { parseMobiBuffer } = await import('./mobiParser');
    return parseMobiBuffer(buffer, filename);
  }

  // FictionBook 2 XML (.fb2)
  const headText = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  if (ext === 'fb2' || /<FictionBook[\s>]/i.test(headText)) {
    const { parseFb2Buffer } = await import('./epubParser');
    return parseFb2Buffer(buffer);
  }

  // Default: EPUB 2 / EPUB 3
  const { parseEpubBuffer } = await import('./epubParser');
  return parseEpubBuffer(buffer);
}
