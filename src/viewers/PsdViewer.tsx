import '../styles/viewer-chrome.css';
import '../styles/media.css';
import type { Layer, Psd } from 'ag-psd';
import {
  Download,
  Eye,
  EyeOff,
  Folder,
  Layers,
  Maximize2,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCcw,
  Search,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useWorkspaceSidebarSlot } from '../components/WorkspaceSidebarContext';
import type { ViewerProps } from '../types';
import { getTabArrayBuffer, getTabBlob } from '../types';
import { downloadBlob, stripExtension } from '../utils/clipboard';
import { formatBytes, formatNumber } from '../utils/formatBytes';
import { usePinchPan } from '../utils/usePinchPan';

type BgMode = 'checker' | 'light' | 'dark';

interface FlatLayerItem {
  id: string;
  name: string;
  depth: number;
  initialHidden: boolean;
  opacityPct: number;
  blendMode: string;
  left: number;
  top: number;
  width: number;
  height: number;
  isGroup: boolean;
  ancestorIds: string[];
}

const VALID_CANVAS_BLENDS = new Set<string>([
  'multiply',
  'screen',
  'overlay',
  'darken',
  'lighten',
  'color-dodge',
  'color-burn',
  'hard-light',
  'soft-light',
  'difference',
  'exclusion',
  'hue',
  'saturation',
  'color',
  'luminosity',
]);

function mapBlendMode(mode: string | undefined): GlobalCompositeOperation {
  if (!mode) return 'source-over';
  const normalized = mode.replace(/\s+/g, '-').toLowerCase();
  if (normalized === 'normal' || normalized === 'pass-through') return 'source-over';
  return VALID_CANVAS_BLENDS.has(normalized)
    ? (normalized as GlobalCompositeOperation)
    : 'source-over';
}

function indexLayersTree(
  layers: Layer[] | undefined,
  depth = 0,
  ancestors: string[] = [],
  outList: FlatLayerItem[] = [],
  layerMap = new Map<string, Layer>(),
  idByLayer = new WeakMap<Layer, string>()
): { list: FlatLayerItem[]; map: Map<string, Layer>; idByLayer: WeakMap<Layer, string> } {
  if (!layers) return { list: outList, map: layerMap, idByLayer };

  // Display top-to-bottom in layer stack just like Photoshop (ag-psd stores bottom-to-top)
  for (let i = layers.length - 1; i >= 0; i -= 1) {
    const layer = layers[i];
    const id = `${depth}-${i}-${ancestors.join('_')}`;
    const isGroup = Array.isArray(layer.children) && layer.children.length > 0;
    const opacityRaw = typeof layer.opacity === 'number' ? layer.opacity : 1;
    const left = typeof layer.left === 'number' ? layer.left : 0;
    const top = typeof layer.top === 'number' ? layer.top : 0;
    const right = typeof layer.right === 'number' ? layer.right : left;
    const bottom = typeof layer.bottom === 'number' ? layer.bottom : top;

    layerMap.set(id, layer);
    idByLayer.set(layer, id);
    outList.push({
      id,
      name: layer.name || (isGroup ? 'Group' : `Layer ${i + 1}`),
      depth,
      initialHidden: Boolean(layer.hidden),
      opacityPct: Math.round((opacityRaw > 1 ? opacityRaw / 255 : opacityRaw) * 100),
      blendMode: layer.blendMode || 'normal',
      left,
      top,
      width: Math.max(0, right - left),
      height: Math.max(0, bottom - top),
      isGroup,
      ancestorIds: ancestors,
    });

    if (isGroup) {
      indexLayersTree(layer.children, depth + 1, [...ancestors, id], outList, layerMap, idByLayer);
    }
  }
  return { list: outList, map: layerMap, idByLayer };
}

function compositeFilteredCanvas(
  width: number,
  height: number,
  layers: Layer[] | undefined,
  idByLayer: WeakMap<Layer, string>,
  hiddenIds: Set<string>,
  soloId: string | null,
  soloAncestors: Set<string>
): HTMLCanvasElement | undefined {
  if (!layers || layers.length === 0 || width <= 0 || height <= 0) return undefined;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;

  let drewAny = false;
  const drawList = (list: Layer[], parentOpacity: number, forceVisibleBranch: boolean) => {
    for (const layer of list) {
      const id = idByLayer.get(layer) ?? '';
      const rawOp = typeof layer.opacity === 'number' ? layer.opacity : 1;
      const op = Math.max(0, Math.min(1, rawOp > 1 ? rawOp / 255 : rawOp)) * parentOpacity;
      if (op <= 0) continue;

      if (soloId !== null) {
        const isTarget = id === soloId;
        const isAncestor = soloAncestors.has(id);
        const underTarget = forceVisibleBranch;
        if (!isTarget && !isAncestor && !underTarget) continue;

        if ((isTarget || underTarget) && layer.canvas) {
          ctx.save();
          ctx.globalAlpha = op;
          ctx.globalCompositeOperation = mapBlendMode(layer.blendMode);
          ctx.drawImage(layer.canvas as unknown as CanvasImageSource, layer.left ?? 0, layer.top ?? 0);
          ctx.restore();
          drewAny = true;
        }
        if (Array.isArray(layer.children) && layer.children.length > 0) {
          drawList(layer.children, op, isTarget || underTarget);
        }
      } else {
        if (hiddenIds.has(id)) continue;
        if (layer.canvas) {
          ctx.save();
          ctx.globalAlpha = op;
          ctx.globalCompositeOperation = mapBlendMode(layer.blendMode);
          ctx.drawImage(layer.canvas as unknown as CanvasImageSource, layer.left ?? 0, layer.top ?? 0);
          ctx.restore();
          drewAny = true;
        }
        if (Array.isArray(layer.children) && layer.children.length > 0) {
          drawList(layer.children, op, false);
        }
      }
    }
  };

  drawList(layers, 1, false);
  return drewAny ? canvas : undefined;
}

export default function PsdViewer({ tab, onNotify }: ViewerProps) {
  const [previewUrl, setPreviewUrl] = useState('');
  const [previewBlob, setPreviewBlob] = useState<Blob | null>(null);
  const [layers, setLayers] = useState<FlatLayerItem[]>([]);
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(() => new Set());
  const [initialHiddenIds, setInitialHiddenIds] = useState<Set<string>>(() => new Set());
  const [soloId, setSoloId] = useState<string | null>(null);
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null);
  const [hoveredLayerId, setHoveredLayerId] = useState<string | null>(null);
  const [layerQuery, setLayerQuery] = useState('');

  const [meta, setMeta] = useState<{ w: number; h: number; bits: number } | null>(null);
  const [showLayers, setShowLayers] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth > 900 : true
  );

  const slot = useWorkspaceSidebarSlot({
    label: 'Layers',
    count: layers.length,
    available: layers.length > 0,
    localOpen: showLayers,
    setLocalOpen: setShowLayers,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [zoomMode, setZoomMode] = useState<'fit' | 'custom'>('fit');
  const [scale, setScale] = useState(1);
  const [bgMode, setBgMode] = useState<BgMode>('checker');
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);

  const psdRef = useRef<Psd | null>(null);
  const layerMapRef = useRef<Map<string, Layer>>(new Map());
  const idByLayerRef = useRef<WeakMap<Layer, string>>(new WeakMap());
  const hasFullLayerPixelsRef = useRef(false);
  const bufferRef = useRef<ArrayBuffer | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const previewUrlRef = useRef('');

  const replacePreviewUrl = (nextUrl: string) => {
    if (previewUrlRef.current && previewUrlRef.current !== nextUrl) {
      URL.revokeObjectURL(previewUrlRef.current);
    }
    previewUrlRef.current = nextUrl;
    setPreviewUrl(nextUrl);
  };

  const ensureFullLayerPixels = async (): Promise<boolean> => {
    if (hasFullLayerPixelsRef.current || !bufferRef.current) return true;
    try {
      const { readPsd } = await import('ag-psd');
      const fullPsd = readPsd(bufferRef.current);
      const indexed = indexLayersTree(fullPsd.children);
      psdRef.current = fullPsd;
      layerMapRef.current = indexed.map;
      idByLayerRef.current = indexed.idByLayer;
      hasFullLayerPixelsRef.current = true;
      return true;
    } catch {
      onNotify('Unable to decode individual layer pixels for this large PSD', 'warn');
      return false;
    }
  };

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    replacePreviewUrl('');
    setPreviewBlob(null);
    setLayers([]);
    setHiddenIds(new Set());
    setInitialHiddenIds(new Set());
    setSoloId(null);
    setSelectedLayerId(null);
    setHoveredLayerId(null);
    setLayerQuery('');
    setMeta(null);
    setZoomMode('fit');
    setScale(1);
    setPan({ x: 0, y: 0 });
    psdRef.current = null;
    hasFullLayerPixelsRef.current = false;

    (async () => {
      const [{ readPsd }, buffer] = await Promise.all([
        import('ag-psd'),
        getTabArrayBuffer(tab),
      ]);
      if (cancelled) return;
      bufferRef.current = buffer;

      const decodeFullUpfront = tab.size <= 25 * 1024 * 1024;
      let psd = readPsd(buffer, { skipLayerImageData: !decodeFullUpfront });
      let decodedFull = decodeFullUpfront;
      if (!psd.canvas && !decodedFull) {
        psd = readPsd(buffer);
        decodedFull = true;
      }
      if (cancelled) return;

      const indexed = indexLayersTree(psd.children);
      psdRef.current = psd;
      layerMapRef.current = indexed.map;
      idByLayerRef.current = indexed.idByLayer;
      hasFullLayerPixelsRef.current = decodedFull;

      const initHidden = new Set(indexed.list.filter((l) => l.initialHidden).map((l) => l.id));
      setLayers(indexed.list);
      setInitialHiddenIds(initHidden);
      setHiddenIds(new Set(initHidden));
      setMeta({
        w: psd.width,
        h: psd.height,
        bits: psd.bitsPerChannel ?? 8,
      });

      const canvas =
        (psd.canvas as HTMLCanvasElement | undefined) ??
        compositeFilteredCanvas(
          psd.width,
          psd.height,
          psd.children,
          indexed.idByLayer,
          initHidden,
          null,
          new Set()
        );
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

      const nextUrl = URL.createObjectURL(blob);
      setPreviewBlob(blob);
      replacePreviewUrl(nextUrl);
      setLoading(false);
    })().catch((err) => {
      if (cancelled) return;
      setError(err instanceof Error ? err.message : 'Failed to parse Photoshop (.psd) file');
      setLoading(false);
    });

    return () => {
      cancelled = true;
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = '';
      }
    };
  }, [tab.id, tab.buffer, tab.blob, tab.size]);

  const layersModified = useMemo(() => {
    if (soloId !== null) return true;
    if (hiddenIds.size !== initialHiddenIds.size) return true;
    for (const id of hiddenIds) {
      if (!initialHiddenIds.has(id)) return true;
    }
    return false;
  }, [hiddenIds, initialHiddenIds, soloId]);

  // Re-composite live when layer visibility or solo changes
  useEffect(() => {
    const psd = psdRef.current;
    if (!psd || loading) return;

    let cancelled = false;

    (async () => {
      let canvas: HTMLCanvasElement | undefined;
      if (!layersModified && psd.canvas) {
        canvas = psd.canvas as HTMLCanvasElement;
      } else {
        const ok = await ensureFullLayerPixels();
        if (!ok || cancelled || !psdRef.current) return;
        const curPsd = psdRef.current;
        const soloItem = soloId ? layers.find((l) => l.id === soloId) : undefined;
        const soloAnc = new Set(soloItem?.ancestorIds ?? []);
        canvas = compositeFilteredCanvas(
          curPsd.width,
          curPsd.height,
          curPsd.children,
          idByLayerRef.current,
          hiddenIds,
          soloId,
          soloAnc
        );
        if (!canvas) {
          canvas = document.createElement('canvas');
          canvas.width = curPsd.width;
          canvas.height = curPsd.height;
        }
      }

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas!.toBlob((b) => resolve(b), 'image/png')
      );
      if (!blob || cancelled) return;

      const createdUrl = URL.createObjectURL(blob);
      setPreviewBlob(blob);
      replacePreviewUrl(createdUrl);
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hiddenIds, soloId, layersModified]);

  const zoomBy = (factor: number) => {
    setZoomMode('custom');
    setScale((prev) => Math.min(8, Math.max(0.1, Number((prev * factor).toFixed(2)))));
  };

  const toggleLayerVisibility = (id: string) => {
    setSoloId(null);
    setHiddenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleExportLayerPng = async (item: FlatLayerItem) => {
    const ok = await ensureFullLayerPixels();
    if (!ok) return;
    const rawLayer = layerMapRef.current.get(item.id);
    const layerCanvas = rawLayer?.canvas as HTMLCanvasElement | undefined;
    if (!layerCanvas) {
      onNotify(`Layer "${item.name}" has no pixel bitmap (group or empty vector)`, 'warn');
      return;
    }
    const blob = await new Promise<Blob | null>((resolve) =>
      layerCanvas.toBlob((b) => resolve(b), 'image/png')
    );
    if (!blob) return;
    const safeLayer = item.name.replace(/[^\w.-]+/g, '_') || 'layer';
    const outName = `${stripExtension(tab.name)}-${safeLayer}.png`;
    downloadBlob(blob, outName, 'image/png');
    onNotify(`Exported layer PNG as ${outName}`);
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

  const filteredLayers = useMemo(() => {
    const q = layerQuery.trim().toLowerCase();
    if (!q) return layers;
    return layers.filter((l) => l.name.toLowerCase().includes(q));
  }, [layers, layerQuery]);

  const activeBoxLayer = useMemo(() => {
    const targetId = hoveredLayerId ?? selectedLayerId;
    if (!targetId) return null;
    const item = layers.find((l) => l.id === targetId);
    if (!item || item.width <= 0 || item.height <= 0 || !meta) return null;
    return item;
  }, [hoveredLayerId, selectedLayerId, layers, meta]);

  const getPsdFitScale = useCallback((): number => {
    const stage = stageRef.current;
    if (!stage || !meta || !meta.w || !meta.h) return 1;
    const availW = Math.max(40, stage.clientWidth - 40);
    const availH = Math.max(40, stage.clientHeight - 40);
    return Math.min(availW / meta.w, availH / meta.h, 1);
  }, [meta]);

  const psdPinchHandlers = usePinchPan({
    scale: zoomMode === 'fit' ? getPsdFitScale() : scale,
    pan,
    minScale: 0.1,
    maxScale: 8,
    canSingleFingerPan: zoomMode === 'custom',
    onChange: (nextScale, nextPan, fromPinch) => {
      if (fromPinch) {
        setZoomMode('custom');
        setScale(nextScale);
      }
      setPan(nextPan);
    },
    onDoubleTap: (clientX, clientY, rect) => {
      if (zoomMode === 'fit') {
        const fitS = getPsdFitScale();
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
    <div className="dv-psd-wrap">
      <div className="dv-toolbar">
        <div className="dv-toolbar-group">
          {layers.length > 0 && (
            <button
              type="button"
              className={`dv-btn ${slot.effectiveOpen ? 'is-active' : ''}`}
              onClick={slot.toggleSidebar}
            >
              <Layers size={13} />
              <span>Layers ({layers.length})</span>
            </button>
          )}

          {layersModified && (
            <button
              type="button"
              className="dv-btn"
              onClick={() => {
                setSoloId(null);
                setHiddenIds(new Set(initialHiddenIds));
              }}
              title="Reset layer visibility & solo"
            >
              <RotateCcw size={13} />
              <span>Reset layers</span>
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
        {!slot.isPortaled && !showLayers && layers.length > 0 && (
          <button
            type="button"
            className="dv-sidebar-edge-btn is-left"
            onClick={() => setShowLayers(true)}
            aria-label="Show Photoshop layers"
            title="Show layers"
          >
            <PanelLeftOpen size={15} />
          </button>
        )}
        {(slot.isPortaled || showLayers) && layers.length > 0 &&
          slot.renderSidebar(
            <aside className="dv-psd-sidebar" aria-label="Photoshop layers">
              <div className="dv-psd-sidebar-head">
                <div className="dv-sidebar-head-row" style={{ marginBottom: 0 }}>
                  <div className="dv-toc-title" style={{ margin: 0 }}>
                    Layers ({layers.length})
                  </div>
                  <button
                    type="button"
                    className="dv-btn dv-btn--icon dv-btn--ghost"
                    data-ws-hide-in-portal="true"
                    onClick={() => setShowLayers(false)}
                    aria-label="Hide Photoshop layers"
                    title="Hide layers"
                  >
                    <PanelLeftClose size={14} />
                  </button>
                </div>
                <div className="dv-psd-search">
                  <Search size={12} />
                  <input
                    type="text"
                    placeholder="Filter layers…"
                    value={layerQuery}
                    onChange={(e) => setLayerQuery(e.target.value)}
                    aria-label="Filter Photoshop layers"
                  />
                  {layerQuery && (
                    <button
                      type="button"
                      className="dv-search-clear"
                      onClick={() => setLayerQuery('')}
                      aria-label="Clear layer filter"
                    >
                      <X size={11} />
                    </button>
                  )}
                </div>
              </div>

              <div className="dv-psd-layers-list">
                {filteredLayers.map((layer) => {
                  const isHidden =
                    soloId !== null ? soloId !== layer.id : hiddenIds.has(layer.id);
                  const isSolo = soloId === layer.id;
                  const isSelected = selectedLayerId === layer.id;

                  return (
                    <div
                      key={layer.id}
                      className={`dv-psd-layer-row ${isHidden ? 'is-hidden' : ''} ${
                        isSelected ? 'is-selected' : ''
                      }`}
                      style={{ paddingLeft: 8 + layer.depth * 14 }}
                      onMouseEnter={() => setHoveredLayerId(layer.id)}
                      onMouseLeave={() => setHoveredLayerId(null)}
                      onClick={() =>
                        setSelectedLayerId((cur) => (cur === layer.id ? null : layer.id))
                      }
                      title={`${layer.name} · ${layer.width}×${layer.height} @ (${layer.left},${layer.top}) · ${layer.blendMode} ${layer.opacityPct}%`}
                    >
                      <button
                        type="button"
                        className="dv-psd-eye-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleLayerVisibility(layer.id);
                        }}
                        title={isHidden ? 'Show layer' : 'Hide layer'}
                        aria-label={isHidden ? `Show ${layer.name}` : `Hide ${layer.name}`}
                      >
                        {isHidden ? <EyeOff size={12} /> : <Eye size={12} />}
                      </button>

                      {layer.isGroup && (
                        <span className="dv-psd-layer-icon">
                          <Folder size={12} />
                        </span>
                      )}

                      <div className="dv-psd-layer-info">
                        <span className="dv-psd-layer-name">{layer.name}</span>
                        {(layer.opacityPct < 100 || layer.blendMode !== 'normal' || layer.width > 0) && (
                          <span className="dv-psd-layer-sub">
                            {layer.blendMode !== 'normal' ? `${layer.blendMode} · ` : ''}
                            {layer.opacityPct < 100 ? `${layer.opacityPct}% · ` : ''}
                            {layer.width > 0 ? `${layer.width}×${layer.height}` : ''}
                          </span>
                        )}
                      </div>

                      <div className="dv-psd-layer-actions">
                        <button
                          type="button"
                          className={`dv-psd-mini-btn ${isSolo ? 'is-active' : ''}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSoloId((cur) => (cur === layer.id ? null : layer.id));
                          }}
                          title={isSolo ? 'Exit solo' : 'Solo layer'}
                        >
                          S
                        </button>
                        {!layer.isGroup && layer.width > 0 && (
                          <button
                            type="button"
                            className="dv-psd-mini-btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleExportLayerPng(layer);
                            }}
                            title={`Export "${layer.name}" as PNG`}
                            aria-label={`Export ${layer.name} PNG`}
                          >
                            <Download size={11} />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </aside>
          )}

        <div
          ref={stageRef}
          className={`dv-image-stage is-${bgMode} ${zoomMode === 'custom' ? 'is-draggable' : ''} ${
            isPanning ? 'is-dragging' : ''
          }`}
          onWheel={(e) => {
            e.preventDefault();
            zoomBy(e.deltaY < 0 ? 1.12 : 0.88);
          }}
          onDoubleClick={() => {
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
          onPointerDown={psdPinchHandlers.onPointerDown}
          onPointerMove={psdPinchHandlers.onPointerMove}
          onPointerUp={psdPinchHandlers.onPointerUp}
          onPointerCancel={psdPinchHandlers.onPointerCancel}
        >
          {loading ? (
            <div className="dv-state-box">
              <div className="dv-spinner" />
              <span>Decoding Photoshop layers…</span>
            </div>
          ) : (
            previewUrl && (
              <div
                className="dv-psd-stage-box"
                style={{
                  transform: `translate(${pan.x}px, ${pan.y}px) scale(${
                    zoomMode === 'custom' ? scale : 1
                  })`,
                }}
              >
                <img
                  src={previewUrl}
                  alt={tab.name}
                  draggable={false}
                  className={`dv-psd-img ${zoomMode === 'fit' ? 'is-fit' : 'is-custom'}`}
                />
                {activeBoxLayer && meta && meta.w > 0 && meta.h > 0 && (
                  <div
                    className="dv-psd-bbox"
                    style={{
                      left: `${(activeBoxLayer.left / meta.w) * 100}%`,
                      top: `${(activeBoxLayer.top / meta.h) * 100}%`,
                      width: `${(activeBoxLayer.width / meta.w) * 100}%`,
                      height: `${(activeBoxLayer.height / meta.h) * 100}%`,
                    }}
                  >
                    <span className="dv-psd-bbox-tag">
                      {activeBoxLayer.name} · {activeBoxLayer.width}×{activeBoxLayer.height} @{' '}
                      {activeBoxLayer.left},{activeBoxLayer.top}
                    </span>
                  </div>
                )}
              </div>
            )
          )}
        </div>
      </div>
    </div>
  );
}
