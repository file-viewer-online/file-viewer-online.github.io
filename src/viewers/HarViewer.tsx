import { useVirtualizer } from '@tanstack/react-virtual';
import { Code2, Copy, Download, Globe, Search, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ViewerProps } from '../types';
import { copyToClipboard, downloadBlob, stripExtension } from '../utils/clipboard';
import { serializeDelimited } from '../utils/csvParser';
import { decodeBuffer } from '../utils/encoding';
import { formatBytes, formatNumber } from '../utils/formatBytes';

interface HarPair {
  name: string;
  value: string;
}

interface ParsedHarEntry {
  idx: number;
  method: string;
  status: number;
  statusText: string;
  url: string;
  domain: string;
  path: string;
  resourceType: string;
  mimeType: string;
  size: number;
  timeMs: number;
  startedDateTime: string;
  reqHeaders: HarPair[];
  resHeaders: HarPair[];
  reqBody: string;
  resBody: string;
}

function classifyHarResource(mime: string, resType?: string): string {
  if (resType) return resType.toLowerCase();
  const m = mime.toLowerCase();
  if (m.includes('json') || m.includes('xml')) return 'xhr';
  if (m.includes('javascript') || m.includes('ecmascript')) return 'script';
  if (m.includes('css')) return 'stylesheet';
  if (m.startsWith('image/')) return 'image';
  if (m.startsWith('font/')) return 'font';
  if (m.includes('html')) return 'document';
  return 'other';
}

function parseHarEntries(rawText: string): { entries: ParsedHarEntry[]; error: string | null } {
  try {
    const json = JSON.parse(rawText) as {
      log?: {
        entries?: Array<{
          startedDateTime?: string;
          time?: number;
          _resourceType?: string;
          request?: {
            method?: string;
            url?: string;
            headers?: HarPair[];
            postData?: { text?: string };
          };
          response?: {
            status?: number;
            statusText?: string;
            headers?: HarPair[];
            content?: { size?: number; mimeType?: string; text?: string };
          };
        }>;
      };
    };

    const rawEntries = json.log?.entries;
    if (!Array.isArray(rawEntries)) {
      return { entries: [], error: 'Not a valid HAR file (missing log.entries)' };
    }

    const parsed: ParsedHarEntry[] = rawEntries.map((e, idx) => {
      const fullUrl = e.request?.url ?? '';
      let domain = '';
      let path = fullUrl;
      try {
        const u = new URL(fullUrl);
        domain = u.host;
        path = u.pathname + u.search;
      } catch {
        // Keep raw string
      }

      const mimeType = e.response?.content?.mimeType ?? '';
      const rawSize = e.response?.content?.size ?? 0;

      return {
        idx: idx + 1,
        method: (e.request?.method ?? 'GET').toUpperCase(),
        status: Number(e.response?.status ?? 0),
        statusText: e.response?.statusText ?? '',
        url: fullUrl,
        domain,
        path: path || '/',
        resourceType: classifyHarResource(mimeType, e._resourceType),
        mimeType,
        size: rawSize > 0 ? rawSize : (e.response?.content?.text?.length ?? 0),
        timeMs: Number(e.time ?? 0),
        startedDateTime: e.startedDateTime ?? '',
        reqHeaders: e.request?.headers ?? [],
        resHeaders: e.response?.headers ?? [],
        reqBody: e.request?.postData?.text ?? '',
        resBody: e.response?.content?.text ?? '',
      };
    });

    return { entries: parsed, error: null };
  } catch (err) {
    return {
      entries: [],
      error: err instanceof Error ? err.message : 'Invalid HAR JSON',
    };
  }
}

export default function HarViewer({ tab, onNotify, searchInputRef }: ViewerProps) {
  const [mode, setMode] = useState<'network' | 'raw'>('network');
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | '2xx' | '3xx' | '4xx' | '5xx'>('all');
  const [selectedEntry, setSelectedEntry] = useState<ParsedHarEntry | null>(null);
  const [drawerTab, setDrawerTab] = useState<'headers' | 'payload' | 'response'>('headers');

  const scrollRef = useRef<HTMLDivElement>(null);

  const decoded = useMemo(
    () => decodeBuffer(tab.buffer, tab.encoding),
    [tab.buffer, tab.encoding]
  );

  const { entries, error } = useMemo(() => parseHarEntries(decoded.text), [decoded.text]);

  useEffect(() => {
    setSelectedEntry(null);
    setQuery('');
    setStatusFilter('all');
  }, [tab.id]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter((e) => {
      if (statusFilter === '2xx' && (e.status < 200 || e.status >= 300)) return false;
      if (statusFilter === '3xx' && (e.status < 300 || e.status >= 400)) return false;
      if (statusFilter === '4xx' && (e.status < 400 || e.status >= 500)) return false;
      if (statusFilter === '5xx' && e.status < 500) return false;
      if (!q) return true;
      return `${e.method} ${e.url} ${e.status} ${e.resourceType}`.toLowerCase().includes(q);
    });
  }, [entries, query, statusFilter]);

  const maxTimeMs = useMemo(
    () => Math.max(1, ...entries.map((e) => e.timeMs)),
    [entries]
  );

  const rowVirtualizer = useVirtualizer({
    count: filtered.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 34,
    overscan: 16,
  });

  const handleExportCsv = () => {
    const rows = [
      ['#', 'Method', 'Status', 'Type', 'Domain', 'Path', 'Size (B)', 'Time (ms)', 'URL'],
      ...filtered.map((e) => [
        String(e.idx),
        e.method,
        String(e.status),
        e.resourceType,
        e.domain,
        e.path,
        String(e.size),
        String(Math.round(e.timeMs)),
        e.url,
      ]),
    ];
    const outName = `${stripExtension(tab.name)}-requests.csv`;
    downloadBlob(serializeDelimited(rows, ','), outName, 'text/csv;charset=utf-8');
    onNotify(`Exported ${filtered.length} requests to ${outName}`);
  };

  const formatMaybeJson = (raw: string): string => {
    const trimmed = raw.trim();
    if (!trimmed) return '';
    if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
      try {
        return JSON.stringify(JSON.parse(trimmed), null, 2);
      } catch {
        // Fallback raw
      }
    }
    return raw;
  };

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
            {formatNumber(filtered.length)} / {formatNumber(entries.length)} requests · {formatBytes(tab.size)}
          </span>
          <button type="button" className="dv-btn" onClick={handleExportCsv}>
            <Download size={13} />
            <span>Export CSV</span>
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
              <span style={{ width: 46 }}>#</span>
              <span style={{ width: 64 }}>Status</span>
              <span style={{ width: 68 }}>Method</span>
              <span style={{ flex: 1, minWidth: 160 }}>URL Path</span>
              <span style={{ width: 140 }}>Domain</span>
              <span style={{ width: 80 }}>Type</span>
              <span style={{ width: 78, textAlign: 'right' }}>Size</span>
              <span style={{ width: 110, textAlign: 'right' }}>Time</span>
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
                      : e.status >= 400
                      ? 'is-4xx'
                      : e.status >= 300
                      ? 'is-3xx'
                      : 'is-2xx';
                  const barPct = Math.min(100, Math.max(4, Math.round((e.timeMs / maxTimeMs) * 100)));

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
                        {e.status || '—'}
                      </span>
                      <span className="dv-har-cell is-mono" style={{ width: 68 }}>
                        {e.method}
                      </span>
                      <span className="dv-har-cell" style={{ flex: 1, minWidth: 160 }} title={e.url}>
                        {e.path}
                      </span>
                      <span className="dv-har-cell" style={{ width: 140, color: 'var(--text-secondary)' }} title={e.domain}>
                        {e.domain}
                      </span>
                      <span className="dv-har-cell is-mono" style={{ width: 80, color: 'var(--text-muted)' }}>
                        {e.resourceType}
                      </span>
                      <span className="dv-har-cell is-mono" style={{ width: 78, justifyContent: 'flex-end' }}>
                        {formatBytes(e.size)}
                      </span>
                      <span className="dv-har-cell is-mono dv-har-time" style={{ width: 110 }}>
                        <span className="dv-har-bar" style={{ width: `${barPct}%` }} />
                        <span className="dv-har-ms">{Math.round(e.timeMs)} ms</span>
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
                    {(['headers', 'payload', 'response'] as const).map((t) => (
                      <button
                        key={t}
                        type="button"
                        className={`dv-segmented-btn ${drawerTab === t ? 'is-active' : ''}`}
                        onClick={() => setDrawerTab(t)}
                      >
                        {t === 'headers' ? 'Headers' : t === 'payload' ? 'Payload' : 'Response'}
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
                    <button
                      type="button"
                      className="dv-json-mini-btn"
                      onClick={() =>
                        void copyToClipboard(selectedEntry.url).then((ok) =>
                          onNotify(ok ? 'Copied URL' : 'Copy failed', ok ? 'info' : 'warn')
                        )
                      }
                    >
                      <Copy size={10} /> Copy
                    </button>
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
                  <pre className="dv-raw-paper" style={{ padding: 12, fontSize: 12 }}>
                    {formatMaybeJson(selectedEntry.resBody) || '(Response body not captured in HAR)'}
                  </pre>
                )}
              </div>
            </aside>
          )}
        </div>
      )}
    </div>
  );
}
