import DOMPurify from 'dompurify';
import mammoth from 'mammoth/mammoth.browser';
import type { TocHeading } from '../types';

export interface ParsedDocxReader {
  html: string;
  headings: TocHeading[];
  warnings: string[];
}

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

export async function parseDocxToReader(buffer: ArrayBuffer): Promise<ParsedDocxReader> {
  const result = await mammoth.convertToHtml(
    { arrayBuffer: buffer },
    {
      includeDefaultStyleMap: true,
    }
  );

  const cleanHtml = DOMPurify.sanitize(result.value, {
    ADD_ATTR: ['id', 'colspan', 'rowspan'],
  });

  // Parse sanitized HTML to inject heading IDs, build TOC, and wrap tables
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

  const warnings = (result.messages ?? [])
    .filter((m) => m.type === 'warning' || m.type === 'error')
    .map((m) => m.message);

  return {
    html: doc.body.innerHTML,
    headings,
    warnings,
  };
}

export function extractLegacyDocText(buffer: ArrayBuffer): string[] {
  const bytes = new Uint8Array(buffer);
  const paragraphs: string[] = [];

  // Extract UTF-16LE readable segments common in Word 97-2003 FIB streams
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

  // Deduplicate adjacent identical segments
  const deduped: string[] = [];
  for (const p of paragraphs) {
    if (deduped[deduped.length - 1] !== p) {
      deduped.push(p);
    }
  }

  return deduped.slice(0, 600);
}
