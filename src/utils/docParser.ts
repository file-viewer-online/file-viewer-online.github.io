import DOMPurify from 'dompurify';
import mammoth from 'mammoth/mammoth.browser';
import type { TocHeading } from '../types';

export interface ParsedDocxReader {
  html: string;
  headings: TocHeading[];
  warnings: string[];
}

export type RichDocFormat = 'docx' | 'odt' | 'rtf';

function makeSlug(text: string, used: Map<string, number>): string {
  const base =
    text
      .toLowerCase()
      .trim()
      .replace(/[^\p{L}\p{N}\s-]/gu, '')
      .replace(/\s+/g, '-') || 'section';
  const count = used.get(base) ?? 0;
  used.set(base, count + 1);
  return count === 0 ? `doc-${base}` : `doc-${base}-${count}`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function finalizeReaderHtml(rawHtml: string, warnings: string[] = []): ParsedDocxReader {
  const cleanHtml = DOMPurify.sanitize(rawHtml, {
    ADD_ATTR: ['id', 'colspan', 'rowspan'],
  });

  const doc = new DOMParser().parseFromString(cleanHtml, 'text/html');
  const used = new Map<string, number>();
  const headings: TocHeading[] = [];

  doc.querySelectorAll('h1, h2, h3, h4').forEach((el) => {
    const text = el.textContent?.trim() ?? '';
    if (!text) return;
    const depth = Number(el.tagName.slice(1));
    const id = makeSlug(text, used);
    el.id = id;
    headings.push({ id, text, depth });
  });

  doc.querySelectorAll('table').forEach((table) => {
    const wrapper = doc.createElement('div');
    wrapper.className = 'dv-table-wrap';
    table.parentNode?.insertBefore(wrapper, table);
    wrapper.appendChild(table);
  });

  return {
    html: doc.body.innerHTML,
    headings,
    warnings,
  };
}

export function detectRichDocFormat(buffer: ArrayBuffer, filename: string): RichDocFormat {
  const head = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 65536));
  const ascii = new TextDecoder('latin1').decode(head);
  const ext = (filename.split('/').pop() ?? '').toLowerCase().split('.').pop() ?? '';

  if (ascii.trimStart().startsWith('{\\rtf') || ext === 'rtf') {
    return 'rtf';
  }
  if (
    ext === 'odt' ||
    (ascii.includes('opendocument.text') && !ascii.includes('word/document.xml'))
  ) {
    return 'odt';
  }
  return 'docx';
}

export async function parseDocxToReader(buffer: ArrayBuffer): Promise<ParsedDocxReader> {
  const result = await mammoth.convertToHtml(
    { arrayBuffer: buffer },
    {
      includeDefaultStyleMap: true,
    }
  );

  const warnings = (result.messages ?? [])
    .filter((m) => m.type === 'warning' || m.type === 'error')
    .map((m) => m.message);

  return finalizeReaderHtml(result.value, warnings);
}

function serializeOdtInline(node: Element): string {
  let out = '';
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === 3) {
      out += escapeHtml(child.nodeValue ?? '');
    } else if (child.nodeType === 1) {
      const el = child as Element;
      const name = el.localName;
      if (name === 's') {
        const count = Number(el.getAttribute('text:c') ?? el.getAttribute('c') ?? '1');
        out += ' '.repeat(Math.min(count, 32));
      } else if (name === 'tab') {
        out += '    ';
      } else if (name === 'line-break') {
        out += '<br />';
      } else if (name === 'a') {
        const href = el.getAttribute('xlink:href') ?? el.getAttribute('href') ?? '';
        const inner = serializeOdtInline(el);
        if (/^https?:\/\/|^mailto:/i.test(href)) {
          out += `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${inner}</a>`;
        } else {
          out += inner;
        }
      } else if (name === 'span') {
        out += serializeOdtInline(el);
      } else {
        out += serializeOdtInline(el);
      }
    }
  }
  return out;
}

function serializeOdtBlocks(parent: Element): string {
  let html = '';
  for (const el of Array.from(parent.children)) {
    const name = el.localName;
    if (name === 'h') {
      const lvlRaw = Number(
        el.getAttribute('text:outline-level') ?? el.getAttribute('outline-level') ?? '1'
      );
      const lvl = Math.min(4, Math.max(1, Number.isFinite(lvlRaw) ? lvlRaw : 1));
      const inner = serializeOdtInline(el).trim();
      if (inner) html += `<h${lvl}>${inner}</h${lvl}>`;
    } else if (name === 'p') {
      const inner = serializeOdtInline(el);
      if (inner.trim()) html += `<p>${inner}</p>`;
    } else if (name === 'list') {
      const items = Array.from(el.children)
        .filter((c) => c.localName === 'list-item')
        .map((li) => `<li>${serializeOdtBlocks(li)}</li>`)
        .join('');
      if (items) html += `<ul>${items}</ul>`;
    } else if (name === 'table') {
      const rows = Array.from(el.children)
        .filter((c) => c.localName === 'table-row')
        .map((tr, rIdx) => {
          const cells = Array.from(tr.children)
            .filter((c) => c.localName === 'table-cell')
            .map((td) => {
              const tag = rIdx === 0 ? 'th' : 'td';
              const inner = serializeOdtBlocks(td) || escapeHtml(td.textContent?.trim() ?? '');
              return `<${tag}>${inner}</${tag}>`;
            })
            .join('');
          return `<tr>${cells}</tr>`;
        })
        .join('');
      if (rows) html += `<table><tbody>${rows}</tbody></table>`;
    } else if (name === 'section' || name === 'list-item') {
      html += serializeOdtBlocks(el);
    }
  }
  return html;
}

export async function parseOdtToReader(buffer: ArrayBuffer): Promise<ParsedDocxReader> {
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(buffer);
  const contentFile = zip.file('content.xml');
  if (!contentFile) {
    throw new Error('Missing content.xml in OpenDocument (.odt) file');
  }

  const xml = await contentFile.async('string');
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const officeText = doc.getElementsByTagNameNS('*', 'text')[0];
  if (!officeText) {
    return finalizeReaderHtml('<p>Document is empty.</p>');
  }

  const html = serializeOdtBlocks(officeText);
  return finalizeReaderHtml(html || '<p>Document is empty.</p>');
}

const RTF_SKIP_DESTINATIONS = new Set([
  'fonttbl',
  'colortbl',
  'stylesheet',
  'info',
  'pict',
  'object',
  'header',
  'headerl',
  'headerr',
  'headerf',
  'footer',
  'footerl',
  'footerr',
  'footerf',
  'footnote',
  'fldinst',
  'listtable',
  'listoverridetable',
  'revtbl',
  'rsidtbl',
  'generator',
  'themedata',
  'colorschememapping',
  'latentstyles',
  'datastore',
  'xmlopen',
]);

export function parseRtfToReader(buffer: ArrayBuffer): ParsedDocxReader {
  const rtf = new TextDecoder('windows-1252', { fatal: false }).decode(buffer);
  const len = rtf.length;

  interface RtfState {
    bold: boolean;
    italic: boolean;
    skip: boolean;
    uc: number;
  }

  const stack: RtfState[] = [{ bold: false, italic: false, skip: false, uc: 1 }];
  let cur: RtfState = { bold: false, italic: false, skip: false, uc: 1 };
  let skipChars = 0;

  const paragraphs: Array<Array<{ text: string; bold: boolean; italic: boolean }>> = [[]];
  const hexDecoder = new TextDecoder('windows-1252');

  const pushText = (txt: string) => {
    if (cur.skip || !txt) return;
    const runs = paragraphs[paragraphs.length - 1];
    const prev = runs[runs.length - 1];
    if (prev && prev.bold === cur.bold && prev.italic === cur.italic) {
      prev.text += txt;
    } else {
      runs.push({ text: txt, bold: cur.bold, italic: cur.italic });
    }
  };

  let i = 0;
  while (i < len) {
    const ch = rtf[i];

    if (skipChars > 0 && ch !== '\\' && ch !== '{' && ch !== '}') {
      skipChars -= 1;
      i += 1;
      continue;
    }

    if (ch === '{') {
      stack.push({ ...cur });
      cur = { ...cur };
      i += 1;
      continue;
    }

    if (ch === '}') {
      if (stack.length > 1) {
        cur = stack.pop()!;
      }
      i += 1;
      continue;
    }

    if (ch === '\r' || ch === '\n') {
      i += 1;
      continue;
    }

    if (ch === '\\') {
      i += 1;
      if (i >= len) break;
      const next = rtf[i];

      if (next === '*' && !cur.skip) {
        cur.skip = true;
        i += 1;
        continue;
      }

      if (next === "'" && i + 2 < len) {
        const hex = rtf.slice(i + 1, i + 3);
        const byte = parseInt(hex, 16);
        if (!Number.isNaN(byte)) {
          if (skipChars > 0) {
            skipChars -= 1;
          } else {
            pushText(hexDecoder.decode(new Uint8Array([byte])));
          }
        }
        i += 3;
        continue;
      }

      if (next === '\\' || next === '{' || next === '}') {
        pushText(next);
        i += 1;
        continue;
      }
      if (next === '~') {
        pushText(' ');
        i += 1;
        continue;
      }
      if (next === '-' || next === '_') {
        if (next === '_') pushText('-');
        i += 1;
        continue;
      }

      // Control word
      const wordMatch = rtf.slice(i, i + 48).match(/^([a-zA-Z]+)(-?\d+)? ?/);
      if (wordMatch) {
        const word = wordMatch[1].toLowerCase();
        const paramStr = wordMatch[2];
        const param = paramStr !== undefined ? Number(paramStr) : null;
        i += wordMatch[0].length;

        if (RTF_SKIP_DESTINATIONS.has(word)) {
          cur.skip = true;
          continue;
        }
        if (cur.skip) continue;

        if (word === 'par' || word === 'line') {
          paragraphs.push([]);
        } else if (word === 'tab') {
          pushText('    ');
        } else if (word === 'emdash') {
          pushText('—');
        } else if (word === 'endash') {
          pushText('–');
        } else if (word === 'lquote') {
          pushText('‘');
        } else if (word === 'rquote') {
          pushText('’');
        } else if (word === 'ldblquote') {
          pushText('“');
        } else if (word === 'rdblquote') {
          pushText('”');
        } else if (word === 'bullet') {
          pushText('• ');
        } else if (word === 'b') {
          cur.bold = param === null ? true : param !== 0;
        } else if (word === 'i') {
          cur.italic = param === null ? true : param !== 0;
        } else if (word === 'plain') {
          cur.bold = false;
          cur.italic = false;
        } else if (word === 'uc' && param !== null) {
          cur.uc = Math.max(0, param);
        } else if (word === 'u' && param !== null) {
          const code = param < 0 ? param + 65536 : param;
          pushText(String.fromCodePoint(code));
          skipChars = cur.uc;
        }
        continue;
      }

      i += 1;
      continue;
    }

    pushText(ch);
    i += 1;
  }

  const html = paragraphs
    .map((runs) => {
      const inner = runs
        .map((r) => {
          let chunk = escapeHtml(r.text);
          if (r.bold) chunk = `<strong>${chunk}</strong>`;
          if (r.italic) chunk = `<em>${chunk}</em>`;
          return chunk;
        })
        .join('')
        .trim();
      return inner ? `<p>${inner}</p>` : '';
    })
    .filter(Boolean)
    .join('\n');

  return finalizeReaderHtml(html || '<p>Document is empty.</p>');
}

export function extractLegacyDocText(buffer: ArrayBuffer): string[] {
  const bytes = new Uint8Array(buffer);
  const paragraphs: string[] = [];

  let current = '';
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    const code = bytes[i] | (bytes[i + 1] << 8);
    const isReadable =
      code === 0x0a ||
      code === 0x0d ||
      code === 0x09 ||
      (code >= 0x20 && code <= 0x7e) ||
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3000 && code <= 0x303f) ||
      (code >= 0xff00 && code <= 0xffef);

    if (isReadable) {
      if (code === 0x0d || code === 0x0a) {
        if (current.trim().length >= 4) {
          paragraphs.push(current.trim());
        }
        current = '';
      } else {
        current += String.fromCharCode(code);
      }
    } else {
      if (current.trim().length >= 6) {
        paragraphs.push(current.trim());
      }
      current = '';
    }
  }
  if (current.trim().length >= 6) {
    paragraphs.push(current.trim());
  }

  const deduped: string[] = [];
  for (const p of paragraphs) {
    if (deduped[deduped.length - 1] !== p) {
      deduped.push(p);
    }
  }

  return deduped.slice(0, 600);
}
