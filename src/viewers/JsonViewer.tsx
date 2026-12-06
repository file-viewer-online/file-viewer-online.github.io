import {
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  ListTree,
  Search,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { FormatEncodingControls } from '../components/FormatEncodingControls';
import type { ViewerProps } from '../types';
import { decodeBuffer } from '../utils/encoding';
import { formatNumber } from '../utils/formatBytes';
import { highlightMatches } from '../utils/highlightText';

type JsonMode = 'tree' | 'code';

interface ParsedJsonResult {
  kind: 'json' | 'jsonl' | 'error';
  value: unknown;
  lines?: unknown[];
  errorMessage?: string;
}

function parseJsonOrJsonl(raw: string): ParsedJsonResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { kind: 'error', value: null, errorMessage: 'File is empty' };
  }

  try {
    return { kind: 'json', value: JSON.parse(trimmed) };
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
          parsedLines.push(JSON.parse(line));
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

function nodeContainsQuery(val: unknown, queryLower: string, keyLabel?: string): boolean {
  if (!queryLower) return false;
  if (keyLabel && keyLabel.toLowerCase().includes(queryLower)) return true;

  if (val === null || typeof val !== 'object') {
    return String(val).toLowerCase().includes(queryLower);
  }

  if (Array.isArray(val)) {
    for (let i = 0; i < val.length; i += 1) {
      if (nodeContainsQuery(val[i], queryLower, `[${i}]`)) return true;
    }
    return false;
  }

  const entries = Object.entries(val as Record<string, unknown>);
  for (const [k, v] of entries) {
    if (nodeContainsQuery(v, queryLower, k)) return true;
  }
  return false;
}

function countStats(val: unknown): { nodes: number; maxDepth: number } {
  let nodes = 0;
  let maxDepth = 0;

  function walk(v: unknown, depth: number) {
    nodes += 1;
    if (depth > maxDepth) maxDepth = depth;
    if (v && typeof v === 'object') {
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

interface TreeNodeProps {
  keyName?: string;
  value: unknown;
  path: string;
  depth: number;
  defaultExpandDepth: number;
  expandVersion: number;
  queryLower: string;
  onCopy: (text: string, msg: string) => void;
}

function JsonTreeNode({
  keyName,
  value,
  path,
  depth,
  defaultExpandDepth,
  expandVersion,
  queryLower,
  onCopy,
}: TreeNodeProps) {
  const isObject = value !== null && typeof value === 'object';
  const isArray = Array.isArray(value);

  const [manualExpanded, setManualExpanded] = useState<boolean | null>(null);
  const [lastVersion, setLastVersion] = useState(expandVersion);

  if (lastVersion !== expandVersion) {
    setLastVersion(expandVersion);
    setManualExpanded(null);
  }

  const selfMatch = useMemo(() => {
    if (!queryLower) return false;
    if (keyName && keyName.toLowerCase().includes(queryLower)) return true;
    if (!isObject) return String(value).toLowerCase().includes(queryLower);
    return false;
  }, [queryLower, keyName, isObject, value]);

  const descendantMatch = useMemo(() => {
    if (!queryLower || !isObject) return false;
    return nodeContainsQuery(value, queryLower);
  }, [queryLower, isObject, value]);

  const expanded = queryLower
    ? descendantMatch || depth < defaultExpandDepth
    : manualExpanded !== null
    ? manualExpanded
    : depth < defaultExpandDepth;

  const entries = useMemo(() => {
    if (!isObject) return [];
    if (isArray) {
      return (value as unknown[]).map((v, idx) => [String(idx), v] as const);
    }
    return Object.entries(value as Record<string, unknown>);
  }, [isObject, isArray, value]);

  const renderPrimitive = () => {
    if (value === null) return <span className="dv-json-null">null</span>;
    if (typeof value === 'boolean') {
      return <span className="dv-json-bool">{String(value)}</span>;
    }
    if (typeof value === 'number') {
      return (
        <span className="dv-json-num">
          {queryLower ? highlightMatches(String(value), queryLower) : String(value)}
        </span>
      );
    }
    const text = `"${String(value)}"`;
    return (
      <span className="dv-json-str">
        {queryLower ? highlightMatches(text, queryLower) : text}
      </span>
    );
  };

  const formatPathSegment = (seg: string) =>
    isArray ? `${path}[${seg}]` : /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(seg) ? `${path}.${seg}` : `${path}["${seg}"]`;

  return (
    <div className="dv-json-node">
      <div className={`dv-json-row ${selfMatch ? 'is-match' : ''}`}>
        {isObject && entries.length > 0 ? (
          <button
            type="button"
            className="dv-json-toggle"
            aria-label={expanded ? 'Collapse' : 'Expand'}
            onClick={() => setManualExpanded(!expanded)}
          >
            {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </button>
        ) : (
          <span className="dv-json-spacer" />
        )}

        <div className="dv-json-content">
          {keyName !== undefined && (
            <>
              <span className="dv-json-key">
                {isArray ? `[${keyName}]` : `"${keyName}"`}
              </span>
              <span className="dv-json-colon">:</span>
            </>
          )}

          {isObject ? (
            <>
              <span className="dv-json-brace">{isArray ? '[' : '{'}</span>
              {(!expanded || entries.length === 0) && (
                <>
                  {entries.length > 0 && (
                    <span className="dv-json-meta">
                      {entries.length} {isArray ? 'items' : 'keys'}
                    </span>
                  )}
                  <span className="dv-json-brace">{isArray ? ']' : '}'}</span>
                </>
              )}
            </>
          ) : (
            renderPrimitive()
          )}

          <span className="dv-json-actions">
            <button
              type="button"
              className="dv-json-mini-btn"
              onClick={() => onCopy(path, `Copied ${path}`)}
              title={`Copy JSONPath: ${path}`}
            >
              Path
            </button>
            <button
              type="button"
              className="dv-json-mini-btn"
              onClick={() =>
                onCopy(
                  typeof value === 'string' ? value : JSON.stringify(value, null, 2),
                  'Copied value'
                )
              }
              title="Copy value"
            >
              <Copy size={10} /> Copy
            </button>
          </span>
        </div>
      </div>

      {isObject && expanded && entries.length > 0 && (
        <>
          <div className="dv-json-children">
            {entries.map(([k, v]) => (
              <JsonTreeNode
                key={k}
                keyName={k}
                value={v}
                path={formatPathSegment(k)}
                depth={depth + 1}
                defaultExpandDepth={defaultExpandDepth}
                expandVersion={expandVersion}
                queryLower={queryLower}
                onCopy={onCopy}
              />
            ))}
          </div>
          <div className="dv-json-row">
            <span className="dv-json-spacer" />
            <span className="dv-json-brace">{isArray ? ']' : '}'}</span>
          </div>
        </>
      )}
    </div>
  );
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
  const [expandDepth, setExpandDepth] = useState(3);
  const [expandVersion, setExpandVersion] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);

  const decoded = useMemo(
    () => decodeBuffer(tab.buffer, tab.encoding),
    [tab.buffer, tab.encoding]
  );

  const parsed = useMemo(() => parseJsonOrJsonl(decoded.text), [decoded.text]);

  const stats = useMemo(() => {
    if (parsed.kind === 'error') return null;
    return countStats(parsed.value);
  }, [parsed]);

  const prettyText = useMemo(() => {
    if (parsed.kind === 'error') return decoded.text;
    return JSON.stringify(parsed.value, null, 2);
  }, [parsed, decoded.text]);

  const copyText = (text: string, msg: string) => {
    navigator.clipboard.writeText(text).then(
      () => onNotify(msg),
      () => onNotify('Failed to copy — check clipboard permissions')
    );
  };

  const applyExpandDepth = (depth: number) => {
    setExpandDepth(depth);
    setExpandVersion((v) => v + 1);
  };

  const queryLower = query.trim().toLowerCase();

  useEffect(() => {
    if (!queryLower || mode !== 'tree') return;
    const match = scrollRef.current?.querySelector('.dv-json-row.is-match');
    match?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [queryLower, mode]);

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
              onChange={(e) => setQuery(e.target.value)}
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
            onClick={() => copyText(prettyText, 'Copied formatted JSON')}
          >
            <Copy size={13} />
            <span>Copy</span>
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

      {parsed.kind === 'error' && (
        <div className="dv-banner-error">
          <span>JSON parse error: {parsed.errorMessage} (showing raw content)</span>
        </div>
      )}

      <div className="dv-json-scroll" ref={scrollRef}>
        {parsed.kind === 'error' ? (
          <pre className="dv-json-code">{decoded.text}</pre>
        ) : mode === 'code' ? (
          <pre className="dv-json-code">
            {queryLower ? highlightMatches(prettyText, query.trim()) : prettyText}
          </pre>
        ) : parsed.kind === 'jsonl' && parsed.lines ? (
          <div className="dv-jsonl-list">
            {parsed.lines.map((item, idx) => {
              if (queryLower && !nodeContainsQuery(item, queryLower)) {
                return null;
              }
              return (
                <div key={idx} className="dv-jsonl-card">
                  <div className="dv-jsonl-card-head">
                    <span>Record #{idx + 1}</span>
                    <button
                      type="button"
                      className="dv-json-mini-btn"
                      onClick={() => copyText(JSON.stringify(item, null, 2), `Copied record #${idx + 1}`)}
                    >
                      <Copy size={10} /> Copy
                    </button>
                  </div>
                  <div className="dv-jsonl-card-body dv-json-tree">
                    <JsonTreeNode
                      value={item}
                      path={`$[${idx}]`}
                      depth={0}
                      defaultExpandDepth={expandDepth}
                      expandVersion={expandVersion}
                      queryLower={queryLower}
                      onCopy={copyText}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="dv-json-tree">
            <JsonTreeNode
              value={parsed.value}
              path="$"
              depth={0}
              defaultExpandDepth={expandDepth}
              expandVersion={expandVersion}
              queryLower={queryLower}
              onCopy={copyText}
            />
          </div>
        )}
      </div>
    </div>
  );
}
