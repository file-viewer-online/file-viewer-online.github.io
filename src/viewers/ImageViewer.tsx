import {
  Code2,
  Copy,
  Download,
  FlipHorizontal2,
  Maximize2,
  RotateCw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ViewerProps } from '../types';
import { getTabArrayBuffer, getTabBlob } from '../types';
import { copyToClipboard, downloadBlob } from '../utils/clipboard';
import { getMimeType } from '../utils/fileDetect';
import { formatBytes } from '../utils/formatBytes';
import { decodeRawOrTiffToBlob, isRawOrTiffImage } from '../utils/rawImageDecoder';

type BgMode = 'checker' | 'light' | 'dark';

export default function ImageViewer({ tab, onChangeKind, onNotify }: ViewerProps) {
  const isSvg = /\.svg$/i.test(tab.name);
  const isRawOrTiff = isRawOrTiffImage(tab.name);
  const mime = useMemo(() => getMimeType(tab.name, 'image'), [tab.name]);

  const [blobUrl, setBlobUrl] = useState<string>('');
  const [rawNote, setRawNote] = useState<string | null>(null);
  const [decodingRaw, setDecodingRaw] = useState(isRawOrTiff);
  const [zoomMode, setZoomMode] = useState<'fit' | 'custom'>('fit');
  const [scale, setScale] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [flipH, setFlipH] = useState(false);
  const [bgMode, setBgMode] = useState<BgMode>('checker');
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const imgRef = useRef<HTMLImageElement>(null);
  const dragStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    let urlToRevoke = '';

    setZoomMode('fit');
    setScale(1);
    setRotation(0);
    setFlipH(false);
    setPan({ x: 0, y: 0 });
    setNaturalSize(null);
    setLoadError(null);
    setRawNote(null);

    if (isRawOrTiff) {
      setDecodingRaw(true);
      setBlobUrl('');
      getTabArrayBuffer(tab)
        .then((buf) => decodeRawOrTiffToBlob(buf, tab.name))
        .then((res) => {
          if (cancelled) return;
          urlToRevoke = URL.createObjectURL(res.blob);
          setBlobUrl(urlToRevoke);
          setRawNote(res.note);
          setDecodingRaw(false);
        })
        .catch((err) => {
          if (cancelled) return;
          setLoadError(err instanceof Error ? err.message : `Unable to decode ${tab.name}`);
          setDecodingRaw(false);
        });
    } else {
      setDecodingRaw(false);
      const blob = getTabBlob(tab, mime);
      urlToRevoke = URL.createObjectURL(blob);
      setBlobUrl(urlToRevoke);
    }

    return () => {
      cancelled = true;
      if (urlToRevoke) URL.revokeObjectURL(urlToRevoke);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.id, tab.name, tab.buffer, tab.blob, mime, isRawOrTiff]);

  const zoomBy = (factor: number) => {
    setZoomMode('custom');
    setScale((prev) => Math.min(8, Math.max(0.1, Number((prev * factor).toFixed(2)))));
  };

  const resetView = () => {
    setZoomMode('fit');
    setScale(1);
    setRotation(0);
    setFlipH(false);
    setPan({ x: 0, y: 0 });
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.88;
    zoomBy(factor);
  };

  const handleCopy = async () => {
    if (isSvg) {
      const buf = await getTabArrayBuffer(tab);
      const text = new TextDecoder('utf-8', { fatal: false }).decode(buf);
      const ok = await copyToClipboard(text);
      onNotify(ok ? 'Copied SVG markup' : 'Failed to copy SVG', ok ? 'info' : 'warn');
      return;
    }

    const img = imgRef.current;
    if (!img || typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
      onNotify('Image clipboard copy is not supported in this browser', 'warn');
      return;
    }

    try {
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable');
      ctx.drawImage(img, 0, 0);
      const pngBlob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/png')
      );
      if (!pngBlob) throw new Error('Failed to encode PNG');
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
      onNotify('Copied image to clipboard');
    } catch {
      onNotify('Could not copy image — check browser clipboard permissions', 'warn');
    }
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
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className="dv-image-wrap">
      <div className="dv-toolbar">
        <div className="dv-toolbar-group">
          <button
            type="button"
            className="dv-btn dv-btn--icon"
            onClick={() => zoomBy(0.8)}
            title="Zoom out"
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
            title="Zoom in"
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
            title="Fit to window"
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
          >
            100%
          </button>

          <span className="dv-divider-v" aria-hidden="true" />

          <button
            type="button"
            className="dv-btn dv-btn--icon"
            onClick={() => setRotation((r) => (r + 90) % 360)}
            title="Rotate 90°"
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
          {(zoomMode === 'custom' || rotation !== 0 || flipH) && (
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
        </div>

        <div className="dv-toolbar-group">
          <span className="dv-stat-pill">
            {naturalSize ? `${naturalSize.w} × ${naturalSize.h} · ` : ''}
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
          <button
            type="button"
            className="dv-btn"
            onClick={handleDownload}
            title="Download image"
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
          <span>Decoding RAW / TIFF preview…</span>
        </div>
      ) : loadError ? (
        <div className="dv-state-box">
          <p style={{ maxWidth: 460 }}>{loadError}</p>
          <button type="button" className="dv-btn dv-btn--primary" onClick={handleDownload}>
            Download file
          </button>
        </div>
      ) : (
        <div
          className={`dv-image-stage is-${bgMode} ${zoomMode === 'custom' ? 'is-draggable' : ''} ${
            isPanning ? 'is-dragging' : ''
          }`}
          onWheel={handleWheel}
          onPointerDown={(e) => {
            if (zoomMode !== 'custom') return;
            e.currentTarget.setPointerCapture(e.pointerId);
            dragStartRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
            setIsPanning(true);
          }}
          onPointerMove={(e) => {
            const drag = dragStartRef.current;
            if (!drag) return;
            setPan({
              x: drag.panX + (e.clientX - drag.x),
              y: drag.panY + (e.clientY - drag.y),
            });
          }}
          onPointerUp={() => {
            dragStartRef.current = null;
            setIsPanning(false);
          }}
          onPointerCancel={() => {
            dragStartRef.current = null;
            setIsPanning(false);
          }}
        >
          {blobUrl && (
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
                }
              }}
              onError={() => setLoadError(`Unable to display ${tab.name} in this browser.`)}
            />
          )}
        </div>
      )}
    </div>
  );
}
