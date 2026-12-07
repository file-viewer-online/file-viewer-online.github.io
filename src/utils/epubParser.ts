import DOMPurify from 'dompurify';
import type JSZip from 'jszip';
import type {
  EbookChapterMeta,
  EbookTocItem,
  LoadedEbookChapter,
  ParsedEbook,
} from './ebookTypes';

function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function normalizeZipPath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\/+/, '');
}

function resolveRelativePath(baseFile: string, rel: string): string {
  const cleanRel = safeDecodeURIComponent(rel.split('#')[0].split('?')[0]).replace(/\\/g, '/');
  if (cleanRel.startsWith('/')) {
    return normalizeZipPath(cleanRel);
  }
  const normalizedBase = normalizeZipPath(baseFile);
  const parts = normalizedBase.includes('/') ? normalizedBase.split('/').slice(0, -1) : [];
  for (const seg of cleanRel.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return parts.join('/');
}

function splitHrefAndFragment(rawHref: string): { path: string; fragment?: string } {
  const hashIdx = rawHref.indexOf('#');
  if (hashIdx === -1) return { path: rawHref };
  return {
    path: rawHref.slice(0, hashIdx),
    fragment: safeDecodeURIComponent(rawHref.slice(hashIdx + 1)) || undefined,
  };
}

function guessImageMime(path: string): string {
  const ext = path.toLowerCase().split('.').pop() ?? '';
  switch (ext) {
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'gif':
      return 'image/gif';
    case 'webp':
      return 'image/webp';
    case 'svg':
      return 'image/svg+xml';
    case 'avif':
      return 'image/avif';
    case 'bmp':
      return 'image/bmp';
    default:
      return 'image/png';
  }
}

function findZipEntry(
  zip: JSZip,
  lowerMap: Map<string, JSZip.JSZipObject>,
  rawPath: string
): JSZip.JSZipObject | null {
  const norm = normalizeZipPath(rawPath);
  return zip.file(norm) ?? lowerMap.get(norm.toLowerCase()) ?? null;
}

const SAFE_EBOOK_URI_RE =
  /^(?:(?:https?|mailto|blob):|data:image\/(?:png|jpe?g|gif|webp|avif|bmp|svg\+xml);|[^a-z]|[a-z+.-]+(?:[^a-z+.-:]|$))/i;

function sanitizeEbookHtml(html: string): string {
  return DOMPurify.sanitize(html, {
    ALLOW_UNKNOWN_PROTOCOLS: false,
    ALLOWED_URI_REGEXP: SAFE_EBOOK_URI_RE,
    ADD_ATTR: ['colspan', 'rowspan', 'id', 'name', 'data-ebook-href', 'target', 'rel'],
    FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form'],
  });
}

function extractHeadingFromDoc(doc: Document): string | undefined {
  const heading = doc.body?.querySelector('h1, h2, h3');
  const txt = heading?.textContent?.replace(/\s+/g, ' ').trim();
  if (txt && txt.length <= 120) return txt;
  const titleTxt = doc.querySelector('title')?.textContent?.replace(/\s+/g, ' ').trim();
  if (titleTxt && titleTxt.length <= 120 && !/^unknown$/i.test(titleTxt)) return titleTxt;
  return undefined;
}

export async function parseEpubBuffer(buffer: ArrayBuffer): Promise<ParsedEbook> {
  const { default: JSZipCtor } = await import('jszip');
  const zip: JSZip = await JSZipCtor.loadAsync(buffer);

  const lowerMap = new Map<string, JSZip.JSZipObject>();
  zip.forEach((relPath, file) => {
    if (!file.dir) {
      lowerMap.set(normalizeZipPath(relPath).toLowerCase(), file);
    }
  });

  const containerEntry = findZipEntry(zip, lowerMap, 'META-INF/container.xml');
  if (!containerEntry) {
    throw new Error('Invalid EPUB: missing META-INF/container.xml');
  }

  const containerDoc = new DOMParser().parseFromString(
    await containerEntry.async('string'),
    'application/xml'
  );
  const rootfileEl = containerDoc.getElementsByTagNameNS('*', 'rootfile')[0];
  const opfPathRaw = rootfileEl?.getAttribute('full-path');
  if (!opfPathRaw) {
    throw new Error('Invalid EPUB: missing OPF rootfile path');
  }
  const opfPath = normalizeZipPath(safeDecodeURIComponent(opfPathRaw));

  const opfEntry = findZipEntry(zip, lowerMap, opfPath);
  if (!opfEntry) {
    throw new Error('Invalid EPUB: OPF package file not found');
  }

  const opfDoc = new DOMParser().parseFromString(await opfEntry.async('string'), 'application/xml');
  const title =
    opfDoc.getElementsByTagNameNS('*', 'title')[0]?.textContent?.trim() || 'EPUB Book';
  const creator =
    opfDoc.getElementsByTagNameNS('*', 'creator')[0]?.textContent?.trim() || '';
  const publisher =
    opfDoc.getElementsByTagNameNS('*', 'publisher')[0]?.textContent?.trim() || undefined;
  const language =
    opfDoc.getElementsByTagNameNS('*', 'language')[0]?.textContent?.trim() || undefined;

  // Manifest items
  const manifestById = new Map<string, { href: string; mediaType: string; properties: string }>();
  for (const item of Array.from(opfDoc.getElementsByTagNameNS('*', 'item'))) {
    const id = item.getAttribute('id');
    const href = item.getAttribute('href');
    if (id && href) {
      manifestById.set(id, {
        href: resolveRelativePath(opfPath, href),
        mediaType: item.getAttribute('media-type') ?? '',
        properties: item.getAttribute('properties') ?? '',
      });
    }
  }

  // Cover image (EPUB3 properties="cover-image" or EPUB2 <meta name="cover" content="id">)
  const sharedObjectUrls: string[] = [];
  let coverUrl: string | undefined;
  let coverItem = Array.from(manifestById.values()).find((m) =>
    m.properties.split(/\s+/).includes('cover-image')
  );
  if (!coverItem) {
    for (const meta of Array.from(opfDoc.getElementsByTagNameNS('*', 'meta'))) {
      if (meta.getAttribute('name')?.toLowerCase() === 'cover') {
        const coverId = meta.getAttribute('content');
        if (coverId && manifestById.has(coverId)) {
          coverItem = manifestById.get(coverId);
          break;
        }
      }
    }
  }
  if (coverItem) {
    const coverFile = findZipEntry(zip, lowerMap, coverItem.href);
    if (coverFile) {
      try {
        const buf = await coverFile.async('arraybuffer');
        coverUrl = URL.createObjectURL(
          new Blob([buf], { type: coverItem.mediaType || guessImageMime(coverItem.href) })
        );
        sharedObjectUrls.push(coverUrl);
      } catch {
        // Ignore broken cover asset
      }
    }
  }

  // Spine order
  const spineRefs = Array.from(opfDoc.getElementsByTagNameNS('*', 'itemref'))
    .map((r) => r.getAttribute('idref') ?? '')
    .filter(Boolean);

  const chapters: EbookChapterMeta[] = [];
  const chapterIndexByLowerHref = new Map<string, number>();

  for (const idref of spineRefs) {
    const m = manifestById.get(idref);
    if (!m) continue;
    const idx = chapters.length;
    chapters.push({
      id: `ch-${idx}`,
      href: m.href,
      title: `Section ${idx + 1}`,
    });
    chapterIndexByLowerHref.set(m.href.toLowerCase(), idx);
  }

  if (chapters.length === 0) {
    throw new Error('This EPUB file contains no readable chapters');
  }

  // Extract nested TOC from EPUB3 nav or EPUB2 toc.ncx
  const toc: EbookTocItem[] = [];
  let tocSeq = 0;

  const pushTocEntry = (label: string, targetPath: string, fragment: string | undefined, depth: number) => {
    const idx = chapterIndexByLowerHref.get(targetPath.toLowerCase());
    if (idx === undefined) return;
    const cleanLabel = label.replace(/\s+/g, ' ').trim();
    if (!cleanLabel) return;
    toc.push({
      id: `toc-${tocSeq++}`,
      label: cleanLabel,
      chapterIdx: idx,
      fragment,
      depth: Math.min(4, Math.max(1, depth)),
    });
    if (chapters[idx].title === `Section ${idx + 1}` && !fragment) {
      chapters[idx].title = cleanLabel;
    } else if (chapters[idx].title === `Section ${idx + 1}`) {
      chapters[idx].title = cleanLabel;
    }
  };

  const navItem = Array.from(manifestById.values()).find((m) =>
    m.properties.split(/\s+/).includes('nav')
  );
  if (navItem) {
    const navFile = findZipEntry(zip, lowerMap, navItem.href);
    if (navFile) {
      const navDoc = new DOMParser().parseFromString(await navFile.async('string'), 'text/html');
      const tocNav =
        navDoc.querySelector('nav[epub\\:type*="toc"], nav[role="doc-toc"], nav#toc') ??
        navDoc.querySelector('nav');
      const walkOl = (ol: Element, depth: number) => {
        for (const li of Array.from(ol.children)) {
          if (li.tagName.toLowerCase() !== 'li') continue;
          const link = Array.from(li.children).find((c) => c.tagName.toLowerCase() === 'a');
          if (link) {
            const rawHref = link.getAttribute('href');
            const label = link.textContent?.trim() ?? '';
            if (rawHref && label) {
              const { path, fragment } = splitHrefAndFragment(rawHref);
              const resolved = path ? resolveRelativePath(navItem.href, path) : navItem.href;
              pushTocEntry(label, resolved, fragment, depth);
            }
          }
          for (const child of Array.from(li.children)) {
            if (child.tagName.toLowerCase() === 'ol' || child.tagName.toLowerCase() === 'ul') {
              walkOl(child, depth + 1);
            }
          }
        }
      };
      const rootList = tocNav?.querySelector('ol, ul');
      if (rootList) walkOl(rootList, 1);
    }
  }

  if (toc.length === 0) {
    const ncxItem = Array.from(manifestById.values()).find(
      (m) => m.mediaType === 'application/x-dtbncx+xml'
    );
    if (ncxItem) {
      const ncxFile = findZipEntry(zip, lowerMap, ncxItem.href);
      if (ncxFile) {
        const ncxDoc = new DOMParser().parseFromString(
          await ncxFile.async('string'),
          'application/xml'
        );
        const navMap = ncxDoc.getElementsByTagNameNS('*', 'navMap')[0];
        const walkNavPoints = (parent: Element, depth: number) => {
          for (const child of Array.from(parent.children)) {
            if (child.localName !== 'navPoint') continue;
            const navLabel = Array.from(child.children).find((c) => c.localName === 'navLabel');
            const label =
              navLabel?.getElementsByTagNameNS('*', 'text')[0]?.textContent?.trim() ?? '';
            const contentEl = Array.from(child.children).find((c) => c.localName === 'content');
            const src = contentEl?.getAttribute('src') ?? '';
            if (label && src) {
              const { path, fragment } = splitHrefAndFragment(src);
              const resolved = resolveRelativePath(ncxItem.href, path);
              pushTocEntry(label, resolved, fragment, depth);
            }
            walkNavPoints(child, depth + 1);
          }
        };
        if (navMap) walkNavPoints(navMap, 1);
      }
    }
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

  const resolveInternalLink = (
    href: string,
    fromChapterIdx: number
  ): { chapterIdx: number; fragment?: string } | null => {
    const fromCh = chapters[fromChapterIdx];
    if (!fromCh) return null;
    const { path, fragment } = splitHrefAndFragment(href);
    if (!path) {
      return { chapterIdx: fromChapterIdx, fragment };
    }
    const targetPath = resolveRelativePath(fromCh.href, path);
    const targetIdx = chapterIndexByLowerHref.get(targetPath.toLowerCase());
    if (targetIdx === undefined) return null;
    return { chapterIdx: targetIdx, fragment };
  };

  const loadChapterHtml = async (chapterIdx: number): Promise<LoadedEbookChapter> => {
    const ch = chapters[chapterIdx];
    const objectUrls: string[] = [];
    if (!ch) return { html: '<p>Chapter not found.</p>', objectUrls };

    const entry = findZipEntry(zip, lowerMap, ch.href);
    if (!entry) return { html: '<p>Chapter file missing in archive.</p>', objectUrls };

    const rawXhtml = await entry.async('string');
    const doc = new DOMParser().parseFromString(rawXhtml, 'text/html');
    const discoveredTitle =
      ch.title === `Section ${chapterIdx + 1}` ? extractHeadingFromDoc(doc) : undefined;

    // Resolve SVG-wrapped single images (very common for EPUB covers & full-bleed plates)
    for (const svg of Array.from(doc.querySelectorAll('svg'))) {
      const svgImage = svg.querySelector('image');
      if (!svgImage) continue;
      const hasComplexVectors = svg.querySelector(
        'path, circle, rect, polygon, polyline, line, ellipse, text'
      );
      const rawSrc =
        svgImage.getAttribute('href') ??
        svgImage.getAttribute('xlink:href') ??
        svgImage.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ??
        '';
      if (!rawSrc || /^https?:|^data:|^blob:/i.test(rawSrc)) continue;
      const assetPath = resolveRelativePath(ch.href, rawSrc);
      const assetFile = findZipEntry(zip, lowerMap, assetPath);
      if (!assetFile) continue;
      try {
        const buf = await assetFile.async('arraybuffer');
        const url = URL.createObjectURL(new Blob([buf], { type: guessImageMime(assetPath) }));
        objectUrls.push(url);
        if (!hasComplexVectors) {
          const replacement = doc.createElement('img');
          replacement.setAttribute('src', url);
          replacement.setAttribute('alt', title || 'Book illustration');
          replacement.setAttribute('class', 'dv-ebook-cover-img');
          svg.replaceWith(replacement);
        } else {
          svgImage.setAttribute('href', url);
        }
      } catch {
        // Ignore broken image ref
      }
    }

    // Resolve standard <img> elements
    for (const img of Array.from(doc.querySelectorAll('img[src]'))) {
      const rawSrc = img.getAttribute('src') ?? '';
      if (!rawSrc || /^https?:|^data:|^blob:/i.test(rawSrc)) continue;
      const assetPath = resolveRelativePath(ch.href, rawSrc);
      const assetFile = findZipEntry(zip, lowerMap, assetPath);
      if (!assetFile) continue;
      try {
        const buf = await assetFile.async('arraybuffer');
        const url = URL.createObjectURL(new Blob([buf], { type: guessImageMime(assetPath) }));
        objectUrls.push(url);
        img.setAttribute('src', url);
      } catch {
        // Ignore broken image ref
      }
    }

    // Rewrite internal links so clicks navigate inside the reader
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

    const bodyHtml = doc.body?.innerHTML || rawXhtml;
    return {
      html: sanitizeEbookHtml(bodyHtml),
      objectUrls,
      discoveredTitle,
    };
  };

  return {
    format: 'EPUB',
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
      sharedObjectUrls.forEach((u) => URL.revokeObjectURL(u));
    },
  };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function parseFb2Buffer(buffer: ArrayBuffer): Promise<ParsedEbook> {
  const xmlText = new TextDecoder('utf-8').decode(buffer);
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  if (doc.querySelector('parsererror')) {
    throw new Error('Invalid FictionBook (.fb2) XML file');
  }

  const title =
    doc.getElementsByTagNameNS('*', 'book-title')[0]?.textContent?.trim() || 'FictionBook';
  const authorEl = doc.getElementsByTagNameNS('*', 'author')[0];
  const creator = authorEl
    ? [
        authorEl.getElementsByTagNameNS('*', 'first-name')[0]?.textContent?.trim(),
        authorEl.getElementsByTagNameNS('*', 'middle-name')[0]?.textContent?.trim(),
        authorEl.getElementsByTagNameNS('*', 'last-name')[0]?.textContent?.trim(),
      ]
        .filter(Boolean)
        .join(' ')
    : '';
  const language = doc.getElementsByTagNameNS('*', 'lang')[0]?.textContent?.trim() || undefined;

  // Decode embedded base64 binaries into blob URLs
  const binaryUrls = new Map<string, string>();
  const allObjectUrls: string[] = [];
  for (const bin of Array.from(doc.getElementsByTagNameNS('*', 'binary'))) {
    const id = bin.getAttribute('id');
    const contentType = bin.getAttribute('content-type') || 'image/jpeg';
    const b64 = bin.textContent?.replace(/\s+/g, '') ?? '';
    if (!id || !b64) continue;
    try {
      const raw = atob(b64);
      const bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
      const url = URL.createObjectURL(new Blob([bytes], { type: contentType }));
      binaryUrls.set(id, url);
      binaryUrls.set(`#${id}`, url);
      allObjectUrls.push(url);
    } catch {
      // Ignore malformed binary entry
    }
  }

  let coverUrl: string | undefined;
  const coverImageEl = doc
    .getElementsByTagNameNS('*', 'coverpage')[0]
    ?.getElementsByTagNameNS('*', 'image')[0];
  if (coverImageEl) {
    const href =
      coverImageEl.getAttribute('l:href') ??
      coverImageEl.getAttribute('xlink:href') ??
      coverImageEl.getAttribute('href') ??
      '';
    if (href) coverUrl = binaryUrls.get(href) ?? binaryUrls.get(href.replace(/^#/, ''));
  }

  const renderNode = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) {
      return escapeHtml(node.textContent ?? '');
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    const el = node as Element;
    const tag = el.localName.toLowerCase();
    const inner = () => Array.from(el.childNodes).map(renderNode).join('');

    switch (tag) {
      case 'section':
        return `<div class="dv-fb2-section">${inner()}</div>`;
      case 'title':
        return `<h2>${inner()}</h2>`;
      case 'subtitle':
        return `<h3>${inner()}</h3>`;
      case 'p':
        return `<p>${inner()}</p>`;
      case 'empty-line':
        return '<br />';
      case 'emphasis':
        return `<em>${inner()}</em>`;
      case 'strong':
        return `<strong>${inner()}</strong>`;
      case 'strikethrough':
        return `<del>${inner()}</del>`;
      case 'code':
        return `<code>${inner()}</code>`;
      case 'cite':
      case 'epigraph':
        return `<blockquote>${inner()}</blockquote>`;
      case 'poem':
      case 'stanza':
        return `<div class="dv-fb2-stanza">${inner()}</div>`;
      case 'v':
        return `<p style="margin:2px 0;font-style:italic">${inner()}</p>`;
      case 'image': {
        const href =
          el.getAttribute('l:href') ??
          el.getAttribute('xlink:href') ??
          el.getAttribute('href') ??
          '';
        const url = binaryUrls.get(href) ?? binaryUrls.get(href.replace(/^#/, ''));
        return url ? `<img src="${url}" alt="Illustration" />` : '';
      }
      default:
        return inner();
    }
  };

  const bodies = Array.from(doc.getElementsByTagNameNS('*', 'body'));
  const chapterHtmls: string[] = [];
  const chapters: EbookChapterMeta[] = [];
  const toc: EbookTocItem[] = [];

  for (const body of bodies) {
    const topSections = Array.from(body.children).filter(
      (c) => c.localName.toLowerCase() === 'section'
    );
    const units = topSections.length > 0 ? topSections : [body];
    for (const unit of units) {
      const idx = chapters.length;
      const titleEl = Array.from(unit.children).find((c) => c.localName.toLowerCase() === 'title');
      const secTitle =
        titleEl?.textContent?.replace(/\s+/g, ' ').trim() || `Section ${idx + 1}`;
      const html = sanitizeEbookHtml(renderNode(unit));
      chapterHtmls.push(html);
      chapters.push({
        id: `ch-${idx}`,
        href: `fb2-${idx}`,
        title: secTitle,
        estimatedChars: html.length,
      });
      toc.push({
        id: `toc-${idx}`,
        label: secTitle,
        chapterIdx: idx,
        depth: 1,
      });
    }
  }

  if (chapters.length === 0) {
    throw new Error('This FictionBook (.fb2) file contains no readable sections');
  }

  return {
    format: 'FB2',
    title,
    creator,
    language,
    coverUrl,
    chapters,
    toc,
    loadChapterHtml: async (idx) => ({
      html: chapterHtmls[idx] ?? '<p>Section not found.</p>',
      objectUrls: [],
    }),
    destroy: () => {
      allObjectUrls.forEach((u) => URL.revokeObjectURL(u));
    },
  };
}
