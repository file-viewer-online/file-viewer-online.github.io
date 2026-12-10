import '../styles/viewer-chrome.css';
import '../styles/json.css';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Download,
  ListTree,
  Search,
  Table2,
  X,
} from 'lucide-react';
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { FormatEncodingControls } from '../components/FormatEncodingControls';
import { getTabBlob, type ViewerProps } from '../types';
import { copyToClipboard, downloadBlob, stripExtension } from '../utils/clipboard';
import { serializeDelimited } from '../utils/csvParser';
import { decodeBuffer } from '../utils/encoding';
import { formatNumber } from '../utils/formatBytes';
import { highlightMatches } from '../utils/highlightText';
import {
  isJsonContainer,
  isJsonPlainObject,
  isJsonRawNumber,
  parseLosslessJson,
  stringifyLosslessJson,
} from '../utils/losslessJson';

type JsonMode = 'tree' | 'table' | 'code';

interface ParsedJsonResult {
  kind: 'json' | 'jsonl' | 'error';
  value: unknown;
  lines?: unknown[];
  errorMessage?: string;
}

interface FlatJsonRow {
  id: string;
  depth: number;
  keyName?: string;
  isArrayItem: boolean;
  value: unknown;
  path: string;
  rowType: 'node' | 'close';
  braceChar: string;
  hasChildren: boolean;
  expanded: boolean;
  entriesCount: number;
  isArray: boolean;
  selfMatch: boolean;
}

function parseJsonOrJsonl(raw: string): ParsedJsonResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { kind: 'error', value: null, errorMessage: 'File is empty' };
  }

  try {
    return { kind: 'json', value: parseLosslessJson(trimmed) };
  } catch (err) {
    const rawLines = trimmed
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    if (rawLines.length > 1) {
      const parsedLines: unknown[] = [];
      let allValid = true;
      for (const line of rawLines) {
        try {
          parsedLines.push(parseLosslessJson(line));
        } catch {
          allValid = false;
          break;
        }
      }
      if (allValid) {
        return { kind: 'jsonl', value: parsedLines, lines: parsedLines };
      }
    }

    const msg = err instanceof Error ? err.message : 'Invalid JSON syntax';
    return { kind: 'error', value: null, errorMessage: msg };
  }
}

function countStats(val: unknown): { nodes: number; maxDepth: number } {
  let nodes = 0;
  let maxDepth = 0;

  function walk(v: unknown, depth: number) {
    nodes += 1;
    if (depth > maxDepth) maxDepth = depth;
    if (isJsonContainer(v)) {
      if (Array.isArray(v)) {
        for (const item of v) walk(item, depth + 1);
      } else {
        for (const item of Object.values(v)) walk(item, depth + 1);
      }
    }
  }

  walk(val, 1);
  return { nodes, maxDepth };
}

function formatPathSegment(parentPath: string, seg: string, parentIsArray: boolean): string {
  if (parentIsArray) return `${parentPath}[${seg}]`;
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(seg)
    ? `${parentPath}.${seg}`
    : `${parentPath}["${seg}"]`;
}

function collectMatchedAncestors(
  root: unknown,
  queryLower: string
): Set<string> {
  const expandAncestors = new Set<string>();
  if (!queryLower) return expandAncestors;

  function walk(val: unknown, path: string, keyName?: string): boolean {
    const isObj = isJsonContainer(val);
    let matchedHere = Boolean(keyName && keyName.toLowerCase().includes(queryLower));
    if (!isObj && String(val).toLowerCase().includes(queryLower)) {
      matchedHere = true;
    }

    let childMatched = false;
    if (isObj) {
      const isArr = Array.isArray(val);
      const entries = isArr
        ? (val as unknown[]).map((v, i) => [String(i), v] as const)
        : Object.entries(val as Record<string, unknown>);
      for (const [k, v] of entries) {
        const childPath = formatPathSegment(path, k, isArr);
        if (walk(v, childPath, k)) {
          childMatched = true;
        }
      }
    }

    if (childMatched) {
      expandAncestors.add(path);
    }
    return matchedHere || childMatched;
  }

  walk(root, '$');
  return expandAncestors;
}

function flattenJsonTree(
  root: unknown,
  defaultExpandDepth: number,
  overrides: Map<string, boolean>,
  queryLower: string,
  expandAncestors: Set<string>
): { rows: FlatJsonRow[]; matchRowIndices: number[] } {
  const rows: FlatJsonRow[] = [];
  const matchRowIndices: number[] = [];

  function visit(
    val: unknown,
    path: string,
    depth: number,
    keyName: string | undefined,
    isArrayItem: boolean
  ) {
    const isObj = isJsonContainer(val);
    const isArr = Array.isArray(val);
    const entries = isObj
      ? isArr
        ? (val as unknown[]).map((v, i) => [String(i), v] as const)
        : Object.entries(val as Record<string, unknown>)
      : [];
    const hasChildren = isObj && entries.length > 0;

    const override = overrides.get(path);
    const expanded = hasChildren
      ? queryLower
        ? override !== undefined
          ? override
          : expandAncestors.has(path) || depth < defaultExpandDepth
        : override !== undefined
        ? override
        : depth < defaultExpandDepth
      : false;

    const selfMatch = Boolean(
      queryLower &&
        ((keyName && keyName.toLowerCase().includes(queryLower)) ||
          (!isObj && String(val).toLowerCase().includes(queryLower)))
    );

    const rowIdx = rows.length;
    if (selfMatch) matchRowIndices.push(rowIdx);

    rows.push({
      id: `n:${path}`,
      depth,
      keyName,
      isArrayItem,
      value: val,
      path,
      rowType: 'node',
      braceChar: isArr ? '[' : '{',
      hasChildren,
      expanded,
      entriesCount: entries.length,
      isArray: isArr,
      selfMatch,
    });

    if (hasChildren && expanded) {
      for (const [k, childVal] of entries) {
        const childPath = formatPathSegment(path, k, isArr);
        visit(childVal, childPath, depth + 1, k, isArr);
      }
      rows.push({
        id: `c:${path}`,
        depth,
        keyName: undefined,
        isArrayItem: false,
        value: null,
        path,
        rowType: 'close',
        braceChar: isArr ? ']' : '}',
        hasChildren: false,
        expanded: false,
        entriesCount: 0,
        isArray: isArr,
        selfMatch: false,
      });
    }
  }

  visit(root, '$', 0, undefined, false);
  return { rows, matchRowIndices };
}

function formatCellValue(v: unknown): string {
  if (v === null) return 'null';
  if (v === undefined) return '';
  if (isJsonRawNumber(v)) return v.raw;
  if (typeof v === 'object') return stringifyLosslessJson(v, 0);
  return String(v);
}

function serializeCopyValue(v: unknown): string {
  if (typeof v === 'string') return v;
  if (isJsonRawNumber(v)) return v.raw;
  return stringifyLosslessJson(v, 2);
}

export default function JsonViewer({
  tab,
  onChangeKind,
  onChangeEncoding,
  onNotify,
  searchInputRef,
}: ViewerProps) {
  const [mode, setMode] = useState<JsonMode>('tree');
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const [expandDepth, setExpandDepth] = useState(3);
  const [overrides, setOverrides] = useState<Map<string, boolean>>(() => new Map());
  const [selectedNode, setSelectedNode] = useState<{ path: string; value: unknown } | null>(null);
  const [downloadOpen, setDownloadOpen] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const tableScrollRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const decoded = useMemo(
    () => decodeBuffer(tab.buffer, tab.encoding),
    [tab.buffer, tab.encoding]
  );

  const parsed = useMemo(() => parseJsonOrJsonl(decoded.text), [decoded.text]);

  useEffect(() => {
    setOverrides(new Map());
    setExpandDepth(tab.size > 1_000_000 ? 2 : 3);
    setSelectedNode(null);
    setQuery('');
    setActiveMatchIdx(0);
    setMode('tree');
  }, [tab.id, tab.size]);

  useEffect(() => {
    if (!downloadOpen) return;
    const onPointer = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setDownloadOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDownloadOpen(false);
    };
    window.addEventListener('pointerdown', onPointer);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, [downloadOpen]);

  const stats = useMemo(() => {
    if (parsed.kind === 'error') return null;
    if (tab.size > 4_000_000) {
      return {
        nodes: Array.isArray(parsed.value)
          ? parsed.value.length
          : isJsonPlainObject(parsed.value)
          ? Object.keys(parsed.value).length
          : 1,
        maxDepth: 2,
      };
    }
    return countStats(parsed.value);
  }, [parsed, tab.size]);

  const getPrettyJson = useCallback(() => {
    if (parsed.kind === 'error') return decoded.text;
    return stringifyLosslessJson(parsed.value, 2);
  }, [parsed, decoded.text]);

  const tableColumns = useMemo(() => {
    if (parsed.kind === 'error' || !Array.isArray(parsed.value) || parsed.value.length === 0) {
      return null;
    }
    const items = parsed.value;
    const sample = items.slice(0, 100);
    let objCount = 0;
    for (let i = 0; i < sample.length; i += 1) {
      const item = sample[i];
      if (isJsonPlainObject(item)) objCount += 1;
    }
    if (objCount === 0 || objCount < sample.length * 0.5) return null;

    const colSet = new Set<string>();
    for (const item of sample) {
      if (isJsonPlainObject(item)) {
        for (const k of Object.keys(item)) {
          colSet.add(k);
          if (colSet.size >= 100) break;
        }
      }
      if (colSet.size >= 100) break;
    }
    const columns = Array.from(colSet);
    return columns.length > 0 ? columns : null;
  }, [parsed]);

  const buildTableRows = useCallback(() => {
    if (!tableColumns || !Array.isArray(parsed.value)) return null;
    const items = parsed.value;
    const rows = items.map((item) => {
      if (!isJsonPlainObject(item)) {
        return tableColumns.map((_, idx) => (idx === 0 ? formatCellValue(item) : ''));
      }
      return tableColumns.map((col) => formatCellValue(item[col]));
    });
    return { columns: tableColumns, rows };
  }, [tableColumns, parsed.value]);

  const tableData = useMemo(() => {
    if (mode !== 'table') return null;
    return buildTableRows();
  }, [mode, buildTableRows]);

  const queryLower = deferredQuery.trim().toLowerCase();

  const expandAncestors = useMemo(() => {
    if (!queryLower || parsed.kind === 'error' || mode !== 'tree') return new Set<string>();
    return collectMatchedAncestors(parsed.value, queryLower);
  }, [parsed.kind, parsed.value, queryLower, mode]);

  const flattened = useMemo(() => {
    if (parsed.kind === 'error' || mode !== 'tree') {
      return { rows: [] as FlatJsonRow[], matchRowIndices: [] as number[] };
    }
    return flattenJsonTree(
      parsed.value,
      expandDepth,
      overrides,
      queryLower,
      expandAncestors
    );
  }, [parsed.kind, parsed.value, mode, expandDepth, overrides, queryLower, expandAncestors]);

  const safeMatchIdx =
    flattened.matchRowIndices.length > 0
      ? Math.min(activeMatchIdx, flattened.matchRowIndices.length - 1)
      : 0;

  const filteredTableRows = useMemo(() => {
    if (!tableData) return [];
    if (!queryLower) return tableData.rows;
    return tableData.rows.filter((row) =>
      row.some((cell) => cell.toLowerCase().includes(queryLower))
    );
  }, [tableData, queryLower]);

  const treeVirtualizer = useVirtualizer({
    count: flattened.rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 26,
    overscan: 20,
  });

  const tableVirtualizer = useVirtualizer({
    count: filteredTableRows.length,
    getScrollElement: () => tableScrollRef.current,
    estimateSize: () => 33,
    overscan: 14,
  });

  useEffect(() => {
    if (mode !== 'tree' || flattened.matchRowIndices.length === 0) return;
    const rowIdx = flattened.matchRowIndices[safeMatchIdx];
    if (rowIdx !== undefined) {
      treeVirtualizer.scrollToIndex(rowIdx, { align: 'center' });
    }
  }, [mode, safeMatchIdx, flattened.matchRowIndices, treeVirtualizer]);

  const stepMatch = (delta: 1 | -1) => {
    if (flattened.matchRowIndices.length === 0) return;
    setActiveMatchIdx(
      (prev) =>
        (prev + delta + flattened.matchRowIndices.length) % flattened.matchRowIndices.length
    );
  };

  const toggleNode = useCallback((path: string, currentlyExpanded: boolean) => {
    setOverrides((prev) => {
      const next = new Map(prev);
      next.set(path, !currentlyExpanded);
      return next;
    });
  }, []);

  const applyExpandDepth = (depth: number) => {
    setExpandDepth(depth);
    setOverrides(new Map());
  };

  const copyText = (text: string, msg: string) => {
    void copyToClipboard(text).then((ok) =>
      onNotify(ok ? msg : 'Failed to copy — check clipboard permissions')
    );
  };

  const exportJson = (fmt: 'original' | 'pretty' | 'min' | 'csv') => {
    setDownloadOpen(false);
    const base = stripExtension(tab.name);
    if (fmt === 'original') {
      const payload =
        tab.encoding === 'auto'
          ? getTabBlob(tab, 'application/json;charset=utf-8')
          : decoded.text;
      downloadBlob(payload, tab.name, 'application/json;charset=utf-8');
      onNotify(`Downloaded original ${tab.name}`);
    } else if (fmt === 'pretty') {
      downloadBlob(getPrettyJson(), `${base}.pretty.json`, 'application/json;charset=utf-8');
      onNotify('Downloaded formatted JSON');
    } else if (fmt === 'min') {
      const minified =
        parsed.kind === 'error' ? decoded.text : stringifyLosslessJson(parsed.value, 0);
      downloadBlob(minified, `${base}.min.json`, 'application/json;charset=utf-8');
      onNotify('Downloaded minified JSON');
    } else {
      const built = tableData ?? buildTableRows();
      if (built) {
        const csv = serializeDelimited([built.columns, ...built.rows], ',');
        downloadBlob(csv, `${base}.csv`, 'text/csv;charset=utf-8');
        onNotify(`Downloaded ${formatNumber(built.rows.length)} rows as CSV`);
      }
    }
  };

  const activeMatchRowIdx =
    flattened.matchRowIndices.length > 0 ? flattened.matchRowIndices[safeMatchIdx] : -1;

  return (
    <div className="dv-json-wrap">
      <div className="dv-toolbar">
        <div className="dv-toolbar-group" style={{ flex: 1, minWidth: 200 }}>
          <div className="dv-segmented" role="tablist" aria-label="JSON view">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'tree'}
              className={`dv-segmented-btn ${mode === 'tree' ? 'is-active' : ''}`}
              onClick={() => setMode('tree')}
            >
              <ListTree size={13} />
              <span>Tree</span>
            </button>
            {tableColumns && (
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'table'}
                className={`dv-segmented-btn ${mode === 'table' ? 'is-active' : ''}`}
                onClick={() => setMode('table')}
              >
                <Table2 size={13} />
                <span>Table</span>
              </button>
            )}
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'code'}
              className={`dv-segmented-btn ${mode === 'code' ? 'is-active' : ''}`}
              onClick={() => setMode('code')}
            >
              <Code2 size={13} />
              <span>Raw</span>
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
              placeholder="Search keys or values…"
              aria-label="Search keys or values"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActiveMatchIdx(0);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && mode === 'tree') {
                  e.preventDefault();
                  stepMatch(e.shiftKey ? -1 : 1);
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
                  {mode === 'tree' && (
                    <span>
                      {flattened.matchRowIndices.length > 0
                        ? `${safeMatchIdx + 1}/${formatNumber(flattened.matchRowIndices.length)}`
                        : '0'}
                    </span>
                  )}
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

          {mode === 'tree' && query && flattened.matchRowIndices.length > 0 && (
            <div className="dv-toolbar-group" style={{ gap: 4 }}>
              <button
                type="button"
                className="dv-btn dv-btn--icon"
                title="Previous match (Shift+Enter)"
                aria-label="Previous match"
                onClick={() => stepMatch(-1)}
              >
                <ArrowUp size={13} />
              </button>
              <button
                type="button"
                className="dv-btn dv-btn--icon"
                title="Next match (Enter)"
                aria-label="Next match"
                onClick={() => stepMatch(1)}
              >
                <ArrowDown size={13} />
              </button>
            </div>
          )}

          {mode === 'tree' && parsed.kind !== 'error' && (
            <div className="dv-toolbar-group" style={{ gap: 4 }}>
              <button type="button" className="dv-btn" onClick={() => applyExpandDepth(99)}>
                Expand all
              </button>
              <button type="button" className="dv-btn" onClick={() => applyExpandDepth(2)}>
                Depth 2
              </button>
              <button type="button" className="dv-btn" onClick={() => applyExpandDepth(1)}>
                Collapse
              </button>
            </div>
          )}
        </div>

        <div className="dv-toolbar-group">
          {stats && (
            <span className="dv-stat-pill">
              {parsed.kind === 'jsonl'
                ? `${formatNumber(parsed.lines?.length ?? 0)} records`
                : `${formatNumber(stats.nodes)} nodes · depth ${stats.maxDepth}`}
            </span>
          )}
          <button
            type="button"
            className="dv-btn"
            onClick={() =>
              mode === 'code' || parsed.kind === 'error'
                ? copyText(decoded.text, 'Copied raw JSON')
                : copyText(getPrettyJson(), 'Copied formatted JSON')
            }
          >
            <Copy size={13} />
            <span>Copy</span>
          </button>

          <div className="dv-menu" ref={menuRef}>
            <button
              type="button"
              className="dv-btn"
              aria-haspopup="menu"
              aria-expanded={downloadOpen}
              onClick={() => setDownloadOpen((v) => !v)}
            >
              <Download size={13} />
              <span>Export</span>
              <ChevronDown size={12} />
            </button>
            {downloadOpen && (
              <div className="dv-menu-pop" role="menu">
                <button type="button" role="menuitem" onClick={() => exportJson('original')}>
                  Download original JSON
                </button>
                <button type="button" role="menuitem" onClick={() => exportJson('pretty')}>
                  Download pretty JSON
                </button>
                <button type="button" role="menuitem" onClick={() => exportJson('min')}>
                  Download minified JSON
                </button>
                {tableColumns && (
                  <button type="button" role="menuitem" onClick={() => exportJson('csv')}>
                    Download as CSV
                  </button>
                )}
              </div>
            )}
          </div>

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

      {parsed.kind === 'error' && (
        <div className="dv-banner-error">
          <span>JSON parse error: {parsed.errorMessage} (showing raw content)</span>
        </div>
      )}

      {mode === 'table' && tableData && parsed.kind !== 'error' ? (
        <div className="dv-csv-scroll" ref={tableScrollRef}>
          <div
            className="dv-csv-table-inner"
            style={{ width: 56 + tableData.columns.length * 168 }}
          >
            <div className="dv-csv-header" role="row">
              <div className="dv-csv-rownum-head">#</div>
              {tableData.columns.map((col, idx) => (
                <div
                  key={idx}
                  role="columnheader"
                  className="dv-csv-th"
                  style={{ width: 168, cursor: 'default' }}
                  title={col}
                >
                  <span className="dv-csv-th-label">{col}</span>
                </div>
              ))}
            </div>
            <div
              className="dv-csv-body"
              style={{ height: tableVirtualizer.getTotalSize() }}
            >
              {tableVirtualizer.getVirtualItems().map((vRow) => {
                const row = filteredTableRows[vRow.index];
                return (
                  <div
                    key={vRow.key}
                    role="row"
                    className={`dv-csv-row ${vRow.index % 2 === 1 ? 'is-alt' : ''}`}
                    style={{
                      height: vRow.size,
                      transform: `translateY(${vRow.start}px)`,
                    }}
                  >
                    <div className="dv-csv-rownum" style={{ cursor: 'default' }}>
                      {vRow.index + 1}
                    </div>
                    {row.map((val, cIdx) => (
                      <div
                        key={cIdx}
                        role="cell"
                        className="dv-csv-cell"
                        style={{ width: 168, cursor: 'copy' }}
                        onClick={() => {
                          if (val) copyText(val, 'Copied value');
                        }}
                        title={val ? `${val}\n(Click to copy)` : 'Empty'}
                      >
                        <span className="dv-csv-cell-text">
                          {val ? (
                            queryLower ? (
                              highlightMatches(val, query.trim())
                            ) : (
                              val
                            )
                          ) : (
                            <span className="dv-csv-empty-cell">—</span>
                          )}
                        </span>
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : (
        <div className="dv-json-scroll" ref={scrollRef}>
          {parsed.kind === 'error' ? (
            <pre className="dv-json-code">{decoded.text}</pre>
          ) : mode === 'code' ? (
            <pre className="dv-json-code">
              {queryLower ? highlightMatches(decoded.text, query.trim()) : decoded.text}
            </pre>
          ) : (
            <div
              className="dv-json-virtual-inner"
              style={{ height: treeVirtualizer.getTotalSize() }}
            >
              {treeVirtualizer.getVirtualItems().map((vRow) => {
                const row = flattened.rows[vRow.index];
                const isSelected =
                  row.rowType === 'node' && selectedNode?.path === row.path;
                const isActiveMatch = vRow.index === activeMatchRowIdx;

                return (
                  <div
                    key={vRow.key}
                    data-index={vRow.index}
                    ref={treeVirtualizer.measureElement}
                    className="dv-json-vrow"
                    style={{ transform: `translateY(${vRow.start}px)` }}
                  >
                    <div
                      className={`dv-json-row ${row.selfMatch ? 'is-match' : ''} ${
                        isSelected || isActiveMatch ? 'is-selected' : ''
                      }`}
                      style={{ paddingLeft: 6 + row.depth * 20 }}
                      onClick={() => {
                        if (row.rowType === 'node') {
                          setSelectedNode({ path: row.path, value: row.value });
                        }
                      }}
                    >
                      {row.rowType === 'close' ? (
                        <>
                          <span className="dv-json-spacer" />
                          <span className="dv-json-brace">{row.braceChar}</span>
                        </>
                      ) : (
                        <>
                          {row.hasChildren ? (
                            <button
                              type="button"
                              className="dv-json-toggle"
                              aria-label={row.expanded ? 'Collapse' : 'Expand'}
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleNode(row.path, row.expanded);
                              }}
                            >
                              {row.expanded ? (
                                <ChevronDown size={13} />
                              ) : (
                                <ChevronRight size={13} />
                              )}
                            </button>
                          ) : (
                            <span className="dv-json-spacer" />
                          )}

                          <div className="dv-json-content">
                            {row.keyName !== undefined && (
                              <>
                                <span className="dv-json-key">
                                  {row.isArrayItem
                                    ? `[${row.keyName}]`
                                    : queryLower
                                    ? highlightMatches(`"${row.keyName}"`, query.trim())
                                    : `"${row.keyName}"`}
                                </span>
                                <span className="dv-json-colon">:</span>
                              </>
                            )}

                            {isJsonContainer(row.value) ? (
                              <>
                                <span className="dv-json-brace">{row.braceChar}</span>
                                {(!row.expanded || row.entriesCount === 0) && (
                                  <>
                                    {row.entriesCount > 0 && (
                                      <span className="dv-json-meta">
                                        {row.entriesCount} {row.isArray ? 'items' : 'keys'}
                                      </span>
                                    )}
                                    <span className="dv-json-brace">
                                      {row.isArray ? ']' : '}'}
                                    </span>
                                  </>
                                )}
                              </>
                            ) : row.value === null ? (
                              <span className="dv-json-null">null</span>
                            ) : typeof row.value === 'boolean' ? (
                              <span className="dv-json-bool">{String(row.value)}</span>
                            ) : typeof row.value === 'number' || isJsonRawNumber(row.value) ? (
                              <span className="dv-json-num">
                                {queryLower
                                  ? highlightMatches(String(row.value), query.trim())
                                  : String(row.value)}
                              </span>
                            ) : (
                              <span className="dv-json-str">
                                {queryLower
                                  ? highlightMatches(`"${String(row.value)}"`, query.trim())
                                  : `"${String(row.value)}"`}
                              </span>
                            )}

                            <span className="dv-json-actions">
                              <button
                                type="button"
                                className="dv-json-mini-btn"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  copyText(row.path, `Copied ${row.path}`);
                                }}
                                title={`Copy JSONPath: ${row.path}`}
                              >
                                Path
                              </button>
                              <button
                                type="button"
                                className="dv-json-mini-btn"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  copyText(serializeCopyValue(row.value), 'Copied value');
                                }}
                                title="Copy value"
                              >
                                <Copy size={10} /> Copy
                              </button>
                            </span>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {mode === 'tree' && parsed.kind !== 'error' && (
        <footer className="dv-status-bar">
          <div className="dv-status-left">
            {selectedNode ? (
              <>
                <span className="dv-status-muted">JSONPath:</span>
                <span className="dv-status-val" title={selectedNode.path}>
                  {selectedNode.path}
                </span>
                <button
                  type="button"
                  className="dv-json-mini-btn"
                  onClick={() => copyText(selectedNode.path, `Copied ${selectedNode.path}`)}
                >
                  <Copy size={10} /> Path
                </button>
                <button
                  type="button"
                  className="dv-json-mini-btn"
                  onClick={() => copyText(serializeCopyValue(selectedNode.value), 'Copied value')}
                >
                  <Copy size={10} /> Value
                </button>
              </>
            ) : (
              <span className="dv-status-muted">
                Click any node to inspect JSONPath · Press / to search
              </span>
            )}
          </div>
          {stats && (
            <div className="dv-status-right">
              <span>{formatNumber(flattened.rows.length)} visible rows</span>
            </div>
          )}
        </footer>
      )}
    </div>
  );
}
