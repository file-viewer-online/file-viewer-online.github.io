import { Archive, Download, ExternalLink, Search, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { FormatBadge } from '../components/FormatBadge';
import type { FileKind, ViewerProps } from '../types';
import { downloadBlob } from '../utils/clipboard';
import { formatBytes, formatNumber } from '../utils/formatBytes';

interface ZipEntryMeta {
  path: string;
  baseName: string;
  size: number;
  compressedSize: number;
  inferredKind: FileKind;
}

function inferKindFromPath(path: string): FileKind {
  const base = path.split('/').pop()?.toLowerCase() ?? '';
  if (base === 'dockerfile' || base.startsWith('dockerfile.') || base.startsWith('.env')) {
    return 'code';
  }
  const ext = base.includes('.') ? base.split('.').pop() ?? '' : '';
  switch (ext) {
    case 'csv':
    case 'tsv':
    case 'tab':
      return 'csv';
    case 'xlsx':
      return 'xlsx';
    case 'json':
    case 'jsonl':
    case 'ndjson':
    case 'geojson':
      return 'json';
    case 'log':
    case 'out':
    case 'err':
      return 'log';
    case 'docx':
      return 'docx';
    case 'doc':
      return 'doc';
    case 'md':
    case 'markdown':
    case 'mdx':
      return 'markdown';
    case 'zip':
      return 'zip';
    default:
      return 'code';
  }
}

export default function ZipViewer({
  tab,
  onNotify,
  searchInputRef,
  onOpenGeneratedFile,
}: ViewerProps) {
  const [entries, setEntries] = useState<ZipEntryMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [busyPath, setBusyPath] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    import('jszip')
      .then(({ default: JSZip }) => JSZip.loadAsync(tab.buffer.slice(0)))
      .then((zip) => {
        if (cancelled) return;
        const list: ZipEntryMeta[] = [];
        zip.forEach((relPath, file) => {
          if (file.dir || relPath.startsWith('__MACOSX/')) return;
          const internal = file as unknown as {
            _data?: { uncompressedSize?: number; compressedSize?: number };
          };
          const size = internal._data?.uncompressedSize ?? 0;
          const compressedSize = internal._data?.compressedSize ?? 0;
          const baseName = relPath.split('/').pop() || relPath;
          list.push({
            path: relPath,
            baseName,
            size,
            compressedSize,
            inferredKind: inferKindFromPath(relPath),
          });
        });
        list.sort((a, b) => a.path.localeCompare(b.path));
        setEntries(list);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Failed to read ZIP archive');
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [tab.id, tab.buffer]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((e) => e.path.toLowerCase().includes(q));
  }, [entries, query]);

  const totalSize = useMemo(
    () => entries.reduce((sum, e) => sum + e.size, 0),
    [entries]
  );

  const openEntry = async (entry: ZipEntryMeta) => {
    if (!onOpenGeneratedFile) return;
    setBusyPath(entry.path);
    try {
      const { default: JSZip } = await import('jszip');
      const zip = await JSZip.loadAsync(tab.buffer.slice(0));
      const file = zip.file(entry.path);
      if (!file) throw new Error('File not found in archive');
      const buf = await file.async('arraybuffer');
      onOpenGeneratedFile(entry.baseName, buf);
    } catch {
      onNotify(`Failed to extract ${entry.baseName}`);
    } finally {
      setBusyPath(null);
    }
  };

  const downloadEntry = async (entry: ZipEntryMeta) => {
    setBusyPath(entry.path);
    try {
      const { default: JSZip } = await import('jszip');
      const zip = await JSZip.loadAsync(tab.buffer.slice(0));
      const file = zip.file(entry.path);
      if (!file) throw new Error('File not found in archive');
      const buf = await file.async('arraybuffer');
      downloadBlob(buf, entry.baseName, 'application/octet-stream');
      onNotify(`Downloaded ${entry.baseName}`);
    } catch {
      onNotify(`Failed to extract ${entry.baseName}`);
    } finally {
      setBusyPath(null);
    }
  };

  return (
    <div className="dv-zip-wrap">
      <div className="dv-toolbar">
        <div className="dv-toolbar-group" style={{ flex: 1, minWidth: 200 }}>
          <div className="dv-search-box">
            <span className="dv-search-icon" aria-hidden="true">
              <Search size={13} />
            </span>
            <input
              ref={searchInputRef}
              type="text"
              className="dv-search-input"
              placeholder="Filter archive files…"
              aria-label="Filter archive files"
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
        </div>

        <div className="dv-toolbar-group">
          <span className="dv-stat-pill">
            {formatNumber(entries.length)} {entries.length === 1 ? 'file' : 'files'} ·{' '}
            {formatBytes(totalSize || tab.size)}
          </span>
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
          <span>Reading ZIP archive…</span>
        </div>
      ) : entries.length === 0 && !error ? (
        <div className="dv-state-box">
          <Archive size={24} />
          <p>This ZIP archive contains no files.</p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="dv-state-box">
          <p>No archive entries match &ldquo;{query}&rdquo;.</p>
          <button type="button" className="dv-btn" onClick={() => setQuery('')}>
            Clear filter
          </button>
        </div>
      ) : (
        <div className="dv-zip-scroll">
          <div className="dv-zip-list">
            {filtered.map((entry) => {
              const isBusy = busyPath === entry.path;
              return (
                <div key={entry.path} className="dv-zip-row">
                  <div className="dv-zip-row-main">
                    <FormatBadge kind={entry.inferredKind} />
                    <span className="dv-zip-path" title={entry.path}>
                      {entry.path}
                    </span>
                  </div>
                  <div className="dv-zip-row-meta">
                    <span className="dv-stat-pill">{formatBytes(entry.size)}</span>
                    {onOpenGeneratedFile && (
                      <button
                        type="button"
                        className="dv-btn"
                        disabled={isBusy}
                        onClick={() => void openEntry(entry)}
                        title={`Open ${entry.baseName} in a new tab`}
                      >
                        <ExternalLink size={12} />
                        <span>Open</span>
                      </button>
                    )}
                    <button
                      type="button"
                      className="dv-btn dv-btn--ghost"
                      disabled={isBusy}
                      onClick={() => void downloadEntry(entry)}
                      title={`Download ${entry.baseName}`}
                      aria-label={`Download ${entry.baseName}`}
                    >
                      <Download size={13} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
