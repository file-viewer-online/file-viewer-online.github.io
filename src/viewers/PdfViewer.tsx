import '../styles/viewer-chrome.css';
import '../styles/media.css';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  List,
  Maximize2,
  PanelLeftClose,
  PanelLeftOpen,
  Printer,
  RotateCw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useWorkspaceSidebarSlot } from '../components/WorkspaceSidebarContext';
import type { ViewerProps } from '../types';
import { getTabBlob } from '../types';
import { downloadBlob } from '../utils/clipboard';
import { formatBytes, formatNumber } from '../utils/formatBytes';

type PdfRenderMode = 'canvas' | 'native';
type PdfSidebarTab = 'outline' | 'pages';

interface PdfOutlineNode {
  id: string;
  title: string;
  pageNumber: number | null;
  url: string | null;
  children: PdfOutlineNode[];
}

interface RawOutlineItem {
  title: string;
  dest?: string | unknown[] | null;
  url?: string | null;
  items?: RawOutlineItem[];
}

async function resolveDestPage(
  pdf: PDFDocumentProxy,
  dest: string | unknown[] | null | undefined
): Promise<number | null> {
  if (!dest) return null;
  try {
    const resolved = typeof dest === 'string' ? await pdf.getDestination(dest) : dest;
    if (!Array.isArray(resolved) || resolved.length === 0) return null;
    const ref = resolved[0];
    if (typeof ref === 'number') {
      return ref + 1;
    }
    if (ref && typeof ref === 'object') {
      const idx = await pdf.getPageIndex(ref as Parameters<PDFDocumentProxy['getPageIndex']>[0]);
      return idx + 1;
    }
  } catch {
    // Unresolvable destination
  }
  return null;
}

async function buildPdfOutlineTree(
  pdf: PDFDocumentProxy,
  rawItems: RawOutlineItem[],
  prefix = 'o',
  depth = 0
): Promise<PdfOutlineNode[]> {
  if (depth > 6 || rawItems.length === 0) return [];
  const out: PdfOutlineNode[] = [];
  for (let i = 0; i < rawItems.length; i += 1) {
    const item = rawItems[i];
    const title = (item.title ?? '').trim() || `Section ${i + 1}`;
    const pageNumber = await resolveDestPage(pdf, item.dest);
    const children = item.items?.length
      ? await buildPdfOutlineTree(pdf, item.items, `${prefix}-${i}`, depth + 1)
      : [];
    out.push({
      id: `${prefix}-${i}`,
      title,
      pageNumber,
      url: typeof item.url === 'string' ? item.url : null,
      children,
    });
  }
  return out;
}

function findActiveOutlineId(nodes: PdfOutlineNode[], currentPage: number): string | null {
  let bestId: string | null = null;
  let bestPage = -1;
  const walk = (list: PdfOutlineNode[]) => {
    for (const node of list) {
      if (node.pageNumber !== null && node.pageNumber <= currentPage && node.pageNumber >= bestPage) {
        bestPage = node.pageNumber;
        bestId = node.id;
      }
      if (node.children.length > 0) walk(node.children);
    }
  };
  walk(nodes);
  return bestId;
}

interface PdfThumbProps {
  pdf: PDFDocumentProxy;
  pageNumber: number;
  active: boolean;
  defaultRatio: number;
  scrollRoot: HTMLElement | null;
  onSelect: (pageNumber: number) => void;
}

function PdfThumb({
  pdf,
  pageNumber,
  active,
  defaultRatio,
  scrollRoot,
  onSelect,
}: PdfThumbProps) {
  const btnRef = useRef<HTMLButtonElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [inView, setInView] = useState(pageNumber <= 6);
  const [rendered, setRendered] = useState(false);

  const thumbW = 148;
  const thumbH = Math.max(80, Math.min(240, Math.round(thumbW * defaultRatio)));

  useEffect(() => {
    const el = btnRef.current;
    if (!el || !scrollRoot) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setInView(true);
          obs.disconnect();
        }
      },
      { root: scrollRoot, rootMargin: '280px 0px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [scrollRoot]);

  useEffect(() => {
    if (!inView || rendered) return;
    let cancelled = false;
    let task: RenderTask | null = null;

    (async () => {
      const page = await pdf.getPage(pageNumber);
      if (cancelled) return;
      const vp1 = page.getViewport({ scale: 1 });
      const scale = (thumbW * Math.min(window.devicePixelRatio || 1, 1.5)) / Math.max(1, vp1.width);
      const vp = page.getViewport({ scale });
      const canvas = canvasRef.current;
      if (!canvas || cancelled) return;
      canvas.width = Math.max(1, Math.floor(vp.width));
      canvas.height = Math.max(1, Math.floor(vp.height));
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) return;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      task = page.render({ canvasContext: ctx, canvas, viewport: vp });
      await task.promise;
      if (!cancelled) setRendered(true);
    })().catch(() => {});

    return () => {
      cancelled = true;
      try {
        task?.cancel();
      } catch {
        // Ignore cancel errors
      }
    };
  }, [inView, rendered, pdf, pageNumber]);

  return (
    <button
      ref={btnRef}
      type="button"
      className={`dv-pdf-thumb ${active ? 'is-active' : ''}`}
      onClick={() => onSelect(pageNumber)}
      aria-label={`Jump to page ${pageNumber}`}
      aria-current={active ? 'page' : undefined}
    >
      <span className="dv-pdf-thumb-frame" style={{ width: thumbW, height: thumbH }}>
        <canvas ref={canvasRef} className="dv-pdf-thumb-canvas" />
      </span>
      <span className="dv-pdf-thumb-label">{pageNumber}</span>
    </button>
  );
}

function detectMobileDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const narrow = window.innerWidth <= 900;
  const ua = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
  return ua || (coarse && narrow);
}

interface PdfPageCanvasProps {
  pdf: PDFDocumentProxy;
  pageNumber: number;
  baseWidth: number;
  defaultRatio: number;
  zoom: number;
  rotation: number;
  scrollRoot: HTMLElement | null;
  onVisibleRatio?: (pageNumber: number, ratio: number) => void;
}

function PdfPageCanvas({
  pdf,
  pageNumber,
  baseWidth,
  defaultRatio,
  zoom,
  rotation,
  scrollRoot,
  onVisibleRatio,
}: PdfPageCanvasProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [inView, setInView] = useState(pageNumber <= 2);
  const [ratio, setRatio] = useState(defaultRatio);
  const [renderedKey, setRenderedKey] = useState('');

  const targetWidth = Math.max(120, Math.round(baseWidth * zoom));
  const targetHeight = Math.max(120, Math.round(targetWidth * ratio));

  useEffect(() => {
    const el = wrapRef.current;
    if (!el || !scrollRoot) return;

    const obs = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        setInView(entry.isIntersecting);
        if (onVisibleRatio) {
          onVisibleRatio(pageNumber, entry.intersectionRatio);
        }
      },
      {
        root: scrollRoot,
        rootMargin: '700px 0px',
        threshold: [0, 0.25, 0.5, 0.75],
      }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [pageNumber, scrollRoot, onVisibleRatio]);

  useEffect(() => {
    if (!inView) {
      // Release far-offscreen canvas memory on long PDFs to prevent mobile Safari OOM
      if (pdf.numPages > 25 && canvasRef.current) {
        canvasRef.current.width = 1;
        canvasRef.current.height = 1;
        setRenderedKey('');
      }
      return;
    }

    const desiredKey = `${targetWidth}x${rotation}`;
    if (renderedKey === desiredKey) return;

    let cancelled = false;
    let renderTask: RenderTask | null = null;

    (async () => {
      const page = await pdf.getPage(pageNumber);
      if (cancelled) return;

      const baseVp = page.getViewport({ scale: 1, rotation });
      const pageRatio = baseVp.height / Math.max(1, baseVp.width);
      if (Math.abs(pageRatio - ratio) > 0.01) {
        setRatio(pageRatio);
      }

      const cssScale = targetWidth / Math.max(1, baseVp.width);
      const dpr = Math.min(window.devicePixelRatio || 1, zoom > 2 ? 1.75 : 2.2);
      const rawScale = cssScale * dpr;
      const maxDim = 4096;
      const maxEdge = Math.max(baseVp.width, baseVp.height) * rawScale;
      const clampedScale = maxEdge > maxDim ? rawScale * (maxDim / maxEdge) : rawScale;
      const renderVp = page.getViewport({ scale: clampedScale, rotation });

      const canvas = canvasRef.current;
      if (!canvas || cancelled) return;

      canvas.width = Math.max(1, Math.floor(renderVp.width));
      canvas.height = Math.max(1, Math.floor(renderVp.height));

      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) return;

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      renderTask = page.render({
        canvasContext: ctx,
        canvas,
        viewport: renderVp,
      });

      await renderTask.promise;
      if (!cancelled) {
        setRenderedKey(desiredKey);
      }
    })().catch((err) => {
      if (cancelled) return;
      if (err && typeof err === 'object' && 'name' in err && err.name === 'RenderingCancelledException') {
        return;
      }
      console.warn(`PDF page ${pageNumber} render warning:`, err);
    });

    return () => {
      cancelled = true;
      try {
        renderTask?.cancel();
      } catch {
        // Ignore cancel errors
      }
    };
  }, [inView, pdf, pageNumber, targetWidth, rotation, zoom, ratio, renderedKey]);

  return (
    <div
      ref={wrapRef}
      data-pdf-page={pageNumber}
      className="dv-pdf-page"
      style={{ width: targetWidth, height: targetHeight }}
    >
      <canvas ref={canvasRef} className="dv-pdf-page-canvas" />
      <span className="dv-pdf-page-num" aria-hidden="true">
        {pageNumber}
      </span>
    </div>
  );
}

export default function PdfViewer({ tab, onNotify }: ViewerProps) {
  const isMobile = useMemo(() => detectMobileDevice(), []);
  const [renderMode, setRenderMode] = useState<PdfRenderMode>('canvas');
  const [blobUrl, setBlobUrl] = useState<string>('');

  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [defaultRatio, setDefaultRatio] = useState(1.414);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [containerWidth, setContainerWidth] = useState(800);
  const [livePinchScale, setLivePinchScale] = useState(1);
  const [pinchOrigin, setPinchOrigin] = useState<{ x: number; y: number }>({ x: 50, y: 0 });

  const [outline, setOutline] = useState<PdfOutlineNode[]>([]);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarTab, setSidebarTab] = useState<PdfSidebarTab>('outline');
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  const [sidebarScrollEl, setSidebarScrollEl] = useState<HTMLDivElement | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const visibilityMapRef = useRef<Map<number, number>>(new Map());
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  const setScrollNode = useCallback((node: HTMLDivElement | null) => {
    scrollRef.current = node;
    setScrollEl(node);
  }, []);

  // Measure scroll viewport width so Fit-Width adapts cleanly to phone / tablet / PC
  useEffect(() => {
    if (!scrollEl) return;
    const updateWidth = () => {
      const pad = window.innerWidth <= 640 ? 16 : 48;
      const w = Math.max(240, scrollEl.clientWidth - pad);
      // On wide desktop monitors, cap initial 1x Fit-Width at a comfortable reading column (~880px)
      setContainerWidth(window.innerWidth > 1024 ? Math.min(w, 880) : w);
    };
    updateWidth();
    const obs = new ResizeObserver(updateWidth);
    obs.observe(scrollEl);
    return () => obs.disconnect();
  }, [scrollEl]);

  // Create Blob URL for Download / Open-in-tab / Desktop Native mode
  useEffect(() => {
    const blob = getTabBlob(tab, 'application/pdf');
    const url = URL.createObjectURL(blob);
    setBlobUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [tab.id, tab.buffer, tab.blob]);

  // Load PDF document via pdfjs-dist (bundled local worker, CMaps, fonts & JBIG2/JPX WASM decoders)
  useEffect(() => {
    let cancelled = false;
    let loadingTask: { destroy: () => Promise<void> } | null = null;

    setLoading(true);
    setError(null);
    setPdfDoc(null);
    setNumPages(0);
    setCurrentPage(1);
    setPageInput('1');
    setZoom(1);
    setRotation(0);
    setOutline([]);
    setSidebarOpen(false);
    setCollapsedIds(new Set());
    visibilityMapRef.current.clear();

    (async () => {
      const pdfjs = await import('pdfjs-dist');
      const baseHref = window.location.href;
      pdfjs.GlobalWorkerOptions.workerSrc = new URL('./pdf/pdf.worker.min.mjs', baseHref).href;

      const blob = getTabBlob(tab, 'application/pdf');
      const data = new Uint8Array(await blob.arrayBuffer());
      if (cancelled) return;

      const task = pdfjs.getDocument({
        data,
        cMapUrl: new URL('./pdf/cmaps/', baseHref).href,
        cMapPacked: true,
        standardFontDataUrl: new URL('./pdf/standard_fonts/', baseHref).href,
        wasmUrl: new URL('./pdf/wasm/', baseHref).href,
        iccUrl: new URL('./pdf/iccs/', baseHref).href,
        useSystemFonts: true,
      });
      loadingTask = task;
      const doc = await task.promise;
      if (cancelled) {
        await task.destroy();
        return;
      }

      const firstPage = await doc.getPage(1);
      const vp1 = firstPage.getViewport({ scale: 1 });
      if (cancelled) {
        await task.destroy();
        return;
      }

      setDefaultRatio(vp1.height / Math.max(1, vp1.width));
      setNumPages(doc.numPages);
      setPdfDoc(doc);
      setLoading(false);

      // Parse embedded bookmarks asynchronously after first page is ready
      try {
        const rawOutline = (await doc.getOutline()) as RawOutlineItem[] | null;
        if (!cancelled && rawOutline && rawOutline.length > 0) {
          const parsedOutline = await buildPdfOutlineTree(doc, rawOutline);
          if (!cancelled && parsedOutline.length > 0) {
            setOutline(parsedOutline);
            setSidebarTab('outline');
            // Auto-open quietly on wide desktop screens only; mobile stays full-width
            if (window.innerWidth > 1080) {
              setSidebarOpen(true);
            }
          } else if (!cancelled) {
            setSidebarTab('pages');
          }
        } else if (!cancelled) {
          setSidebarTab('pages');
        }
      } catch {
        if (!cancelled) setSidebarTab('pages');
      }
    })().catch((err) => {
      if (cancelled) return;
      setError(err instanceof Error ? err.message : 'Unable to parse PDF document');
      setLoading(false);
    });

    return () => {
      cancelled = true;
      if (loadingTask) {
        void loadingTask.destroy();
      }
    };
  }, [tab.id, tab.buffer, tab.blob]);

  const handleVisibleRatio = useCallback((pageNumber: number, ratio: number) => {
    visibilityMapRef.current.set(pageNumber, ratio);
    let bestPage = 1;
    let bestRatio = -1;
    for (const [pg, r] of visibilityMapRef.current.entries()) {
      if (r > bestRatio || (r === bestRatio && pg < bestPage)) {
        bestRatio = r;
        bestPage = pg;
      }
    }
    if (bestRatio > 0) {
      setCurrentPage(bestPage);
      setPageInput(String(bestPage));
    }
  }, []);

  const jumpToPage = useCallback(
    (target: number) => {
      if (!numPages) return;
      const clamped = Math.max(1, Math.min(numPages, target));
      setCurrentPage(clamped);
      setPageInput(String(clamped));
      const el = scrollRef.current?.querySelector(`[data-pdf-page="${clamped}"]`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    },
    [numPages]
  );

  const setClampedZoom = useCallback((next: number) => {
    setZoom(Math.min(4, Math.max(0.5, Number(next.toFixed(2)))));
  }, []);

  // Two-finger pinch-to-zoom + double-tap zoom on the PDF scroll viewport
  useEffect(() => {
    const el = scrollEl;
    if (!el || renderMode !== 'canvas') return;

    let pinchStartDist = 0;
    let pinchStartZoom = 1;
    let pinchMidRatioX = 0.5;
    let pinchMidRatioY = 0;
    let activeRatio = 1;
    let lastTap: { time: number; x: number; y: number } | null = null;
    let singleTouchMoved = false;
    let singleStart = { x: 0, y: 0 };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        const t0 = e.touches[0];
        const t1 = e.touches[1];
        pinchStartDist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
        pinchStartZoom = zoomRef.current;
        activeRatio = 1;
        const rect = el.getBoundingClientRect();
        const midX = (t0.clientX + t1.clientX) / 2 - rect.left;
        const midY = (t0.clientY + t1.clientY) / 2 - rect.top;
        pinchMidRatioX = Math.max(0, Math.min(1, midX / Math.max(1, rect.width)));
        pinchMidRatioY = Math.max(0, Math.min(1, midY / Math.max(1, rect.height)));
        setPinchOrigin({
          x: Math.round(pinchMidRatioX * 100),
          y: Math.round(el.scrollTop + midY),
        });
      } else if (e.touches.length === 1) {
        singleTouchMoved = false;
        singleStart = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2 && pinchStartDist > 10) {
        e.preventDefault();
        const t0 = e.touches[0];
        const t1 = e.touches[1];
        const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
        const clampedTarget = Math.min(4, Math.max(0.5, pinchStartZoom * (dist / pinchStartDist)));
        activeRatio = clampedTarget / pinchStartZoom;
        setLivePinchScale(activeRatio);
      } else if (e.touches.length === 1 && !singleTouchMoved) {
        const dx = e.touches[0].clientX - singleStart.x;
        const dy = e.touches[0].clientY - singleStart.y;
        if (Math.hypot(dx, dy) > 10) {
          singleTouchMoved = true;
        }
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (pinchStartDist > 0 && e.touches.length < 2) {
        const finalZoom = Math.min(4, Math.max(0.5, Number((pinchStartZoom * activeRatio).toFixed(2))));
        const prevScrollTop = el.scrollTop;
        const prevScrollLeft = el.scrollLeft;
        const rect = el.getBoundingClientRect();
        const scaleRatio = finalZoom / pinchStartZoom;

        pinchStartDist = 0;
        activeRatio = 1;
        setLivePinchScale(1);
        setZoom(finalZoom);

        // Preserve visual focal point after committing HiDPI re-render
        window.requestAnimationFrame(() => {
          const anchorY = prevScrollTop + rect.height * pinchMidRatioY;
          const anchorX = prevScrollLeft + rect.width * pinchMidRatioX;
          el.scrollTop = Math.max(0, anchorY * scaleRatio - rect.height * pinchMidRatioY);
          el.scrollLeft = Math.max(0, anchorX * scaleRatio - rect.width * pinchMidRatioX);
        });
        return;
      }

      // Double-tap toggles Fit (1x) <-> 2x zoom centered at tap point
      if (e.touches.length === 0 && !singleTouchMoved && e.changedTouches.length === 1) {
        const t = e.changedTouches[0];
        const now = performance.now();
        if (lastTap && now - lastTap.time < 300 && Math.hypot(t.clientX - lastTap.x, t.clientY - lastTap.y) < 36) {
          lastTap = null;
          const cur = zoomRef.current;
          const next = cur > 1.25 ? 1 : 2;
          const rect = el.getBoundingClientRect();
          const tapY = t.clientY - rect.top;
          const tapX = t.clientX - rect.left;
          const ratioChange = next / cur;
          const prevTop = el.scrollTop;
          const prevLeft = el.scrollLeft;
          setZoom(next);
          window.requestAnimationFrame(() => {
            el.scrollTop = Math.max(0, (prevTop + tapY) * ratioChange - tapY);
            el.scrollLeft = Math.max(0, (prevLeft + tapX) * ratioChange - tapX);
          });
        } else {
          lastTap = { time: now, x: t.clientX, y: t.clientY };
        }
      }
    };

    // Desktop trackpad pinch (Ctrl + wheel)
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.1 : 0.9;
      setZoom((z) => Math.min(4, Math.max(0.5, Number((z * factor).toFixed(2)))));
    };

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchEnd, { passive: true });
    el.addEventListener('wheel', onWheel, { passive: false });

    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
      el.removeEventListener('wheel', onWheel);
    };
  }, [scrollEl, renderMode]);

  const handlePrint = () => {
    if (renderMode === 'native') {
      try {
        iframeRef.current?.contentWindow?.focus();
        iframeRef.current?.contentWindow?.print();
        return;
      } catch {
        // Fall through
      }
    }
    if (blobUrl) {
      const w = window.open(blobUrl, '_blank', 'noopener,noreferrer');
      if (w) return;
    }
    window.print();
  };

  const handleDownload = () => {
    downloadBlob(getTabBlob(tab, 'application/pdf'), tab.name, 'application/pdf');
    onNotify(`Downloaded ${tab.name}`);
  };

  const pageNumbers = useMemo(
    () => Array.from({ length: numPages }, (_, i) => i + 1),
    [numPages]
  );

  const activeOutlineId = useMemo(
    () => (outline.length > 0 ? findActiveOutlineId(outline, currentPage) : null),
    [outline, currentPage]
  );

  const hasSidebarContent = outline.length > 0 || numPages > 1;

  const slot = useWorkspaceSidebarSlot({
    label: outline.length > 0 ? 'Contents' : 'Pages',
    count: numPages,
    available: renderMode === 'canvas' && hasSidebarContent,
    localOpen: sidebarOpen,
    setLocalOpen: setSidebarOpen,
  });

  const toggleOutlineCollapse = (id: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSelectNavPage = useCallback(
    (pageNumber: number) => {
      jumpToPage(pageNumber);
      if (window.innerWidth <= 900) {
        setSidebarOpen(false);
      }
    },
    [jumpToPage]
  );

  const renderOutlineItems = (nodes: PdfOutlineNode[], depth = 0) => (
    <ul className="dv-pdf-outline-list">
      {nodes.map((node) => {
        const hasKids = node.children.length > 0;
        const isCollapsed = collapsedIds.has(node.id);
        const isActive = node.id === activeOutlineId;
        const indent = Math.min(depth, 4) * 14;

        return (
          <li key={node.id}>
            <div
              className={`dv-pdf-outline-row ${isActive ? 'is-active' : ''}`}
              style={{ paddingLeft: 8 + indent }}
            >
              {hasKids ? (
                <button
                  type="button"
                  className="dv-pdf-outline-chevron"
                  aria-label={isCollapsed ? 'Expand section' : 'Collapse section'}
                  onClick={() => toggleOutlineCollapse(node.id)}
                >
                  {isCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                </button>
              ) : (
                <span className="dv-pdf-outline-spacer" aria-hidden="true" />
              )}

              {node.url && node.pageNumber === null ? (
                <a
                  href={node.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="dv-pdf-outline-btn"
                  title={node.title}
                >
                  <span className="dv-pdf-outline-label">{node.title}</span>
                </a>
              ) : (
                <button
                  type="button"
                  className="dv-pdf-outline-btn"
                  title={node.title}
                  onClick={() => {
                    if (node.pageNumber !== null) {
                      handleSelectNavPage(node.pageNumber);
                    }
                  }}
                >
                  <span className="dv-pdf-outline-label">{node.title}</span>
                  {node.pageNumber !== null && (
                    <span className="dv-pdf-outline-pg">{node.pageNumber}</span>
                  )}
                </button>
              )}
            </div>
            {hasKids && !isCollapsed && renderOutlineItems(node.children, depth + 1)}
          </li>
        );
      })}
    </ul>
  );

  return (
    <div className="dv-pdf-wrap">
      <div className="dv-toolbar">
        <div className="dv-toolbar-group">
          {!isMobile && (
            <>
              <div className="dv-segmented" role="tablist" aria-label="PDF render mode">
                <button
                  type="button"
                  role="tab"
                  aria-selected={renderMode === 'canvas'}
                  className={`dv-segmented-btn ${renderMode === 'canvas' ? 'is-active' : ''}`}
                  onClick={() => setRenderMode('canvas')}
                >
                  Reader
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={renderMode === 'native'}
                  className={`dv-segmented-btn ${renderMode === 'native' ? 'is-active' : ''}`}
                  onClick={() => setRenderMode('native')}
                >
                  Native
                </button>
              </div>
              <span className="dv-divider-v" aria-hidden="true" />
            </>
          )}

          {renderMode === 'canvas' && numPages > 0 && (
            <>
              {hasSidebarContent && (
                <>
                  <button
                    type="button"
                    className={`dv-btn ${slot.effectiveOpen ? 'is-active' : ''}`}
                    onClick={slot.toggleSidebar}
                    title={outline.length > 0 ? 'Document contents & pages' : 'Page thumbnails'}
                    aria-label="Toggle PDF contents sidebar"
                    aria-expanded={slot.effectiveOpen}
                  >
                    <List size={14} />
                    <span className="dv-btn-label-hide-sm">
                      {outline.length > 0 ? 'Contents' : 'Pages'}
                    </span>
                  </button>
                  <span className="dv-divider-v" aria-hidden="true" />
                </>
              )}

              <button
                type="button"
                className="dv-btn dv-btn--icon"
                disabled={currentPage <= 1}
                onClick={() => jumpToPage(currentPage - 1)}
                title="Previous page"
                aria-label="Previous page"
              >
                <ChevronLeft size={14} />
              </button>
              <form
                className="dv-pdf-page-jump"
                onSubmit={(e) => {
                  e.preventDefault();
                  const parsed = Number.parseInt(pageInput, 10);
                  if (Number.isFinite(parsed)) jumpToPage(parsed);
                }}
              >
                <input
                  type="text"
                  inputMode="numeric"
                  className="dv-pdf-page-input"
                  aria-label="Current page number"
                  value={pageInput}
                  onChange={(e) => setPageInput(e.target.value.replace(/[^\d]/g, ''))}
                  onBlur={() => {
                    const parsed = Number.parseInt(pageInput, 10);
                    if (Number.isFinite(parsed)) jumpToPage(parsed);
                    else setPageInput(String(currentPage));
                  }}
                />
                <span className="dv-pdf-page-total">/ {formatNumber(numPages)}</span>
              </form>
              <button
                type="button"
                className="dv-btn dv-btn--icon"
                disabled={currentPage >= numPages}
                onClick={() => jumpToPage(currentPage + 1)}
                title="Next page"
                aria-label="Next page"
              >
                <ChevronRight size={14} />
              </button>

              <span className="dv-divider-v" aria-hidden="true" />

              <button
                type="button"
                className="dv-btn dv-btn--icon"
                onClick={() => setClampedZoom(zoom / 1.2)}
                title="Zoom out"
                aria-label="Zoom out"
              >
                <ZoomOut size={14} />
              </button>
              <button
                type="button"
                className={`dv-btn ${Math.abs(zoom - 1) < 0.02 ? 'is-active' : ''}`}
                onClick={() => setZoom(1)}
                title="Fit page width"
              >
                <Maximize2 size={12} />
                <span>{Math.round(zoom * 100)}%</span>
              </button>
              <button
                type="button"
                className="dv-btn dv-btn--icon"
                onClick={() => setClampedZoom(zoom * 1.2)}
                title="Zoom in"
                aria-label="Zoom in"
              >
                <ZoomIn size={14} />
              </button>
              <button
                type="button"
                className="dv-btn dv-btn--icon"
                onClick={() => setRotation((r) => (r + 90) % 360)}
                title="Rotate 90°"
                aria-label="Rotate 90 degrees"
              >
                <RotateCw size={14} />
              </button>
            </>
          )}
        </div>

        <div className="dv-toolbar-group">
          <span className="dv-stat-pill">
            PDF {numPages > 0 ? `· ${formatNumber(numPages)}p` : ''} · {formatBytes(tab.size)}
          </span>
          {blobUrl && (
            <a
              href={blobUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="dv-btn"
              style={{ textDecoration: 'none' }}
              title="Open PDF in a dedicated browser tab"
              aria-label="Open PDF in new tab"
            >
              <ExternalLink size={13} />
              <span className="dv-btn-label-hide-sm">Open</span>
            </a>
          )}
          <button
            type="button"
            className="dv-btn dv-btn--icon"
            onClick={handlePrint}
            title="Print PDF"
            aria-label="Print PDF"
          >
            <Printer size={13} />
          </button>
          <button type="button" className="dv-btn dv-btn--primary" onClick={handleDownload}>
            <Download size={13} />
            <span className="dv-btn-label-hide-sm">Download</span>
          </button>
        </div>
      </div>

      {renderMode === 'native' && !isMobile && blobUrl ? (
        <div className="dv-pdf-stage">
          <iframe
            ref={iframeRef}
            className="dv-pdf-frame"
            src={blobUrl}
            title={tab.name}
          />
        </div>
      ) : loading ? (
        <div className="dv-state-box">
          <div className="dv-spinner" />
          <span>Rendering PDF pages…</span>
        </div>
      ) : error ? (
        <div className="dv-state-box">
          <p style={{ maxWidth: 460 }}>{error}</p>
          <div style={{ display: 'flex', gap: 8 }}>
            {blobUrl && (
              <a
                href={blobUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="dv-btn dv-btn--primary"
                style={{ textDecoration: 'none' }}
              >
                Open in browser tab
              </a>
            )}
            <button type="button" className="dv-btn" onClick={handleDownload}>
              Download PDF
            </button>
          </div>
        </div>
      ) : (
        <div className="dv-pdf-body">
          {!slot.isPortaled && !sidebarOpen && hasSidebarContent && (
            <button
              type="button"
              className="dv-sidebar-edge-btn is-left"
              onClick={() => setSidebarOpen(true)}
              aria-label="Show PDF contents"
              title="Show contents"
            >
              <PanelLeftOpen size={15} />
            </button>
          )}
          {(slot.isPortaled || sidebarOpen) && hasSidebarContent && (
            <>
              {!slot.isPortaled && (
                <div
                  className="dv-pdf-sidebar-backdrop"
                  onClick={() => setSidebarOpen(false)}
                  aria-hidden="true"
                />
              )}
              {slot.renderSidebar(
                <aside className="dv-pdf-sidebar" aria-label="PDF navigation">
                  <div className="dv-pdf-sidebar-head">
                    {outline.length > 0 ? (
                      <div className="dv-segmented" role="tablist" aria-label="Navigation view">
                        <button
                          type="button"
                          role="tab"
                          aria-selected={sidebarTab === 'outline'}
                          className={`dv-segmented-btn ${sidebarTab === 'outline' ? 'is-active' : ''}`}
                          onClick={() => setSidebarTab('outline')}
                        >
                          Outline
                        </button>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={sidebarTab === 'pages'}
                          className={`dv-segmented-btn ${sidebarTab === 'pages' ? 'is-active' : ''}`}
                          onClick={() => setSidebarTab('pages')}
                        >
                          Pages
                        </button>
                      </div>
                    ) : (
                      <span className="dv-pdf-sidebar-title">Pages ({formatNumber(numPages)})</span>
                    )}

                    <button
                      type="button"
                      className="dv-btn dv-btn--icon dv-btn--ghost"
                      data-ws-hide-in-portal="true"
                      aria-label="Hide contents"
                      title="Hide contents"
                      onClick={() => setSidebarOpen(false)}
                    >
                      <PanelLeftClose size={14} />
                    </button>
                  </div>

                  <div className="dv-pdf-sidebar-scroll" ref={setSidebarScrollEl}>
                    {sidebarTab === 'outline' && outline.length > 0 ? (
                      renderOutlineItems(outline, 0)
                    ) : (
                      <div className="dv-pdf-thumb-grid">
                        {pdfDoc &&
                          pageNumbers.map((pg) => (
                            <PdfThumb
                              key={`thumb-${tab.id}-${pg}`}
                              pdf={pdfDoc}
                              pageNumber={pg}
                              active={pg === currentPage}
                              defaultRatio={defaultRatio}
                              scrollRoot={sidebarScrollEl}
                              onSelect={handleSelectNavPage}
                            />
                          ))}
                      </div>
                    )}
                  </div>
                </aside>
              )}
            </>
          )}

          <div className="dv-pdf-scroll" ref={setScrollNode}>
            <div
              className="dv-pdf-pages"
              style={
                livePinchScale !== 1
                  ? {
                      transform: `scale(${livePinchScale})`,
                      transformOrigin: `${pinchOrigin.x}% ${pinchOrigin.y}px`,
                      willChange: 'transform',
                    }
                  : undefined
              }
            >
              {pdfDoc &&
                pageNumbers.map((pg) => (
                  <PdfPageCanvas
                    key={`${tab.id}-${pg}`}
                    pdf={pdfDoc}
                    pageNumber={pg}
                    baseWidth={containerWidth}
                    defaultRatio={defaultRatio}
                    zoom={zoom}
                    rotation={rotation}
                    scrollRoot={scrollEl}
                    onVisibleRatio={handleVisibleRatio}
                  />
                ))}
            </div>

            {numPages > 1 && (
              <div className="dv-pdf-float-pill" aria-live="polite">
                <span>
                  {currentPage} / {numPages}
                </span>
                {zoom !== 1 && (
                  <button
                    type="button"
                    className="dv-pdf-float-reset"
                    onClick={() => setZoom(1)}
                  >
                    Fit
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
