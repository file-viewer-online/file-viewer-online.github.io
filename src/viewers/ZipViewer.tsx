import '../styles/viewer-chrome.css';
import '../styles/media.css';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  Archive,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  Folder,
  FolderOpen,
  List,
  Lock,
  Search,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { FormatBadge } from '../components/FormatBadge';
import { useWorkspaceSidebarSlot } from '../components/WorkspaceSidebarContext';
import { getTabArrayBuffer, type FileKind, type ViewerProps } from '../types';
import {
  ArchivePasswordRequiredError,
  loadArchive,
  type ArchiveEntryMeta,
  type LoadedArchive,
} from '../utils/archiveParser';
import { downloadBlob } from '../utils/clipboard';
import { decodeBuffer } from '../utils/encoding';
import { getMimeType } from '../utils/fileDetect';
import { validateFileBuffer, validateFilePreRead } from '../utils/fileGuard';
import { formatBytes, formatNumber } from '../utils/formatBytes';
import { hljs } from '../utils/hljs';
import { tryFormatLosslessJson } from '../utils/losslessJson';
import { renderMarkdown } from '../utils/markdownRenderer';

type ArchiveFilter = 'all' | 'code' | 'docs' | 'media' | 'data';
type ArchiveSort = 'name' | 'size' | 'type';

interface TreeFolderNode {
  name: string;
  path: string;
  totalSize: number;
  fileCount: number;
  folders: Map<string, TreeFolderNode>;
  files: ArchiveEntryMeta[];
}

type FlatTreeRow =
  | { kind: 'folder'; id: string; name: string; path: string; depth: number; totalSize: number; fileCount: number }
  | { kind: 'file'; id: string; entry: ArchiveEntryMeta; depth: number };

interface InlinePreviewState {
  path: string;
  status: 'loading' | 'markdown' | 'code' | 'image' | 'binary' | 'error';
  html?: string;
  text?: string;
  truncated?: boolean;
  imageUrl?: string;
  message?: string;
}

const MAX_INLINE_BYTES = 8 * 1024 * 1024;
const MAX_TEXT_PREVIEW_CHARS = 180_000;

function matchesCategory(kind: FileKind, filter: ArchiveFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'code') {
    return (
      kind === 'code' ||
      kind === 'json' ||
      kind === 'log' ||
      kind === 'markdown' ||
      kind === 'har' ||
      kind === 'notebook'
    );
  }
  if (filter === 'docs') {
    return (
      kind === 'docx' ||
      kind === 'doc' ||
      kind === 'pdf' ||
      kind === 'ofd' ||
      kind === 'pptx' ||
      kind === 'epub' ||
      kind === 'xmind' ||
      kind === 'markdown' ||
      kind === 'record'
    );
  }
  if (filter === 'media') {
    return (
      kind === 'image' ||
      kind === 'psd' ||
      kind === 'audio' ||
      kind === 'video' ||
      kind === 'font' ||
      kind === 'model3d' ||
      kind === 'uasset'
    );
  }
  return kind === 'csv' || kind === 'xlsx' || kind === 'json' || kind === 'sqlite' || kind === 'gpx';
}

function buildArchiveTree(entries: ArchiveEntryMeta[], sortBy: ArchiveSort): TreeFolderNode {
  const root: TreeFolderNode = {
    name: '',
    path: '',
    totalSize: 0,
    fileCount: 0,
    folders: new Map(),
    files: [],
  };

  for (const e of entries) {
    const parts = e.path.split('/').filter(Boolean);
    let cur = root;
    cur.totalSize += e.size;
    cur.fileCount += 1;

    for (let i = 0; i < parts.length - 1; i += 1) {
      const folderName = parts[i];
      const folderPath = parts.slice(0, i + 1).join('/');
      let child = cur.folders.get(folderName);
      if (!child) {
        child = {
          name: folderName,
          path: folderPath,
          totalSize: 0,
          fileCount: 0,
          folders: new Map(),
          files: [],
        };
        cur.folders.set(folderName, child);
      }
      child.totalSize += e.size;
      child.fileCount += 1;
      cur = child;
    }
    cur.files.push(e);
  }

  const sortTree = (node: TreeFolderNode) => {
    node.files.sort((a, b) => {
      if (sortBy === 'size') return b.size - a.size || a.baseName.localeCompare(b.baseName);
      if (sortBy === 'type') return a.inferredKind.localeCompare(b.inferredKind) || a.baseName.localeCompare(b.baseName);
      return a.baseName.localeCompare(b.baseName);
    });
    for (const f of node.folders.values()) {
      sortTree(f);
    }
  };
  sortTree(root);
  return root;
}

function flattenTree(node: TreeFolderNode, expanded: Set<string>, depth = 0, out: FlatTreeRow[] = []): FlatTreeRow[] {
  const sortedFolders = Array.from(node.folders.values()).sort((a, b) => a.name.localeCompare(b.name));
  for (const folder of sortedFolders) {
    out.push({
      kind: 'folder',
      id: `dir:${folder.path}`,
      name: folder.name,
      path: folder.path,
      depth,
      totalSize: folder.totalSize,
      fileCount: folder.fileCount,
    });
    if (expanded.has(folder.path)) {
      flattenTree(folder, expanded, depth + 1, out);
    }
  }
  for (const file of node.files) {
    out.push({
      kind: 'file',
      id: `file:${file.path}`,
      entry: file,
      depth,
    });
  }
  return out;
}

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

  const [viewLayout, setViewLayout] = useState<'tree' | 'flat'>('tree');
  const [categoryFilter, setCategoryFilter] = useState<ArchiveFilter>('all');
  const [sortBy, setSortBy] = useState<ArchiveSort>('name');
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(() => new Set());
  const [selectedEntry, setSelectedEntry] = useState<ArchiveEntryMeta | null>(null);
  const [preview, setPreview] = useState<InlinePreviewState | null>(null);

  const [query, setQuery] = useState('');
  const [busyPath, setBusyPath] = useState<string | null>(null);
  const [passwordNeeded, setPasswordNeeded] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');
  const [activePassword, setActivePassword] = useState<string | undefined>(undefined);
  const [unlockSeq, setUnlockSeq] = useState(0);

  const archiveRef = useRef<LoadedArchive | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const slot = useWorkspaceSidebarSlot({
    label: 'Archive',
    count: entries.length,
    available: entries.length > 0 && !loading && !passwordNeeded,
    localOpen: true,
    setLocalOpen: () => {},
  });

  useEffect(() => {
    setActivePassword(undefined);
    setPasswordInput('');
    setPasswordNeeded(false);
  }, [tab.id, tab.buffer, tab.blob]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setPasswordNeeded(false);
    archiveRef.current?.dispose?.();
    archiveRef.current = null;
    setSkillMdPath(undefined);
    setSelectedEntry(null);
    setPreview(null);
    setCategoryFilter('all');

    getTabArrayBuffer(tab)
      .then((buf) => loadArchive(tab.name, buf, activePassword))
      .then((loaded) => {
        if (cancelled) {
          loaded.dispose?.();
          return;
        }
        archiveRef.current = loaded;
        setArchiveType(loaded.archiveType);
        setEntries(loaded.entries);
        setSkillMdPath(loaded.skillMdPath);

        const topDirs = new Set<string>();
        for (const e of loaded.entries) {
          const parts = e.path.split('/').filter(Boolean);
          if (parts.length > 1) topDirs.add(parts[0]);
        }
        setExpandedDirs(topDirs);

        const readmeEntry = loaded.entries.find(
          (e) => e.canOpen && /^readme\.md$/i.test(e.baseName)
        );
        const skillEntry = loaded.skillMdPath
          ? loaded.entries.find((e) => e.path === loaded.skillMdPath && e.canOpen)
          : undefined;
        const firstOpenable = loaded.entries.find((e) => e.canOpen);
        setSelectedEntry(skillEntry ?? readmeEntry ?? firstOpenable ?? null);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof ArchivePasswordRequiredError) {
          setPasswordNeeded(true);
          setError(activePassword ? err.message : null);
          setLoading(false);
          return;
        }
        setError(err instanceof Error ? err.message : 'Failed to read archive');
        setLoading(false);
      });

    return () => {
      cancelled = true;
      archiveRef.current?.dispose?.();
      archiveRef.current = null;
    };
  }, [tab, activePassword, unlockSeq]);

  // Inline quick-preview loader for selected file
  useEffect(() => {
    if (!selectedEntry || !archiveRef.current) {
      setPreview(null);
      return;
    }

    let cancelled = false;
    let urlToRevoke = '';

    if (!selectedEntry.canOpen) {
      setPreview({
        path: selectedEntry.path,
        status: 'error',
        message: selectedEntry.openDisabledReason || 'Blocked file type cannot be previewed.',
      });
      return;
    }

    if (selectedEntry.size > MAX_INLINE_BYTES) {
      setPreview({
        path: selectedEntry.path,
        status: 'binary',
        message: `Large entry (${formatBytes(selectedEntry.size)}) — click "Open in tab" to inspect with full viewer.`,
      });
      return;
    }

    setPreview({ path: selectedEntry.path, status: 'loading' });

    archiveRef.current
      .extractEntry(selectedEntry.path)
      .then(async (buf) => {
        if (cancelled) return;
        const guard = validateFileBuffer(selectedEntry.baseName, buf);
        if (guard.status === 'block') {
          setPreview({ path: selectedEntry.path, status: 'error', message: guard.reason });
          return;
        }

        const kind = selectedEntry.inferredKind;
        const ext = (selectedEntry.baseName.split('.').pop() ?? '').toLowerCase();

        if (/^(heic|heif|hif)$/i.test(ext)) {
          const { decodeHeicToPreviewBlobUrl } = await import('../utils/heicDecoder');
          const decodedUrl = await decodeHeicToPreviewBlobUrl(buf, selectedEntry.baseName);
          if (cancelled) {
            URL.revokeObjectURL(decodedUrl);
            return;
          }
          urlToRevoke = decodedUrl;
          setPreview({ path: selectedEntry.path, status: 'image', imageUrl: urlToRevoke });
          return;
        }

        if (kind === 'image' && !/^(tif|tiff|raw|dng|cr2|cr3|nef|arw|orf|raf|rw2|pef|srw)$/i.test(ext)) {
          const mime = getMimeType(selectedEntry.baseName, 'image');
          urlToRevoke = URL.createObjectURL(new Blob([buf], { type: mime }));
          setPreview({ path: selectedEntry.path, status: 'image', imageUrl: urlToRevoke });
          return;
        }

        if (kind === 'markdown') {
          const { text } = decodeBuffer(buf.slice(0, MAX_INLINE_BYTES), 'auto');
          const sliced = text.slice(0, MAX_TEXT_PREVIEW_CHARS);
          const rendered = renderMarkdown(sliced);
          setPreview({
            path: selectedEntry.path,
            status: 'markdown',
            html: rendered.html,
            truncated: text.length > MAX_TEXT_PREVIEW_CHARS,
          });
          return;
        }

        if (
          kind === 'code' ||
          kind === 'json' ||
          kind === 'log' ||
          kind === 'subtitle' ||
          kind === 'har' ||
          kind === 'notebook' ||
          (kind === 'csv' && selectedEntry.size <= 512 * 1024)
        ) {
          const { text } = decodeBuffer(buf.slice(0, MAX_INLINE_BYTES), 'auto');
          const truncated = text.length > MAX_TEXT_PREVIEW_CHARS;
          let displayText = text.slice(0, MAX_TEXT_PREVIEW_CHARS);
          if ((kind === 'json' || kind === 'har') && !truncated && displayText.length < 120_000) {
            displayText = tryFormatLosslessJson(displayText, 2) ?? displayText;
          }
          let html = '';
          try {
            const hlLang =
              kind === 'json' || kind === 'har' || kind === 'notebook'
                ? 'json'
                : hljs.getLanguage(ext)
                ? ext
                : 'plaintext';
            html =
              displayText.length <= 120_000 && hlLang !== 'plaintext'
                ? hljs.highlight(displayText, { language: hlLang }).value
                : '';
          } catch {
            html = '';
          }
          setPreview({
            path: selectedEntry.path,
            status: 'code',
            html: html || undefined,
            text: displayText,
            truncated,
          });
          return;
        }

        setPreview({
          path: selectedEntry.path,
          status: 'binary',
          message: `Open in a dedicated tab for full ${selectedEntry.inferredKind.toUpperCase()} interactive preview.`,
        });
      })
      .catch((err) => {
        if (cancelled) return;
        setPreview({
          path: selectedEntry.path,
          status: 'error',
          message: err instanceof Error ? err.message : 'Failed to extract entry preview',
        });
      });

    return () => {
      cancelled = true;
      if (urlToRevoke) URL.revokeObjectURL(urlToRevoke);
    };
  }, [selectedEntry]);

  const filteredSorted = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matched = entries.filter((e) => {
      if (!matchesCategory(e.inferredKind, categoryFilter)) return false;
      if (q && !e.path.toLowerCase().includes(q)) return false;
      return true;
    });
    return [...matched].sort((a, b) => {
      if (sortBy === 'size') return b.size - a.size || a.path.localeCompare(b.path);
      if (sortBy === 'type') return a.inferredKind.localeCompare(b.inferredKind) || a.path.localeCompare(b.path);
      return a.path.localeCompare(b.path);
    });
  }, [entries, categoryFilter, query, sortBy]);

  const effectiveFlatMode = viewLayout === 'flat' || query.trim() !== '' || categoryFilter !== 'all';

  const treeRows = useMemo<FlatTreeRow[]>(() => {
    if (effectiveFlatMode) {
      return filteredSorted.map((entry) => ({
        kind: 'file',
        id: `flat:${entry.path}`,
        entry,
        depth: 0,
      }));
    }
    const root = buildArchiveTree(entries, sortBy);
    return flattenTree(root, expandedDirs);
  }, [effectiveFlatMode, filteredSorted, entries, sortBy, expandedDirs]);

  const totalSize = useMemo(
    () => entries.reduce((sum, e) => sum + e.size, 0),
    [entries]
  );

  const rowVirtualizer = useVirtualizer({
    count: treeRows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 40,
    overscan: 16,
  });

  useEffect(() => {
    if (slot.effectiveOpen) {
      rowVirtualizer.measure();
    }
  }, [slot.effectiveOpen, treeRows.length, rowVirtualizer]);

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

  const toggleFolder = (folderPath: string) => {
    setExpandedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(folderPath)) next.delete(folderPath);
      else next.add(folderPath);
      return next;
    });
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
          {slot.isPortaled && (
            <button
              type="button"
              className={`dv-btn ${slot.effectiveOpen ? 'is-active' : ''}`}
              onClick={slot.toggleSidebar}
            >
              <Archive size={13} />
              <span>Archive ({formatNumber(entries.length)})</span>
            </button>
          )}

          {skillEntry && (
            <button
              type="button"
              className="dv-btn dv-btn--primary"
              onClick={() => setSelectedEntry(skillEntry)}
              title={`Preview ${skillEntry.path}`}
            >
              <BookOpen size={13} />
              <span>SKILL.md</span>
            </button>
          )}

          <div className="dv-segmented" role="group" aria-label="Archive list layout">
            <button
              type="button"
              className={`dv-segmented-btn ${viewLayout === 'tree' ? 'is-active' : ''}`}
              onClick={() => setViewLayout('tree')}
              title="Folder tree view"
            >
              <Folder size={13} />
              <span>Tree</span>
            </button>
            <button
              type="button"
              className={`dv-segmented-btn ${viewLayout === 'flat' ? 'is-active' : ''}`}
              onClick={() => setViewLayout('flat')}
              title="Flat file list"
            >
              <List size={13} />
              <span>List</span>
            </button>
          </div>

          <div className="dv-segmented" role="group" aria-label="Filter file types">
            {(['all', 'code', 'docs', 'media', 'data'] as ArchiveFilter[]).map((cat) => (
              <button
                key={cat}
                type="button"
                className={`dv-segmented-btn ${categoryFilter === cat ? 'is-active' : ''}`}
                onClick={() => setCategoryFilter(cat)}
              >
                {cat === 'all'
                  ? 'All'
                  : cat === 'code'
                  ? 'Code'
                  : cat === 'docs'
                  ? 'Docs'
                  : cat === 'media'
                  ? 'Media'
                  : 'Data'}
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
                  <span>{formatNumber(filteredSorted.length)}</span>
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

          <select
            className="dv-ctrl-select"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as ArchiveSort)}
            aria-label="Sort archive entries"
          >
            <option value="name">Sort: Name</option>
            <option value="size">Sort: Size ↓</option>
            <option value="type">Sort: Type</option>
          </select>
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
      ) : passwordNeeded ? (
        <div className="dv-state-box">
          <Lock size={24} />
          <p>This archive is encrypted. Enter its password to inspect entries locally.</p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!passwordInput) return;
              setActivePassword(passwordInput);
              setUnlockSeq((s) => s + 1);
            }}
            style={{ display: 'flex', gap: 8, alignItems: 'center' }}
          >
            <input
              type="password"
              className="dv-search-input"
              style={{
                width: 220,
                height: 32,
                padding: '0 10px',
                border: '1px solid var(--border-strong)',
                borderRadius: 6,
                background: 'var(--bg-surface)',
              }}
              placeholder="Archive password…"
              aria-label="Archive password"
              value={passwordInput}
              onChange={(e) => setPasswordInput(e.target.value)}
            />
            <button type="submit" className="dv-btn dv-btn--primary" disabled={!passwordInput}>
              Unlock archive
            </button>
          </form>
        </div>
      ) : entries.length === 0 && !error ? (
        <div className="dv-state-box">
          <Archive size={24} />
          <p>This archive contains no files.</p>
        </div>
      ) : (
        <div className="dv-zip-split">
          {slot.renderSidebar(
            <div className="dv-zip-list-pane" ref={scrollRef}>
              {treeRows.length === 0 ? (
                <div className="dv-state-box" style={{ minHeight: 180 }}>
                  <p>No archive entries match your filter.</p>
                  <button
                    type="button"
                    className="dv-btn"
                    onClick={() => {
                      setQuery('');
                      setCategoryFilter('all');
                    }}
                  >
                    Clear filter
                  </button>
                </div>
              ) : (
                <div
                  className="dv-zip-vlist"
                  style={{ height: rowVirtualizer.getTotalSize(), position: 'relative' }}
                >
                  {rowVirtualizer.getVirtualItems().map((vRow) => {
                    const row = treeRows[vRow.index];
                    if (!row) return null;

                    if (row.kind === 'folder') {
                      const isOpen = expandedDirs.has(row.path);
                      return (
                        <div
                          key={row.id}
                          className="dv-zip-tree-row is-folder"
                          style={{
                            height: vRow.size,
                            transform: `translateY(${vRow.start}px)`,
                            paddingLeft: 10 + row.depth * 16,
                          }}
                          onClick={() => toggleFolder(row.path)}
                        >
                          <span className="dv-zip-caret">
                            {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                          </span>
                          <span className="dv-zip-folder-icon">
                            {isOpen ? <FolderOpen size={14} /> : <Folder size={14} />}
                          </span>
                          <span className="dv-zip-path">{row.name}</span>
                          <span className="dv-zip-meta-muted">
                            {row.fileCount} · {formatBytes(row.totalSize)}
                          </span>
                        </div>
                      );
                    }

                    const entry = row.entry;
                    const isSel = selectedEntry?.path === entry.path;

                    return (
                      <div
                        key={row.id}
                        className={`dv-zip-tree-row ${isSel ? 'is-selected' : ''} ${
                          entry.canOpen ? '' : 'is-blocked'
                        }`}
                        style={{
                          height: vRow.size,
                          transform: `translateY(${vRow.start}px)`,
                          paddingLeft: (effectiveFlatMode ? 10 : 28) + row.depth * 16,
                        }}
                        onClick={() => setSelectedEntry(entry)}
                        onDoubleClick={() => {
                          if (entry.canOpen && onOpenGeneratedFile) {
                            void openEntryByPath(entry);
                          }
                        }}
                        title={entry.path}
                      >
                        <FormatBadge kind={entry.inferredKind} />
                        <span className="dv-zip-path">
                          {effectiveFlatMode ? entry.path : entry.baseName}
                        </span>
                        <span className="dv-zip-meta-muted">
                          {entry.canOpen ? formatBytes(entry.size) : 'Blocked'}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <section className="dv-zip-preview-pane" aria-label="Archive file preview">
            {!selectedEntry ? (
              <div className="dv-state-box">
                <Archive size={24} />
                <p>Select a file on the left to inspect it inline or open it in a dedicated tab.</p>
              </div>
            ) : (
              <>
                <header className="dv-zip-preview-head">
                  <div className="dv-zip-preview-title">
                    <FormatBadge kind={selectedEntry.inferredKind} />
                    <span className="dv-zip-preview-path" title={selectedEntry.path}>
                      {selectedEntry.path}
                    </span>
                    <span className="dv-stat-pill">
                      {formatBytes(selectedEntry.size)}
                      {selectedEntry.compressedSize && selectedEntry.size > 0
                        ? ` (${Math.max(
                            0,
                            Math.round((1 - selectedEntry.compressedSize / selectedEntry.size) * 100)
                          )}% saved)`
                        : ''}
                    </span>
                  </div>
                  <div className="dv-toolbar-group">
                    {onOpenGeneratedFile && (
                      <button
                        type="button"
                        className="dv-btn dv-btn--primary"
                        disabled={!selectedEntry.canOpen || busyPath === selectedEntry.path}
                        onClick={() => void openEntryByPath(selectedEntry)}
                      >
                        <ExternalLink size={12} />
                        <span>{selectedEntry.canOpen ? 'Open in tab' : 'Blocked'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      className="dv-btn"
                      disabled={busyPath === selectedEntry.path}
                      onClick={() => void downloadEntry(selectedEntry)}
                    >
                      <Download size={13} />
                      <span>Extract</span>
                    </button>
                  </div>
                </header>

                <div className="dv-zip-preview-body">
                  {preview?.status === 'loading' ? (
                    <div className="dv-state-box">
                      <div className="dv-spinner" />
                      <span>Extracting quick preview…</span>
                    </div>
                  ) : preview?.status === 'error' ? (
                    <div className="dv-state-box">
                      <p>{preview.message}</p>
                    </div>
                  ) : preview?.status === 'image' && preview.imageUrl ? (
                    <div className="dv-zip-img-stage">
                      <img src={preview.imageUrl} alt={selectedEntry.baseName} />
                    </div>
                  ) : preview?.status === 'markdown' && preview.html ? (
                    <div className="dv-zip-md-scroll">
                      <article
                        className="dv-paper dv-prose"
                        dangerouslySetInnerHTML={{ __html: preview.html }}
                      />
                    </div>
                  ) : preview?.status === 'code' ? (
                    <div className="dv-zip-code-scroll">
                      {preview.truncated && (
                        <div className="dv-banner-warn">
                          <span>
                            Showing first {formatNumber(MAX_TEXT_PREVIEW_CHARS)} characters. Click
                            &ldquo;Open in tab&rdquo; to inspect the complete file.
                          </span>
                        </div>
                      )}
                      {preview.html ? (
                        <pre className="dv-zip-code-pre">
                          <code
                            className="hljs"
                            dangerouslySetInnerHTML={{ __html: preview.html }}
                          />
                        </pre>
                      ) : (
                        <pre className="dv-zip-code-pre">{preview.text}</pre>
                      )}
                    </div>
                  ) : (
                    <div className="dv-state-box">
                      <FormatBadge kind={selectedEntry.inferredKind} />
                      <p style={{ maxWidth: 420 }}>{preview?.message}</p>
                      <div className="dv-toolbar-group">
                        {onOpenGeneratedFile && selectedEntry.canOpen && (
                          <button
                            type="button"
                            className="dv-btn dv-btn--primary"
                            onClick={() => void openEntryByPath(selectedEntry)}
                          >
                            <ExternalLink size={13} />
                            <span>Open in tab</span>
                          </button>
                        )}
                        <button
                          type="button"
                          className="dv-btn"
                          onClick={() => void downloadEntry(selectedEntry)}
                        >
                          <Download size={13} />
                          <span>Extract file</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
