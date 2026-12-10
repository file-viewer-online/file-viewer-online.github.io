import '../styles/viewer-chrome.css';
import '../styles/ofd.css';
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FileImage,
  FileText,
  List,
  Maximize2,
  Search,
  ShieldCheck,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as UTIF from 'utif2';
import { useWorkspaceSidebarSlot } from '../components/WorkspaceSidebarContext';
import { getTabArrayBuffer, getTabBlob, type ViewerProps } from '../types';
import { copyToClipboard, downloadBlob, stripExtension } from '../utils/clipboard';
import { formatNumber } from '../utils/formatBytes';
import {
  parseOfdDocument,
  type OfdDrawObject,
  type OfdFont,
  type OfdOutlineNode,
  type OfdPage,
  type OfdPathObject,
  type ParsedOfdDocument,
} from '../utils/ofdParser';

type OfdSidebarTab = 'pages' | 'outline' | 'info';

const MM_TO_CSS_PX = 96 / 25.4;

function mapOfdFontFamily(font: OfdFont | undefined): string {
  const raw = `${font?.familyName ?? ''} ${font?.fontName ?? ''}`.trim();
  const lower = raw.toLowerCase();
  if (/kaiti|\u6977\u4f53|stkaiti/.test(lower)) {
    return '"KaiTi", "Kaiti SC", "STKaiti", serif';
  }
  if (/fangsong|\u4eff\u5b8b|stfangsong/.test(lower)) {
    return '"FangSong", "Fangsong SC", "STFangsong", serif';
  }
  if (/simsun|songti|\u5b8b\u4f53|nsimsun|stsong/.test(lower)) {
    return '"SimSun", "Songti SC", "Noto Serif CJK SC", serif';
  }
  if (/simhei|heiti|\u9ed1\u4f53|yahei|\u5fae\u8f6f\u96c5\u9ed1|pingfang/.test(lower)) {
    return '"Microsoft YaHei", "PingFang SC", "SimHei", "Noto Sans CJK SC", sans-serif';
  }
  if (raw) {
    return `"${raw.replace(/"/g, '')}", "Microsoft YaHei", "PingFang SC", sans-serif`;
  }
  return '"Microsoft YaHei", "PingFang SC", system-ui, sans-serif';
}

function drawAbbreviatedPath(
  ctx: CanvasRenderingContext2D,
  obj: OfdPathObject,
  mmToPx: number
): void {
  const tokens = obj.abbreviatedData.trim().split(/\s+/).filter(Boolean);
  ctx.beginPath();
  let cx = 0;
  let cy = 0;
  let i = 0;

  const num = () => {
    const v = Number.parseFloat(tokens[i++] ?? '0');
    return Number.isFinite(v) ? v : 0;
  };

  while (i < tokens.length) {
    const op = tokens[i++];
    if (op === 'S' || op === 'M') {
      cx = num();
      cy = num();
      ctx.moveTo(cx * mmToPx, cy * mmToPx);
    } else if (op === 'L') {
      cx = num();
      cy = num();
      ctx.lineTo(cx * mmToPx, cy * mmToPx);
    } else if (op === 'Q') {
      const cpx = num();
      const cpy = num();
      cx = num();
      cy = num();
      ctx.quadraticCurveTo(cpx * mmToPx, cpy * mmToPx, cx * mmToPx, cy * mmToPx);
    } else if (op === 'B') {
      const x1 = num();
      const y1 = num();
      const x2 = num();
      const y2 = num();
      cx = num();
      cy = num();
      ctx.bezierCurveTo(
        x1 * mmToPx,
        y1 * mmToPx,
        x2 * mmToPx,
        y2 * mmToPx,
        cx * mmToPx,
        cy * mmToPx
      );
    } else if (op === 'A') {
      const rx = Math.abs(num());
      const ry = Math.abs(num());
      const xAxisRot = (num() * Math.PI) / 180;
      const largeArc = num() !== 0;
      const sweep = num() !== 0;
      const nx = num();
      const ny = num();
      if (rx === 0 || ry === 0) {
        cx = nx;
        cy = ny;
        ctx.lineTo(cx * mmToPx, cy * mmToPx);
      } else {
        // Approximate elliptical arc using polyline subdivision (clean SVG-spec endpoint parametrization)
        const dx2 = (cx - nx) / 2;
        const dy2 = (cy - ny) / 2;
        const cosA = Math.cos(xAxisRot);
        const sinA = Math.sin(xAxisRot);
        const x1p = cosA * dx2 + sinA * dy2;
        const y1p = -sinA * dx2 + cosA * dy2;
        let rxS = rx;
        let ryS = ry;
        const lambda = (x1p * x1p) / (rxS * rxS) + (y1p * y1p) / (ryS * ryS);
        if (lambda > 1) {
          const s = Math.sqrt(lambda);
          rxS *= s;
          ryS *= s;
        }
        const rx2 = rxS * rxS;
        const ry2 = ryS * ryS;
        const numVal = Math.max(0, rx2 * ry2 - rx2 * y1p * y1p - ry2 * x1p * x1p);
        const denVal = rx2 * y1p * y1p + ry2 * x1p * x1p;
        const coef = (largeArc === sweep ? -1 : 1) * Math.sqrt(numVal / Math.max(1e-9, denVal));
        const cxp = (coef * rxS * y1p) / ryS;
        const cyp = (coef * -ryS * x1p) / rxS;
        const cenX = cosA * cxp - sinA * cyp + (cx + nx) / 2;
        const cenY = sinA * cxp + cosA * cyp + (cy + ny) / 2;

        const ang = (ux: number, uy: number, vx: number, vy: number) => {
          const dot = ux * vx + uy * vy;
          const len = Math.hypot(ux, uy) * Math.hypot(vx, vy);
          const sign = ux * vy - uy * vx < 0 ? -1 : 1;
          return sign * Math.acos(Math.max(-1, Math.min(1, dot / Math.max(1e-9, len))));
        };

        const theta1 = ang(1, 0, (x1p - cxp) / rxS, (y1p - cyp) / ryS);
        let dTheta = ang(
          (x1p - cxp) / rxS,
          (y1p - cyp) / ryS,
          (-x1p - cxp) / rxS,
          (-y1p - cyp) / ryS
        );
        if (!sweep && dTheta > 0) dTheta -= Math.PI * 2;
        if (sweep && dTheta < 0) dTheta += Math.PI * 2;

        const segs = Math.max(12, Math.ceil(Math.abs(dTheta) / (Math.PI / 16)));
        for (let s = 1; s <= segs; s += 1) {
          const th = theta1 + (dTheta * s) / segs;
          const px = cosA * (rxS * Math.cos(th)) - sinA * (ryS * Math.sin(th)) + cenX;
          const py = sinA * (rxS * Math.cos(th)) + cosA * (ryS * Math.sin(th)) + cenY;
          ctx.lineTo(px * mmToPx, py * mmToPx);
        }
        cx = nx;
        cy = ny;
      }
    } else if (op === 'C') {
      ctx.closePath();
    }
  }
}

async function decodeBytesToDrawable(
  data: Uint8Array,
  mime: string
): Promise<HTMLCanvasElement | HTMLImageElement | null> {
  if (mime === 'image/tiff') {
    const ab = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
    const ifds = UTIF.decode(ab);
    if (ifds.length === 0) return null;
    UTIF.decodeImage(ab, ifds[0]);
    const rgba = UTIF.toRGBA8(ifds[0]);
    const c = document.createElement('canvas');
    c.width = ifds[0].width;
    c.height = ifds[0].height;
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    const imgData = ctx.createImageData(c.width, c.height);
    imgData.data.set(rgba);
    ctx.putImageData(imgData, 0, 0);
    return c;
  }

  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  const url = URL.createObjectURL(new Blob([copy], { type: mime }));
  return await new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });
}

function renderOfdObjectsToCtx(
  ctx: CanvasRenderingContext2D,
  objects: OfdDrawObject[],
  doc: ParsedOfdDocument,
  loadedFontNames: Map<string, string>,
  decodedImages: Map<string, HTMLCanvasElement | HTMLImageElement>,
  mmToPx: number
): void {
  for (const obj of objects) {
    ctx.save();
    ctx.globalAlpha = obj.alpha;
    ctx.translate(obj.boundary[0] * mmToPx, obj.boundary[1] * mmToPx);

    if (obj.kind !== 'image' && obj.ctm) {
      const [a, b, c, d, e, f] = obj.ctm;
      ctx.transform(a, b, c, d, e * mmToPx, f * mmToPx);
    }

    if (obj.kind === 'path') {
      drawAbbreviatedPath(ctx, obj, mmToPx);
      if (obj.fill) {
        ctx.save();
        ctx.fillStyle = obj.fillColor?.css ?? '#000000';
        ctx.globalAlpha *= obj.fillColor?.alpha ?? 1;
        ctx.fill(obj.rule);
        ctx.restore();
      }
      if (obj.stroke) {
        ctx.save();
        ctx.strokeStyle = obj.strokeColor?.css ?? '#000000';
        ctx.globalAlpha *= obj.strokeColor?.alpha ?? 1;
        ctx.lineWidth = Math.max(0.5, obj.lineWidthMm * mmToPx);
        ctx.lineCap = obj.cap;
        ctx.lineJoin = obj.join;
        if (obj.dashPatternMm?.length) {
          ctx.setLineDash(obj.dashPatternMm.map((v) => v * mmToPx));
          ctx.lineDashOffset = obj.dashOffsetMm * mmToPx;
        }
        ctx.stroke();
        ctx.restore();
      }
    } else if (obj.kind === 'image') {
      if (obj.boundary[2] > 0 && obj.boundary[3] > 0) {
        ctx.beginPath();
        ctx.rect(0, 0, obj.boundary[2] * mmToPx, obj.boundary[3] * mmToPx);
        ctx.clip();
      }
      const drawable = decodedImages.get(obj.resourceId);
      if (drawable) {
        if (obj.ctm) {
          const [a, b, c, d, e, f] = obj.ctm;
          ctx.transform(a, b, c, d, e * mmToPx, f * mmToPx);
          ctx.drawImage(drawable, 0, 0, mmToPx, mmToPx);
        } else {
          ctx.drawImage(
            drawable,
            0,
            0,
            Math.max(1, obj.boundary[2] * mmToPx),
            Math.max(1, obj.boundary[3] * mmToPx)
          );
        }
      }
    } else if (obj.kind === 'text') {
      const fontMeta = obj.fontId ? doc.fonts.get(obj.fontId) : undefined;
      const customFamily = obj.fontId ? loadedFontNames.get(obj.fontId) : undefined;
      const family = customFamily ? `"${customFamily}", sans-serif` : mapOfdFontFamily(fontMeta);
      const isBold = fontMeta?.bold || (obj.weight !== undefined && obj.weight >= 600);
      const isItalic = obj.italic || Boolean(fontMeta?.italic);
      const fontPx = Math.max(1, obj.sizeMm * mmToPx);
      ctx.font = `${isItalic ? 'italic ' : ''}${isBold ? '700 ' : ''}${fontPx}px ${family}`;
      ctx.textBaseline = 'alphabetic';

      for (const tc of obj.codes) {
        let curX = tc.x;
        let curY = tc.y;
        const chars = Array.from(tc.text);
        for (let idx = 0; idx < chars.length; idx += 1) {
          const ch = chars[idx];
          ctx.save();
          if (obj.hScale !== 1) {
            ctx.translate(curX * mmToPx, curY * mmToPx);
            ctx.scale(obj.hScale, 1);
            ctx.translate(-curX * mmToPx, -curY * mmToPx);
          }
          if (obj.fill) {
            ctx.fillStyle = obj.fillColor?.css ?? '#000000';
            ctx.globalAlpha = obj.alpha * (obj.fillColor?.alpha ?? 1);
            ctx.fillText(ch, curX * mmToPx, curY * mmToPx);
          }
          if (obj.stroke) {
            ctx.strokeStyle = obj.strokeColor?.css ?? '#000000';
            ctx.lineWidth = Math.max(0.5, obj.lineWidthMm * mmToPx);
            ctx.globalAlpha = obj.alpha * (obj.strokeColor?.alpha ?? 1);
            ctx.strokeText(ch, curX * mmToPx, curY * mmToPx);
          }
          ctx.restore();

          if (tc.deltaX && idx < tc.deltaX.length) {
            curX += tc.deltaX[idx];
          } else {
            curX += ctx.measureText(ch).width / mmToPx;
          }
          if (tc.deltaY && idx < tc.deltaY.length) {
            curY += tc.deltaY[idx];
          }
        }
      }
    }

    ctx.restore();
  }
}

export default function OfdViewer({
  tab,
  onNotify,
  searchInputRef,
}: ViewerProps) {
  const [doc, setDoc] = useState<ParsedOfdDocument | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [currentPage, setCurrentPage] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [zoom, setZoom] = useState(1);
  const [containerWidth, setContainerWidth] = useState(820);

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarTab, setSidebarTab] = useState<OfdSidebarTab>('pages');
  const [query, setQuery] = useState('');
  const [activeHitIdx, setActiveHitIdx] = useState(0);

  const [resourcesReady, setResourcesReady] = useState(0);
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const loadedFontsRef = useRef<Map<string, { family: string; face: FontFace }>>(new Map());
  const decodedImagesRef = useRef<Map<string, HTMLCanvasElement | HTMLImageElement>>(new Map());

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setDoc(null);
    setCurrentPage(1);
    setPageInput('1');
    setQuery('');
    setActiveHitIdx(0);
    setSidebarOpen(false);
    setSidebarTab('pages');

    for (const entry of loadedFontsRef.current.values()) {
      document.fonts.delete(entry.face);
    }
    loadedFontsRef.current.clear();
    decodedImagesRef.current.clear();

    void (async () => {
      const buf = await getTabArrayBuffer(tab);
      const parsed = await parseOfdDocument(buf);
      if (cancelled) return;

      // Load embedded OFD fonts and decode images
      const fontJobs: Promise<void>[] = [];
      for (const [id, font] of parsed.fonts.entries()) {
        if (!font.fontData || font.fontData.byteLength === 0) continue;
        const family = `ofd_font_${tab.id}_${id}`.replace(/[^\w-]/g, '_');
        fontJobs.push(
          (async () => {
            try {
              const copy = new Uint8Array(font.fontData!.byteLength);
              copy.set(font.fontData!);
              const face = new FontFace(family, copy.buffer);
              await face.load();
              if (cancelled) return;
              document.fonts.add(face);
              loadedFontsRef.current.set(id, { family, face });
            } catch {
              // Fall back cleanly to system CJK fonts
            }
          })()
        );
      }

      const imgJobs: Promise<void>[] = [];
      for (const [id, mm] of parsed.media.entries()) {
        imgJobs.push(
          decodeBytesToDrawable(mm.data, mm.mime).then((el) => {
            if (!cancelled && el) {
              decodedImagesRef.current.set(`media:${id}`, el);
            }
          })
        );
      }

      for (const page of parsed.pages) {
        page.stamps.forEach((st, idx) => {
          if (st.imageData && st.imageMime) {
            imgJobs.push(
              decodeBytesToDrawable(st.imageData, st.imageMime).then((el) => {
                if (!cancelled && el) {
                  decodedImagesRef.current.set(`stamp:${page.index}:${idx}`, el);
                }
              })
            );
          }
        });
      }

      await Promise.all([...fontJobs, ...imgJobs]);
      if (cancelled) return;

      setDoc(parsed);
      if (parsed.outlines.length > 0) setSidebarTab('outline');
      else if (parsed.docInfo.customDatas.length > 0 || parsed.signatures.length > 0) {
        setSidebarTab('info');
      } else {
        setSidebarTab('pages');
      }
      setResourcesReady((n) => n + 1);
      setLoading(false);
    })().catch((err) => {
      if (cancelled) return;
      setError(err instanceof Error ? err.message : 'Failed to parse OFD document');
      setLoading(false);
    });

    return () => {
      cancelled = true;
      for (const entry of loadedFontsRef.current.values()) {
        document.fonts.delete(entry.face);
      }
      loadedFontsRef.current.clear();
      decodedImagesRef.current.clear();
    };
  }, [tab]);

  // Measure viewport width for fit-width scaling
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const update = () => {
      const pad = window.innerWidth <= 640 ? 24 : 56;
      const w = Math.max(260, el.clientWidth - pad);
      setContainerWidth(window.innerWidth > 1024 ? Math.min(w, 920) : w);
    };
    update();
    const obs = new ResizeObserver(update);
    obs.observe(el);
    return () => obs.disconnect();
  }, [doc]);

  const activePage: OfdPage | null = useMemo(() => {
    if (!doc || doc.pages.length === 0) return null;
    const idx = Math.max(0, Math.min(doc.pages.length - 1, currentPage - 1));
    return doc.pages[idx];
  }, [doc, currentPage]);

  // Render active page to Canvas
  useEffect(() => {
    if (!doc || !activePage || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const fitScale = containerWidth / Math.max(1, activePage.widthMm * MM_TO_CSS_PX);
    const mmToPx = MM_TO_CSS_PX * fitScale * zoom;
    const cssW = Math.max(1, Math.round(activePage.widthMm * mmToPx));
    const cssH = Math.max(1, Math.round(activePage.heightMm * mmToPx));
    const dpr = Math.min(2.5, window.devicePixelRatio || 1);

    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, cssW, cssH);

    const fontMap = new Map<string, string>();
    for (const [id, entry] of loadedFontsRef.current.entries()) {
      fontMap.set(id, entry.family);
    }
    const mediaDrawables = new Map<string, HTMLCanvasElement | HTMLImageElement>();
    for (const [k, v] of decodedImagesRef.current.entries()) {
      if (k.startsWith('media:')) mediaDrawables.set(k.slice(6), v);
    }

    const orderGroups: Array<'background' | 'body' | 'foreground'> = [
      'background',
      'body',
      'foreground',
    ];
    for (const z of orderGroups) {
      for (const layer of activePage.layers) {
        if (layer.zOrder !== z) continue;
        renderOfdObjectsToCtx(ctx, layer.objects, doc, fontMap, mediaDrawables, mmToPx);
      }
    }

    // Draw electronic stamps on top
    activePage.stamps.forEach((stamp, sIdx) => {
      const [sx, sy, sw, sh] = stamp.boundary;
      const px = sx * mmToPx;
      const py = sy * mmToPx;
      const pw = Math.max(4, sw * mmToPx);
      const ph = Math.max(4, sh * mmToPx);
      const sealImg = decodedImagesRef.current.get(`stamp:${activePage.index}:${sIdx}`);
      if (sealImg) {
        ctx.drawImage(sealImg, px, py, pw, ph);
      } else if (stamp.nestedPage) {
        ctx.save();
        ctx.translate(px, py);
        const scaleX = pw / Math.max(1, stamp.nestedPage.widthMm * mmToPx);
        const scaleY = ph / Math.max(1, stamp.nestedPage.heightMm * mmToPx);
        ctx.scale(scaleX, scaleY);
        for (const l of stamp.nestedPage.layers) {
          renderOfdObjectsToCtx(ctx, l.objects, doc, fontMap, mediaDrawables, mmToPx);
        }
        ctx.restore();
      } else {
        // Subtle verified seal placeholder frame if SignedValue is proprietary/ASN.1 without embedded bitmap
        ctx.save();
        ctx.strokeStyle = 'rgba(185, 28, 28, 0.7)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(px, py, pw, ph);
        ctx.fillStyle = 'rgba(185, 28, 28, 0.08)';
        ctx.fillRect(px, py, pw, ph);
        ctx.restore();
      }
    });

    ctx.restore();
  }, [doc, activePage, zoom, containerWidth, resourcesReady]);

  const matchingPages = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q || !doc) return [];
    const hits: number[] = [];
    for (const p of doc.pages) {
      if (p.plainText.toLowerCase().includes(q)) {
        hits.push(p.index + 1);
      }
    }
    return hits;
  }, [doc, query]);

  const goToPage = useCallback(
    (pg: number) => {
      if (!doc || doc.pages.length === 0) return;
      const clamped = Math.max(1, Math.min(doc.pages.length, pg));
      setCurrentPage(clamped);
      setPageInput(String(clamped));
    },
    [doc]
  );

  const stepSearch = (delta: 1 | -1) => {
    if (matchingPages.length === 0) return;
    const nextIdx = (activeHitIdx + delta + matchingPages.length) % matchingPages.length;
    setActiveHitIdx(nextIdx);
    goToPage(matchingPages[nextIdx]);
  };

  const renderOutlines = (nodes: OfdOutlineNode[], depth = 0): React.ReactNode => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      {nodes.map((node, i) => (
        <div key={`${depth}-${i}`}>
          <button
            type="button"
            className={`dv-ofd-page-item ${
              node.pageIndex !== null && node.pageIndex + 1 === currentPage ? 'is-active' : ''
            }`}
            style={{ paddingLeft: 10 + depth * 12 }}
            onClick={() => {
              if (node.pageIndex !== null) goToPage(node.pageIndex + 1);
            }}
          >
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {node.title}
            </span>
            {node.pageIndex !== null && (
              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                {node.pageIndex + 1}
              </span>
            )}
          </button>
          {node.children.length > 0 && renderOutlines(node.children, depth + 1)}
        </div>
      ))}
    </div>
  );

  const totalPages = doc?.pages.length ?? 0;

  const slot = useWorkspaceSidebarSlot({
    label: 'Contents',
    count: totalPages || undefined,
    available: Boolean(doc && activePage),
    localOpen: sidebarOpen,
    setLocalOpen: setSidebarOpen,
  });

  return (
    <div className="dv-ofd-wrap">
      <div className="dv-toolbar">
        <div className="dv-toolbar-group" style={{ flex: 1, minWidth: 200 }}>
          {doc && (
            <button
              type="button"
              className={`dv-btn ${slot.effectiveOpen ? 'is-active' : ''}`}
              onClick={slot.toggleSidebar}
            >
              <List size={13} />
              <span>Contents</span>
            </button>
          )}

          {totalPages > 0 && (
            <div className="dv-toolbar-group" style={{ gap: 4 }}>
              <button
                type="button"
                className="dv-btn dv-btn--icon"
                disabled={currentPage <= 1}
                aria-label="Previous page"
                onClick={() => goToPage(currentPage - 1)}
              >
                <ChevronLeft size={14} />
              </button>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const val = Number.parseInt(pageInput, 10);
                  if (Number.isFinite(val)) goToPage(val);
                }}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
              >
                <input
                  type="text"
                  className="dv-code-goto-input"
                  style={{ width: 46, textAlign: 'center' }}
                  aria-label="Page number"
                  value={pageInput}
                  onChange={(e) => setPageInput(e.target.value)}
                />
                <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  / {formatNumber(totalPages)}
                </span>
              </form>
              <button
                type="button"
                className="dv-btn dv-btn--icon"
                disabled={currentPage >= totalPages}
                aria-label="Next page"
                onClick={() => goToPage(currentPage + 1)}
              >
                <ChevronRight size={14} />
              </button>
            </div>
          )}

          <div className="dv-toolbar-group" style={{ gap: 4 }}>
            <button
              type="button"
              className="dv-btn dv-btn--icon"
              aria-label="Zoom out"
              onClick={() => setZoom((z) => Math.max(0.4, Number((z - 0.15).toFixed(2))))}
            >
              <ZoomOut size={13} />
            </button>
            <span className="dv-stat-pill" style={{ minWidth: 52, textAlign: 'center' }}>
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              className="dv-btn dv-btn--icon"
              aria-label="Zoom in"
              onClick={() => setZoom((z) => Math.min(3, Number((z + 0.15).toFixed(2))))}
            >
              <ZoomIn size={13} />
            </button>
            <button type="button" className="dv-btn" onClick={() => setZoom(1)}>
              <Maximize2 size={12} />
              <span>Fit</span>
            </button>
          </div>

          <div className="dv-search-box">
            <span className="dv-search-icon" aria-hidden="true">
              <Search size={13} />
            </span>
            <input
              ref={searchInputRef}
              type="text"
              className="dv-search-input"
              placeholder="Search text…"
              aria-label="Search OFD text"
              value={query}
              onChange={(e) => {
                const next = e.target.value;
                setQuery(next);
                setActiveHitIdx(0);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && matchingPages.length > 0) {
                  e.preventDefault();
                  stepSearch(e.shiftKey ? -1 : 1);
                } else if (e.key === 'Escape' && query) {
                  e.stopPropagation();
                  setQuery('');
                }
              }}
            />
            {query && (
              <span className="dv-search-meta">
                <span>
                  {matchingPages.length > 0
                    ? `${Math.min(activeHitIdx + 1, matchingPages.length)}/${matchingPages.length}`
                    : '0'}
                </span>
                <button
                  type="button"
                  className="dv-search-clear"
                  aria-label="Clear search"
                  onClick={() => setQuery('')}
                >
                  <X size={12} />
                </button>
              </span>
            )}
          </div>

          {query && matchingPages.length > 0 && (
            <div className="dv-toolbar-group" style={{ gap: 4 }}>
              <button
                type="button"
                className="dv-btn dv-btn--icon"
                aria-label="Previous matching page"
                onClick={() => stepSearch(-1)}
              >
                <ArrowUp size={13} />
              </button>
              <button
                type="button"
                className="dv-btn dv-btn--icon"
                aria-label="Next matching page"
                onClick={() => stepSearch(1)}
              >
                <ArrowDown size={13} />
              </button>
            </div>
          )}
        </div>

        <div className="dv-toolbar-group">
          {doc && doc.signatures.length > 0 && (
            <span className="dv-stat-pill" title="Contains embedded OFD digital signature metadata">
              <ShieldCheck size={12} style={{ verticalAlign: -2, marginRight: 4 }} />
              {doc.signatures.length} {doc.signatures.length === 1 ? 'seal' : 'seals'}
            </span>
          )}
          <button
            type="button"
            className="dv-btn"
            disabled={!doc}
            onClick={() => {
              if (!doc) return;
              const allText = doc.pages.map((p) => p.plainText).filter(Boolean).join('\n\n');
              void copyToClipboard(allText).then((ok) =>
                onNotify(ok ? 'Copied extracted OFD text' : 'Failed to copy')
              );
            }}
          >
            <Copy size={13} />
            <span>Copy text</span>
          </button>
          <button
            type="button"
            className="dv-btn"
            disabled={!activePage}
            onClick={() => {
              const c = canvasRef.current;
              if (!c) return;
              c.toBlob((blob) => {
                if (!blob) return;
                downloadBlob(
                  blob,
                  `${stripExtension(tab.name)}_page${currentPage}.png`,
                  'image/png'
                );
                onNotify(`Exported page ${currentPage} PNG`);
              }, 'image/png');
            }}
          >
            <FileImage size={13} />
            <span>PNG</span>
          </button>
          <button
            type="button"
            className="dv-btn"
            onClick={() => {
              downloadBlob(getTabBlob(tab, 'application/ofd'), tab.name, 'application/ofd');
              onNotify(`Downloaded ${tab.name}`);
            }}
          >
            <Download size={13} />
            <span>Download</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="dv-banner-error">
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="dv-state-box">
          <div className="dv-spinner" />
          <span>Rendering OFD document…</span>
        </div>
      ) : !doc || !activePage ? (
        <div className="dv-state-box">
          <FileText size={24} />
          <p>{error || 'This OFD document has no renderable pages.'}</p>
        </div>
      ) : (
        <div className="dv-ofd-body">
          {(slot.isPortaled || sidebarOpen) &&
            slot.renderSidebar(
              <aside className="dv-ofd-sidebar" aria-label="OFD contents and info">
                <div className="dv-ofd-sidebar-head">
                  <div className="dv-segmented" role="tablist">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={sidebarTab === 'pages'}
                      className={`dv-segmented-btn ${sidebarTab === 'pages' ? 'is-active' : ''}`}
                      onClick={() => setSidebarTab('pages')}
                    >
                      Pages
                    </button>
                    {doc.outlines.length > 0 && (
                      <button
                        type="button"
                        role="tab"
                        aria-selected={sidebarTab === 'outline'}
                        className={`dv-segmented-btn ${sidebarTab === 'outline' ? 'is-active' : ''}`}
                        onClick={() => setSidebarTab('outline')}
                      >
                        Outline
                      </button>
                    )}
                    <button
                      type="button"
                      role="tab"
                      aria-selected={sidebarTab === 'info'}
                      className={`dv-segmented-btn ${sidebarTab === 'info' ? 'is-active' : ''}`}
                      onClick={() => setSidebarTab('info')}
                    >
                      Info
                    </button>
                  </div>
                </div>

                <div className="dv-ofd-sidebar-scroll">
                  {sidebarTab === 'pages' && (
                    <div>
                      {doc.pages.map((p) => (
                        <button
                          key={p.index}
                          type="button"
                          className={`dv-ofd-page-item ${p.index + 1 === currentPage ? 'is-active' : ''}`}
                          onClick={() => goToPage(p.index + 1)}
                        >
                          <span>Page {p.index + 1}</span>
                          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                            {Math.round(p.widthMm)}×{Math.round(p.heightMm)} mm
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  {sidebarTab === 'outline' && renderOutlines(doc.outlines)}

                  {sidebarTab === 'info' && (
                    <>
                      <div className="dv-ofd-info-group">
                        <h4 className="dv-ofd-info-title">Document Metadata</h4>
                        {[
                          ['Title', doc.docInfo.title],
                          ['Author', doc.docInfo.author],
                          ['Subject', doc.docInfo.subject],
                          ['Creator', doc.docInfo.creator],
                          ['Created', doc.docInfo.creationDate],
                          ['Modified', doc.docInfo.modDate],
                          ['Doc ID', doc.docInfo.docId],
                        ]
                          .filter(([, v]) => Boolean(v))
                          .map(([k, v]) => (
                            <div key={k} className="dv-ofd-info-kv">
                              <span className="dv-ofd-info-k">{k}</span>
                              <span className="dv-ofd-info-v">{v}</span>
                            </div>
                          ))}
                      </div>

                      {doc.docInfo.customDatas.length > 0 && (
                        <div className="dv-ofd-info-group">
                          <h4 className="dv-ofd-info-title">Custom Properties</h4>
                          {doc.docInfo.customDatas.map((cd, idx) => (
                            <div key={idx} className="dv-ofd-info-kv">
                              <span className="dv-ofd-info-k">{cd.name}</span>
                              <span className="dv-ofd-info-v">{cd.value}</span>
                            </div>
                          ))}
                        </div>
                      )}

                      {doc.signatures.length > 0 && (
                        <div className="dv-ofd-info-group">
                          <h4 className="dv-ofd-info-title">Digital Seals ({doc.signatures.length})</h4>
                          {doc.signatures.map((sig, idx) => (
                            <div key={idx} className="dv-ofd-info-kv">
                              <span className="dv-ofd-info-k">
                                {sig.provider || `Signature #${sig.id}`}
                              </span>
                              <span className="dv-ofd-info-v">
                                {[sig.method, sig.signedDate].filter(Boolean).join(' · ') || 'Embedded stamp'}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </div>
              </aside>
            )}

          <div className="dv-ofd-stage" ref={stageRef}>
            <div className="dv-ofd-page-card">
              <canvas
                ref={canvasRef}
                className="dv-ofd-page-canvas"
                aria-label={`OFD page ${currentPage}`}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
