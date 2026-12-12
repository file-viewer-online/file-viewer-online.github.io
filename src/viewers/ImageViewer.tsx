import '../styles/viewer-chrome.css';
import '../styles/media.css';
import {
  ChevronLeft,
  ChevronRight,
  Code2,
  Copy,
  Download,
  FlipHorizontal2,
  FlipVertical2,
  Info,
  Maximize2,
  PanelRightClose,
  PanelRightOpen,
  Pipette,
  RotateCw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ViewerProps } from '../types';
import { getTabArrayBuffer, getTabBlob } from '../types';
import { copyToClipboard, downloadBlob, stripExtension } from '../utils/clipboard';
import { formatExifOrientation, parseExifFromBuffer, type ExifMetadata } from '../utils/exifParser';
import { getMimeType } from '../utils/fileDetect';
import { formatBytes, formatNumber } from '../utils/formatBytes';
import { decodeHeicOpen, decodeHeicPage } from '../utils/heicDecoder';
import { isHeicExtension, isHeicMagicBytes } from '../utils/heicDetect';
import { isRawOrTiffImage } from '../utils/rawImageDecoder';
import { usePinchPan } from '../utils/usePinchPan';

type BgMode = 'checker' | 'light' | 'dark';

interface HistogramData {
  r: Uint32Array;
  g: Uint32Array;
  b: Uint32Array;
  luma: Uint32Array;
  maxBin: number;
}

interface SampledPixel {
  x: number;
  y: number;
  hex: string;
  rgb: string;
  hsl: string;
}

type WorkerResponse =
  | { type: 'jpeg'; jpegBuffer: ArrayBuffer; note: string }
  | {
      type: 'frame';
      bitmap: ImageBitmap;
      width: number;
      height: number;
      pageIndex: number;
      pageCount: number;
      isPreview: boolean;
      note: string;
    }
  | { type: 'error'; message: string };

function rgbToHslString(r: number, g: number, b: number): string {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      default:
        h = (rn - gn) / d + 4;
        break;
    }
    h /= 6;
  }
  return `hsl(${Math.round(h * 360)}deg, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)`;
}

function formatAspect(w: number, h: number): string {
  if (!w || !h) return '';
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const d = gcd(w, h);
  const rw = w / d;
  const rh = h / d;
  if (rw <= 32 && rh <= 32) return `${rw}:${rh}`;
  return `${(w / h).toFixed(2)}:1`;
}

export default function ImageViewer({ tab, onChangeKind, onNotify }: ViewerProps) {
  const isSvg = /\.svg$/i.test(tab.name);
  const isRawOrTiff = isRawOrTiffImage(tab.name);
  const isHeic = isHeicExtension(tab.name) || tab.detectedEncoding === 'HEIC / HEIF';
  const mime = useMemo(
    () => (isHeic && !isHeicExtension(tab.name) ? 'image/heic' : getMimeType(tab.name, 'image')),
    [tab.name, isHeic]
  );

  const [blobUrl, setBlobUrl] = useState<string>('');
  const [hasBitmapFrame, setHasBitmapFrame] = useState(false);
  const [frameSeq, setFrameSeq] = useState(0);
  const [pageIndex, setPageIndex] = useState(0);
  const [pageCount, setPageCount] = useState(1);
  const [pageBusy, setPageBusy] = useState(false);

  const [rawNote, setRawNote] = useState<string | null>(null);
  const [decodingRaw, setDecodingRaw] = useState(isRawOrTiff || isHeic);
  const [zoomMode, setZoomMode] = useState<'fit' | 'custom'>('fit');
  const [scale, setScale] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [flipH, setFlipH] = useState(false);
  const [flipV, setFlipV] = useState(false);
  const [bgMode, setBgMode] = useState<BgMode>('checker');
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [showInfo, setShowInfo] = useState(
    () => isRawOrTiff && (typeof window === 'undefined' || window.innerWidth > 768)
  );
  const [exif, setExif] = useState<ExifMetadata | null>(null);
  const [histData, setHistData] = useState<HistogramData | null>(null);
  const [eyedropperOn, setEyedropperOn] = useState(false);
  const [sampledPixel, setSampledPixel] = useState<SampledPixel | null>(null);

  const stageRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const bitmapCanvasRef = useRef<HTMLCanvasElement>(null);
  const heldBitmapRef = useRef<ImageBitmap | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const activeDecoderRef = useRef<'none' | 'tiff' | 'heic'>('none');
  const histCanvasRef = useRef<HTMLCanvasElement>(null);
  const pickSurfaceRef = useRef<{
    canvas: HTMLCanvasElement;
    ctx: CanvasRenderingContext2D;
    natW: number;
    natH: number;
  } | null>(null);

  const buildImageAnalysis = useCallback(
    (source: HTMLImageElement | HTMLCanvasElement, natW: number, natH: number) => {
      if (!natW || !natH) return;
      try {
        const pickScale = Math.min(1, 2048 / Math.max(natW, natH));
        const pCanvas = document.createElement('canvas');
        pCanvas.width = Math.max(1, Math.round(natW * pickScale));
        pCanvas.height = Math.max(1, Math.round(natH * pickScale));
        const pCtx = pCanvas.getContext('2d', { willReadFrequently: true });
        if (pCtx) {
          pCtx.drawImage(source, 0, 0, pCanvas.width, pCanvas.height);
          pickSurfaceRef.current = { canvas: pCanvas, ctx: pCtx, natW, natH };
        }

        const histScale = Math.min(1, 320 / Math.max(natW, natH));
        const hW = Math.max(1, Math.round(natW * histScale));
        const hH = Math.max(1, Math.round(natH * histScale));
        const hCanvas = document.createElement('canvas');
        hCanvas.width = hW;
        hCanvas.height = hH;
        const hCtx = hCanvas.getContext('2d');
        if (hCtx) {
          hCtx.drawImage(source, 0, 0, hW, hH);
          const data = hCtx.getImageData(0, 0, hW, hH).data;
          const r = new Uint32Array(256);
          const g = new Uint32Array(256);
          const b = new Uint32Array(256);
          const luma = new Uint32Array(256);
          for (let i = 0; i < data.length; i += 4) {
            if (data[i + 3] === 0) continue;
            const rv = data[i];
            const gv = data[i + 1];
            const bv = data[i + 2];
            const lv = Math.min(255, Math.round(0.299 * rv + 0.587 * gv + 0.114 * bv));
            r[rv] += 1;
            g[gv] += 1;
            b[bv] += 1;
            luma[lv] += 1;
          }
          let maxBin = 1;
          for (let i = 1; i < 255; i += 1) {
            if (r[i] > maxBin) maxBin = r[i];
            if (g[i] > maxBin) maxBin = g[i];
            if (b[i] > maxBin) maxBin = b[i];
          }
          setHistData({ r, g, b, luma, maxBin });
        }
      } catch {
        // Ignore security or offscreen errors
      }
    },
    []
  );

  useEffect(() => {
    let cancelled = false;
    let urlToRevoke = '';

    setZoomMode('fit');
    setScale(1);
    setRotation(0);
    setFlipH(false);
    setFlipV(false);
    setPan({ x: 0, y: 0 });
    setNaturalSize(null);
    setLoadError(null);
    setRawNote(null);
    setExif(null);
    setHistData(null);
    setSampledPixel(null);
    setEyedropperOn(false);
    setShowInfo(isRawOrTiff && (typeof window === 'undefined' || window.innerWidth > 768));
    setHasBitmapFrame(false);
    setPageIndex(0);
    setPageCount(1);
    setPageBusy(false);
    pickSurfaceRef.current = null;

    if (heldBitmapRef.current) {
      heldBitmapRef.current.close();
      heldBitmapRef.current = null;
    }

    const blob = getTabBlob(tab, mime);

    if (!isSvg && !isHeic) {
      blob
        .slice(0, 512 * 1024)
        .arrayBuffer()
        .then((headBuf) => {
          if (!cancelled) setExif(parseExifFromBuffer(headBuf));
        })
        .catch(() => {});
    }

    if (isHeic) {
      activeDecoderRef.current = 'heic';
      setDecodingRaw(true);
      setBlobUrl('');

      void decodeHeicOpen(tab.id, blob, tab.name)
        .then((res) => {
          if (cancelled || !res) return;
          if (heldBitmapRef.current) {
            heldBitmapRef.current.close();
          }
          heldBitmapRef.current = res.bitmap;
          setHasBitmapFrame(true);
          setNaturalSize({ w: res.width, h: res.height });
          setPageIndex(res.pageIndex);
          setPageCount(res.pageCount);
          setRawNote(res.note);
          if (res.exif) {
            setExif(res.exif);
          }
          setDecodingRaw(false);
          setPageBusy(false);
          setFrameSeq((s) => s + 1);
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          setLoadError(
            err instanceof Error
              ? err.message
              : `Unable to decode ${tab.name} as HEIC / HEIF.`
          );
          setDecodingRaw(false);
          setPageBusy(false);
        });
    } else if (isRawOrTiff) {
      activeDecoderRef.current = 'tiff';
      setDecodingRaw(true);
      setBlobUrl('');

      const worker = new Worker(new URL('../workers/tiffRawWorker.ts', import.meta.url), {
        type: 'module',
      });
      workerRef.current = worker;

      worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
        if (cancelled) {
          if (ev.data.type === 'frame') ev.data.bitmap.close();
          return;
        }
        const msg = ev.data;
        if (msg.type === 'jpeg') {
          if (urlToRevoke) URL.revokeObjectURL(urlToRevoke);
          urlToRevoke = URL.createObjectURL(new Blob([msg.jpegBuffer], { type: 'image/jpeg' }));
          setHasBitmapFrame(false);
          setBlobUrl(urlToRevoke);
          setRawNote(msg.note);
          setDecodingRaw(false);
          setPageBusy(false);
        } else if (msg.type === 'frame') {
          if (heldBitmapRef.current) {
            heldBitmapRef.current.close();
          }
          heldBitmapRef.current = msg.bitmap;
          setHasBitmapFrame(true);
          setNaturalSize({ w: msg.width, h: msg.height });
          setPageIndex(msg.pageIndex);
          setPageCount(msg.pageCount);
          setRawNote(msg.note);
          setDecodingRaw(false);
          setPageBusy(false);
          setFrameSeq((s) => s + 1);
        } else if (msg.type === 'error') {
          setLoadError(msg.message);
          setDecodingRaw(false);
          setPageBusy(false);
        }
      };

      worker.onerror = () => {
        if (cancelled) return;
        setLoadError(`Unable to decode ${tab.name} in background worker.`);
        setDecodingRaw(false);
        setPageBusy(false);
      };

      worker.postMessage({ type: 'open', blob, name: tab.name });
    } else {
      activeDecoderRef.current = 'none';
      setDecodingRaw(false);
      urlToRevoke = URL.createObjectURL(blob);
      setBlobUrl(urlToRevoke);
    }

    return () => {
      cancelled = true;
      if (urlToRevoke) URL.revokeObjectURL(urlToRevoke);
      if (workerRef.current) {
        workerRef.current.terminate();
        workerRef.current = null;
      }
      if (heldBitmapRef.current) {
        heldBitmapRef.current.close();
        heldBitmapRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.id, tab.name, tab.buffer, tab.blob, mime, isHeic, isRawOrTiff, isSvg]);

  // Paint transferred ImageBitmap onto display <canvas> once mounted
  useEffect(() => {
    if (!hasBitmapFrame) return;
    const bitmap = heldBitmapRef.current;
    const canvas = bitmapCanvasRef.current;
    if (!bitmap || !canvas) return;
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0);
    buildImageAnalysis(canvas, naturalSize?.w || bitmap.width, naturalSize?.h || bitmap.height);
  }, [hasBitmapFrame, frameSeq, buildImageAnalysis, naturalSize]);

  const requestTiffPage = useCallback(
    (nextPage: number) => {
      if (nextPage < 0 || nextPage >= pageCount) return;
      if (activeDecoderRef.current === 'heic') {
        setPageBusy(true);
        void decodeHeicPage(tab.id, nextPage)
          .then((res) => {
            if (!res) {
              setPageBusy(false);
              return;
            }
            if (heldBitmapRef.current) {
              heldBitmapRef.current.close();
            }
            heldBitmapRef.current = res.bitmap;
            setHasBitmapFrame(true);
            setNaturalSize({ w: res.width, h: res.height });
            setPageIndex(res.pageIndex);
            setPageCount(res.pageCount);
            setRawNote(res.note);
            setPageBusy(false);
            setFrameSeq((s) => s + 1);
          })
          .catch((err: unknown) => {
            setPageBusy(false);
            onNotify(
              err instanceof Error ? err.message : 'Unable to switch HEIC frame',
              'warn'
            );
          });
        return;
      }
      if (!workerRef.current) return;
      setPageBusy(true);
      workerRef.current.postMessage({ type: 'page', pageIndex: nextPage });
    },
    [pageCount, tab.id, onNotify]
  );

  const zoomBy = (factor: number) => {
    setZoomMode('custom');
    setScale((prev) => Math.min(8, Math.max(0.1, Number((prev * factor).toFixed(2)))));
  };

  const resetView = () => {
    setZoomMode('fit');
    setScale(1);
    setRotation(0);
    setFlipH(false);
    setFlipV(false);
    setPan({ x: 0, y: 0 });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        zoomBy(1.25);
      } else if (e.key === '-') {
        e.preventDefault();
        zoomBy(0.8);
      } else if (e.key === '0') {
        resetView();
      } else if (e.key === '1') {
        setZoomMode('custom');
        setScale(1);
        setPan({ x: 0, y: 0 });
      } else if (e.key === 'r' || e.key === 'R') {
        setRotation((r) => (r + 90) % 360);
      } else if (e.key === 'i' || e.key === 'I') {
        setShowInfo((v) => !v);
      } else if (e.key === 'c' || e.key === 'C') {
        setEyedropperOn((v) => !v);
      } else if (e.key === '[' && pageCount > 1 && pageIndex > 0) {
        requestTiffPage(pageIndex - 1);
      } else if (e.key === ']' && pageCount > 1 && pageIndex < pageCount - 1) {
        requestTiffPage(pageIndex + 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pageCount, pageIndex, requestTiffPage]);

  useEffect(() => {
    if (!showInfo || !histData || !histCanvasRef.current) return;
    const canvas = histCanvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const drawChannel = (bins: Uint32Array, fill: string, stroke: string) => {
      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let i = 0; i < 256; i += 1) {
        const x = (i / 255) * w;
        const norm = Math.sqrt(bins[i] / Math.max(1, histData.maxBin));
        const y = h - Math.min(1, norm) * (h - 6);
        ctx.lineTo(x, y);
      }
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1;
      ctx.stroke();
    };

    drawChannel(histData.r, 'rgba(220, 38, 38, 0.22)', 'rgba(220, 38, 38, 0.72)');
    drawChannel(histData.g, 'rgba(22, 163, 74, 0.22)', 'rgba(22, 163, 74, 0.72)');
    drawChannel(histData.b, 'rgba(37, 99, 235, 0.22)', 'rgba(37, 99, 235, 0.72)');
    drawChannel(histData.luma, 'rgba(148, 163, 184, 0.14)', 'rgba(148, 163, 184, 0.75)');
  }, [showInfo, histData]);

  const sampleColorAtEvent = (clientX: number, clientY: number) => {
    const activeEl = hasBitmapFrame ? bitmapCanvasRef.current : imgRef.current;
    const surf = pickSurfaceRef.current;
    if (!activeEl || !surf) return null;

    const rect = activeEl.getBoundingClientRect();
    if (
      clientX < rect.left ||
      clientX > rect.right ||
      clientY < rect.top ||
      clientY > rect.bottom ||
      rect.width <= 0 ||
      rect.height <= 0
    ) {
      return null;
    }

    const rx = (clientX - rect.left) / rect.width;
    const ry = (clientY - rect.top) / rect.height;

    let u = rx;
    let v = ry;
    if (rotation === 90) {
      u = ry;
      v = 1 - rx;
    } else if (rotation === 180) {
      u = 1 - rx;
      v = 1 - ry;
    } else if (rotation === 270) {
      u = 1 - ry;
      v = rx;
    }
    if (flipH) u = 1 - u;
    if (flipV) v = 1 - v;

    u = Math.max(0, Math.min(1, u));
    v = Math.max(0, Math.min(1, v));

    const sx = Math.min(surf.canvas.width - 1, Math.max(0, Math.floor(u * surf.canvas.width)));
    const sy = Math.min(surf.canvas.height - 1, Math.max(0, Math.floor(v * surf.canvas.height)));
    const natX = Math.min(surf.natW - 1, Math.max(0, Math.floor(u * surf.natW)));
    const natY = Math.min(surf.natH - 1, Math.max(0, Math.floor(v * surf.natH)));

    const px = surf.ctx.getImageData(sx, sy, 1, 1).data;
    const hex = `#${[px[0], px[1], px[2]]
      .map((n) => n.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()}`;

    const sampled: SampledPixel = {
      x: natX,
      y: natY,
      hex,
      rgb:
        px[3] < 255
          ? `rgba(${px[0]}, ${px[1]}, ${px[2]}, ${(px[3] / 255).toFixed(2)})`
          : `rgb(${px[0]}, ${px[1]}, ${px[2]})`,
      hsl: rgbToHslString(px[0], px[1], px[2]),
    };
    setSampledPixel(sampled);
    return sampled;
  };

  const renderCurrentToPngBlob = async (): Promise<Blob | null> => {
    if (hasBitmapFrame && bitmapCanvasRef.current) {
      return new Promise((resolve) =>
        bitmapCanvasRef.current!.toBlob((b) => resolve(b), 'image/png')
      );
    }
    const img = imgRef.current;
    if (!img || !img.naturalWidth) return null;
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0);
    return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
  };

  const handleCopy = async () => {
    if (isSvg) {
      const buf = await getTabArrayBuffer(tab);
      const text = new TextDecoder('utf-8', { fatal: false }).decode(buf);
      const ok = await copyToClipboard(text);
      onNotify(ok ? 'Copied SVG markup' : 'Failed to copy SVG', ok ? 'info' : 'warn');
      return;
    }

    if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
      onNotify('Image clipboard copy is not supported in this browser', 'warn');
      return;
    }

    try {
      const pngBlob = await renderCurrentToPngBlob();
      if (!pngBlob) throw new Error('Failed to encode PNG');
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
      onNotify('Copied image to clipboard');
    } catch {
      onNotify('Could not copy image — check browser clipboard permissions', 'warn');
    }
  };

  const handleExportPng = async () => {
    const pngBlob = await renderCurrentToPngBlob();
    if (!pngBlob) return;
    const outName = `${stripExtension(tab.name)}${pageCount > 1 ? `-p${pageIndex + 1}` : ''}.png`;
    downloadBlob(pngBlob, outName, 'image/png');
    onNotify(`Exported ${outName}`);
  };

  const handleDownload = () => {
    downloadBlob(getTabBlob(tab, mime), tab.name, mime);
    onNotify(`Downloaded ${tab.name}`);
  };

  const pctDisplay = zoomMode === 'fit' ? 'Fit' : `${Math.round(scale * 100)}%`;

  const imgTransform = [
    `translate(${pan.x}px, ${pan.y}px)`,
    `scale(${zoomMode === 'custom' ? scale : 1})`,
    `rotate(${rotation}deg)`,
    flipH ? 'scaleX(-1)' : '',
    flipV ? 'scaleY(-1)' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const getVisualFitScale = useCallback((): number => {
    const stage = stageRef.current;
    const mediaEl = hasBitmapFrame ? bitmapCanvasRef.current : imgRef.current;
    if (!stage || !mediaEl) return 1;
    const baseW = hasBitmapFrame
      ? (mediaEl as HTMLCanvasElement).width
      : (mediaEl as HTMLImageElement).naturalWidth || naturalSize?.w || 0;
    const baseH = hasBitmapFrame
      ? (mediaEl as HTMLCanvasElement).height
      : (mediaEl as HTMLImageElement).naturalHeight || naturalSize?.h || 0;
    if (!baseW || !baseH) return 1;
    const availW = Math.max(40, stage.clientWidth - 40);
    const availH = Math.max(40, stage.clientHeight - 40);
    return Math.min(availW / baseW, availH / baseH, 1);
  }, [hasBitmapFrame, naturalSize]);

  const effectivePinchScale = zoomMode === 'fit' ? getVisualFitScale() : scale;

  const pinchHandlers = usePinchPan({
    scale: effectivePinchScale,
    pan,
    minScale: 0.1,
    maxScale: 8,
    canSingleFingerPan: zoomMode === 'custom',
    disabled: eyedropperOn,
    onChange: (nextScale, nextPan, fromPinch) => {
      if (fromPinch) {
        setZoomMode('custom');
        setScale(nextScale);
      }
      setPan(nextPan);
    },
    onDoubleTap: (clientX, clientY, rect) => {
      if (zoomMode === 'fit') {
        const fitS = getVisualFitScale();
        const targetScale = Math.min(4, Math.max(fitS * 2.2, 1));
        const ratio = targetScale / Math.max(0.05, fitS);
        const relX = clientX - (rect.left + rect.width / 2);
        const relY = clientY - (rect.top + rect.height / 2);
        setZoomMode('custom');
        setScale(Number(targetScale.toFixed(2)));
        setPan({ x: -relX * (ratio - 1), y: -relY * (ratio - 1) });
      } else {
        setZoomMode('fit');
        setScale(1);
        setPan({ x: 0, y: 0 });
      }
    },
    onPanningChange: setIsPanning,
  });

  return (
    <div className="dv-image-wrap">
      <div className="dv-toolbar">
        <div className="dv-toolbar-group">
          {pageCount > 1 && (
            <>
              <div className="dv-toolbar-group" style={{ gap: 4 }}>
                <button
                  type="button"
                  className="dv-btn dv-btn--icon"
                  disabled={pageBusy || pageIndex <= 0}
                  onClick={() => requestTiffPage(pageIndex - 1)}
                  title="Previous page ([)"
                >
                  <ChevronLeft size={14} />
                </button>
                <span className="dv-stat-pill">
                  Page {pageIndex + 1}/{pageCount}
                </span>
                <button
                  type="button"
                  className="dv-btn dv-btn--icon"
                  disabled={pageBusy || pageIndex >= pageCount - 1}
                  onClick={() => requestTiffPage(pageIndex + 1)}
                  title="Next page (])"
                >
                  <ChevronRight size={14} />
                </button>
              </div>
              <span className="dv-divider-v" aria-hidden="true" />
            </>
          )}

          <button
            type="button"
            className="dv-btn dv-btn--icon"
            onClick={() => zoomBy(0.8)}
            title="Zoom out (-)"
            aria-label="Zoom out"
          >
            <ZoomOut size={14} />
          </button>
          <span className="dv-stat-pill" style={{ minWidth: 42, textAlign: 'center' }}>
            {pctDisplay}
          </span>
          <button
            type="button"
            className="dv-btn dv-btn--icon"
            onClick={() => zoomBy(1.25)}
            title="Zoom in (+)"
            aria-label="Zoom in"
          >
            <ZoomIn size={14} />
          </button>
          <button
            type="button"
            className={`dv-btn ${zoomMode === 'fit' ? 'is-active' : ''}`}
            onClick={() => {
              setZoomMode('fit');
              setScale(1);
              setPan({ x: 0, y: 0 });
            }}
            title="Fit to window (0)"
          >
            <Maximize2 size={13} />
            <span>Fit</span>
          </button>
          <button
            type="button"
            className={`dv-btn ${zoomMode === 'custom' && scale === 1 ? 'is-active' : ''}`}
            onClick={() => {
              setZoomMode('custom');
              setScale(1);
              setPan({ x: 0, y: 0 });
            }}
            title="Actual size (1)"
          >
            100%
          </button>

          <span className="dv-divider-v" aria-hidden="true" />

          <button
            type="button"
            className="dv-btn dv-btn--icon"
            onClick={() => setRotation((r) => (r + 90) % 360)}
            title="Rotate 90° (R)"
            aria-label="Rotate 90 degrees"
          >
            <RotateCw size={14} />
          </button>
          <button
            type="button"
            className={`dv-btn dv-btn--icon ${flipH ? 'is-active' : ''}`}
            onClick={() => setFlipH((v) => !v)}
            title="Flip horizontally"
            aria-label="Flip horizontally"
          >
            <FlipHorizontal2 size={14} />
          </button>
          <button
            type="button"
            className={`dv-btn dv-btn--icon ${flipV ? 'is-active' : ''}`}
            onClick={() => setFlipV((v) => !v)}
            title="Flip vertically"
            aria-label="Flip vertically"
          >
            <FlipVertical2 size={14} />
          </button>
          {(zoomMode === 'custom' || rotation !== 0 || flipH || flipV) && (
            <button type="button" className="dv-btn dv-btn--ghost" onClick={resetView}>
              Reset
            </button>
          )}

          <span className="dv-divider-v" aria-hidden="true" />

          <div className="dv-segmented" role="group" aria-label="Canvas background">
            {(['checker', 'light', 'dark'] as BgMode[]).map((m) => (
              <button
                key={m}
                type="button"
                className={`dv-segmented-btn ${bgMode === m ? 'is-active' : ''}`}
                onClick={() => setBgMode(m)}
              >
                {m === 'checker' ? 'Grid' : m === 'light' ? 'Light' : 'Dark'}
              </button>
            ))}
          </div>

          <button
            type="button"
            className={`dv-btn ${eyedropperOn ? 'is-active' : ''}`}
            onClick={() => setEyedropperOn((v) => !v)}
            title="Pixel eyedropper (C)"
          >
            <Pipette size={13} />
            <span>Pick</span>
          </button>
          <button
            type="button"
            className={`dv-btn ${showInfo ? 'is-active' : ''}`}
            onClick={() => setShowInfo((v) => !v)}
            title="Image info, histogram & EXIF (I)"
          >
            <Info size={13} />
            <span>Info</span>
          </button>
        </div>

        <div className="dv-toolbar-group">
          <span className="dv-stat-pill">
            {naturalSize ? `${formatNumber(naturalSize.w)} × ${formatNumber(naturalSize.h)} · ` : ''}
            {formatBytes(tab.size)}
          </span>
          {isSvg && (
            <button
              type="button"
              className="dv-btn"
              onClick={() => onChangeKind(tab.id, 'code')}
              title="Inspect SVG XML source"
            >
              <Code2 size={13} />
              <span>Source</span>
            </button>
          )}
          <button type="button" className="dv-btn" onClick={() => void handleCopy()}>
            <Copy size={13} />
            <span>Copy</span>
          </button>
          {(!/\.png$/i.test(tab.name) || pageCount > 1) && naturalSize && (
            <button
              type="button"
              className="dv-btn"
              onClick={() => void handleExportPng()}
              title="Export PNG image"
            >
              <Download size={13} />
              <span>PNG</span>
            </button>
          )}
          <button
            type="button"
            className="dv-btn"
            onClick={handleDownload}
            title="Download original file"
            aria-label="Download image"
          >
            <Download size={13} />
          </button>
        </div>
      </div>

      {rawNote && (
        <div className="dv-banner-warn" style={{ background: 'var(--bg-chrome)', color: 'var(--text-secondary)' }}>
          <span>{rawNote}</span>
        </div>
      )}

      {decodingRaw ? (
        <div className="dv-state-box">
          <div className="dv-spinner" />
          <span>
            {isHeic ? 'Decoding HEIC / HEIF off-thread…' : 'Decoding RAW / TIFF off-thread…'}
          </span>
        </div>
      ) : loadError ? (
        <div className="dv-state-box">
          <p style={{ maxWidth: 460 }}>{loadError}</p>
          <button type="button" className="dv-btn dv-btn--primary" onClick={handleDownload}>
            Download file
          </button>
        </div>
      ) : (
        <div className="dv-img-main">
          <div
            ref={stageRef}
            className={`dv-image-stage is-${bgMode} ${
              eyedropperOn
                ? 'is-eyedropper'
                : zoomMode === 'custom'
                ? 'is-draggable'
                : ''
            } ${isPanning ? 'is-dragging' : ''}`}
            onWheel={(e) => {
              e.preventDefault();
              zoomBy(e.deltaY < 0 ? 1.12 : 0.88);
            }}
            onDoubleClick={() => {
              if (eyedropperOn) return;
              if (zoomMode === 'fit') {
                setZoomMode('custom');
                setScale(1);
                setPan({ x: 0, y: 0 });
              } else {
                setZoomMode('fit');
                setScale(1);
                setPan({ x: 0, y: 0 });
              }
            }}
            onPointerDown={(e) => {
              if (eyedropperOn) {
                const picked = sampleColorAtEvent(e.clientX, e.clientY);
                if (picked) {
                  void copyToClipboard(picked.hex).then((ok) =>
                    onNotify(ok ? `Copied ${picked.hex}` : 'Copy failed', ok ? 'info' : 'warn')
                  );
                }
                return;
              }
              pinchHandlers.onPointerDown(e);
            }}
            onPointerMove={(e) => {
              if (eyedropperOn) {
                sampleColorAtEvent(e.clientX, e.clientY);
                return;
              }
              pinchHandlers.onPointerMove(e);
            }}
            onPointerUp={pinchHandlers.onPointerUp}
            onPointerCancel={pinchHandlers.onPointerCancel}
          >
            {hasBitmapFrame ? (
              <canvas
                ref={bitmapCanvasRef}
                className={`dv-image-el ${zoomMode === 'fit' ? 'is-fit' : 'is-custom'}`}
                style={{ transform: imgTransform }}
              />
            ) : (
              blobUrl && (
                <img
                  ref={imgRef}
                  src={blobUrl}
                  alt={tab.name}
                  draggable={false}
                  className={`dv-image-el ${zoomMode === 'fit' ? 'is-fit' : 'is-custom'}`}
                  style={{ transform: imgTransform }}
                  onLoad={(e) => {
                    const el = e.currentTarget;
                    if (el.naturalWidth && el.naturalHeight) {
                      setNaturalSize({ w: el.naturalWidth, h: el.naturalHeight });
                      buildImageAnalysis(el, el.naturalWidth, el.naturalHeight);
                    }
                  }}
                  onError={() => {
                    const rawBlob = getTabBlob(tab, mime);
                    void rawBlob
                      .slice(0, 128)
                      .arrayBuffer()
                      .then(async (head) => {
                        if (!isHeicMagicBytes(new Uint8Array(head))) {
                          setLoadError(`Unable to display ${tab.name} in this browser.`);
                          return;
                        }
                        activeDecoderRef.current = 'heic';
                        setDecodingRaw(true);
                        const res = await decodeHeicOpen(tab.id, rawBlob, tab.name);
                        if (!res) return;
                        if (heldBitmapRef.current) {
                          heldBitmapRef.current.close();
                        }
                        heldBitmapRef.current = res.bitmap;
                        setHasBitmapFrame(true);
                        setNaturalSize({ w: res.width, h: res.height });
                        setPageIndex(res.pageIndex);
                        setPageCount(res.pageCount);
                        setRawNote(res.note);
                        if (res.exif) setExif(res.exif);
                        setDecodingRaw(false);
                        setFrameSeq((s) => s + 1);
                      })
                      .catch(() => {
                        setDecodingRaw(false);
                        setLoadError(`Unable to display ${tab.name} in this browser.`);
                      });
                  }}
                />
              )
            )}
          </div>

          {!showInfo && (
            <button
              type="button"
              className="dv-sidebar-edge-btn is-right"
              onClick={() => setShowInfo(true)}
              aria-label="Show image inspector"
              title="Show inspector (I)"
            >
              <PanelRightOpen size={15} />
            </button>
          )}

          {showInfo && (
            <aside className="dv-img-inspector" aria-label="Image inspector">
              <div className="dv-sidebar-head-row">
                <div className="dv-toc-title" style={{ margin: 0 }}>
                  RGB Histogram
                </div>
                <button
                  type="button"
                  className="dv-btn dv-btn--icon dv-btn--ghost"
                  onClick={() => setShowInfo(false)}
                  aria-label="Hide image inspector"
                  title="Hide inspector (I)"
                >
                  <PanelRightClose size={14} />
                </button>
              </div>
              <canvas
                ref={histCanvasRef}
                width={220}
                height={86}
                className="dv-img-hist-canvas"
              />

              <div className="dv-toc-title" style={{ marginTop: 14 }}>
                Image Details
              </div>
              <dl className="dv-img-kv-list">
                {naturalSize && (
                  <>
                    <dt>Dimensions</dt>
                    <dd>{formatNumber(naturalSize.w)} × {formatNumber(naturalSize.h)} px</dd>
                    <dt>Resolution</dt>
                    <dd>
                      {((naturalSize.w * naturalSize.h) / 1_000_000).toFixed(2)} MP ({formatAspect(naturalSize.w, naturalSize.h)})
                    </dd>
                  </>
                )}
                <dt>File size</dt>
                <dd>{formatBytes(tab.size)}</dd>
                <dt>Format</dt>
                <dd>{mime}</dd>
              </dl>

              {exif && (
                <>
                  <div className="dv-toc-title" style={{ marginTop: 14 }}>
                    Camera EXIF
                  </div>
                  <dl className="dv-img-kv-list">
                    {exif.cameraSummary && (
                      <>
                        <dt>Camera</dt>
                        <dd>{exif.cameraSummary}</dd>
                      </>
                    )}
                    {exif.lens && (
                      <>
                        <dt>Lens</dt>
                        <dd>{exif.lens}</dd>
                      </>
                    )}
                    {exif.focalLength && (
                      <>
                        <dt>Focal</dt>
                        <dd>{exif.focalLength}</dd>
                      </>
                    )}
                    {exif.fNumber && (
                      <>
                        <dt>Aperture</dt>
                        <dd>{exif.fNumber}</dd>
                      </>
                    )}
                    {exif.exposureTime && (
                      <>
                        <dt>Shutter</dt>
                        <dd>{exif.exposureTime}</dd>
                      </>
                    )}
                    {exif.iso && (
                      <>
                        <dt>ISO</dt>
                        <dd>{exif.iso}</dd>
                      </>
                    )}
                    {exif.dateTime && (
                      <>
                        <dt>Captured</dt>
                        <dd>{exif.dateTime}</dd>
                      </>
                    )}
                    {formatExifOrientation(exif.orientation) && (
                      <>
                        <dt>Orientation</dt>
                        <dd>{formatExifOrientation(exif.orientation)}</dd>
                      </>
                    )}
                    {exif.software && (
                      <>
                        <dt>Software</dt>
                        <dd>{exif.software}</dd>
                      </>
                    )}
                  </dl>
                </>
              )}
            </aside>
          )}
        </div>
      )}

      {eyedropperOn && (
        <footer className="dv-status-bar">
          <div className="dv-status-left">
            {sampledPixel ? (
              <>
                <span className="dv-img-swatch" style={{ background: sampledPixel.hex }} />
                <strong>{sampledPixel.hex}</strong>
                <span className="dv-status-val">{sampledPixel.rgb}</span>
                <span className="dv-status-muted">{sampledPixel.hsl}</span>
                <span className="dv-status-muted">
                  ({sampledPixel.x}, {sampledPixel.y})
                </span>
              </>
            ) : (
              <span className="dv-status-muted">Hover over the image to inspect pixels, click to copy HEX</span>
            )}
          </div>
          <div className="dv-status-right">
            <span className="dv-status-muted">Press C to exit eyedropper</span>
          </div>
        </footer>
      )}
    </div>
  );
}
