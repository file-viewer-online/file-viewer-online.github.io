import type JSZip from 'jszip';

export interface OfdColor {
  css: string;
  alpha: number; // 0..1
}

export interface OfdTextCode {
  x: number;
  y: number;
  text: string;
  deltaX?: number[];
  deltaY?: number[];
}

export interface OfdTextObject {
  kind: 'text';
  boundary: [number, number, number, number];
  fontId?: string;
  sizeMm: number;
  weight?: number;
  italic: boolean;
  hScale: number;
  fill: boolean;
  stroke: boolean;
  lineWidthMm: number;
  ctm?: [number, number, number, number, number, number];
  alpha: number;
  fillColor?: OfdColor;
  strokeColor?: OfdColor;
  codes: OfdTextCode[];
  readDirection: number;
  charDirection: number;
}

export interface OfdPathObject {
  kind: 'path';
  boundary: [number, number, number, number];
  ctm?: [number, number, number, number, number, number];
  fill: boolean;
  stroke: boolean;
  lineWidthMm: number;
  dashOffsetMm: number;
  dashPatternMm?: number[];
  cap: 'butt' | 'round' | 'square';
  join: 'miter' | 'round' | 'bevel';
  rule: 'nonzero' | 'evenodd';
  alpha: number;
  fillColor?: OfdColor;
  strokeColor?: OfdColor;
  abbreviatedData: string;
}

export interface OfdImageObject {
  kind: 'image';
  boundary: [number, number, number, number];
  resourceId: string;
  ctm?: [number, number, number, number, number, number];
  alpha: number;
}

export type OfdDrawObject = OfdTextObject | OfdPathObject | OfdImageObject;

export interface OfdLayer {
  zOrder: 'background' | 'body' | 'foreground';
  objects: OfdDrawObject[];
}

export interface OfdFont {
  id: string;
  fontName: string;
  familyName?: string;
  bold: boolean;
  italic: boolean;
  fontData?: Uint8Array;
}

export interface OfdMedia {
  id: string;
  type: string;
  format?: string;
  mime: string;
  data: Uint8Array;
}

export interface OfdStamp {
  pageRef: string;
  boundary: [number, number, number, number];
  signatureIdx: number;
  imageData?: Uint8Array;
  imageMime?: string;
  nestedPage?: OfdPage | null;
}

export interface OfdPage {
  index: number;
  id: string;
  widthMm: number;
  heightMm: number;
  layers: OfdLayer[];
  stamps: OfdStamp[];
  plainText: string;
}

export interface OfdOutlineNode {
  title: string;
  pageIndex: number | null;
  children: OfdOutlineNode[];
}

export interface OfdSignatureSummary {
  id: string;
  provider?: string;
  method?: string;
  signedDate?: string;
  pageIndices: number[];
}

export interface OfdDocInfo {
  docId?: string;
  title?: string;
  author?: string;
  subject?: string;
  creationDate?: string;
  modDate?: string;
  creator?: string;
  customDatas: Array<{ name: string; value: string }>;
}

export interface ParsedOfdDocument {
  docInfo: OfdDocInfo;
  fonts: Map<string, OfdFont>;
  media: Map<string, OfdMedia>;
  pages: OfdPage[];
  outlines: OfdOutlineNode[];
  signatures: OfdSignatureSummary[];
}

function childrenLocal(parent: Element | Document, local: string): Element[] {
  const out: Element[] = [];
  const children = parent.children;
  for (let i = 0; i < children.length; i += 1) {
    if (children[i].localName === local) out.push(children[i]);
  }
  return out;
}

function firstLocal(parent: Element | Document, local: string): Element | null {
  const children = parent.children;
  for (let i = 0; i < children.length; i += 1) {
    if (children[i].localName === local) return children[i];
  }
  return null;
}

function findDescendantsLocal(root: Element, local: string): Element[] {
  const out: Element[] = [];
  const walk = (el: Element) => {
    for (let i = 0; i < el.children.length; i += 1) {
      const ch = el.children[i];
      if (ch.localName === local) out.push(ch);
      walk(ch);
    }
  };
  walk(root);
  return out;
}

function childTextLocal(parent: Element, local: string): string | undefined {
  const el = firstLocal(parent, local);
  const txt = el?.textContent?.trim();
  return txt || undefined;
}

function normalizeZipPath(path: string): string {
  const parts = path.replace(/\\/g, '/').split('/');
  const out: string[] = [];
  for (const seg of parts) {
    if (!seg || seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  return out.join('/');
}

function dirOf(zipPath: string): string {
  const norm = normalizeZipPath(zipPath);
  const idx = norm.lastIndexOf('/');
  return idx === -1 ? '' : norm.slice(0, idx);
}

function resolveRefPath(baseDir: string, ref: string | null | undefined, docDir: string): string {
  if (!ref) return '';
  const trimmed = ref.trim().replace(/\\/g, '/');
  if (!trimmed) return '';
  if (trimmed.startsWith('/')) {
    return normalizeZipPath(trimmed.slice(1));
  }
  if (baseDir) {
    return normalizeZipPath(`${baseDir}/${trimmed}`);
  }
  return docDir ? normalizeZipPath(`${docDir}/${trimmed}`) : normalizeZipPath(trimmed);
}

function buildZipIndex(zip: JSZip): Map<string, JSZip.JSZipObject> {
  const map = new Map<string, JSZip.JSZipObject>();
  zip.forEach((relPath, obj) => {
    if (!obj.dir) {
      map.set(normalizeZipPath(relPath).toLowerCase(), obj);
    }
  });
  return map;
}

async function readZipBytes(
  zip: JSZip,
  index: Map<string, JSZip.JSZipObject>,
  candidatePaths: string[]
): Promise<Uint8Array | null> {
  for (const p of candidatePaths) {
    if (!p) continue;
    const norm = normalizeZipPath(p);
    const direct = zip.file(norm);
    if (direct) return direct.async('uint8array');
    const ci = index.get(norm.toLowerCase());
    if (ci) return ci.async('uint8array');
  }
  return null;
}

async function readZipXml(
  zip: JSZip,
  index: Map<string, JSZip.JSZipObject>,
  candidatePaths: string[]
): Promise<Document | null> {
  const bytes = await readZipBytes(zip, index, candidatePaths);
  if (!bytes) return null;
  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) return null;
  return doc;
}

function parseNums(attr: string | null | undefined): number[] {
  if (!attr) return [];
  const trimmed = attr.trim();
  if (!trimmed) return [];
  return trimmed
    .split(/\s+/)
    .map((s) => Number.parseFloat(s))
    .filter((n) => Number.isFinite(n));
}

function parseBox(attr: string | null | undefined, fallback: [number, number, number, number] = [0, 0, 210, 297]): [number, number, number, number] {
  const nums = parseNums(attr);
  if (nums.length >= 4) {
    return [nums[0], nums[1], nums[2], nums[3]];
  }
  return fallback;
}

function parseCtm(attr: string | null | undefined): [number, number, number, number, number, number] | undefined {
  const nums = parseNums(attr);
  if (nums.length >= 6) {
    return [nums[0], nums[1], nums[2], nums[3], nums[4], nums[5]];
  }
  return undefined;
}

/**
 * Expand GB/T 33190 DeltaX/DeltaY strings, which may include `g count value` repeat tokens.
 */
function parseDeltaArray(raw: string | null | undefined): number[] | undefined {
  if (!raw) return undefined;
  const tokens = raw.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return undefined;
  const out: number[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    if (tokens[i] === 'g' && i + 2 < tokens.length) {
      const count = Math.min(2000, Math.max(0, Number.parseInt(tokens[i + 1], 10)));
      const val = Number.parseFloat(tokens[i + 2]);
      if (Number.isFinite(count) && Number.isFinite(val)) {
        for (let k = 0; k < count; k += 1) out.push(val);
      }
      i += 2;
      continue;
    }
    const v = Number.parseFloat(tokens[i]);
    if (Number.isFinite(v)) out.push(v);
  }
  return out.length > 0 ? out : undefined;
}

function parseOfdColor(el: Element | null, defaultCss: string): OfdColor | undefined {
  if (!el) return undefined;
  const alphaAttr = el.getAttribute('Alpha');
  const alpha =
    alphaAttr !== null && Number.isFinite(Number.parseFloat(alphaAttr))
      ? Math.max(0, Math.min(255, Number.parseFloat(alphaAttr))) / 255
      : 1;
  const valStr = el.getAttribute('Value')?.trim();
  if (!valStr) return { css: defaultCss, alpha };
  if (valStr.startsWith('#') && (valStr.length === 7 || valStr.length === 9)) {
    return { css: valStr.slice(0, 7), alpha };
  }
  const nums = valStr.split(/\s+/).map((n) => Number.parseFloat(n));
  if (nums.length >= 3 && nums.every(Number.isFinite)) {
    const r = Math.max(0, Math.min(255, Math.round(nums[0])));
    const g = Math.max(0, Math.min(255, Math.round(nums[1])));
    const b = Math.max(0, Math.min(255, Math.round(nums[2])));
    return { css: `rgb(${r},${g},${b})`, alpha };
  }
  if (nums.length === 1 && Number.isFinite(nums[0])) {
    const g = Math.max(0, Math.min(255, Math.round(nums[0])));
    return { css: `rgb(${g},${g},${g})`, alpha };
  }
  return { css: defaultCss, alpha };
}

function parseBoolAttr(val: string | null, fallback: boolean): boolean {
  if (val === null) return fallback;
  return val.toLowerCase() === 'true' || val === '1';
}

function parseObjectsFromContainer(container: Element, offsetX = 0, offsetY = 0): OfdDrawObject[] {
  const out: OfdDrawObject[] = [];

  for (let i = 0; i < container.children.length; i += 1) {
    const ch = container.children[i];
    const tag = ch.localName;

    if (tag === 'PageBlock' || tag === 'CompositeObject') {
      const box = ch.getAttribute('Boundary') ? parseBox(ch.getAttribute('Boundary')) : [0, 0, 0, 0];
      const nested = parseObjectsFromContainer(ch, offsetX + box[0], offsetY + box[1]);
      out.push(...nested);
      continue;
    }

    if (tag === 'TextObject') {
      const rawBox = parseBox(ch.getAttribute('Boundary'), [0, 0, 100, 10]);
      const boundary: [number, number, number, number] = [
        rawBox[0] + offsetX,
        rawBox[1] + offsetY,
        rawBox[2],
        rawBox[3],
      ];
      const fontId = ch.getAttribute('Font') ?? undefined;
      const sizeMm = Number.parseFloat(ch.getAttribute('Size') ?? '3.5') || 3.5;
      const weightAttr = ch.getAttribute('Weight');
      const weight = weightAttr ? Number.parseInt(weightAttr, 10) : undefined;
      const italic = parseBoolAttr(ch.getAttribute('Italic'), false);
      const hScale = Number.parseFloat(ch.getAttribute('HScale') ?? '1') || 1;
      const fill = parseBoolAttr(ch.getAttribute('Fill'), true);
      const stroke = parseBoolAttr(ch.getAttribute('Stroke'), false);
      const lineWidthMm = Number.parseFloat(ch.getAttribute('LineWidth') ?? '0.353') || 0.353;
      const alphaAttr = ch.getAttribute('Alpha');
      const alpha =
        alphaAttr !== null && Number.isFinite(Number.parseFloat(alphaAttr))
          ? Math.max(0, Math.min(255, Number.parseFloat(alphaAttr))) / 255
          : 1;
      const ctm = parseCtm(ch.getAttribute('CTM'));
      const fillColor = parseOfdColor(firstLocal(ch, 'FillColor'), '#000000');
      const strokeColor = parseOfdColor(firstLocal(ch, 'StrokeColor'), '#000000');
      const readDirection = Number.parseFloat(ch.getAttribute('ReadDirection') ?? '0') || 0;
      const charDirection = Number.parseFloat(ch.getAttribute('CharDirection') ?? '0') || 0;

      const codes: OfdTextCode[] = [];
      for (const tc of findDescendantsLocal(ch, 'TextCode')) {
        const text = tc.textContent ?? '';
        if (!text) continue;
        const x = Number.parseFloat(tc.getAttribute('X') ?? '0') || 0;
        const y = Number.parseFloat(tc.getAttribute('Y') ?? '0') || 0;
        const deltaX = parseDeltaArray(tc.getAttribute('DeltaX'));
        const deltaY = parseDeltaArray(tc.getAttribute('DeltaY'));
        codes.push({ x, y, text, deltaX, deltaY });
      }

      if (codes.length > 0) {
        out.push({
          kind: 'text',
          boundary,
          fontId,
          sizeMm,
          weight: Number.isFinite(weight) ? weight : undefined,
          italic,
          hScale,
          fill,
          stroke,
          lineWidthMm,
          ctm,
          alpha,
          fillColor,
          strokeColor,
          codes,
          readDirection,
          charDirection,
        });
      }
      continue;
    }

    if (tag === 'PathObject') {
      const rawBox = parseBox(ch.getAttribute('Boundary'), [0, 0, 100, 100]);
      const boundary: [number, number, number, number] = [
        rawBox[0] + offsetX,
        rawBox[1] + offsetY,
        rawBox[2],
        rawBox[3],
      ];
      const fill = parseBoolAttr(ch.getAttribute('Fill'), false);
      const stroke = parseBoolAttr(ch.getAttribute('Stroke'), true);
      const lineWidthMm = Number.parseFloat(ch.getAttribute('LineWidth') ?? '0.353') || 0.353;
      const dashOffsetMm = Number.parseFloat(ch.getAttribute('DashOffset') ?? '0') || 0;
      const dashNums = parseNums(ch.getAttribute('DashPattern'));
      const capAttr = (ch.getAttribute('Cap') ?? 'butt').toLowerCase();
      const cap: 'butt' | 'round' | 'square' =
        capAttr === 'round' || capAttr === 'square' ? capAttr : 'butt';
      const joinAttr = (ch.getAttribute('Join') ?? 'miter').toLowerCase();
      const join: 'miter' | 'round' | 'bevel' =
        joinAttr === 'round' || joinAttr === 'bevel' ? joinAttr : 'miter';
      const rule = (ch.getAttribute('Rule') ?? '').toLowerCase() === 'evenodd' ? 'evenodd' : 'nonzero';
      const alphaAttr = ch.getAttribute('Alpha');
      const alpha =
        alphaAttr !== null && Number.isFinite(Number.parseFloat(alphaAttr))
          ? Math.max(0, Math.min(255, Number.parseFloat(alphaAttr))) / 255
          : 1;
      const ctm = parseCtm(ch.getAttribute('CTM'));
      const fillColor = parseOfdColor(firstLocal(ch, 'FillColor'), '#000000');
      const strokeColor = parseOfdColor(firstLocal(ch, 'StrokeColor'), '#000000');
      const abbreviatedData = childTextLocal(ch, 'AbbreviatedData') ?? '';
      if (abbreviatedData) {
        out.push({
          kind: 'path',
          boundary,
          ctm,
          fill,
          stroke,
          lineWidthMm,
          dashOffsetMm,
          dashPatternMm: dashNums.length > 0 ? dashNums : undefined,
          cap,
          join,
          rule,
          alpha,
          fillColor,
          strokeColor,
          abbreviatedData,
        });
      }
      continue;
    }

    if (tag === 'ImageObject') {
      const resourceId = ch.getAttribute('ResourceID') ?? '';
      if (!resourceId) continue;
      const rawBox = parseBox(ch.getAttribute('Boundary'), [0, 0, 50, 50]);
      const boundary: [number, number, number, number] = [
        rawBox[0] + offsetX,
        rawBox[1] + offsetY,
        rawBox[2],
        rawBox[3],
      ];
      const ctm = parseCtm(ch.getAttribute('CTM'));
      const alphaAttr = ch.getAttribute('Alpha');
      const alpha =
        alphaAttr !== null && Number.isFinite(Number.parseFloat(alphaAttr))
          ? Math.max(0, Math.min(255, Number.parseFloat(alphaAttr))) / 255
          : 1;
      out.push({
        kind: 'image',
        boundary,
        resourceId,
        ctm,
        alpha,
      });
    }
  }

  return out;
}

function parseLayersFromDoc(doc: Document, fallbackZOrder: OfdLayer['zOrder'] = 'body'): OfdLayer[] {
  const root = doc.documentElement;
  const contentEl = firstLocal(root, 'Content') ?? root;
  const layerEls = childrenLocal(contentEl, 'Layer');
  const layers: OfdLayer[] = [];

  for (const layerEl of layerEls) {
    const typeAttr = (layerEl.getAttribute('Type') ?? fallbackZOrder).toLowerCase();
    const zOrder: OfdLayer['zOrder'] =
      typeAttr === 'background'
        ? 'background'
        : typeAttr === 'foreground'
        ? 'foreground'
        : fallbackZOrder;
    const objects = parseObjectsFromContainer(layerEl);
    if (objects.length > 0) {
      layers.push({ zOrder, objects });
    }
  }
  return layers;
}

function mimeFromMediaFormat(format: string | undefined, filePath: string): string {
  const f = (format || filePath.split('.').pop() || '').toLowerCase();
  if (f === 'jpg' || f === 'jpeg') return 'image/jpeg';
  if (f === 'png') return 'image/png';
  if (f === 'gif') return 'image/gif';
  if (f === 'webp') return 'image/webp';
  if (f === 'bmp') return 'image/bmp';
  if (f === 'tif' || f === 'tiff') return 'image/tiff';
  if (f === 'svg') return 'image/svg+xml';
  return 'image/png';
}

function findSequence(bytes: Uint8Array, seq: number[], start = 0): number {
  const limit = bytes.length - seq.length;
  for (let i = start; i <= limit; i += 1) {
    let ok = true;
    for (let j = 0; j < seq.length; j += 1) {
      if (bytes[i + j] !== seq[j]) {
        ok = false;
        break;
      }
    }
    if (ok) return i;
  }
  return -1;
}

function extractEmbeddedSealPayload(bytes: Uint8Array): {
  imageData?: Uint8Array;
  imageMime?: string;
  zipData?: Uint8Array;
} {
  // 1. Embedded PNG
  const pngStart = findSequence(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (pngStart !== -1) {
    const pngEnd = findSequence(bytes, [0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82], pngStart + 8);
    if (pngEnd !== -1) {
      return {
        imageData: bytes.slice(pngStart, pngEnd + 8),
        imageMime: 'image/png',
      };
    }
  }
  // 2. Embedded JPEG
  const jpgStart = findSequence(bytes, [0xff, 0xd8, 0xff]);
  if (jpgStart !== -1) {
    const jpgEnd = findSequence(bytes, [0xff, 0xd9], jpgStart + 3);
    if (jpgEnd !== -1 && jpgEnd > jpgStart + 16) {
      return {
        imageData: bytes.slice(jpgStart, jpgEnd + 2),
        imageMime: 'image/jpeg',
      };
    }
  }
  // 3. Embedded GIF
  const gifStart = findSequence(bytes, [0x47, 0x49, 0x46, 0x38]);
  if (gifStart !== -1) {
    return {
      imageData: bytes.slice(gifStart),
      imageMime: 'image/gif',
    };
  }
  // 4. Embedded OFD ZIP seal
  const zipStart = findSequence(bytes, [0x50, 0x4b, 0x03, 0x04]);
  if (zipStart !== -1) {
    return {
      zipData: bytes.slice(zipStart),
    };
  }
  return {};
}

async function parseResources(
  zip: JSZip,
  index: Map<string, JSZip.JSZipObject>,
  resPath: string,
  docDir: string,
  fonts: Map<string, OfdFont>,
  media: Map<string, OfdMedia>
): Promise<void> {
  const resDoc = await readZipXml(zip, index, [resPath]);
  if (!resDoc) return;
  const root = resDoc.documentElement;
  const resDir = dirOf(resPath);
  const baseLocAttr = root.getAttribute('BaseLoc');
  const assetDir = baseLocAttr
    ? resolveRefPath(resDir, baseLocAttr, docDir)
    : resDir;

  for (const fontsEl of childrenLocal(root, 'Fonts')) {
    for (const fontEl of childrenLocal(fontsEl, 'Font')) {
      const id = fontEl.getAttribute('ID') ?? '';
      if (!id) continue;
      const fontName = fontEl.getAttribute('FontName') ?? 'sans-serif';
      const familyName = fontEl.getAttribute('FamilyName') ?? undefined;
      const bold = parseBoolAttr(fontEl.getAttribute('Bold'), false);
      const italic = parseBoolAttr(fontEl.getAttribute('Italic'), false);
      const fontFileLoc = childTextLocal(fontEl, 'FontFile');
      let fontData: Uint8Array | undefined;
      if (fontFileLoc) {
        fontData =
          (await readZipBytes(zip, index, [
            resolveRefPath(assetDir, fontFileLoc, docDir),
            resolveRefPath(resDir, fontFileLoc, docDir),
          ])) ?? undefined;
      }
      fonts.set(id, { id, fontName, familyName, bold, italic, fontData });
    }
  }

  for (const mediasEl of childrenLocal(root, 'MultiMedias')) {
    for (const mmEl of childrenLocal(mediasEl, 'MultiMedia')) {
      const id = mmEl.getAttribute('ID') ?? '';
      if (!id) continue;
      const type = mmEl.getAttribute('Type') ?? 'Image';
      const format = mmEl.getAttribute('Format') ?? undefined;
      const mediaFileLoc = childTextLocal(mmEl, 'MediaFile');
      if (!mediaFileLoc) continue;
      const data = await readZipBytes(zip, index, [
        resolveRefPath(assetDir, mediaFileLoc, docDir),
        resolveRefPath(resDir, mediaFileLoc, docDir),
      ]);
      if (data) {
        media.set(id, {
          id,
          type,
          format,
          mime: mimeFromMediaFormat(format, mediaFileLoc),
          data,
        });
      }
    }
  }
}

function collectPlainText(layers: OfdLayer[]): string {
  const parts: string[] = [];
  for (const l of layers) {
    for (const obj of l.objects) {
      if (obj.kind === 'text') {
        const line = obj.codes.map((c) => c.text).join('');
        if (line.trim()) parts.push(line);
      }
    }
  }
  return parts.join('\n');
}

export async function parseOfdDocument(buffer: ArrayBuffer): Promise<ParsedOfdDocument> {
  const { default: JSZipMod } = await import('jszip');
  const zip = await JSZipMod.loadAsync(buffer);
  const index = buildZipIndex(zip);

  const ofdDoc = await readZipXml(zip, index, ['OFD.xml']);
  if (!ofdDoc) {
    throw new Error('Missing OFD.xml root manifest in archive.');
  }

  const ofdRoot = ofdDoc.documentElement;
  const docBodyEl = firstLocal(ofdRoot, 'DocBody');
  const docInfoEl = docBodyEl ? firstLocal(docBodyEl, 'DocInfo') : null;

  const customDatas: Array<{ name: string; value: string }> = [];
  if (docInfoEl) {
    const cdParent = firstLocal(docInfoEl, 'CustomDatas');
    if (cdParent) {
      for (const cd of childrenLocal(cdParent, 'CustomData')) {
        const name = cd.getAttribute('Name') ?? '';
        const value = cd.textContent?.trim() ?? '';
        if (name && value) customDatas.push({ name, value });
      }
    }
  }

  const docInfo: OfdDocInfo = {
    docId: docInfoEl ? childTextLocal(docInfoEl, 'DocID') : undefined,
    title: docInfoEl ? childTextLocal(docInfoEl, 'Title') : undefined,
    author: docInfoEl ? childTextLocal(docInfoEl, 'Author') : undefined,
    subject: docInfoEl ? childTextLocal(docInfoEl, 'Subject') : undefined,
    creationDate: docInfoEl ? childTextLocal(docInfoEl, 'CreationDate') : undefined,
    modDate: docInfoEl ? childTextLocal(docInfoEl, 'ModDate') : undefined,
    creator: docInfoEl ? childTextLocal(docInfoEl, 'Creator') : undefined,
    customDatas,
  };

  const docRootRef =
    (docBodyEl && childTextLocal(docBodyEl, 'DocRoot')) ?? 'Doc_0/Document.xml';
  const docRootPath = normalizeZipPath(docRootRef);
  const docDir = dirOf(docRootPath);

  const documentXml = await readZipXml(zip, index, [docRootPath, 'Doc_0/Document.xml']);
  if (!documentXml) {
    throw new Error(`Missing OFD document descriptor (${docRootPath}).`);
  }

  const docRootEl = documentXml.documentElement;
  const commonDataEl = firstLocal(docRootEl, 'CommonData');
  const defaultAreaEl = commonDataEl ? firstLocal(commonDataEl, 'PageArea') : null;
  const defaultPhysBox = parseBox(
    (defaultAreaEl && (childTextLocal(defaultAreaEl, 'PhysicalBox') ?? childTextLocal(defaultAreaEl, 'ApplicationBox'))) ?? undefined,
    [0, 0, 210, 297]
  );

  const fonts = new Map<string, OfdFont>();
  const media = new Map<string, OfdMedia>();

  if (commonDataEl) {
    for (const tag of ['PublicRes', 'DocumentRes'] as const) {
      for (const resEl of childrenLocal(commonDataEl, tag)) {
        const loc = resEl.textContent?.trim();
        if (loc) {
          await parseResources(zip, index, resolveRefPath(docDir, loc, docDir), docDir, fonts, media);
        }
      }
    }
  }

  // Parse TemplatePages
  const templateCache = new Map<
    string,
    { layers: OfdLayer[]; widthMm: number; heightMm: number; zOrder: OfdLayer['zOrder'] }
  >();
  if (commonDataEl) {
    for (const tplEl of childrenLocal(commonDataEl, 'TemplatePage')) {
      const id = tplEl.getAttribute('ID') ?? '';
      const baseLoc = tplEl.getAttribute('BaseLoc');
      if (!id || !baseLoc) continue;
      const tplPath = resolveRefPath(docDir, baseLoc, docDir);
      const tplXml = await readZipXml(zip, index, [tplPath]);
      if (!tplXml) continue;
      const zOrderAttr = (tplEl.getAttribute('ZOrder') ?? 'background').toLowerCase();
      const zOrder: OfdLayer['zOrder'] =
        zOrderAttr === 'foreground' ? 'foreground' : zOrderAttr === 'body' ? 'body' : 'background';
      const tplAreaEl = firstLocal(tplXml.documentElement, 'Area');
      const tplBox = parseBox(
        (tplAreaEl && childTextLocal(tplAreaEl, 'PhysicalBox')) ?? undefined,
        defaultPhysBox
      );
      templateCache.set(id, {
        layers: parseLayersFromDoc(tplXml, zOrder),
        widthMm: tplBox[2],
        heightMm: tplBox[3],
        zOrder,
      });
    }
  }

  // Parse Pages
  const pagesParent = firstLocal(docRootEl, 'Pages');
  const pageEntries = pagesParent ? childrenLocal(pagesParent, 'Page') : [];
  const pageIdToIndex = new Map<string, number>();
  const pages: OfdPage[] = [];

  for (let i = 0; i < pageEntries.length; i += 1) {
    const pe = pageEntries[i];
    const pageId = pe.getAttribute('ID') ?? String(i + 1);
    const baseLoc = pe.getAttribute('BaseLoc');
    if (!baseLoc) continue;
    const pagePath = resolveRefPath(docDir, baseLoc, docDir);
    const pageXml = await readZipXml(zip, index, [pagePath]);
    if (!pageXml) continue;

    pageIdToIndex.set(pageId, pages.length);

    const pRoot = pageXml.documentElement;
    const pArea = firstLocal(pRoot, 'Area');
    const pBox = parseBox(
      (pArea && (childTextLocal(pArea, 'PhysicalBox') ?? childTextLocal(pArea, 'ApplicationBox'))) ?? undefined,
      defaultPhysBox
    );

    const bgLayers: OfdLayer[] = [];
    const fgLayers: OfdLayer[] = [];
    for (const tplRef of childrenLocal(pRoot, 'Template')) {
      const tid = tplRef.getAttribute('TemplateID') ?? '';
      const tpl = templateCache.get(tid);
      if (!tpl) continue;
      const overrideZ = (tplRef.getAttribute('ZOrder') ?? '').toLowerCase();
      const targetZ =
        overrideZ === 'foreground'
          ? 'foreground'
          : overrideZ === 'background'
          ? 'background'
          : tpl.zOrder;
      if (targetZ === 'foreground') fgLayers.push(...tpl.layers);
      else bgLayers.push(...tpl.layers);
    }

    const bodyLayers = parseLayersFromDoc(pageXml, 'body');
    const pageLayers = [...bgLayers, ...bodyLayers, ...fgLayers];

    pages.push({
      index: pages.length,
      id: pageId,
      widthMm: pBox[2],
      heightMm: pBox[3],
      layers: pageLayers,
      stamps: [],
      plainText: collectPlainText(pageLayers),
    });
  }

  // Parse Outlines
  const outlinesEl = firstLocal(docRootEl, 'Outlines');
  const parseOutlineList = (parent: Element): OfdOutlineNode[] => {
    const items: OfdOutlineNode[] = [];
    for (const oe of childrenLocal(parent, 'OutlineElem')) {
      const title = oe.getAttribute('Title') ?? 'Section';
      const actions = firstLocal(oe, 'Actions');
      const action = actions ? firstLocal(actions, 'Action') : null;
      const goto = action ? firstLocal(action, 'Goto') : null;
      const dest = goto ? firstLocal(goto, 'Dest') : null;
      const pageRef = dest?.getAttribute('PageID') ?? '';
      const pageIndex = pageRef && pageIdToIndex.has(pageRef) ? pageIdToIndex.get(pageRef)! : null;
      items.push({
        title,
        pageIndex,
        children: parseOutlineList(oe),
      });
    }
    return items;
  };
  const outlines = outlinesEl ? parseOutlineList(outlinesEl) : [];

  // Parse Annotations
  const annotsRef = childTextLocal(docRootEl, 'Annotations');
  if (annotsRef) {
    const annotsListPath = resolveRefPath(docDir, annotsRef, docDir);
    const annotsListXml = await readZipXml(zip, index, [annotsListPath]);
    if (annotsListXml) {
      const annotsDir = dirOf(annotsListPath);
      for (const pe of childrenLocal(annotsListXml.documentElement, 'Page')) {
        const pid = pe.getAttribute('PageID') ?? '';
        const pIdx = pageIdToIndex.get(pid);
        const fileLoc = childTextLocal(pe, 'FileLoc');
        if (pIdx === undefined || !fileLoc) continue;
        const pageAnnotXml = await readZipXml(zip, index, [
          resolveRefPath(annotsDir, fileLoc, docDir),
        ]);
        if (!pageAnnotXml) continue;
        for (const annotEl of findDescendantsLocal(pageAnnotXml.documentElement, 'Annot')) {
          const appEl = firstLocal(annotEl, 'Appearance');
          if (!appEl) continue;
          const box = parseBox(appEl.getAttribute('Boundary'), [0, 0, 0, 0]);
          const annotObjs = parseObjectsFromContainer(appEl, box[0], box[1]);
          if (annotObjs.length > 0) {
            pages[pIdx].layers.push({ zOrder: 'foreground', objects: annotObjs });
          }
        }
      }
    }
  }

  // Parse Digital Signatures & Electronic Seals
  const signatures: OfdSignatureSummary[] = [];
  const signsLoc =
    (docBodyEl && childTextLocal(docBodyEl, 'Signatures')) ??
    resolveRefPath(docDir, 'Signs/Signatures.xml', docDir);
  const signsPath = normalizeZipPath(signsLoc);
  const signsXml = await readZipXml(zip, index, [
    signsPath,
    resolveRefPath(docDir, 'Signs/Signatures.xml', docDir),
    'Doc_0/Signs/Signatures.xml',
  ]);

  if (signsXml) {
    const signsDir = dirOf(signsPath);
    const sigRefs = childrenLocal(signsXml.documentElement, 'Signature');
    for (let sIdx = 0; sIdx < sigRefs.length; sIdx += 1) {
      const sr = sigRefs[sIdx];
      const baseLoc = sr.getAttribute('BaseLoc');
      if (!baseLoc) continue;
      const sigPath = resolveRefPath(signsDir, baseLoc, docDir);
      const sigXml = await readZipXml(zip, index, [sigPath]);
      if (!sigXml) continue;

      const sigRoot = sigXml.documentElement;
      const sigDir = dirOf(sigPath);
      const signedInfoEl = firstLocal(sigRoot, 'SignedInfo');
      const providerEl = signedInfoEl ? firstLocal(signedInfoEl, 'Provider') : null;
      const provider = providerEl?.getAttribute('ProviderName') ?? undefined;
      const method = signedInfoEl ? childTextLocal(signedInfoEl, 'SignatureMethod') : undefined;
      const signedDate = signedInfoEl ? childTextLocal(signedInfoEl, 'SignedDateTime') : undefined;
      const signedValLoc = childTextLocal(sigRoot, 'SignedValue');

      let sealPayload: ReturnType<typeof extractEmbeddedSealPayload> = {};
      if (signedValLoc) {
        const svBytes = await readZipBytes(zip, index, [
          resolveRefPath(sigDir, signedValLoc, docDir),
          resolveRefPath(signsDir, signedValLoc, docDir),
        ]);
        if (svBytes) {
          sealPayload = extractEmbeddedSealPayload(svBytes);
        }
      }

      let nestedPage: OfdPage | null = null;
      if (sealPayload.zipData) {
        try {
          const nested = await parseOfdDocument(
            sealPayload.zipData.buffer.slice(
              sealPayload.zipData.byteOffset,
              sealPayload.zipData.byteOffset + sealPayload.zipData.byteLength
            ) as ArrayBuffer
          );
          nestedPage = nested.pages[0] ?? null;
          // Merge nested seal resources cleanly with prefixed keys if needed
          for (const [fid, fVal] of nested.fonts) fonts.set(`seal_${sIdx}_${fid}`, fVal);
          for (const [mid, mVal] of nested.media) media.set(`seal_${sIdx}_${mid}`, mVal);
          if (nestedPage) {
            for (const layer of nestedPage.layers) {
              for (const obj of layer.objects) {
                if (obj.kind === 'text' && obj.fontId) obj.fontId = `seal_${sIdx}_${obj.fontId}`;
                if (obj.kind === 'image') obj.resourceId = `seal_${sIdx}_${obj.resourceId}`;
              }
            }
          }
        } catch {
          nestedPage = null;
        }
      }

      const pageIndices: number[] = [];
      const stampAnnots = signedInfoEl
        ? findDescendantsLocal(signedInfoEl, 'StampAnnot')
        : [];
      for (const sa of stampAnnots) {
        const pageRef = sa.getAttribute('PageRef') ?? '';
        const pIdx = pageIdToIndex.get(pageRef);
        if (pIdx === undefined) continue;
        pageIndices.push(pIdx);
        const boundary = parseBox(sa.getAttribute('Boundary'), [0, 0, 40, 40]);
        pages[pIdx].stamps.push({
          pageRef,
          boundary,
          signatureIdx: sIdx,
          imageData: sealPayload.imageData,
          imageMime: sealPayload.imageMime,
          nestedPage,
        });
      }

      signatures.push({
        id: sr.getAttribute('ID') ?? String(sIdx + 1),
        provider,
        method,
        signedDate,
        pageIndices: Array.from(new Set(pageIndices)),
      });
    }
  }

  return {
    docInfo,
    fonts,
    media,
    pages,
    outlines,
    signatures,
  };
}
