import DOMPurify from 'dompurify';
import type { Kf8, Mobi } from '@lingo-reader/mobi-parser';
import type {
  EbookChapterMeta,
  EbookTocItem,
  LoadedEbookChapter,
  ParsedEbook,
} from './ebookTypes';

interface MobiHeaderProbe {
  pdbType: string;
  numRecords: number;
  encryption: number;
  compression: number;
  mobiVersion: number;
  hasKf8Boundary: boolean;
  pdbTitle: string;
}

function readAscii(view: DataView, offset: number, len: number): string {
  if (offset < 0 || offset + len > view.byteLength) return '';
  let out = '';
  for (let i = 0; i < len; i += 1) {
    const code = view.getUint8(offset + i);
    if (code === 0) break;
    out += String.fromCharCode(code);
  }
  return out;
}

function readRawAscii(view: DataView, offset: number, len: number): string {
  if (offset < 0 || offset + len > view.byteLength) return '';
  let out = '';
  for (let i = 0; i < len; i += 1) {
    out += String.fromCharCode(view.getUint8(offset + i));
  }
  return out;
}

function probeMobiHeader(buffer: ArrayBuffer): MobiHeaderProbe {
  if (buffer.byteLength < 86) {
    throw new Error('File is too small to be a valid MOBI / Kindle e-book.');
  }
  const view = new DataView(buffer);
  const pdbTitle = readAscii(view, 0, 32).replace(/_/g, ' ').trim();
  const pdbType = readRawAscii(view, 60, 8);
  const numRecords = view.getUint16(76, false);
  if (numRecords === 0 || 78 + numRecords * 8 > buffer.byteLength) {
    throw new Error('Invalid PalmDB record table in MOBI / Kindle file.');
  }

  const rec0Offset = view.getUint32(78, false);
  if (rec0Offset + 16 > buffer.byteLength) {
    throw new Error('Truncated PalmDOC header in MOBI / Kindle file.');
  }

  const compression = view.getUint16(rec0Offset, false);
  const encryption = view.getUint16(rec0Offset + 12, false);

  let mobiVersion = 0;
  let hasKf8Boundary = false;

  if (rec0Offset + 132 <= buffer.byteLength && readRawAscii(view, rec0Offset + 16, 4) === 'MOBI') {
    const mobiHeaderLen = view.getUint32(rec0Offset + 20, false);
    mobiVersion = view.getUint32(rec0Offset + 36, false);
    const exthFlags = view.getUint32(rec0Offset + 128, false);
    if ((exthFlags & 0x40) !== 0) {
      const exthOffset = rec0Offset + 16 + mobiHeaderLen;
      if (
        exthOffset + 12 <= buffer.byteLength &&
        readRawAscii(view, exthOffset, 4) === 'EXTH'
      ) {
        const exthCount = view.getUint32(exthOffset + 8, false);
        let pos = exthOffset + 12;
        for (let i = 0; i < exthCount && pos + 8 <= buffer.byteLength; i += 1) {
          const recType = view.getUint32(pos, false);
          const recLen = view.getUint32(pos + 4, false);
          if (recLen < 8 || pos + recLen > buffer.byteLength) break;
          if (recType === 121 && recLen >= 12) {
            const boundary = view.getUint32(pos + 8, false);
            if (boundary !== 0xffffffff && boundary < numRecords) {
              hasKf8Boundary = true;
            }
          }
          pos += recLen;
        }
      }
    }
  }

  return {
    pdbType,
    numRecords,
    encryption,
    compression,
    mobiVersion,
    hasKf8Boundary,
    pdbTitle,
  };
}

const SAFE_MOBI_URI_RE =
  /^(?:(?:https?|mailto|blob):|data:image\/(?:png|jpe?g|gif|webp|avif|bmp|svg\+xml);|[^a-z]|[a-z+.-]+(?:[^a-z+.-:]|$))/i;

function sanitizeMobiHtml(rawHtml: string): { html: string; discoveredTitle?: string } {
  const doc = new DOMParser().parseFromString(rawHtml, 'text/html');

  // Remove empty pagebreak artifacts
  doc.querySelectorAll('mbp\\:pagebreak').forEach((el) => el.remove());

  // Normalize internal links for in-reader navigation
  for (const a of Array.from(doc.querySelectorAll('a[href]'))) {
    const href = a.getAttribute('href')?.trim() ?? '';
    if (!href) continue;
    if (/^https?:|^mailto:/i.test(href)) {
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noopener noreferrer');
    } else if (!/^javascript:/i.test(href)) {
      a.setAttribute('data-ebook-href', href);
      a.setAttribute('href', '#');
    }
  }

  // Extract first meaningful heading if available
  let discoveredTitle: string | undefined;
  const heading = doc.body?.querySelector('h1, h2, h3');
  const hTxt = heading?.textContent?.replace(/\s+/g, ' ').trim();
  if (hTxt && hTxt.length <= 120) discoveredTitle = hTxt;

  const bodyHtml = doc.body?.innerHTML || rawHtml;
  const sanitized = DOMPurify.sanitize(bodyHtml, {
    ALLOW_UNKNOWN_PROTOCOLS: false,
    ALLOWED_URI_REGEXP: SAFE_MOBI_URI_RE,
    ADD_ATTR: ['colspan', 'rowspan', 'id', 'name', 'data-ebook-href', 'target', 'rel'],
    FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form'],
  });

  return { html: sanitized, discoveredTitle };
}

function splitLargeHtmlIntoChunks(html: string, targetChars = 36000): string[] {
  if (html.length <= targetChars * 2) return [html];
  const chunks: string[] = [];
  let cursor = 0;
  const total = html.length;

  while (cursor < total) {
    if (total - cursor <= targetChars * 1.4) {
      chunks.push(html.slice(cursor));
      break;
    }
    const minCut = cursor + Math.floor(targetChars * 0.65);
    const maxCut = Math.min(total, cursor + Math.floor(targetChars * 1.35));
    const slice = html.slice(minCut, maxCut);

    // Prefer splitting right before a heading or after a closing paragraph/div
    let relCut = slice.search(/<(?:h1|h2|h3)\b/i);
    if (relCut < 0) {
      const pMatch = slice.lastIndexOf('</p>');
      if (pMatch >= 0) relCut = pMatch + 4;
    }
    if (relCut < 0) {
      const divMatch = slice.lastIndexOf('</div>');
      if (divMatch >= 0) relCut = divMatch + 6;
    }
    if (relCut < 0) {
      const brMatch = slice.lastIndexOf('<br');
      if (brMatch >= 0) relCut = brMatch;
    }

    const cutAt = relCut > 0 ? minCut + relCut : cursor + targetChars;
    chunks.push(html.slice(cursor, cutAt));
    cursor = cutAt;
  }

  return chunks.filter((c) => c.trim().length > 0);
}

// PalmDOC LZ77 decompression (compression == 2)
function decompressPalmDoc(input: Uint8Array): Uint8Array {
  const out: number[] = [];
  let i = 0;
  while (i < input.length) {
    const b = input[i++];
    if (b === 0) {
      out.push(0);
    } else if (b <= 8) {
      for (let j = 0; j < b && i < input.length; j += 1) {
        out.push(input[i++]);
      }
    } else if (b <= 0x7f) {
      out.push(b);
    } else if (b <= 0xbf) {
      if (i >= input.length) break;
      const next = input[i++];
      const pair = ((b << 8) | next) & 0x3fff;
      const dist = pair >> 3;
      const len = (pair & 0x07) + 3;
      const start = out.length - dist;
      for (let j = 0; j < len; j += 1) {
        const idx = start + j;
        out.push(idx >= 0 && idx < out.length ? out[idx] : 0x20);
      }
    } else {
      out.push(0x20, b ^ 0x80);
    }
  }
  return new Uint8Array(out);
}

function stripTrailingEntries(record: Uint8Array, extraFlags: number): Uint8Array {
  let end = record.length;
  for (let bit = 1; bit < 16; bit += 1) {
    if ((extraFlags & (1 << bit)) === 0) continue;
    // Read backward variable-width integer
    let val = 0;
    let shift = 0;
    let pos = end - 1;
    while (pos >= 0 && shift < 28) {
      const byte = record[pos--];
      val |= (byte & 0x7f) << shift;
      shift += 7;
      if ((byte & 0x80) !== 0) break;
    }
    if (val > 0 && val <= end) {
      end -= val;
    }
  }
  if ((extraFlags & 1) !== 0 && end > 0) {
    const multibyteLen = (record[end - 1] & 0x03) + 1;
    if (multibyteLen <= end) {
      end -= multibyteLen;
    }
  }
  return record.subarray(0, Math.max(0, end));
}

function sniffImageBlobMime(bytes: Uint8Array): string | null {
  if (bytes.length < 4) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'image/png';
  }
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return 'image/gif';
  }
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) return 'image/bmp';
  return null;
}

/**
 * Resilient pure-TS PalmDOC / MOBI6 fallback parser.
 * Used if @lingo-reader/mobi-parser throws on non-standard MOBI6 HTML/TOC structures.
 */
function parseMobiFallback(buffer: ArrayBuffer, probe: MobiHeaderProbe): ParsedEbook {
  if (probe.compression !== 1 && probe.compression !== 2) {
    throw new Error(
      `Unsupported MOBI compression mode (${probe.compression}) in fallback parser.`
    );
  }

  const view = new DataView(buffer);
  const offsets: number[] = [];
  for (let i = 0; i < probe.numRecords; i += 1) {
    offsets.push(view.getUint32(78 + i * 8, false));
  }
  offsets.push(buffer.byteLength);

  const getRecord = (idx: number): Uint8Array => {
    if (idx < 0 || idx >= probe.numRecords) return new Uint8Array(0);
    const start = offsets[idx];
    const end = Math.min(buffer.byteLength, offsets[idx + 1] ?? buffer.byteLength);
    return start < end ? new Uint8Array(buffer, start, end - start) : new Uint8Array(0);
  };

  const rec0 = getRecord(0);
  const rec0View = new DataView(rec0.buffer, rec0.byteOffset, rec0.byteLength);
  const numTextRecords = rec0View.getUint16(8, false);

  let textEncoding = 65001;
  let firstImageIndex = 0xffffffff;
  let extraFlags = 0;
  let title = probe.pdbTitle || 'MOBI Book';

  if (rec0.byteLength >= 132 && readRawAscii(rec0View, 16, 4) === 'MOBI') {
    textEncoding = rec0View.getUint32(28, false);
    const fullNameOffset = rec0View.getUint32(84, false);
    const fullNameLen = rec0View.getUint32(88, false);
    firstImageIndex = rec0View.getUint32(108, false);
    if (rec0.byteLength >= 244) {
      extraFlags = rec0View.getUint16(242, false);
    }
    if (fullNameLen > 0 && fullNameOffset + fullNameLen <= rec0.byteLength) {
      const decodedName = new TextDecoder(textEncoding === 1252 ? 'windows-1252' : 'utf-8', {
        fatal: false,
      })
        .decode(rec0.subarray(fullNameOffset, fullNameOffset + fullNameLen))
        .trim();
      if (decodedName) title = decodedName;
    }
  }

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  const safeCount = Math.min(numTextRecords, probe.numRecords - 1);
  for (let i = 1; i <= safeCount; i += 1) {
    const rawRec = stripTrailingEntries(getRecord(i), extraFlags);
    const decoded = probe.compression === 2 ? decompressPalmDoc(rawRec) : rawRec;
    chunks.push(decoded);
    totalBytes += decoded.byteLength;
  }

  const merged = new Uint8Array(totalBytes);
  let writePos = 0;
  for (const c of chunks) {
    merged.set(c, writePos);
    writePos += c.byteLength;
  }

  const encodingName = textEncoding === 1252 ? 'windows-1252' : 'utf-8';
  let fullHtml = new TextDecoder(encodingName, { fatal: false }).decode(merged);

  // Extract body if wrapped in full HTML document
  const bodyMatch = fullHtml.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  if (bodyMatch) {
    fullHtml = bodyMatch[1];
  } else {
    fullHtml = fullHtml.replace(/^[\s\S]*?<body[^>]*>/i, '').replace(/<\/body>[\s\S]*$/i, '');
  }

  // Extract embedded image records into blob URLs
  const imageUrlsByRec = new Map<number, string>();
  const allObjectUrls: string[] = [];
  if (firstImageIndex < probe.numRecords) {
    for (let idx = firstImageIndex; idx < probe.numRecords; idx += 1) {
      const recBytes = getRecord(idx);
      const mime = sniffImageBlobMime(recBytes);
      if (!mime) continue;
      const copy = new Uint8Array(recBytes.byteLength);
      copy.set(recBytes);
      const url = URL.createObjectURL(new Blob([copy], { type: mime }));
      imageUrlsByRec.set(idx - firstImageIndex + 1, url);
      allObjectUrls.push(url);
    }
  }

  if (imageUrlsByRec.size > 0) {
    fullHtml = fullHtml.replace(
      /<img\b([^>]*?)(?:recindex|mediarecindex)=["']?(\d+)["']?([^>]*)>/gi,
      (_m, before: string, recStr: string, after: string) => {
        const recNum = Number.parseInt(recStr, 10);
        const url = imageUrlsByRec.get(recNum);
        if (!url) return '';
        return `<img ${before} src="${url}" ${after}>`;
      }
    );
  }

  // Split into sections via <mbp:pagebreak> or clean HTML chunks
  let rawSections = fullHtml
    .split(/<mbp:pagebreak\b[^>]*\/?>/gi)
    .map((s) => s.trim())
    .filter(Boolean);

  if (rawSections.length <= 1) {
    rawSections = splitLargeHtmlIntoChunks(fullHtml, 32000);
  } else {
    rawSections = rawSections.flatMap((sec) =>
      sec.length > 100000 ? splitLargeHtmlIntoChunks(sec, 36000) : [sec]
    );
  }

  if (rawSections.length === 0) {
    throw new Error('This MOBI file contains no readable text content.');
  }

  const sanitizedSections = rawSections.map((raw) => sanitizeMobiHtml(raw));
  const chapters: EbookChapterMeta[] = sanitizedSections.map((sec, idx) => ({
    id: `ch-${idx}`,
    href: `mobi-${idx}`,
    title: sec.discoveredTitle || `Section ${idx + 1}`,
    estimatedChars: sec.html.length,
  }));

  const toc: EbookTocItem[] = chapters.map((ch, idx) => ({
    id: `toc-${idx}`,
    label: ch.title,
    chapterIdx: idx,
    depth: 1,
  }));

  return {
    format: 'MOBI',
    title,
    creator: '',
    coverUrl: imageUrlsByRec.get(1),
    chapters,
    toc,
    loadChapterHtml: async (idx) => ({
      html: sanitizedSections[idx]?.html ?? '<p>Section not found.</p>',
      objectUrls: [],
      discoveredTitle: sanitizedSections[idx]?.discoveredTitle,
    }),
    destroy: () => {
      allObjectUrls.forEach((u) => URL.revokeObjectURL(u));
    },
  };
}

function adaptLingoParser(
  parser: Mobi | Kf8,
  format: 'MOBI' | 'AZW3',
  fallbackTitle: string
): ParsedEbook {
  const meta = parser.getMetadata();
  const spine = parser.getSpine();
  if (!spine || spine.length === 0) {
    throw new Error(`No readable chapters found in ${format} file.`);
  }

  const title = meta.title?.trim() || fallbackTitle || `${format} Book`;
  const creator = Array.isArray(meta.author) ? meta.author.filter(Boolean).join(', ') : '';
  const publisher = meta.publisher?.trim() || undefined;
  const language = meta.language?.trim() || undefined;

  let coverUrl: string | undefined;
  try {
    const rawCover = parser.getCoverImage();
    if (rawCover) coverUrl = rawCover;
  } catch {
    // Ignore missing cover
  }

  // Handle degenerate single huge MOBI6 stream with no pagebreaks by splitting into progressive chunks
  if (spine.length === 1) {
    const loaded = parser.loadChapter(spine[0].id);
    const rawHtml = loaded?.html ?? '';
    if (rawHtml.length > 100000) {
      const splitChunks = splitLargeHtmlIntoChunks(rawHtml, 36000);
      const sanitizedChunks = splitChunks.map((c) => sanitizeMobiHtml(c));
      const chapters: EbookChapterMeta[] = sanitizedChunks.map((sec, idx) => ({
        id: `ch-${idx}`,
        href: `part-${idx}`,
        title: sec.discoveredTitle || `Part ${idx + 1}`,
        estimatedChars: sec.html.length,
      }));
      const toc: EbookTocItem[] = chapters.map((ch, idx) => ({
        id: `toc-${idx}`,
        label: ch.title,
        chapterIdx: idx,
        depth: 1,
      }));
      return {
        format,
        title,
        creator,
        publisher,
        language,
        coverUrl,
        chapters,
        toc,
        loadChapterHtml: async (idx) => ({
          html: sanitizedChunks[idx]?.html ?? '<p>Section not found.</p>',
          objectUrls: [],
          discoveredTitle: sanitizedChunks[idx]?.discoveredTitle,
        }),
        destroy: () => {
          try {
            parser.destroy();
          } catch {
            // Ignore cleanup errors
          }
        },
      };
    }
  }

  const spineIdToIdx = new Map<string, number>();
  const chapters: EbookChapterMeta[] = spine.map((item, idx) => {
    spineIdToIdx.set(String(item.id), idx);
    const estimatedChars =
      'size' in item && typeof item.size === 'number'
        ? item.size
        : 'totalLength' in item && typeof item.totalLength === 'number'
        ? item.totalLength
        : undefined;
    let initialTitle = `Section ${idx + 1}`;
    if ('text' in item && typeof item.text === 'string' && item.text.length > 0) {
      const m = item.text.match(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/i);
      if (m) {
        const plain = m[1]
          .replace(/<[^>]+>/g, ' ')
          .replace(/&amp;/g, '&')
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/&quot;/g, '"')
          .replace(/&#39;/g, "'")
          .replace(/\s+/g, ' ')
          .trim();
        if (plain && plain.length <= 120) initialTitle = plain;
      }
    }
    return {
      id: `ch-${idx}`,
      href: String(item.id),
      title: initialTitle,
      estimatedChars,
    };
  });

  // Convert nested TOC and resolve hrefs to spine chapter indices
  const toc: EbookTocItem[] = [];
  let tocSeq = 0;

  type RawTocNode = { label: string; href: string; children?: RawTocNode[] };
  const walkToc = (items: RawTocNode[], depth: number) => {
    for (const item of items) {
      const label = item.label?.replace(/\s+/g, ' ').trim();
      if (label && item.href) {
        let resolved: { id: string; selector: string } | undefined;
        try {
          resolved = parser.resolveHref(item.href);
        } catch {
          resolved = undefined;
        }
        const chapterIdx = resolved ? spineIdToIdx.get(String(resolved.id)) : undefined;
        if (chapterIdx !== undefined) {
          const fragment = resolved?.selector?.replace(/^#/, '') || undefined;
          toc.push({
            id: `toc-${tocSeq++}`,
            label,
            chapterIdx,
            fragment,
            depth: Math.min(4, Math.max(1, depth)),
          });
          if (chapters[chapterIdx].title === `Section ${chapterIdx + 1}`) {
            chapters[chapterIdx].title = label;
          }
        }
      }
      if (item.children && item.children.length > 0) {
        walkToc(item.children, depth + 1);
      }
    }
  };

  try {
    const rawToc = parser.getToc();
    if (Array.isArray(rawToc) && rawToc.length > 0) {
      walkToc(rawToc as RawTocNode[], 1);
    }
  } catch {
    // Fallback to spine list below
  }

  const finalToc: EbookTocItem[] =
    toc.length > 0
      ? toc
      : chapters.map((ch, idx) => ({
          id: `toc-${idx}`,
          label: ch.title,
          chapterIdx: idx,
          depth: 1,
        }));

  const chapterCache = new Map<number, LoadedEbookChapter>();

  const loadChapterHtml = async (chapterIdx: number): Promise<LoadedEbookChapter> => {
    const cached = chapterCache.get(chapterIdx);
    if (cached) return cached;

    const spineItem = spine[chapterIdx];
    if (!spineItem) return { html: '<p>Chapter not found.</p>', objectUrls: [] };

    const processed = parser.loadChapter(spineItem.id);
    const rawHtml = processed?.html ?? '';
    const { html, discoveredTitle } = sanitizeMobiHtml(rawHtml);
    const result: LoadedEbookChapter = {
      html: html || '<p></p>',
      objectUrls: [],
      discoveredTitle,
    };
    chapterCache.set(chapterIdx, result);
    return result;
  };

  const resolveInternalLink = (
    href: string
  ): { chapterIdx: number; fragment?: string } | null => {
    try {
      const resolved = parser.resolveHref(href);
      if (!resolved) return null;
      const chapterIdx = spineIdToIdx.get(String(resolved.id));
      if (chapterIdx === undefined) return null;
      return {
        chapterIdx,
        fragment: resolved.selector?.replace(/^#/, '') || undefined,
      };
    } catch {
      return null;
    }
  };

  return {
    format,
    title,
    creator,
    publisher,
    language,
    coverUrl,
    chapters,
    toc: finalToc,
    loadChapterHtml,
    resolveInternalLink,
    destroy: () => {
      chapterCache.clear();
      try {
        parser.destroy();
      } catch {
        // Ignore cleanup errors
      }
    },
  };
}

export async function parseMobiBuffer(
  buffer: ArrayBuffer,
  filename: string
): Promise<ParsedEbook> {
  const probe = probeMobiHeader(buffer);
  if (probe.encryption !== 0) {
    throw new Error(
      `This Kindle e-book is DRM-protected (encryption type ${probe.encryption}) and cannot be decrypted locally.`
    );
  }

  const ext = (filename.split('.').pop() ?? '').toLowerCase();
  const preferKf8 =
    probe.mobiVersion >= 8 || probe.hasKf8Boundary || ext === 'azw3' || ext === 'kf8';

  const { initKf8File, initMobiFile } = await import('@lingo-reader/mobi-parser');
  const bytes = new Uint8Array(buffer);

  if (preferKf8) {
    try {
      const kf8 = await initKf8File(bytes);
      return adaptLingoParser(kf8, 'AZW3', probe.pdbTitle);
    } catch {
      // Fall through to MOBI6 parser
    }
  }

  try {
    const mobi = await initMobiFile(bytes);
    return adaptLingoParser(mobi, 'MOBI', probe.pdbTitle);
  } catch {
    // Resilient fallback for legacy PalmDOC or malformed MOBI6 TOC XML
    return parseMobiFallback(buffer, probe);
  }
}
