import { useVirtualizer } from '@tanstack/react-virtual';
import { Archive, Download, ExternalLink, Search, X } from 'lucide-react';
import type JSZip from 'jszip';
import { useEffect, useMemo, useRef, useState } from 'react';
import { FormatBadge } from '../components/FormatBadge';
import type { FileKind, ViewerProps } from '../types';
import { downloadBlob } from '../utils/clipboard';
import { getMimeType } from '../utils/fileDetect';
import { validateFileBuffer, validateFilePreRead } from '../utils/fileGuard';
import { formatBytes, formatNumber } from '../utils/formatBytes';

interface ZipEntryMeta {
  path: string;
  baseName: string;
  size: number;
  compressedSize: number;
  inferredKind: FileKind;
  canOpen: boolean;
  openDisabledReason?: string;
}

function inferKindFromPath(path: string): FileKind {
  const base = path.split('/').pop()?.toLowerCase() ?? '';
  if (
    base === 'dockerfile' ||
    base.startsWith('dockerfile.') ||
    base === 'makefile' ||
    base.startsWith('.env')
  ) {
    return 'code';
  }
  const ext = base.includes('.') ? base.split('.').pop() ?? '' : '';
  switch (ext) {
    case 'csv':
    case 'tsv':
    case 'tab':
      return 'csv';
    case 'xlsx':
    case 'xlsm':
    case 'ods':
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
    case 'odt':
    case 'rtf':
      return 'docx';
    case 'doc':
      return 'doc';
    case 'pptx':
      return 'pptx';
    case 'pdf':
      return 'pdf';
    case 'md':
    case 'markdown':
    case 'mdx':
      return 'markdown';
    case 'png':
    case 'jpg':
    case 'jpeg':
    case 'gif':
    case 'webp':
    case 'bmp':
    case 'ico':
    case 'avif':
    case 'svg':
      return 'image';
    case 'mp3':
    case 'wav':
    case 'ogg':
    case 'm4a':
    case 'flac':
    case 'aac':
    case 'opus':
      return 'audio';
    case 'mp4':
    case 'webm':
    case 'mov':
    case 'm4v':
    case 'ogv':
      return 'video';
    case 'eml':
    case 'ics':
    case 'ical':
    case 'vcf':
    case 'vcard':
      return 'record';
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

  const zipRef = useRef<JSZip | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    zipRef.current = null;

    import('jszip')
      .then(({ default: JSZipCtor }) => JSZipCtor.loadAsync(tab.buffer))
      .then((zip) => {
        if (cancelled) return;
        zipRef.current = zip;
        const list: ZipEntryMeta[] = [];
        zip.forEach((relPath, file) => {
          if (file.dir || relPath.startsWith('__MACOSX/')) return;
          const internal = file as unknown as {
            _data?: { uncompressedSize?: number; compressedSize?: number };
          };
          const size = Math.max(0, internal._data?.uncompressedSize ?? 0);
          const compressedSize = Math.max(0, internal._data?.compressedSize ?? 0);
          const baseName = relPath.split('/').pop() || relPath;
          const check = validateFilePreRead(baseName, size);
          list.push({
            path: relPath,
            baseName,
            size,
            compressedSize,
            inferredKind: inferKindFromPath(relPath),
            canOpen: check.ok,
            openDisabledReason: check.ok ? undefined : check.reason,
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
      zipRef.current = null;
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

  const rowVirtualizer = useVirtualizer({
    count: filtered.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 46,
    overscan: 16,
  });

  const openEntry = async (entry: ZipEntryMeta) => {
    if (!onOpenGeneratedFile || !entry.canOpen) return;
    const pre = validateFilePreRead(entry.baseName, entry.size);
    if (!pre.ok) {
      onNotify(pre.reason, 'warn');
      return;
    }

    setBusyPath(entry.path);
    try {
      const zip =
        zipRef.current ?? (await (await import('jszip')).default.loadAsync(tab.buffer));
      const file = zip.file(entry.path);
      if (!file) throw new Error('File not found in archive');
      const buf = await file.async('arraybuffer');
      const guard = validateFileBuffer(entry.baseName, buf);
      if (!guard.ok) {
        onNotify(`Blocked ${entry.baseName}: ${guard.reason}`, 'warn');
        return;
      }
      onOpenGeneratedFile(entry.baseName, buf);
    } catch {
      onNotify(`Failed to extract ${entry.baseName}`, 'warn');
    } finally {
      setBusyPath(null);
    }
  };

  const downloadEntry = async (entry: ZipEntryMeta) => {
    setBusyPath(entry.path);
    try {
      const zip =
        zipRef.current ?? (await (await import('jszip')).default.loadAsync(tab.buffer));
      const file = zip.file(entry.path);
      if (!file) throw new Error('File not found in archive');
      const buf = await file.async('arraybuffer');
      downloadBlob(buf, entry.baseName, getMimeType(entry.baseName, entry.inferredKind));
      onNotify(`Downloaded ${entry.baseName}`);
    } catch {
      onNotify(`Failed to extract ${entry.baseName}`, 'warn');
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
            {formatBytes(totalSize || tab.size)} uncompressed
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
        <div className="dv-zip-scroll" ref={scrollRef}>
          <div
            className="dv-zip-list"
            style={{ height: rowVirtualizer.getTotalSize(), position: 'relative' }}
          >
            {rowVirtualizer.getVirtualItems().map((vRow) => {
              const entry = filtered[vRow.index];
              if (!entry) return null;
              const isBusy = busyPath === entry.path;

              return (
                <div
                  key={entry.path}
                  className="dv-zip-row is-virtual"
                  style={{
                    height: vRow.size,
                    transform: `translateY(${vRow.start}px)`,
                  }}
                >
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
                        disabled={isBusy || !entry.canOpen}
                        onClick={() => void openEntry(entry)}
                        title={
                          entry.canOpen
                            ? `Open ${entry.baseName} in a new tab`
                            : entry.openDisabledReason
                        }
                      >
                        <ExternalLink size={12} />
                        <span>{entry.canOpen ? 'Open' : 'Blocked'}</span>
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
