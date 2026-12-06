import {
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  GitBranch,
  List,
  Maximize2,
  Search,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ViewerProps } from '../types';
import { downloadBlob, stripExtension } from '../utils/clipboard';
import { formatBytes, formatNumber } from '../utils/formatBytes';
import { highlightMatches } from '../utils/highlightText';
import {
  parseXmindBuffer,
  xmindSheetToMarkdown,
  type XmindNode,
  type XmindSheet,
} from '../utils/xmindParser';

interface LayoutNode {
  node: XmindNode;
  depth: number;
  x: number;
  y: number;
  width: number;
  height: number;
  subtreeHeight: number;
  collapsed: boolean;
  children: LayoutNode[];
}

function estimateNodeWidth(text: string, depth: number): number {
  let w = 0;
  for (let i = 0; i < text.length; i += 1) {
    w += text.charCodeAt(i) > 255 ? 12.5 : 7.4;
  }
  const pad = depth === 0 ? 44 : 36;
  return Math.min(270, Math.max(depth === 0 ? 130 : 92, Math.ceil(w + pad)));
}

function truncateLabel(text: string, maxPx: number): string {
  let w = 0;
  let cut = text.length;
  for (let i = 0; i < text.length; i += 1) {
    w += text.charCodeAt(i) > 255 ? 12.5 : 7.4;
    if (w > maxPx - 36) {
      cut = Math.max(4, i - 1);
      break;
    }
  }
  return cut < text.length ? `${text.slice(0, cut)}…` : text;
}

function layoutMindMap(root: XmindNode, collapsedIds: Set<string>): {
  nodes: LayoutNode[];
  edges: Array<{ from: LayoutNode; to: LayoutNode }>;
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
} {
  const hGap = 52;
  const vGap = 14;

  function buildTree(node: XmindNode, depth: number): LayoutNode {
    const collapsed = collapsedIds.has(node.id);
    const width = estimateNodeWidth(node.title, depth);
    const height = depth === 0 ? 42 : 34;
    const kids = collapsed ? [] : node.children.map((ch) => buildTree(ch, depth + 1));

    let subtreeHeight = height;
    if (kids.length > 0) {
      const sumH = kids.reduce((sum, k) => sum + k.subtreeHeight, 0) + (kids.length - 1) * vGap;
      subtreeHeight = Math.max(height, sumH);
    }

    return {
      node,
      depth,
      x: 0,
      y: 0,
      width,
      height,
      subtreeHeight,
      collapsed,
      children: kids,
    };
  }

  const rootLayout = buildTree(root, 0);
  const allNodes: LayoutNode[] = [];
  const edges: Array<{ from: LayoutNode; to: LayoutNode }> = [];

  function assignCoords(item: LayoutNode, x: number, topY: number) {
    item.x = x;
    item.y = topY + (item.subtreeHeight - item.height) / 2;
    allNodes.push(item);

    if (item.children.length > 0) {
      const totalChildH =
        item.children.reduce((s, c) => s + c.subtreeHeight, 0) +
        (item.children.length - 1) * vGap;
      let cursorY = topY + (item.subtreeHeight - totalChildH) / 2;
      const childX = x + item.width + hGap;

      for (const ch of item.children) {
        assignCoords(ch, childX, cursorY);
        edges.push({ from: item, to: ch });
        cursorY += ch.subtreeHeight + vGap;
      }
    }
  }

  assignCoords(rootLayout, 40, 40);

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of allNodes) {
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + n.width);
    maxY = Math.max(maxY, n.y + n.height);
  }

  return {
    nodes: allNodes,
    edges,
    bounds: { minX, minY, maxX, maxY },
  };
}

function countTopics(node: XmindNode): number {
  return 1 + node.children.reduce((s, c) => s + countTopics(c), 0);
}

export default function XmindViewer({ tab, onNotify, searchInputRef }: ViewerProps) {
  const [sheets, setSheets] = useState<XmindSheet[]>([]);
  const [activeIdx, setActiveIdx] = useState(0);
  const [mode, setMode] = useState<'map' | 'outline'>('map');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  const [selectedNode, setSelectedNode] = useState<XmindNode | null>(null);
  const [query, setQuery] = useState('');
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 20, y: 20 });

  const stageRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setActiveIdx(0);
    setCollapsedIds(new Set());
    setSelectedNode(null);

    parseXmindBuffer(tab.buffer)
      .then((loaded) => {
        if (cancelled) return;
        setSheets(loaded);
        setSelectedNode(loaded[0]?.root ?? null);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Failed to parse XMind file');
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [tab.id, tab.buffer]);

  const activeSheet = sheets[activeIdx];
  const topicCount = useMemo(
    () => (activeSheet ? countTopics(activeSheet.root) : 0),
    [activeSheet]
  );

  const layout = useMemo(() => {
    if (!activeSheet) return null;
    return layoutMindMap(activeSheet.root, collapsedIds);
  }, [activeSheet, collapsedIds]);

  const fitToStage = () => {
    const stage = stageRef.current;
    if (!stage || !layout) return;
    const rect = stage.getBoundingClientRect();
    const contentW = layout.bounds.maxX - layout.bounds.minX + 80;
    const contentH = layout.bounds.maxY - layout.bounds.minY + 80;
    const nextZoom = Math.min(1.15, Math.max(0.25, Math.min(rect.width / contentW, rect.height / contentH)));
    const nextX = Math.max(16, (rect.width - contentW * nextZoom) / 2);
    const nextY = Math.max(16, (rect.height - contentH * nextZoom) / 2);
    setZoom(Number(nextZoom.toFixed(2)));
    setPan({ x: nextX, y: nextY });
  };

  useEffect(() => {
    if (!loading && activeSheet && mode === 'map') {
      const id = window.setTimeout(fitToStage, 20);
      return () => window.clearTimeout(id);
    }
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, activeIdx, mode]);

  const toggleCollapse = (id: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleExportMd = () => {
    if (!activeSheet) return;
    const md = xmindSheetToMarkdown(activeSheet);
    const outName = `${stripExtension(tab.name)}.md`;
    downloadBlob(md, outName, 'text/markdown;charset=utf-8');
    onNotify(`Exported outline to ${outName}`);
  };

  const q = query.trim().toLowerCase();

  const renderOutlineNode = (node: XmindNode, depth: number) => {
    const isCollapsed = collapsedIds.has(node.id);
    const hasKids = node.children.length > 0;
    const matched = q ? `${node.title} ${node.notes ?? ''}`.toLowerCase().includes(q) : true;

    return (
      <div key={node.id} className="dv-xm-tree-node" style={{ paddingLeft: depth * 18 }}>
        <div
          className={`dv-xm-tree-row ${selectedNode?.id === node.id ? 'is-selected' : ''} ${
            q && matched ? 'is-match' : ''
          }`}
          onClick={() => setSelectedNode(node)}
        >
          {hasKids ? (
            <button
              type="button"
              className="dv-xm-toggle"
              onClick={(e) => {
                e.stopPropagation();
                toggleCollapse(node.id);
              }}
              aria-label={isCollapsed ? 'Expand topic' : 'Collapse topic'}
            >
              {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
            </button>
          ) : (
            <span className="dv-xm-dot" />
          )}
          <span className="dv-xm-tree-label">
            {q ? highlightMatches(node.title, query.trim()) : node.title}
          </span>
          {node.labels?.map((lbl, idx) => (
            <span key={idx} className="dv-stat-pill">
              {lbl}
            </span>
          ))}
        </div>
        {node.notes && <div className="dv-xm-tree-note">{node.notes}</div>}
        {hasKids && !isCollapsed && node.children.map((ch) => renderOutlineNode(ch, depth + 1))}
      </div>
    );
  };

  return (
    <div className="dv-xm-wrap">
      <div className="dv-toolbar">
        <div className="dv-toolbar-group" style={{ flex: 1, minWidth: 200 }}>
          {sheets.length > 1 && (
            <div className="dv-segmented" role="tablist" aria-label="Mind map sheets">
              {sheets.map((s, idx) => (
                <button
                  key={s.id}
                  type="button"
                  role="tab"
                  aria-selected={activeIdx === idx}
                  className={`dv-segmented-btn ${activeIdx === idx ? 'is-active' : ''}`}
                  onClick={() => {
                    setActiveIdx(idx);
                    setSelectedNode(s.root);
                  }}
                >
                  {s.title}
                </button>
              ))}
            </div>
          )}

          <div className="dv-segmented" role="tablist" aria-label="XMind view">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'map'}
              className={`dv-segmented-btn ${mode === 'map' ? 'is-active' : ''}`}
              onClick={() => setMode('map')}
            >
              <GitBranch size={13} />
              <span>Mind Map</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'outline'}
              className={`dv-segmented-btn ${mode === 'outline' ? 'is-active' : ''}`}
              onClick={() => setMode('outline')}
            >
              <List size={13} />
              <span>Outline</span>
            </button>
          </div>

          {mode === 'map' && (
            <div className="dv-toolbar-group" style={{ gap: 4 }}>
              <button
                type="button"
                className="dv-btn dv-btn--icon"
                onClick={() => setZoom((z) => Math.max(0.25, Number((z * 0.82).toFixed(2))))}
                title="Zoom out"
              >
                <ZoomOut size={13} />
              </button>
              <span className="dv-stat-pill" style={{ minWidth: 38, textAlign: 'center' }}>
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                className="dv-btn dv-btn--icon"
                onClick={() => setZoom((z) => Math.min(2.4, Number((z * 1.22).toFixed(2))))}
                title="Zoom in"
              >
                <ZoomIn size={13} />
              </button>
              <button type="button" className="dv-btn" onClick={fitToStage} title="Fit mind map">
                <Maximize2 size={13} />
                <span>Fit</span>
              </button>
            </div>
          )}

          <div className="dv-search-box">
            <span className="dv-search-icon" aria-hidden="true">
              <Search size={13} />
            </span>
            <input
              ref={searchInputRef}
              type="text"
              className="dv-search-input"
              placeholder="Find topic…"
              aria-label="Find topic"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && query) {
                  e.stopPropagation();
                  setQuery('');
                }
              }}
            />
            {!query && <kbd className="dv-search-kbd">/</kbd>}
            <span className="dv-search-meta">
              {query && (
                <button
                  type="button"
                  className="dv-search-clear"
                  aria-label="Clear search"
                  onClick={() => setQuery('')}
                >
                  <X size={12} />
                </button>
              )}
            </span>
          </div>
        </div>

        <div className="dv-toolbar-group">
          <span className="dv-stat-pill">
            {formatNumber(topicCount)} topics · {formatBytes(tab.size)}
          </span>
          <button type="button" className="dv-btn" onClick={handleExportMd}>
            <Download size={13} />
            <span>Export MD</span>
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
          <span>Parsing XMind map…</span>
        </div>
      ) : !activeSheet ? (
        <div className="dv-state-box">
          <p>This XMind workbook is empty.</p>
        </div>
      ) : mode === 'outline' ? (
        <div className="dv-xm-outline-scroll">
          <div className="dv-xm-outline-card">{renderOutlineNode(activeSheet.root, 0)}</div>
        </div>
      ) : (
        <div
          ref={stageRef}
          className="dv-xm-stage"
          onWheel={(e) => {
            e.preventDefault();
            const factor = e.deltaY < 0 ? 1.1 : 0.9;
            setZoom((z) => Math.min(2.4, Math.max(0.25, Number((z * factor).toFixed(2)))));
          }}
          onPointerDown={(e) => {
            if ((e.target as HTMLElement).closest('[data-xm-node]')) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            dragRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
          }}
          onPointerMove={(e) => {
            const d = dragRef.current;
            if (!d) return;
            setPan({ x: d.panX + (e.clientX - d.x), y: d.panY + (e.clientY - d.y) });
          }}
          onPointerUp={() => {
            dragRef.current = null;
          }}
          onPointerCancel={() => {
            dragRef.current = null;
          }}
        >
          {layout && (
            <svg className="dv-xm-svg" width="100%" height="100%">
              <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
                {layout.edges.map(({ from, to }) => {
                  const x1 = from.x + from.width;
                  const y1 = from.y + from.height / 2;
                  const x2 = to.x;
                  const y2 = to.y + to.height / 2;
                  const cx = (x1 + x2) / 2;
                  return (
                    <path
                      key={`${from.node.id}-${to.node.id}`}
                      d={`M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`}
                      className="dv-xm-edge"
                    />
                  );
                })}

                {layout.nodes.map((item) => {
                  const isMatch = q
                    ? item.node.title.toLowerCase().includes(q) ||
                      (item.node.notes?.toLowerCase().includes(q) ?? false)
                    : false;
                  const isSel = selectedNode?.id === item.node.id;
                  const hasKids = item.node.children.length > 0;
                  const label = truncateLabel(item.node.title, item.width);

                  return (
                    <g
                      key={item.node.id}
                      data-xm-node="true"
                      transform={`translate(${item.x}, ${item.y})`}
                      className={`dv-xm-node depth-${Math.min(item.depth, 3)} ${
                        isSel ? 'is-selected' : ''
                      } ${isMatch ? 'is-match' : ''}`}
                      onClick={() => setSelectedNode(item.node)}
                      onDoubleClick={() => {
                        if (hasKids) toggleCollapse(item.node.id);
                      }}
                    >
                      <rect
                        width={item.width}
                        height={item.height}
                        rx={item.depth === 0 ? 10 : 7}
                        className="dv-xm-box"
                      />
                      <text
                        x={item.width / 2}
                        y={item.height / 2 + 4.5}
                        textAnchor="middle"
                        className="dv-xm-text"
                      >
                        {label}
                      </text>
                      {hasKids && (
                        <g
                          transform={`translate(${item.width + 9}, ${item.height / 2})`}
                          className="dv-xm-collapse-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleCollapse(item.node.id);
                          }}
                        >
                          <circle r={8} />
                          <text textAnchor="middle" y={3.5}>
                            {item.collapsed ? item.node.children.length : '−'}
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })}
              </g>
            </svg>
          )}
        </div>
      )}

      {selectedNode && (
        <footer className="dv-status-bar">
          <div className="dv-status-left">
            <strong>{selectedNode.title}</strong>
            {selectedNode.labels && selectedNode.labels.length > 0 && (
              <span className="dv-status-muted">[{selectedNode.labels.join(', ')}]</span>
            )}
            {selectedNode.notes && (
              <span className="dv-status-val" title={selectedNode.notes}>
                {selectedNode.notes}
              </span>
            )}
          </div>
          <div className="dv-status-right">
            {selectedNode.href && (
              <a
                href={selectedNode.href}
                target="_blank"
                rel="noopener noreferrer"
                className="dv-json-mini-btn"
                style={{ textDecoration: 'none' }}
              >
                <ExternalLink size={10} /> Open link
              </a>
            )}
            <span className="dv-status-muted">Double-click a topic to collapse/expand</span>
          </div>
        </footer>
      )}
    </div>
  );
}
