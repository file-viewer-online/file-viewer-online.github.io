import '../styles/viewer-chrome.css';
import '../styles/media.css';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ArrowDown, ArrowUp, Code2, Copy, Download, Globe, Search, Terminal, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ViewerProps } from '../types';
import { copyToClipboard, downloadBlob, stripExtension } from '../utils/clipboard';
import { serializeDelimited } from '../utils/csvParser';
import { decodeBuffer } from '../utils/encoding';
import { formatBytes, formatNumber } from '../utils/formatBytes';
import {
  buildCurlCommand,
  buildFetchSnippet,
  parseHarDocument,
  type ParsedHarEntry,
} from '../utils/harUtils';
import { hljs } from '../utils/hljs';
import { tryFormatLosslessJson } from '../utils/losslessJson';

type ResourceFilter = 'all' | 'xhr' | 'document' | 'script' | 'stylesheet' | 'image' | 'font' | 'other';
type SortField = 'idx' | 'status' | 'size' | 'time';

function formatMaybeJson(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
    return tryFormatLosslessJson(trimmed, 2) ?? raw;
  }
  return raw;
}

function tryHighlightBody(body: string, mimeType: string): string | null {
  if (!body || body.length > 150_000) return null;
  const formatted = formatMaybeJson(body);
  const m = mimeType.toLowerCase();
  const lang = m.includes('json') || formatted.trimStart().startsWith('{') || formatted.trimStart().startsWith('[')
    ? 'json'
    : m.includes('html') || m.includes('xml')
    ? 'xml'
    : m.includes('javascript')
    ? 'javascript'
    : m.includes('css')
    ? 'css'
    : '';
  if (!lang || !hljs.getLanguage(lang)) return null;
  try {
    return hljs.highlight(formatted, { language: lang }).value;
  } catch {
    return null;
  }
}

export default function HarViewer({ tab, onNotify, searchInputRef }: ViewerProps) {
  const [mode, setMode] = useState<'network' | 'raw'>('network');
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | '2xx' | '3xx' | '4xx' | '5xx'>('all');
  const [typeFilter, setTypeFilter] = useState<ResourceFilter>('all');
  const [sortField, setSortField] = useState<SortField>('idx');
  const [sortAsc, setSortAsc] = useState(true);
  const [selectedEntry, setSelectedEntry] = useState<ParsedHarEntry | null>(null);
  const [drawerTab, setDrawerTab] = useState<'headers' | 'payload' | 'response' | 'timings'>('headers');

  const scrollRef = useRef<HTMLDivElement>(null);

  const decoded = useMemo(
    () => decodeBuffer(tab.buffer, tab.encoding),
    [tab.buffer, tab.encoding]
  );

  const { entries, totalSpanMs, error } = useMemo(
    () => parseHarDocument(decoded.text),
    [decoded.text]
  );

  useEffect(() => {
    setSelectedEntry(null);
    setQuery('');
    setStatusFilter('all');
    setTypeFilter('all');
    setSortField('idx');
    setSortAsc(true);
  }, [tab.id]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = entries.filter((e) => {
      if (statusFilter === '2xx' && (e.status < 200 || e.status >= 300)) return false;
      if (statusFilter === '3xx' && (e.status < 300 || e.status >= 400)) return false;
      if (statusFilter === '4xx' && (e.status < 400 || e.status >= 500)) return false;
      if (statusFilter === '5xx' && e.status < 500) return false;

      if (typeFilter !== 'all') {
        const known = new Set(['xhr', 'fetch', 'document', 'script', 'stylesheet', 'image', 'font']);
        const normType = e.resourceType === 'fetch' ? 'xhr' : e.resourceType;
        if (typeFilter === 'other') {
          if (known.has(e.resourceType)) return false;
        } else if (normType !== typeFilter) {
          return false;
        }
      }

      if (!q) return true;
      return `${e.method} ${e.url} ${e.status} ${e.resourceType}`.toLowerCase().includes(q);
    });

    const sorted = [...list].sort((a, b) => {
      let cmp = 0;
      if (sortField === 'idx') cmp = a.idx - b.idx;
      else if (sortField === 'status') cmp = a.status - b.status;
      else if (sortField === 'size') cmp = a.size - b.size;
      else cmp = a.timeMs - b.timeMs;
      return sortAsc ? cmp : -cmp;
    });
    return sorted;
  }, [entries, query, statusFilter, typeFilter, sortField, sortAsc]);

  const summary = useMemo(() => {
    const failed = filtered.filter((e) => e.status >= 400 || e.status === 0).length;
    const totalTransfer = filtered.reduce((acc, e) => acc + e.size, 0);
    const slowestMs = filtered.reduce((acc, e) => Math.max(acc, e.timeMs), 0);
    return { failed, totalTransfer, slowestMs };
  }, [filtered]);

  const toggleSort = (field: SortField) => {
    if (sortField === field) setSortAsc((v) => !v);
    else {
      setSortField(field);
      setSortAsc(field === 'idx');
    }
  };

  const renderSortIcon = (field: SortField) => {
    if (sortField !== field) return null;
    return sortAsc ? <ArrowUp size={11} /> : <ArrowDown size={11} />;
  };

  const rowVirtualizer = useVirtualizer({
    count: filtered.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 34,
    overscan: 16,
  });

  const handleExportCsv = () => {
    const rows = [
      ['#', 'Method', 'Status', 'Type', 'Domain', 'Path', 'Size (B)', 'Start (ms)', 'Time (ms)', 'URL'],
      ...filtered.map((e) => [
        String(e.idx),
        e.method,
        String(e.status),
        e.resourceType,
        e.domain,
        e.path,
        String(e.size),
        String(Math.round(e.startOffsetMs)),
        String(Math.round(e.timeMs)),
        e.url,
      ]),
    ];
    const outName = `${stripExtension(tab.name)}-requests.csv`;
    downloadBlob(serializeDelimited(rows, ','), outName, 'text/csv;charset=utf-8');
    onNotify(`Exported ${filtered.length} requests to ${outName}`);
  };

  const highlightedResponse = useMemo(
    () =>
      selectedEntry
        ? tryHighlightBody(selectedEntry.resBody, selectedEntry.mimeType)
        : null,
    [selectedEntry]
  );

  const inlineImageDataUri = useMemo(() => {
    if (!selectedEntry) return null;
    if (!selectedEntry.mimeType.toLowerCase().startsWith('image/') || !selectedEntry.resBody) {
      return null;
    }
    if (selectedEntry.resEncoding === 'base64') {
      return `data:${selectedEntry.mimeType};base64,${selectedEntry.resBody}`;
    }
    return null;
  }, [selectedEntry]);

  return (
    <div className="dv-har-wrap">
      <div className="dv-toolbar">
        <div className="dv-toolbar-group" style={{ flex: 1, minWidth: 200 }}>
          <div className="dv-segmented" role="tablist" aria-label="HAR view">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'network'}
              className={`dv-segmented-btn ${mode === 'network' ? 'is-active' : ''}`}
              onClick={() => setMode('network')}
            >
              <Globe size={13} />
              <span>Network</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'raw'}
              className={`dv-segmented-btn ${mode === 'raw' ? 'is-active' : ''}`}
              onClick={() => setMode('raw')}
            >
              <Code2 size={13} />
              <span>Raw JSON</span>
            </button>
          </div>

          {mode === 'network' && (
            <>
              <div className="dv-segmented" role="group" aria-label="Status filter">
                {(['all', '2xx', '3xx', '4xx', '5xx'] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    className={`dv-segmented-btn ${statusFilter === s ? 'is-active' : ''}`}
                    onClick={() => setStatusFilter(s)}
                  >
                    {s.toUpperCase()}
                  </button>
                ))}
              </div>

              <div className="dv-segmented" role="group" aria-label="Resource type filter">
                {(['all', 'xhr', 'document', 'script', 'stylesheet', 'image', 'font', 'other'] as ResourceFilter[]).map((t) => (
                  <button
                    key={t}
                    type="button"
                    className={`dv-segmented-btn ${typeFilter === t ? 'is-active' : ''}`}
                    onClick={() => setTypeFilter(t)}
                  >
                    {t === 'all'
                      ? 'All'
                      : t === 'document'
                      ? 'Doc'
                      : t === 'script'
                      ? 'JS'
                      : t === 'stylesheet'
                      ? 'CSS'
                      : t === 'image'
                      ? 'Img'
                      : t === 'font'
                      ? 'Font'
                      : t === 'xhr'
                      ? 'XHR'
                      : 'Other'}
                  </button>
                ))}
              </div>

              <div className="dv-search-box">
                <span className="dv-search-icon" aria-hidden="true">
                  <Search size={13} />
                </span>
                <input
                  ref={searchInputRef}
                  type="text"
                  className="dv-search-input"
                  placeholder="Filter URL, method, type…"
                  aria-label="Filter HAR requests"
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
                    <>
                      <span>{formatNumber(filtered.length)}</span>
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
            </>
          )}
        </div>

        <div className="dv-toolbar-group">
          <span className="dv-stat-pill">
            {formatNumber(filtered.length)} / {formatNumber(entries.length)} req · {formatBytes(tab.size)}
          </span>
          <button type="button" className="dv-btn" onClick={handleExportCsv}>
            <Download size={13} />
            <span>CSV</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="dv-banner-error">
          <span>{error}</span>
        </div>
      )}

      {mode === 'raw' ? (
        <div className="dv-record-scroll">
          <pre className="dv-raw-paper">{decoded.text}</pre>
        </div>
      ) : (
        <div className="dv-har-main">
          <div className="dv-har-scroll" ref={scrollRef}>
            <div className="dv-har-head">
              <button type="button" className="dv-har-th" style={{ width: 46 }} onClick={() => toggleSort('idx')}>
                # {renderSortIcon('idx')}
              </button>
              <button type="button" className="dv-har-th" style={{ width: 64 }} onClick={() => toggleSort('status')}>
                Status {renderSortIcon('status')}
              </button>
              <span style={{ width: 62 }}>Method</span>
              <span style={{ flex: 1, minWidth: 160 }}>URL Path</span>
              <span style={{ width: 130 }}>Domain</span>
              <span style={{ width: 72 }}>Type</span>
              <button type="button" className="dv-har-th is-right" style={{ width: 78 }} onClick={() => toggleSort('size')}>
                Size {renderSortIcon('size')}
              </button>
              <button type="button" className="dv-har-th is-right" style={{ width: 180 }} onClick={() => toggleSort('time')}>
                Waterfall ({Math.round(totalSpanMs)} ms) {renderSortIcon('time')}
              </button>
            </div>

            {filtered.length === 0 ? (
              <div className="dv-state-box" style={{ minHeight: 200 }}>
                <p>No network requests match your filter.</p>
              </div>
            ) : (
              <div className="dv-har-body" style={{ height: rowVirtualizer.getTotalSize() }}>
                {rowVirtualizer.getVirtualItems().map((vRow) => {
                  const e = filtered[vRow.index];
                  if (!e) return null;
                  const statusCls =
                    e.status >= 500
                      ? 'is-5xx'
                      : e.status >= 400 || e.status === 0
                      ? 'is-4xx'
                      : e.status >= 300
                      ? 'is-3xx'
                      : 'is-2xx';

                  const leftPct = Math.min(96, Math.max(0, (e.startOffsetMs / totalSpanMs) * 100));
                  const widthPct = Math.min(100 - leftPct, Math.max(2, (e.timeMs / totalSpanMs) * 100));
                  const phaseTotal = Math.max(
                    0.1,
                    e.timings.dns + e.timings.connect + e.timings.ssl + e.timings.wait + e.timings.receive + e.timings.blocked + e.timings.send
                  );
                  const connW = ((e.timings.dns + e.timings.connect + e.timings.ssl) / phaseTotal) * 100;
                  const waitW = (e.timings.wait / phaseTotal) * 100;
                  const recvW = Math.max(0, 100 - connW - waitW);

                  return (
                    <div
                      key={vRow.key}
                      className={`dv-har-row ${selectedEntry?.idx === e.idx ? 'is-selected' : ''}`}
                      style={{
                        height: vRow.size,
                        transform: `translateY(${vRow.start}px)`,
                      }}
                      onClick={() => setSelectedEntry(e)}
                    >
                      <span className="dv-har-cell is-mono" style={{ width: 46, color: 'var(--text-muted)' }}>
                        {e.idx}
                      </span>
                      <span className={`dv-har-cell is-mono dv-har-status ${statusCls}`} style={{ width: 64 }}>
                        {e.status || 'ERR'}
                      </span>
                      <span className="dv-har-cell is-mono" style={{ width: 62 }}>
                        {e.method}
                      </span>
                      <span className="dv-har-cell" style={{ flex: 1, minWidth: 160 }} title={e.url}>
                        {e.path}
                      </span>
                      <span className="dv-har-cell" style={{ width: 130, color: 'var(--text-secondary)' }} title={e.domain}>
                        {e.domain}
                      </span>
                      <span className="dv-har-cell is-mono" style={{ width: 72, color: 'var(--text-muted)' }}>
                        {e.resourceType}
                      </span>
                      <span className="dv-har-cell is-mono" style={{ width: 78, justifyContent: 'flex-end' }}>
                        {formatBytes(e.size)}
                      </span>
                      <span className="dv-har-cell is-mono dv-har-wf" style={{ width: 180 }}>
                        <span className="dv-har-wf-track">
                          <span
                            className="dv-har-wf-seg"
                            style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                          >
                            {connW > 0 && <i className="is-conn" style={{ width: `${connW}%` }} />}
                            {waitW > 0 && <i className="is-wait" style={{ width: `${waitW}%` }} />}
                            {recvW > 0 && <i className="is-recv" style={{ width: `${recvW}%` }} />}
                          </span>
                        </span>
                        <span className="dv-har-ms">{Math.round(e.timeMs)}ms</span>
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {selectedEntry && (
            <aside className="dv-har-drawer" aria-label="Request details">
              <div className="dv-drawer-head">
                <div className="dv-toolbar-group" style={{ gap: 6 }}>
                  <span className="dv-stat-pill">
                    {selectedEntry.method} {selectedEntry.status}
                  </span>
                  <div className="dv-segmented">
                    {(['headers', 'payload', 'response', 'timings'] as const).map((t) => (
                      <button
                        key={t}
                        type="button"
                        className={`dv-segmented-btn ${drawerTab === t ? 'is-active' : ''}`}
                        onClick={() => setDrawerTab(t)}
                      >
                        {t.charAt(0).toUpperCase() + t.slice(1)}
                      </button>
                    ))}
                  </div>
                </div>
                <button
                  type="button"
                  className="dv-btn dv-btn--icon dv-btn--ghost"
                  onClick={() => setSelectedEntry(null)}
                  aria-label="Close request inspector"
                >
                  <X size={14} />
                </button>
              </div>

              <div className="dv-drawer-body">
                <div className="dv-drawer-field">
                  <div className="dv-drawer-key">
                    <span>Request URL</span>
                    <div className="dv-toolbar-group" style={{ gap: 4 }}>
                      <button
                        type="button"
                        className="dv-json-mini-btn"
                        onClick={() =>
                          void copyToClipboard(buildCurlCommand(selectedEntry)).then((ok) =>
                            onNotify(ok ? 'Copied cURL command' : 'Copy failed', ok ? 'info' : 'warn')
                          )
                        }
                      >
                        <Terminal size={10} /> cURL
                      </button>
                      <button
                        type="button"
                        className="dv-json-mini-btn"
                        onClick={() =>
                          void copyToClipboard(buildFetchSnippet(selectedEntry)).then((ok) =>
                            onNotify(ok ? 'Copied fetch() snippet' : 'Copy failed', ok ? 'info' : 'warn')
                          )
                        }
                      >
                        <Code2 size={10} /> fetch
                      </button>
                      <button
                        type="button"
                        className="dv-json-mini-btn"
                        onClick={() =>
                          void copyToClipboard(selectedEntry.url).then((ok) =>
                            onNotify(ok ? 'Copied URL' : 'Copy failed', ok ? 'info' : 'warn')
                          )
                        }
                      >
                        <Copy size={10} /> URL
                      </button>
                    </div>
                  </div>
                  <div className="dv-drawer-val">{selectedEntry.url}</div>
                </div>

                {drawerTab === 'headers' && (
                  <>
                    <div className="dv-drawer-field">
                      <div className="dv-drawer-key">
                        <span>Response Headers ({selectedEntry.resHeaders.length})</span>
                      </div>
                      {selectedEntry.resHeaders.map((h, i) => (
                        <div key={i} className="dv-har-kv">
                          <strong>{h.name}:</strong> {h.value}
                        </div>
                      ))}
                    </div>
                    <div className="dv-drawer-field">
                      <div className="dv-drawer-key">
                        <span>Request Headers ({selectedEntry.reqHeaders.length})</span>
                      </div>
                      {selectedEntry.reqHeaders.map((h, i) => (
                        <div key={i} className="dv-har-kv">
                          <strong>{h.name}:</strong> {h.value}
                        </div>
                      ))}
                    </div>
                  </>
                )}

                {drawerTab === 'payload' && (
                  <pre className="dv-raw-paper" style={{ padding: 12, fontSize: 12 }}>
                    {formatMaybeJson(selectedEntry.reqBody) || '(No request body)'}
                  </pre>
                )}

                {drawerTab === 'response' && (
                  <>
                    {inlineImageDataUri && (
                      <div className="dv-har-img-preview">
                        <img src={inlineImageDataUri} alt={selectedEntry.path} />
                      </div>
                    )}
                    {highlightedResponse ? (
                      <pre className="dv-raw-paper" style={{ padding: 12, fontSize: 12 }}>
                        <code
                          className="hljs"
                          dangerouslySetInnerHTML={{ __html: highlightedResponse }}
                        />
                      </pre>
                    ) : (
                      <pre className="dv-raw-paper" style={{ padding: 12, fontSize: 12 }}>
                        {formatMaybeJson(selectedEntry.resBody) || '(Response body not captured in HAR)'}
                      </pre>
                    )}
                  </>
                )}

                {drawerTab === 'timings' && (
                  <div className="dv-har-timings">
                    {(
                      [
                        ['Queue / Blocked', selectedEntry.timings.blocked, 'var(--text-muted)'],
                        ['DNS Lookup', selectedEntry.timings.dns, '#0f766e'],
                        ['TCP Connect', selectedEntry.timings.connect, '#b45309'],
                        ['TLS / SSL', selectedEntry.timings.ssl, '#c2410c'],
                        ['Request Send', selectedEntry.timings.send, '#334155'],
                        ['Waiting (TTFB)', selectedEntry.timings.wait, 'var(--accent)'],
                        ['Content Download', selectedEntry.timings.receive, '#0b7a3e'],
                      ] as const
                    ).map(([label, ms, color]) => {
                      const pct = Math.min(100, Math.max(0, (ms / Math.max(1, selectedEntry.timeMs)) * 100));
                      return (
                        <div key={label} className="dv-har-trow">
                          <span className="dv-har-tlabel">{label}</span>
                          <span className="dv-har-tbar-bg">
                            <span
                              className="dv-har-tbar-fill"
                              style={{ width: `${pct}%`, background: color }}
                            />
                          </span>
                          <span className="dv-har-tms">{ms.toFixed(1)} ms</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </aside>
          )}
        </div>
      )}

      {mode === 'network' && (
        <footer className="dv-status-bar">
          <div className="dv-status-left">
            <span>
              <strong>{formatNumber(filtered.length)}</strong> requests
            </span>
            {summary.failed > 0 && (
              <span style={{ color: 'var(--sem-error-fg)' }}>
                <strong>{summary.failed}</strong> failed
              </span>
            )}
            <span className="dv-status-muted">Transfer: {formatBytes(summary.totalTransfer)}</span>
          </div>
          <div className="dv-status-right">
            <span className="dv-status-muted">
              Slowest: {Math.round(summary.slowestMs)} ms · Total finish: {Math.round(totalSpanMs)} ms
            </span>
          </div>
        </footer>
      )}
    </div>
  );
}
