import DOMPurify from 'dompurify';
import type JSZip from 'jszip';

export interface EpubChapterMeta {
  id: string;
  href: string;
  title: string;
}

export interface ParsedEpubBook {
  title: string;
  creator: string;
  chapters: EpubChapterMeta[];
  loadChapterHtml: (chapterIdx: number) => Promise<{ html: string; objectUrls: string[] }>;
}

function resolveRelativePath(baseFile: string, rel: string): string {
  const cleanRel = rel.split('#')[0];
  const parts = baseFile.includes('/') ? baseFile.split('/').slice(0, -1) : [];
  for (const seg of cleanRel.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return parts.join('/');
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
    default:
      return 'image/png';
  }
}

export async function parseEpubBuffer(buffer: ArrayBuffer): Promise<ParsedEpubBook> {
  const { default: JSZipCtor } = await import('jszip');
  const zip: JSZip = await JSZipCtor.loadAsync(buffer);

  const containerEntry = zip.file('META-INF/container.xml');
  if (!containerEntry) {
    throw new Error('Invalid EPUB: missing META-INF/container.xml');
  }

  const containerDoc = new DOMParser().parseFromString(
    await containerEntry.async('string'),
    'application/xml'
  );
  const rootfileEl = containerDoc.getElementsByTagNameNS('*', 'rootfile')[0];
  const opfPath = rootfileEl?.getAttribute('full-path');
  if (!opfPath) {
    throw new Error('Invalid EPUB: missing OPF rootfile path');
  }

  const opfEntry = zip.file(opfPath);
  if (!opfEntry) {
    throw new Error('Invalid EPUB: OPF package file not found');
  }

  const opfDoc = new DOMParser().parseFromString(await opfEntry.async('string'), 'application/xml');
  const title =
    opfDoc.getElementsByTagNameNS('*', 'title')[0]?.textContent?.trim() || 'EPUB Document';
  const creator =
    opfDoc.getElementsByTagNameNS('*', 'creator')[0]?.textContent?.trim() || '';

  // Manifest items
  const manifestById = new Map<string, { href: string; mediaType: string; properties: string }>();
  for (const item of Array.from(opfDoc.getElementsByTagNameNS('*', 'item'))) {
    const id = item.getAttribute('id');
    const href = item.getAttribute('href');
    if (id && href) {
      manifestById.set(id, {
        href: resolveRelativePath(opfPath, decodeURIComponent(href)),
        mediaType: item.getAttribute('media-type') ?? '',
        properties: item.getAttribute('properties') ?? '',
      });
    }
  }

  // Spine order
  const spineRefs = Array.from(opfDoc.getElementsByTagNameNS('*', 'itemref'))
    .map((r) => r.getAttribute('idref') ?? '')
    .filter(Boolean);

  // Extract TOC titles from EPUB3 nav or EPUB2 toc.ncx
  const navLabelsByPath = new Map<string, string>();
  const navItem = Array.from(manifestById.values()).find((m) => m.properties.includes('nav'));
  if (navItem) {
    const navFile = zip.file(navItem.href);
    if (navFile) {
      const navDoc = new DOMParser().parseFromString(await navFile.async('string'), 'text/html');
      navDoc.querySelectorAll('nav a[href]').forEach((a) => {
        const href = a.getAttribute('href');
        const txt = a.textContent?.trim();
        if (href && txt) {
          navLabelsByPath.set(resolveRelativePath(navItem.href, decodeURIComponent(href)), txt);
        }
      });
    }
  }

  const ncxItem = Array.from(manifestById.values()).find(
    (m) => m.mediaType === 'application/x-dtbncx+xml'
  );
  if (ncxItem) {
    const ncxFile = zip.file(ncxItem.href);
    if (ncxFile) {
      const ncxDoc = new DOMParser().parseFromString(await ncxFile.async('string'), 'application/xml');
      for (const np of Array.from(ncxDoc.getElementsByTagNameNS('*', 'navPoint'))) {
        const lbl = np.getElementsByTagNameNS('*', 'text')[0]?.textContent?.trim();
        const src = np.getElementsByTagNameNS('*', 'content')[0]?.getAttribute('src');
        if (lbl && src) {
          const full = resolveRelativePath(ncxItem.href, decodeURIComponent(src));
          if (!navLabelsByPath.has(full)) navLabelsByPath.set(full, lbl);
        }
      }
    }
  }

  const chapters: EpubChapterMeta[] = [];
  for (let i = 0; i < spineRefs.length; i += 1) {
    const m = manifestById.get(spineRefs[i]);
    if (!m) continue;
    chapters.push({
      id: `ch-${i}`,
      href: m.href,
      title: navLabelsByPath.get(m.href) || `Section ${i + 1}`,
    });
  }

  if (chapters.length === 0) {
    throw new Error('This EPUB file contains no readable chapters');
  }

  const loadChapterHtml = async (chapterIdx: number) => {
    const ch = chapters[chapterIdx];
    const objectUrls: string[] = [];
    if (!ch) return { html: '<p>Chapter not found.</p>', objectUrls };

    const entry = zip.file(ch.href);
    if (!entry) return { html: '<p>Chapter file missing in archive.</p>', objectUrls };

    const rawXhtml = await entry.async('string');
    const doc = new DOMParser().parseFromString(rawXhtml, 'text/html');

    // Resolve embedded images safely into object URLs
    const imgs = Array.from(doc.querySelectorAll('img[src], image[href], image[xlink\\:href]'));
    for (const img of imgs) {
      const rawSrc =
        img.getAttribute('src') ??
        img.getAttribute('href') ??
        img.getAttribute('xlink:href') ??
        '';
      if (!rawSrc || /^https?:|^data:|^blob:/i.test(rawSrc)) continue;
      const assetPath = resolveRelativePath(ch.href, decodeURIComponent(rawSrc));
      const assetFile = zip.file(assetPath);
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

    const bodyHtml = doc.body?.innerHTML || rawXhtml;
    const sanitized = DOMPurify.sanitize(bodyHtml, {
      ALLOW_UNKNOWN_PROTOCOLS: false,
      ADD_ATTR: ['colspan', 'rowspan'],
    });
    return { html: sanitized, objectUrls };
  };

  return { title, creator, chapters, loadChapterHtml };
}
