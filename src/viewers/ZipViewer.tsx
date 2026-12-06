import { useVirtualizer } from '@tanstack/react-virtual';
import { Archive, BookOpen, Download, ExternalLink, Search, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { FormatBadge } from '../components/FormatBadge';
import type { ViewerProps } from '../types';
import { loadArchive, type ArchiveEntryMeta, type LoadedArchive } from '../utils/archiveParser';
import { downloadBlob } from '../utils/clipboard';
import { getMimeType } from '../utils/fileDetect';
import { validateFileBuffer, validateFilePreRead } from '../utils/fileGuard';
import { formatBytes, formatNumber } from '../utils/formatBytes';

export default function ZipViewer({
  tab,
  onNotify,
  searchInputRef,
  onOpenGeneratedFile,
}: ViewerProps) {
  const [entries, setEntries] = useState<ArchiveEntryMeta[]>([]);
  const [archiveType, setArchiveType] = useState<LoadedArchive['archiveType']>('zip');
  const [skillMdPath, setSkillMdPath] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [busyPath, setBusyPath] = useState<string | null>(null);

  const archiveRef = useRef<LoadedArchive | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    archiveRef.current = null;
    setSkillMdPath(undefined);

    loadArchive(tab.name, tab.buffer)
      .then((loaded) => {
        if (cancelled) return;
        archiveRef.current = loaded;
        setArchiveType(loaded.archiveType);
        setEntries(loaded.entries);
        setSkillMdPath(loaded.skillMdPath);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Failed to read archive');
        setLoading(false);
      });

    return () => {
      cancelled = true;
      archiveRef.current = null;
    };
  }, [tab.id, tab.name, tab.buffer]);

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

  const openEntryByPath = async (entry: ArchiveEntryMeta) => {
    if (!onOpenGeneratedFile || !entry.canOpen || !archiveRef.current) return;
    const pre = validateFilePreRead(entry.baseName, entry.size);
    if (pre.status === 'block') {
      onNotify(pre.reason, 'warn');
      return;
    }

    setBusyPath(entry.path);
    try {
      const buf = await archiveRef.current.extractEntry(entry.path);
      const guard = validateFileBuffer(entry.baseName, buf);
      if (guard.status === 'block') {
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

  const downloadEntry = async (entry: ArchiveEntryMeta) => {
    if (!archiveRef.current) return;
    setBusyPath(entry.path);
    try {
      const buf = await archiveRef.current.extractEntry(entry.path);
      downloadBlob(buf, entry.baseName, getMimeType(entry.baseName, entry.inferredKind));
      onNotify(`Downloaded ${entry.baseName}`);
    } catch {
      onNotify(`Failed to extract ${entry.baseName}`, 'warn');
    } finally {
      setBusyPath(null);
    }
  };

  const skillEntry = useMemo(
    () => (skillMdPath ? entries.find((e) => e.path === skillMdPath) : undefined),
    [entries, skillMdPath]
  );

  const archiveBadge = archiveType.toUpperCase();

  return (
    <div className="dv-zip-wrap">
      <div className="dv-toolbar">
        <div className="dv-toolbar-group" style={{ flex: 1, minWidth: 200 }}>
          {skillEntry && onOpenGeneratedFile && (
            <button
              type="button"
              className="dv-btn dv-btn--primary"
              disabled={busyPath === skillEntry.path}
              onClick={() => void openEntryByPath(skillEntry)}
              title={`Open ${skillEntry.path}`}
            >
              <BookOpen size={13} />
              <span>Read SKILL.md</span>
            </button>
          )}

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
            {archiveBadge} · {formatNumber(entries.length)}{' '}
            {entries.length === 1 ? 'file' : 'files'} · {formatBytes(totalSize || tab.size)}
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
          <span>Reading {archiveBadge} archive…</span>
        </div>
      ) : entries.length === 0 && !error ? (
        <div className="dv-state-box">
          <Archive size={24} />
          <p>This archive contains no files.</p>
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
                        onClick={() => void openEntryByPath(entry)}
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
