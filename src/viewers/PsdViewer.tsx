import type { Layer } from 'ag-psd';
import {
  Download,
  Eye,
  EyeOff,
  Folder,
  Layers,
  Maximize2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ViewerProps } from '../types';
import { getTabArrayBuffer, getTabBlob } from '../types';
import { downloadBlob, stripExtension } from '../utils/clipboard';
import { formatBytes, formatNumber } from '../utils/formatBytes';

type BgMode = 'checker' | 'light' | 'dark';

interface FlatLayerItem {
  id: string;
  name: string;
  depth: number;
  hidden: boolean;
  opacityPct: number;
  isGroup: boolean;
}

function flattenLayers(layers: Layer[] | undefined, depth = 0, out: FlatLayerItem[] = []): FlatLayerItem[] {
  if (!layers) return out;
  layers.forEach((layer, idx) => {
    const isGroup = Array.isArray(layer.children) && layer.children.length > 0;
    const opacityRaw = typeof layer.opacity === 'number' ? layer.opacity : 1;
    out.push({
      id: `${depth}-${idx}-${layer.name ?? 'layer'}`,
      name: layer.name || (isGroup ? 'Group' : `Layer ${idx + 1}`),
      depth,
      hidden: Boolean(layer.hidden),
      opacityPct: Math.round((opacityRaw > 1 ? opacityRaw / 255 : opacityRaw) * 100),
      isGroup,
    });
    if (isGroup) {
      flattenLayers(layer.children, depth + 1, out);
    }
  });
  return out;
}

function compositeLayersToCanvas(
  width: number,
  height: number,
  layers: Layer[] | undefined
): HTMLCanvasElement | undefined {
  if (!layers || layers.length === 0 || width <= 0 || height <= 0) return undefined;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;

  let drewAny = false;
  const drawList = (list: Layer[], parentOpacity: number) => {
    for (const layer of list) {
      if (layer.hidden) continue;
      const rawOp = typeof layer.opacity === 'number' ? layer.opacity : 1;
      const op = Math.max(0, Math.min(1, rawOp > 1 ? rawOp / 255 : rawOp)) * parentOpacity;
      if (op <= 0) continue;

      if (layer.canvas) {
        ctx.save();
        ctx.globalAlpha = op;
        ctx.drawImage(
          layer.canvas as unknown as CanvasImageSource,
          layer.left ?? 0,
          layer.top ?? 0
        );
        ctx.restore();
        drewAny = true;
      }

      if (Array.isArray(layer.children) && layer.children.length > 0) {
        drawList(layer.children, op);
      }
    }
  };

  drawList(layers, 1);
  return drewAny ? canvas : undefined;
}

export default function PsdViewer({ tab, onNotify }: ViewerProps) {
  const [previewUrl, setPreviewUrl] = useState('');
  const [previewBlob, setPreviewBlob] = useState<Blob | null>(null);
  const [layers, setLayers] = useState<FlatLayerItem[]>([]);
  const [meta, setMeta] = useState<{ w: number; h: number; bits: number } | null>(null);
  const [showLayers, setShowLayers] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth > 900 : true
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [zoomMode, setZoomMode] = useState<'fit' | 'custom'>('fit');
  const [scale, setScale] = useState(1);
  const [bgMode, setBgMode] = useState<BgMode>('checker');
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);

  const dragStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    let urlToRevoke = '';
    setLoading(true);
    setError(null);
    setPreviewUrl('');
    setPreviewBlob(null);
    setLayers([]);
    setMeta(null);
    setZoomMode('fit');
    setScale(1);
    setPan({ x: 0, y: 0 });

    (async () => {
      const [{ readPsd }, buffer] = await Promise.all([
        import('ag-psd'),
        getTabArrayBuffer(tab),
      ]);
      if (cancelled) return;

      let psd = readPsd(buffer, { skipLayerImageData: true });
      if (!psd.canvas) {
        psd = readPsd(buffer);
      }
      if (cancelled) return;

      const flat = flattenLayers(psd.children);
      setLayers(flat);
      setMeta({
        w: psd.width,
        h: psd.height,
        bits: psd.bitsPerChannel ?? 8,
      });

      const canvas =
        (psd.canvas as HTMLCanvasElement | undefined) ??
        compositeLayersToCanvas(psd.width, psd.height, psd.children);
      if (!canvas) {
        throw new Error('This PSD does not contain a composite image preview.');
      }

      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Failed to export PSD preview'))),
          'image/png'
        );
      });
      if (cancelled) return;

      urlToRevoke = URL.createObjectURL(blob);
      setPreviewBlob(blob);
      setPreviewUrl(urlToRevoke);
      setLoading(false);
    })().catch((err) => {
      if (cancelled) return;
      setError(err instanceof Error ? err.message : 'Failed to parse Photoshop (.psd) file');
      setLoading(false);
    });

    return () => {
      cancelled = true;
      if (urlToRevoke) URL.revokeObjectURL(urlToRevoke);
    };
  }, [tab.id, tab.buffer, tab.blob]);

  const zoomBy = (factor: number) => {
    setZoomMode('custom');
    setScale((prev) => Math.min(8, Math.max(0.1, Number((prev * factor).toFixed(2)))));
  };

  const handleExportPng = () => {
    if (!previewBlob) return;
    const outName = `${stripExtension(tab.name)}.png`;
    downloadBlob(previewBlob, outName, 'image/png');
    onNotify(`Exported composite preview as ${outName}`);
  };

  const handleDownloadOriginal = () => {
    const blob = getTabBlob(tab, 'image/vnd.adobe.photoshop');
    downloadBlob(blob, tab.name, 'image/vnd.adobe.photoshop');
    onNotify(`Downloaded ${tab.name}`);
  };

  return (
    <div className="dv-psd-wrap">
      <div className="dv-toolbar">
        <div className="dv-toolbar-group">
          {layers.length > 0 && (
            <button
              type="button"
              className={`dv-btn ${showLayers ? 'is-active' : ''}`}
              onClick={() => setShowLayers((v) => !v)}
            >
              <Layers size={13} />
              <span>Layers ({layers.length})</span>
            </button>
          )}

          <button
            type="button"
            className="dv-btn dv-btn--icon"
            onClick={() => zoomBy(0.8)}
            title="Zoom out"
          >
            <ZoomOut size={14} />
          </button>
          <span className="dv-stat-pill" style={{ minWidth: 42, textAlign: 'center' }}>
            {zoomMode === 'fit' ? 'Fit' : `${Math.round(scale * 100)}%`}
          </span>
          <button
            type="button"
            className="dv-btn dv-btn--icon"
            onClick={() => zoomBy(1.25)}
            title="Zoom in"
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
            {meta ? `${formatNumber(meta.w)} × ${formatNumber(meta.h)} · ${meta.bits}-bit · ` : ''}
            {formatBytes(tab.size)}
          </span>
          <button
            type="button"
            className="dv-btn"
            disabled={!previewBlob}
            onClick={handleExportPng}
          >
            <Download size={13} />
            <span>Export PNG</span>
          </button>
          <button
            type="button"
            className="dv-btn dv-btn--ghost"
            onClick={handleDownloadOriginal}
            title="Download original .psd"
          >
            <Download size={13} />
          </button>
        </div>
      </div>

      {error && (
        <div className="dv-banner-error">
          <span>{error}</span>
        </div>
      )}

      <div className="dv-psd-layout">
        {showLayers && layers.length > 0 && (
          <aside className="dv-psd-sidebar" aria-label="Photoshop layers">
            <div className="dv-toc-title">Layers ({layers.length})</div>
            <div className="dv-psd-layers-list">
              {layers.map((layer) => (
                <div
                  key={layer.id}
                  className={`dv-psd-layer-row ${layer.hidden ? 'is-hidden' : ''}`}
                  style={{ paddingLeft: 10 + layer.depth * 14 }}
                  title={`${layer.name} (${layer.opacityPct}%)`}
                >
                  <span className="dv-psd-layer-icon">
                    {layer.isGroup ? (
                      <Folder size={12} />
                    ) : layer.hidden ? (
                      <EyeOff size={12} />
                    ) : (
                      <Eye size={12} />
                    )}
                  </span>
                  <span className="dv-psd-layer-name">{layer.name}</span>
                  {layer.opacityPct < 100 && (
                    <span className="dv-psd-layer-op">{layer.opacityPct}%</span>
                  )}
                </div>
              ))}
            </div>
          </aside>
        )}

        <div
          className={`dv-image-stage is-${bgMode} ${zoomMode === 'custom' ? 'is-draggable' : ''} ${
            isPanning ? 'is-dragging' : ''
          }`}
          onWheel={(e) => {
            e.preventDefault();
            zoomBy(e.deltaY < 0 ? 1.12 : 0.88);
          }}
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
          {loading ? (
            <div className="dv-state-box">
              <div className="dv-spinner" />
              <span>Decoding Photoshop composite…</span>
            </div>
          ) : (
            previewUrl && (
              <img
                src={previewUrl}
                alt={tab.name}
                draggable={false}
                className={`dv-image-el ${zoomMode === 'fit' ? 'is-fit' : 'is-custom'}`}
                style={{
                  transform: `translate(${pan.x}px, ${pan.y}px) scale(${
                    zoomMode === 'custom' ? scale : 1
                  })`,
                }}
              />
            )
          )}
        </div>
      </div>
    </div>
  );
}
