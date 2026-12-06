export interface PptxParagraph {
  text: string;
  level: number;
  isBullet: boolean;
}

export interface PptxShapeBlock {
  kind: 'title' | 'subtitle' | 'body';
  paragraphs: PptxParagraph[];
}

export interface PptxTableBlock {
  rows: string[][];
}

export interface PptxImageBlock {
  url: string;
  alt: string;
}

export interface PptxSlide {
  number: number;
  title: string;
  blocks: PptxShapeBlock[];
  tables: PptxTableBlock[];
  images: PptxImageBlock[];
  notes: string[];
}

export interface ParsedPptxDeck {
  slides: PptxSlide[];
  objectUrls: string[];
}

function normalizePptPath(baseDir: string, target: string): string {
  const clean = target.replace(/^\/+/, '');
  if (clean.startsWith('ppt/')) return clean;
  const baseParts = baseDir ? baseDir.split('/') : [];
  for (const part of clean.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      baseParts.pop();
    } else {
      baseParts.push(part);
    }
  }
  return baseParts.join('/');
}

function getSlideRelsPath(slidePath: string): string {
  const idx = slidePath.lastIndexOf('/');
  const dir = slidePath.slice(0, idx);
  const file = slidePath.slice(idx + 1);
  return `${dir}/_rels/${file}.rels`;
}

function guessMediaMime(path: string): string {
  const ext = path.toLowerCase().split('.').pop() ?? '';
  switch (ext) {
    case 'png':
      return 'image/png';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'gif':
      return 'image/gif';
    case 'webp':
      return 'image/webp';
    case 'svg':
      return 'image/svg+xml';
    case 'bmp':
      return 'image/bmp';
    default:
      return 'image/png';
  }
}

function extractParagraphsFromElement(root: Element): PptxParagraph[] {
  const pNodes = Array.from(root.getElementsByTagNameNS('*', 'p'));
  const result: PptxParagraph[] = [];

  for (const p of pNodes) {
    const tNodes = Array.from(p.getElementsByTagNameNS('*', 't'));
    const text = tNodes.map((t) => t.textContent ?? '').join('').trim();
    if (!text) continue;

    const pPr = Array.from(p.children).find((el) => el.localName === 'pPr');
    const lvl = Number(pPr?.getAttribute('lvl') ?? '0');
    const hasBuNone = pPr ? Array.from(pPr.children).some((el) => el.localName === 'buNone') : false;
    const hasBulletEl = pPr
      ? Array.from(pPr.children).some(
          (el) => el.localName === 'buChar' || el.localName === 'buAutoNum'
        )
      : false;

    result.push({
      text,
      level: Number.isFinite(lvl) ? Math.max(0, Math.min(lvl, 4)) : 0,
      isBullet: !hasBuNone && (hasBulletEl || lvl > 0),
    });
  }

  return result;
}

export async function parsePptxBuffer(buffer: ArrayBuffer): Promise<ParsedPptxDeck> {
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(buffer);
  const objectUrls: string[] = [];

  const presRelsMap = new Map<string, string>();
  const presRelsFile = zip.file('ppt/_rels/presentation.xml.rels');
  if (presRelsFile) {
    const relsDoc = new DOMParser().parseFromString(await presRelsFile.async('string'), 'application/xml');
    for (const rel of Array.from(relsDoc.getElementsByTagName('Relationship'))) {
      const id = rel.getAttribute('Id');
      const target = rel.getAttribute('Target');
      if (id && target) {
        presRelsMap.set(id, normalizePptPath('ppt', target));
      }
    }
  }

  let slidePaths: string[] = [];
  const presFile = zip.file('ppt/presentation.xml');
  if (presFile) {
    const presDoc = new DOMParser().parseFromString(await presFile.async('string'), 'application/xml');
    const sldIds = Array.from(presDoc.getElementsByTagNameNS('*', 'sldId'));
    slidePaths = sldIds
      .map((el) => {
        const rId =
          el.getAttribute('r:id') ??
          el.getAttributeNS(
            'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
            'id'
          ) ??
          '';
        return presRelsMap.get(rId) ?? '';
      })
      .filter(Boolean);
  }

  if (slidePaths.length === 0) {
    slidePaths = Object.keys(zip.files)
      .filter((p) => /^ppt\/slides\/slide\d+\.xml$/i.test(p))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }

  const slides: PptxSlide[] = [];

  for (let idx = 0; idx < slidePaths.length; idx += 1) {
    const slidePath = slidePaths[idx];
    const slideFile = zip.file(slidePath);
    if (!slideFile) continue;

    const slideXml = await slideFile.async('string');
    const slideDoc = new DOMParser().parseFromString(slideXml, 'application/xml');
    const slideDir = slidePath.slice(0, slidePath.lastIndexOf('/'));

    // Read slide relationships for images & notes
    const imageMap = new Map<string, string>();
    let notesPath: string | null = null;
    const relsEntry = zip.file(getSlideRelsPath(slidePath));
    if (relsEntry) {
      const relsDoc = new DOMParser().parseFromString(await relsEntry.async('string'), 'application/xml');
      for (const rel of Array.from(relsDoc.getElementsByTagName('Relationship'))) {
        const id = rel.getAttribute('Id');
        const type = rel.getAttribute('Type') ?? '';
        const target = rel.getAttribute('Target') ?? '';
        if (!id || !target) continue;
        if (type.endsWith('/image')) {
          imageMap.set(id, normalizePptPath(slideDir, target));
        } else if (type.endsWith('/notesSlide')) {
          notesPath = normalizePptPath(slideDir, target);
        }
      }
    }

    const blocks: PptxShapeBlock[] = [];
    const shapes = Array.from(slideDoc.getElementsByTagNameNS('*', 'sp'));
    let slideTitle = '';

    for (const sp of shapes) {
      const txBody = Array.from(sp.children).find((el) => el.localName === 'txBody');
      if (!txBody) continue;
      const paragraphs = extractParagraphsFromElement(txBody);
      if (paragraphs.length === 0) continue;

      const ph = sp.getElementsByTagNameNS('*', 'ph')[0];
      const phType = ph?.getAttribute('type') ?? '';

      if (phType === 'sldNum' || phType === 'dt' || phType === 'ftr') {
        continue;
      }

      if (phType === 'title' || phType === 'ctrTitle') {
        if (!slideTitle) {
          slideTitle = paragraphs.map((p) => p.text).join(' ');
        }
        blocks.push({ kind: 'title', paragraphs });
      } else if (phType === 'subTitle') {
        blocks.push({ kind: 'subtitle', paragraphs });
      } else {
        blocks.push({ kind: 'body', paragraphs });
      }
    }

    if (!slideTitle) {
      const firstBodyPara = blocks[0]?.paragraphs[0]?.text;
      slideTitle = firstBodyPara ? firstBodyPara.slice(0, 72) : `Slide ${idx + 1}`;
    }

    // Extract tables
    const tables: PptxTableBlock[] = [];
    for (const tbl of Array.from(slideDoc.getElementsByTagNameNS('*', 'tbl'))) {
      const rows: string[][] = [];
      for (const tr of Array.from(tbl.children).filter((el) => el.localName === 'tr')) {
        const cells = Array.from(tr.children)
          .filter((el) => el.localName === 'tc')
          .map((tc) =>
            extractParagraphsFromElement(tc)
              .map((p) => p.text)
              .join('\n')
          );
        if (cells.length > 0) rows.push(cells);
      }
      if (rows.length > 0) tables.push({ rows });
    }

    // Extract embedded images
    const images: PptxImageBlock[] = [];
    const pics = Array.from(slideDoc.getElementsByTagNameNS('*', 'pic'));
    for (const pic of pics) {
      const blip = pic.getElementsByTagNameNS('*', 'blip')[0];
      const rEmbed =
        blip?.getAttribute('r:embed') ??
        blip?.getAttributeNS(
          'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
          'embed'
        ) ??
        '';
      const imgPath = imageMap.get(rEmbed);
      if (!imgPath) continue;
      const imgFile = zip.file(imgPath);
      if (!imgFile) continue;
      try {
        const imgBuf = await imgFile.async('arraybuffer');
        const mime = guessMediaMime(imgPath);
        const url = URL.createObjectURL(new Blob([imgBuf], { type: mime }));
        objectUrls.push(url);
        const cNvPr = pic.getElementsByTagNameNS('*', 'cNvPr')[0];
        const alt =
          cNvPr?.getAttribute('descr') ||
          cNvPr?.getAttribute('name') ||
          imgPath.split('/').pop() ||
          'Slide image';
        images.push({ url, alt });
      } catch {
        // Skip unreadable media item
      }
    }

    // Extract speaker notes
    const notes: string[] = [];
    if (notesPath) {
      const notesFile = zip.file(notesPath);
      if (notesFile) {
        const notesDoc = new DOMParser().parseFromString(
          await notesFile.async('string'),
          'application/xml'
        );
        for (const sp of Array.from(notesDoc.getElementsByTagNameNS('*', 'sp'))) {
          const ph = sp.getElementsByTagNameNS('*', 'ph')[0];
          const phType = ph?.getAttribute('type') ?? '';
          if (phType === 'sldImg' || phType === 'sldNum') continue;
          const txBody = Array.from(sp.children).find((el) => el.localName === 'txBody');
          if (!txBody) continue;
          for (const p of extractParagraphsFromElement(txBody)) {
            notes.push(p.text);
          }
        }
      }
    }

    slides.push({
      number: idx + 1,
      title: slideTitle,
      blocks,
      tables,
      images,
      notes,
    });
  }

  if (slides.length === 0) {
    throw new Error('No slides found in this PowerPoint deck');
  }

  return { slides, objectUrls };
}
