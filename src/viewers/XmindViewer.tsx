import '../styles/viewer-chrome.css';
import '../styles/media.css';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Copy,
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
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ViewerProps } from '../types';
import { copyToClipboard, downloadBlob, stripExtension } from '../utils/clipboard';
import { formatBytes, formatNumber } from '../utils/formatBytes';
import { highlightMatches } from '../utils/highlightText';
import {
  parseXmindBuffer,
  xmindSheetToMarkdown,
  type XmindNode,
  type XmindSheet,
} from '../utils/xmindParser';
import { usePinchPan } from '../utils/usePinchPan';

interface LayoutNode {
  node: XmindNode;
  depth: number;
  branchIdx: number;
  parentId: string | null;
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
  edges: Array<{ from: LayoutNode; to: LayoutNode; branchIdx: number }>;
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  nodeById: Map<string, LayoutNode>;
} {
  const V_GAP = 16;
  const H_GAP = 54;

  const buildTree = (
    node: XmindNode,
    depth: number,
    branchIdx: number,
    parentId: string | null
  ): LayoutNode => {
    const collapsed = collapsedIds.has(node.id);
    const kids = collapsed
      ? []
      : node.children.map((ch, idx) =>
          buildTree(ch, depth + 1, depth === 0 ? idx % 6 : branchIdx, node.id)
        );
    const height = depth === 0 ? 42 : 34;
    const width = estimateNodeWidth(node.title, depth);
    const kidsHeight =
      kids.length === 0
        ? height
        : kids.reduce((sum, c) => sum + c.subtreeHeight, 0) + (kids.length - 1) * V_GAP;

    return {
      node,
      depth,
      branchIdx,
      parentId,
      x: 0,
      y: 0,
      width,
      height,
      subtreeHeight: Math.max(height, kidsHeight),
      collapsed,
      children: kids,
    };
  };

  const tree = buildTree(root, 0, 0, null);
  const flatNodes: LayoutNode[] = [];
  const edges: Array<{ from: LayoutNode; to: LayoutNode; branchIdx: number }> = [];
  const nodeById = new Map<string, LayoutNode>();

  const assignCoords = (ln: LayoutNode, x: number, topY: number) => {
    ln.x = x;
    ln.y = topY + (ln.subtreeHeight - ln.height) / 2;
    flatNodes.push(ln);
    nodeById.set(ln.node.id, ln);

    let childTop = topY;
    for (const child of ln.children) {
      edges.push({ from: ln, to: child, branchIdx: child.branchIdx });
      assignCoords(child, x + ln.width + H_GAP, childTop);
      childTop += child.subtreeHeight + V_GAP;
    }
  };

  assignCoords(tree, 40, 40);

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of flatNodes) {
    if (n.x < minX) minX = n.x;
    if (n.y < minY) minY = n.y;
    if (n.x + n.width > maxX) maxX = n.x + n.width;
    if (n.y + n.height > maxY) maxY = n.y + n.height;
  }

  return {
    nodes: flatNodes,
    edges,
    nodeById,
    bounds: {
      minX: Number.isFinite(minX) ? minX : 0,
      minY: Number.isFinite(minY) ? minY : 0,
      maxX: Number.isFinite(maxX) ? maxX : 400,
      maxY: Number.isFinite(maxY) ? maxY : 300,
    },
  };
}

function countTopics(node: XmindNode): number {
  return 1 + node.children.reduce((acc, ch) => acc + countTopics(ch), 0);
}

const BRANCH_HEX = ['#126bcf', '#0f766e', '#0b7a3e', '#b45309', '#c2410c', '#475569'] as const;

export default function XmindViewer({ tab, onNotify, searchInputRef }: ViewerProps) {
  const [sheets, setSheets] = useState<XmindSheet[]>([]);
  const [activeIdx, setActiveIdx] = useState(0);
  const [mode, setMode] = useState<'map' | 'outline'>('map');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  const [selectedNode, setSelectedNode] = useState<XmindNode | null>(null);
  const [query, setQuery] = useState('');
  const [matchIdx, setMatchIdx] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 20, y: 20 });

  const stageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setActiveIdx(0);
    setCollapsedIds(new Set());
    setSelectedNode(null);
    setQuery('');
    setMatchIdx(0);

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

  // Full tree index for parent/sibling navigation and full-tree search
  const treeIndex = useMemo(() => {
    const parentById = new Map<string, XmindNode | null>();
    const nodeMap = new Map<string, XmindNode>();
    const flatAll: Array<{ node: XmindNode; ancestors: string[]; depth: number }> = [];

    if (activeSheet) {
      const walk = (n: XmindNode, parent: XmindNode | null, anc: string[], depth: number) => {
        parentById.set(n.id, parent);
        nodeMap.set(n.id, n);
        flatAll.push({ node: n, ancestors: anc, depth });
        for (const ch of n.children) {
          walk(ch, n, [...anc, n.id], depth + 1);
        }
      };
      walk(activeSheet.root, null, [], 0);
    }

    return { parentById, nodeMap, flatAll };
  }, [activeSheet]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return treeIndex.flatAll.filter(
      (item) =>
        item.node.title.toLowerCase().includes(q) ||
        (item.node.notes?.toLowerCase().includes(q) ?? false) ||
        (item.node.labels?.some((l) => l.toLowerCase().includes(q)) ?? false)
    );
  }, [treeIndex, query]);

  const layout = useMemo(() => {
    if (!activeSheet) return null;
    return layoutMindMap(activeSheet.root, collapsedIds);
  }, [activeSheet, collapsedIds]);

  const centerOnNode = useCallback(
    (nodeId: string) => {
      const stage = stageRef.current;
      if (!stage || !layout) return;
      const item = layout.nodeById.get(nodeId);
      if (!item) return;
      const rect = stage.getBoundingClientRect();
      setPan({
        x: rect.width / 2 - (item.x + item.width / 2) * zoom,
        y: rect.height / 2 - (item.y + item.height / 2) * zoom,
      });
    },
    [layout, zoom]
  );

  const fitToStage = useCallback(() => {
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
  }, [layout]);

  useEffect(() => {
    if (!loading && activeSheet && mode === 'map') {
      const id = window.setTimeout(fitToStage, 20);
      return () => window.clearTimeout(id);
    }
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, activeIdx, mode]);

  const jumpToMatch = useCallback(
    (idx: number) => {
      if (matches.length === 0) return;
      const safe = ((idx % matches.length) + matches.length) % matches.length;
      setMatchIdx(safe);
      const hit = matches[safe];
      setSelectedNode(hit.node);
      if (hit.ancestors.length > 0) {
        setCollapsedIds((prev) => {
          const next = new Set(prev);
          let changed = false;
          for (const aid of hit.ancestors) {
            if (next.delete(aid)) changed = true;
          }
          return changed ? next : prev;
        });
      }
      window.setTimeout(() => centerOnNode(hit.node.id), 20);
    },
    [matches, centerOnNode]
  );

  const applyDepthPreset = (maxOpenDepth: number | null) => {
    if (maxOpenDepth === null) {
      setCollapsedIds(new Set());
    } else {
      const next = new Set<string>();
      for (const item of treeIndex.flatAll) {
        if (item.depth === maxOpenDepth && item.node.children.length > 0) {
          next.add(item.node.id);
        }
      }
      setCollapsedIds(next);
    }
    window.setTimeout(fitToStage, 25);
  };

  const toggleCollapse = (id: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Keyboard navigation across mind-map topics
  useEffect(() => {
    if (mode !== 'map' || !activeSheet) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        fitToStage();
        return;
      }

      const current = selectedNode ?? activeSheet.root;
      if (e.key === ' ') {
        e.preventDefault();
        if (current.children.length > 0) toggleCollapse(current.id);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (current.children.length === 0) return;
        if (collapsedIds.has(current.id)) {
          toggleCollapse(current.id);
        } else {
          setSelectedNode(current.children[0]);
        }
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        const p = treeIndex.parentById.get(current.id);
        if (p) setSelectedNode(p);
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const p = treeIndex.parentById.get(current.id);
        if (!p) return;
        const siblings = p.children;
        const pos = siblings.findIndex((s) => s.id === current.id);
        if (pos === -1) return;
        const nextPos = e.key === 'ArrowDown'
          ? Math.min(siblings.length - 1, pos + 1)
          : Math.max(0, pos - 1);
        setSelectedNode(siblings[nextPos]);
      } else if (e.key === 'c' || e.key === 'C') {
        const md = xmindSheetToMarkdown({
          id: current.id,
          title: current.title,
          root: current,
        });
        void copyToClipboard(md).then((ok) =>
          onNotify(ok ? `Copied "${current.title}" subtree as Markdown` : 'Copy failed', ok ? 'info' : 'warn')
        );
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, activeSheet, selectedNode, collapsedIds, treeIndex, fitToStage, onNotify]);

  const buildStandaloneSvg = (): { svg: string; width: number; height: number } | null => {
    if (!layout) return null;
    const pad = 40;
    const w = Math.ceil(layout.bounds.maxX - layout.bounds.minX + pad * 2);
    const h = Math.ceil(layout.bounds.maxY - layout.bounds.minY + pad * 2);
    const ox = -layout.bounds.minX + pad;
    const oy = -layout.bounds.minY + pad;

    const escapeXml = (s: string) =>
      s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

    const edgePaths = layout.edges
      .map(({ from, to, branchIdx }) => {
        const x1 = from.x + from.width + ox;
        const y1 = from.y + from.height / 2 + oy;
        const x2 = to.x + ox;
        const y2 = to.y + to.height / 2 + oy;
        const cx = (x1 + x2) / 2;
        const stroke = BRANCH_HEX[branchIdx % BRANCH_HEX.length];
        return `<path d="M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}" fill="none" stroke="${stroke}" stroke-width="1.8" stroke-opacity="0.72"/>`;
      })
      .join('');

    const nodeEls = layout.nodes
      .map((item) => {
        const x = item.x + ox;
        const y = item.y + oy;
        const isRoot = item.depth === 0;
        const stroke = isRoot ? '#126bcf' : BRANCH_HEX[item.branchIdx % BRANCH_HEX.length];
        const fill = isRoot ? '#126bcf' : '#ffffff';
        const textFill = isRoot ? '#ffffff' : '#16181d';
        const label = escapeXml(truncateLabel(item.node.title, item.width));
        return `<g transform="translate(${x}, ${y})"><rect width="${item.width}" height="${item.height}" rx="${
          isRoot ? 10 : 7
        }" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/><text x="${
          item.width / 2
        }" y="${item.height / 2 + 4.5}" text-anchor="middle" fill="${textFill}" font-family="system-ui, sans-serif" font-size="${
          isRoot ? 14 : 12.5
        }" font-weight="${isRoot ? 650 : 500}">${label}</text></g>`;
      })
      .join('');

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="100%" height="100%" fill="#ffffff"/>${edgePaths}${nodeEls}</svg>`;
    return { svg, width: w, height: h };
  };

  const handleExportSvg = () => {
    const built = buildStandaloneSvg();
    if (!built) return;
    const outName = `${stripExtension(tab.name)}.svg`;
    downloadBlob(built.svg, outName, 'image/svg+xml;charset=utf-8');
    onNotify(`Exported mind map to ${outName}`);
  };

  const handleExportPng = () => {
    const built = buildStandaloneSvg();
    if (!built) return;
    const url = URL.createObjectURL(new Blob([built.svg], { type: 'image/svg+xml;charset=utf-8' }));
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(2, Math.max(1, Math.floor(4096 / Math.max(built.width, built.height))));
      const canvas = document.createElement('canvas');
      canvas.width = built.width * scale;
      canvas.height = built.height * scale;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0);
        canvas.toBlob((blob) => {
          if (blob) {
            const outName = `${stripExtension(tab.name)}.png`;
            downloadBlob(blob, outName, 'image/png');
            onNotify(`Exported mind map PNG as ${outName}`);
          }
        }, 'image/png');
      }
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  const handleExportMd = () => {
    if (!activeSheet) return;
    const md = xmindSheetToMarkdown(activeSheet);
    const outName = `${stripExtension(tab.name)}.md`;
    downloadBlob(md, outName, 'text/markdown;charset=utf-8');
    onNotify(`Exported outline to ${outName}`);
  };

  const q = query.trim().toLowerCase();
  const activeMatchNodeId = matches[matchIdx]?.node.id;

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

  const xmPinchHandlers = usePinchPan({
    scale: zoom,
    pan,
    minScale: 0.25,
    maxScale: 2.6,
    canSingleFingerPan: true,
    origin: 'top-left',
    shouldIgnoreTarget: (target) =>
      target instanceof HTMLElement && Boolean(target.closest('[data-xm-node]')),
    onChange: (nextScale, nextPan, fromPinch) => {
      if (fromPinch) {
        setZoom(Number(nextScale.toFixed(2)));
      }
      setPan(nextPan);
    },
    onDoubleTap: (clientX, clientY, rect) => {
      const targetZoom = zoom > 1.3 ? 1 : 1.7;
      const ratio = targetZoom / zoom;
      const relX = clientX - rect.left;
      const relY = clientY - rect.top;
      setZoom(targetZoom);
      setPan({
        x: relX - (relX - pan.x) * ratio,
        y: relY - (relY - pan.y) * ratio,
      });
    },
  });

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

          <div className="dv-segmented" role="group" aria-label="Expand depth">
            <button
              type="button"
              className="dv-segmented-btn"
              onClick={() => applyDepthPreset(1)}
              title="Show 1 level of branches"
            >
              L1
            </button>
            <button
              type="button"
              className="dv-segmented-btn"
              onClick={() => applyDepthPreset(2)}
              title="Show 2 levels of branches"
            >
              L2
            </button>
            <button
              type="button"
              className="dv-segmented-btn"
              onClick={() => applyDepthPreset(null)}
              title="Expand all topics"
            >
              All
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
              <button type="button" className="dv-btn" onClick={fitToStage} title="Fit mind map (F)">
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
              onChange={(e) => {
                setQuery(e.target.value);
                setMatchIdx(0);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  jumpToMatch(matchIdx + (e.shiftKey ? -1 : 1));
                } else if (e.key === 'Escape' && query) {
                  e.stopPropagation();
                  setQuery('');
                }
              }}
            />
            {!query && <kbd className="dv-search-kbd">/</kbd>}
            <span className="dv-search-meta">
              {query && (
                <>
                  <span>
                    {matches.length > 0 ? `${matchIdx + 1}/${matches.length}` : '0'}
                  </span>
                  <button
                    type="button"
                    className="dv-search-clear"
                    aria-label="Clear search"
                    onClick={() => setQuery('')}
                  >
                    <X size={12} />
                  </button>
                </>
              )}
            </span>
          </div>

          {query && matches.length > 0 && (
            <div className="dv-toolbar-group" style={{ gap: 4 }}>
              <button
                type="button"
                className="dv-btn dv-btn--icon"
                onClick={() => jumpToMatch(matchIdx - 1)}
                title="Previous match (Shift+Enter)"
              >
                <ArrowUp size={13} />
              </button>
              <button
                type="button"
                className="dv-btn dv-btn--icon"
                onClick={() => jumpToMatch(matchIdx + 1)}
                title="Next match (Enter)"
              >
                <ArrowDown size={13} />
              </button>
            </div>
          )}
        </div>

        <div className="dv-toolbar-group">
          <span className="dv-stat-pill">
            {formatNumber(topicCount)} topics · {formatBytes(tab.size)}
          </span>
          <button type="button" className="dv-btn" onClick={handleExportSvg}>
            <Download size={13} />
            <span>SVG</span>
          </button>
          <button type="button" className="dv-btn" onClick={handleExportPng}>
            <Download size={13} />
            <span>PNG</span>
          </button>
          <button type="button" className="dv-btn" onClick={handleExportMd}>
            <Download size={13} />
            <span>MD</span>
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
            setZoom((z) => Math.min(2.6, Math.max(0.25, Number((z * factor).toFixed(2)))));
          }}
          onPointerDown={xmPinchHandlers.onPointerDown}
          onPointerMove={xmPinchHandlers.onPointerMove}
          onPointerUp={xmPinchHandlers.onPointerUp}
          onPointerCancel={xmPinchHandlers.onPointerCancel}
        >
          {layout && (
            <svg className="dv-xm-svg" width="100%" height="100%">
              <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
                {layout.edges.map(({ from, to, branchIdx }) => {
                  const x1 = from.x + from.width;
                  const y1 = from.y + from.height / 2;
                  const x2 = to.x;
                  const y2 = to.y + to.height / 2;
                  const cx = (x1 + x2) / 2;
                  return (
                    <path
                      key={`${from.node.id}-${to.node.id}`}
                      d={`M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`}
                      className={`dv-xm-edge branch-${branchIdx}`}
                    />
                  );
                })}

                {layout.nodes.map((item) => {
                  const isMatch = q
                    ? item.node.title.toLowerCase().includes(q) ||
                      (item.node.notes?.toLowerCase().includes(q) ?? false)
                    : false;
                  const isActiveHit = activeMatchNodeId === item.node.id;
                  const isSel = selectedNode?.id === item.node.id;
                  const hasKids = item.node.children.length > 0;
                  const label = truncateLabel(item.node.title, item.width);

                  return (
                    <g
                      key={item.node.id}
                      data-xm-node="true"
                      transform={`translate(${item.x}, ${item.y})`}
                      className={`dv-xm-node depth-${Math.min(item.depth, 3)} branch-${item.branchIdx} ${
                        isSel || isActiveHit ? 'is-selected' : ''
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

      {!loading && activeSheet && (
        <footer className="dv-status-bar">
          <div className="dv-status-left">
            {selectedNode ? (
              <>
                <span className="dv-status-val" title={selectedNode.title}>
                  {selectedNode.title}
                </span>
                <button
                  type="button"
                  className="dv-json-mini-btn"
                  onClick={() => {
                    const md = xmindSheetToMarkdown({
                      id: selectedNode.id,
                      title: selectedNode.title,
                      root: selectedNode,
                    });
                    void copyToClipboard(md).then((ok) =>
                      onNotify(ok ? 'Copied branch Markdown' : 'Copy failed', ok ? 'info' : 'warn')
                    );
                  }}
                >
                  <Copy size={10} /> Branch MD
                </button>
                {selectedNode.href && (
                  <a
                    href={selectedNode.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="dv-json-mini-btn"
                    style={{ textDecoration: 'none' }}
                    title={selectedNode.href}
                  >
                    <ExternalLink size={10} /> Open
                  </a>
                )}
                {selectedNode.labels && selectedNode.labels.length > 0 && (
                  <span className="dv-status-muted">[{selectedNode.labels.join(', ')}]</span>
                )}
                {selectedNode.notes && (
                  <span className="dv-status-muted dv-xm-status-note" title={selectedNode.notes}>
                    · {selectedNode.notes}
                  </span>
                )}
              </>
            ) : (
              <span className="dv-status-muted">
                Click a topic to select · Double-click to expand or collapse
              </span>
            )}
          </div>
          <div className="dv-status-right dv-hide-mobile">
            <span className="dv-status-muted">
              {mode === 'map'
                ? 'Arrows move · Space collapse · Double-click expand · C copy branch'
                : 'Click topic to select · / to search'}
            </span>
          </div>
        </footer>
      )}
    </div>
  );
}
