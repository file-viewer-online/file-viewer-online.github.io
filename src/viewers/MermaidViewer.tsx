import '../styles/viewer-chrome.css';
import '../styles/document.css';
import {
  Columns2,
  Copy,
  Download,
  FileCode2,
  GitBranch,
  Grid,
  Image as ImageIcon,
  Maximize2,
  Printer,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FormatEncodingControls } from '../components/FormatEncodingControls';
import type { ViewerProps } from '../types';
import { copyToClipboard, downloadBlob, stripExtension } from '../utils/clipboard';
import { decodeBuffer } from '../utils/encoding';
import { formatNumber } from '../utils/formatBytes';
import {
  detectMermaidDiagramType,
  ensureStandaloneSvg,
  getCurrentTheme,
  mermaidSvgToPngBlob,
  renderMermaidSvg,
  subscribeThemeChange,
  type MermaidTheme,
} from '../utils/mermaidRenderer';
import { usePinchPan, type PinchPanPoint } from '../utils/usePinchPan';

type MmdMode = 'diagram' | 'split' | 'source';

export default function MermaidViewer({
  tab,
  onChangeKind,
  onChangeEncoding,
  onNotify,
}: ViewerProps) {
  const [mode, setMode] = useState<MmdMode>('diagram');
  const [theme, setTheme] = useState<MermaidTheme>(() => getCurrentTheme());
  const [renderedSvg, setRenderedSvg] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState<PinchPanPoint>({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const [gridBg, setGridBg] = useState(true);

  const viewportRef = useRef<HTMLDivElement>(null);
  const canvasInnerRef = useRef<HTMLDivElement>(null);
  const scaleRef = useRef(scale);
  scaleRef.current = scale;
  const panRef = useRef(pan);
  panRef.current = pan;

  const decoded = useMemo(
    () => decodeBuffer(tab.buffer, tab.encoding),
    [tab.buffer, tab.encoding]
  );

  const diagramType = useMemo(
    () => detectMermaidDiagramType(decoded.text),
    [decoded.text]
  );

  const lineCount = useMemo(
    () => (decoded.text ? decoded.text.split(/\r?\n/).length : 0),
    [decoded.text]
  );

  useEffect(() => subscribeThemeChange(setTheme), []);

  useEffect(() => {
    setScale(1);
    setPan({ x: 0, y: 0 });
  }, [tab.id]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setRenderError(null);

    void renderMermaidSvg(decoded.text, theme)
      .then((res) => {
        if (cancelled) return;
        setRenderedSvg(res.svg);
        setRenderError(null);
        setLoading(false);
        window.requestAnimationFrame(() => {
          if (!cancelled && canvasInnerRef.current) {
            res.bindFunctions?.(canvasInnerRef.current);
          }
        });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setRenderedSvg(null);
        setRenderError(
          err instanceof Error ? err.message : String(err ?? 'Failed to parse Mermaid syntax')
        );
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [decoded.text, theme]);

  const handleFit = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp || !renderedSvg) {
      setScale(1);
      setPan({ x: 0, y: 0 });
      return;
    }
    const { width, height } = ensureStandaloneSvg(renderedSvg);
    const padW = Math.max(120, vp.clientWidth - 48);
    const padH = Math.max(120, vp.clientHeight - 48);
    const fit = Math.min(2.5, Math.max(0.2, Math.min(padW / width, padH / height)));
    setScale(Number(fit.toFixed(2)));
    setPan({ x: 0, y: 0 });
  }, [renderedSvg]);

  const zoomBy = useCallback((factor: number) => {
    setScale((prev) => Number(Math.min(6, Math.max(0.2, prev * factor)).toFixed(2)));
  }, []);

  const resetZoom = useCallback(() => {
    setScale(1);
    setPan({ x: 0, y: 0 });
  }, []);

  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp || mode === 'source') return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      const curScale = scaleRef.current;
      const nextScale = Number(Math.min(6, Math.max(0.2, curScale * factor)).toFixed(3));
      if (nextScale === curScale) return;

      const rect = vp.getBoundingClientRect();
      const relX = e.clientX - (rect.left + rect.width / 2);
      const relY = e.clientY - (rect.top + rect.height / 2);
      const ratio = nextScale / curScale;
      const curPan = panRef.current;
      setScale(nextScale);
      setPan({
        x: relX - (relX - curPan.x) * ratio,
        y: relY - (relY - curPan.y) * ratio,
      });
    };

    vp.addEventListener('wheel', onWheel, { passive: false });
    return () => vp.removeEventListener('wheel', onWheel);
  }, [mode]);

  const pinchHandlers = usePinchPan({
    scale,
    pan,
    minScale: 0.2,
    maxScale: 6,
    canSingleFingerPan: true,
    origin: 'center',
    onChange: (nextScale, nextPan) => {
      setScale(nextScale);
      setPan(nextPan);
    },
    onPanningChange: setIsPanning,
  });

  const copySource = () => {
    void copyToClipboard(decoded.text).then((ok) =>
      onNotify(
        ok ? 'Copied Mermaid source' : 'Failed to copy — check clipboard permissions',
        ok ? 'info' : 'warn'
      )
    );
  };

  const downloadSvg = () => {
    if (!renderedSvg) {
      onNotify('Fix Mermaid syntax errors before exporting SVG', 'warn');
      return;
    }
    const { svg } = ensureStandaloneSvg(renderedSvg);
    const outName = `${stripExtension(tab.name)}.svg`;
    downloadBlob(svg, outName, 'image/svg+xml;charset=utf-8');
    onNotify(`Downloaded ${outName}`);
  };

  const downloadPng = () => {
    if (!renderedSvg) {
      onNotify('Fix Mermaid syntax errors before exporting PNG', 'warn');
      return;
    }
    const outName = `${stripExtension(tab.name)}.png`;
    void mermaidSvgToPngBlob(renderedSvg, decoded.text, theme)
      .then((blob) => {
        downloadBlob(blob, outName, 'image/png');
        onNotify(`Downloaded ${outName}`);
      })
      .catch(() => onNotify('Failed to export PNG image', 'warn'));
  };

  const sourceLines = useMemo(() => decoded.text.split(/\r?\n/), [decoded.text]);

  return (
    <div className="dv-doc-wrap dv-mmd-wrap">
      <div className="dv-toolbar">
        <div className="dv-toolbar-group" style={{ flex: 1, minWidth: 200 }}>
          <div className="dv-segmented" role="tablist" aria-label="Mermaid view">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'diagram'}
              className={`dv-segmented-btn ${mode === 'diagram' ? 'is-active' : ''}`}
              onClick={() => setMode('diagram')}
            >
              <GitBranch size={13} />
              <span>Diagram</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'split'}
              className={`dv-segmented-btn ${mode === 'split' ? 'is-active' : ''}`}
              onClick={() => setMode('split')}
            >
              <Columns2 size={13} />
              <span>Split</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'source'}
              className={`dv-segmented-btn ${mode === 'source' ? 'is-active' : ''}`}
              onClick={() => setMode('source')}
            >
              <FileCode2 size={13} />
              <span>Source</span>
            </button>
          </div>

          {mode !== 'source' && (
            <>
              <span className="dv-divider-v" aria-hidden="true" />
              <button
                type="button"
                className="dv-btn dv-btn--icon"
                onClick={() => zoomBy(0.8)}
                title="Zoom out"
                aria-label="Zoom out"
              >
                <ZoomOut size={13} />
              </button>
              <button
                type="button"
                className="dv-btn"
                onClick={resetZoom}
                title="Reset zoom to 100%"
                style={{ minWidth: 52 }}
              >
                {Math.round(scale * 100)}%
              </button>
              <button
                type="button"
                className="dv-btn dv-btn--icon"
                onClick={() => zoomBy(1.25)}
                title="Zoom in"
                aria-label="Zoom in"
              >
                <ZoomIn size={13} />
              </button>
              <button
                type="button"
                className="dv-btn"
                onClick={handleFit}
                title="Fit diagram to viewport"
              >
                <Maximize2 size={13} />
                <span>Fit</span>
              </button>
              <button
                type="button"
                className={`dv-btn dv-btn--icon ${gridBg ? 'is-active' : ''}`}
                onClick={() => setGridBg((v) => !v)}
                title="Toggle grid backdrop"
                aria-label="Toggle grid backdrop"
              >
                <Grid size={13} />
              </button>
            </>
          )}
        </div>

        <div className="dv-toolbar-group">
          <span className="dv-stat-pill">
            {diagramType} · {formatNumber(lineCount)} lines
          </span>
          <button type="button" className="dv-btn" onClick={copySource} title="Copy Mermaid source">
            <Copy size={13} />
            <span>Copy</span>
          </button>
          <button
            type="button"
            className="dv-btn"
            onClick={downloadSvg}
            disabled={!renderedSvg}
            title="Download SVG"
          >
            <Download size={13} />
            <span>SVG</span>
          </button>
          <button
            type="button"
            className="dv-btn"
            onClick={downloadPng}
            disabled={!renderedSvg}
            title="Download PNG"
          >
            <ImageIcon size={13} />
            <span>PNG</span>
          </button>
          <button
            type="button"
            className="dv-btn dv-btn--icon"
            onClick={() => window.print()}
            title="Print diagram"
            aria-label="Print diagram"
          >
            <Printer size={13} />
          </button>
          <span className="dv-divider-v" aria-hidden="true" />
          <FormatEncodingControls
            kind={tab.kind}
            encoding={tab.encoding}
            detectedEncoding={decoded.encoding}
            onChangeKind={(k) => onChangeKind(tab.id, k)}
            onChangeEncoding={(enc) => onChangeEncoding(tab.id, enc)}
          />
        </div>
      </div>

      {renderError && (
        <div className="dv-mmd-error-banner" role="alert">
          <strong>Mermaid parse error:</strong> {renderError}
        </div>
      )}

      <div className={`dv-mmd-body is-mode-${mode}`}>
        {mode !== 'source' && (
          <div
            ref={viewportRef}
            className={`dv-mmd-stage ${gridBg ? 'has-grid' : ''} ${isPanning ? 'is-panning' : ''}`}
            {...pinchHandlers}
          >
            {loading && !renderedSvg ? (
              <div className="dv-state-box">
                <div className="dv-spinner" />
                <span>Rendering Mermaid diagram…</span>
              </div>
            ) : renderError && !renderedSvg ? (
              <div className="dv-mmd-fallback-wrap">
                <p className="dv-mmd-fallback-hint">
                  Could not render diagram — showing Mermaid source below:
                </p>
                <pre className="dv-raw-paper">{decoded.text}</pre>
              </div>
            ) : (
              <div
                ref={canvasInnerRef}
                className="dv-mmd-canvas-transform"
                style={{
                  transform: `translate(${pan.x}px, ${pan.y}px) scale(${scale})`,
                }}
                dangerouslySetInnerHTML={{ __html: renderedSvg ?? '' }}
              />
            )}
          </div>
        )}

        {(mode === 'split' || mode === 'source') && (
          <div className="dv-mmd-source-pane">
            <pre className="dv-mmd-source-pre">
              {sourceLines.map((line, idx) => (
                <div key={idx} className="dv-mmd-source-line">
                  <span className="dv-mmd-ln">{idx + 1}</span>
                  <span className="dv-mmd-lc">{line || ' '}</span>
                </div>
              ))}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
}
