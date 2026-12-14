import { useVirtualizer } from '@tanstack/react-virtual';
import {
  Archive,
  Binary,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Database,
  File,
  FileCode2,
  FileJson,
  FileSpreadsheet,
  FileText,
  Film,
  Folder,
  FolderOpen,
  GitBranch,
  Image as ImageIcon,
  Loader2,
  MapPin,
  MoreVertical,
  Music,
  Search,
  Box,
  X,
} from 'lucide-react';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import type { FileKind } from '../types';
import {
  collectAllDirPaths,
  collectAncestorDirPaths,
  collectUnloadedDirPaths,
  flattenWorkspaceTree,
  type DirectoryLoadState,
  type WorkspaceFileEntry,
  type WorkspaceFolder,
} from '../utils/folderWorkspace';
import { formatNumber } from '../utils/formatBytes';
import type { WorkspaceContentSlot } from './WorkspaceSidebarContext';

interface WorkspaceSidebarProps {
  folder: WorkspaceFolder;
  activeFilePath: string | null;
  loadingFilePath?: string | null;
  sidebarOpen: boolean;
  activePane: 'files' | 'contents';
  contentSlot: WorkspaceContentSlot | null;
  onChangePane: (pane: 'files' | 'contents') => void;
  onSelectFile: (entry: WorkspaceFileEntry, pin: boolean) => void;
  onOpenFolder: () => void;
  onCloseFolder: () => void;
  onToggleSidebar: () => void;
  onPortalHostChange: (el: HTMLDivElement | null) => void;
}

function renderKindIcon(kind: FileKind) {
  const props = { size: 14, className: 'dv-ws-icon', 'aria-hidden': true as const };
  switch (kind) {
    case 'code':
      return <FileCode2 {...props} />;
    case 'json':
    case 'har':
    case 'notebook':
      return <FileJson {...props} />;
    case 'csv':
    case 'xlsx':
      return <FileSpreadsheet {...props} />;
    case 'image':
    case 'psd':
      return <ImageIcon {...props} />;
    case 'video':
      return <Film {...props} />;
    case 'audio':
      return <Music {...props} />;
    case 'zip':
      return <Archive {...props} />;
    case 'model3d':
    case 'uasset':
      return <Box {...props} />;
    case 'sqlite':
      return <Database {...props} />;
    case 'binary':
      return <Binary {...props} />;
    case 'gpx':
      return <MapPin {...props} />;
    case 'epub':
      return <BookOpen {...props} />;
    case 'mermaid':
      return <GitBranch {...props} />;
    case 'markdown':
    case 'latex':
    case 'docx':
    case 'doc':
    case 'pdf':
    case 'ofd':
    case 'pptx':
    case 'log':
    case 'subtitle':
    case 'record':
    case 'xmind':
    case 'font':
      return <FileText {...props} />;
    default:
      return <File {...props} />;
  }
}

export function WorkspaceSidebar({
  folder,
  activeFilePath,
  loadingFilePath = null,
  sidebarOpen,
  activePane,
  contentSlot,
  onChangePane,
  onSelectFile,
  onOpenFolder,
  onCloseFolder,
  onToggleSidebar,
  onPortalHostChange,
}: WorkspaceSidebarProps) {
  const [filterQuery, setFilterQuery] = useState('');
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(() => new Set());
  const [railWidth, setRailWidth] = useState(264);
  const [resizing, setResizing] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const treeScrollRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const initializedFolderIdRef = useRef<string | null>(null);

  const treeRoot = folder.treeRoot;

  // Reset expansion state once per opened folder (ignore progressive background BFS updates)
  useEffect(() => {
    if (initializedFolderIdRef.current === folder.id) return;
    initializedFolderIdRef.current = folder.id;
    setFilterQuery('');
    const topDirs = new Set<string>();
    if (folder.treeRoot.sortedFolders.length <= 8) {
      for (const f of folder.treeRoot.sortedFolders) {
        topDirs.add(f.path);
        if (f.loadState === 'unloaded') {
          void folder.loadDirectory?.(f.path);
        }
      }
    }
    setExpandedDirs(topDirs);
  }, [folder]);

  // Auto-expand ancestors of active file
  useEffect(() => {
    if (!activeFilePath) return;
    const ancestors = collectAncestorDirPaths(activeFilePath);
    if (ancestors.length === 0) return;
    for (const dir of ancestors) {
      void folder.loadDirectory?.(dir);
    }
    setExpandedDirs((prev) => {
      let changed = false;
      for (const dir of ancestors) {
        if (!prev.has(dir)) {
          changed = true;
          break;
        }
      }
      if (!changed) return prev;
      const next = new Set(prev);
      for (const dir of ancestors) next.add(dir);
      return next;
    });
  }, [activeFilePath, folder]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [menuOpen]);

  const rows = useMemo(
    () => flattenWorkspaceTree(treeRoot, folder.entries, expandedDirs, filterQuery),
    [treeRoot, folder.entries, expandedDirs, filterQuery]
  );

  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => treeScrollRef.current,
    estimateSize: () => 28,
    overscan: 15,
  });

  const effectivePane = activePane === 'contents' && contentSlot !== null ? 'contents' : 'files';

  useEffect(() => {
    if (sidebarOpen && effectivePane === 'files') {
      rowVirtualizer.measure();
    }
  }, [sidebarOpen, effectivePane, rows.length, rowVirtualizer]);

  const lastScrolledPathRef = useRef<string | null>(null);

  useEffect(() => {
    if (!activeFilePath) {
      lastScrolledPathRef.current = null;
      return;
    }
    if (!sidebarOpen || effectivePane !== 'files') return;
    if (lastScrolledPathRef.current === activeFilePath) return;
    const idx = rows.findIndex((r) => r.kind === 'file' && r.entry.path === activeFilePath);
    if (idx !== -1) {
      lastScrolledPathRef.current = activeFilePath;
      rowVirtualizer.scrollToIndex(idx, { align: 'auto' });
    }
  }, [activeFilePath, sidebarOpen, effectivePane, rows, rowVirtualizer]);

  const toggleDir = (path: string, loadState: DirectoryLoadState) => {
    const willExpand = !expandedDirs.has(path);
    if (willExpand && loadState === 'unloaded') {
      void folder.loadDirectory?.(path);
    }
    setExpandedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const handleResizeStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (window.innerWidth <= 900) return;
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = railWidth;
    setResizing(true);

    const onMove = (ev: PointerEvent) => {
      const delta = ev.clientX - startX;
      setRailWidth(Math.max(210, Math.min(420, startWidth + delta)));
    };
    const onUp = () => {
      setResizing(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <>
      {!sidebarOpen && (
        <button
          type="button"
          className="dv-sidebar-edge-btn is-left"
          onClick={onToggleSidebar}
          aria-label="Show folder sidebar"
          title="Show folder sidebar (Ctrl/Cmd + B)"
        >
          <svg width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
            <rect
              x="2"
              y="3"
              width="14"
              height="12"
              rx="2.25"
              stroke="currentColor"
              strokeWidth="1.4"
            />
            <line
              x1="7"
              y1="3.4"
              x2="7"
              y2="14.6"
              stroke="currentColor"
              strokeWidth="1.4"
            />
          </svg>
        </button>
      )}

      {sidebarOpen && (
        <div
          className="dv-ws-backdrop"
          onClick={onToggleSidebar}
          aria-hidden="true"
        />
      )}

      <aside
        className={`dv-ws-rail ${sidebarOpen ? '' : 'is-collapsed'}`}
        style={{ '--ws-width': `${railWidth}px` } as CSSProperties}
        aria-label="Folder and file navigation"
      >
        <div
          className="dv-ws-tabs"
          role="tablist"
          aria-label="Sidebar view"
        >
          <button
            type="button"
            role="tab"
            aria-selected={effectivePane === 'files'}
            className={`dv-ws-tab ${effectivePane === 'files' ? 'is-active' : ''} ${
              contentSlot === null ? 'is-single' : ''
            }`}
            onClick={() => onChangePane('files')}
          >
            <span>Files</span>
          </button>

          {contentSlot !== null && (
            <button
              type="button"
              role="tab"
              aria-selected={effectivePane === 'contents'}
              className={`dv-ws-tab ${effectivePane === 'contents' ? 'is-active' : ''}`}
              onClick={() => onChangePane('contents')}
            >
              <span>{contentSlot.label}</span>
              {typeof contentSlot.count === 'number' && contentSlot.count > 0 && (
                <span className="dv-ws-tab-count">({formatNumber(contentSlot.count)})</span>
              )}
            </button>
          )}
        </div>

        <div
          className="dv-ws-files-pane"
          hidden={effectivePane !== 'files'}
        >
          <div className="dv-ws-filter-wrap">
            <div className="dv-ws-filter-box">
              <Search size={12} aria-hidden="true" />
              <input
                type="text"
                className="dv-ws-filter-input"
                placeholder="Filter files…"
                aria-label="Filter folder files"
                value={filterQuery}
                onChange={(e) => setFilterQuery(e.target.value)}
              />
              {filterQuery && (
                <button
                  type="button"
                  className="dv-search-clear"
                  onClick={() => setFilterQuery('')}
                  aria-label="Clear folder filter"
                >
                  <X size={11} />
                </button>
              )}
            </div>
          </div>

          <div className="dv-ws-root-row" ref={menuRef} title={folder.rootName}>
            <FolderOpen size={14} className="dv-ws-icon" aria-hidden="true" />
            <span className="dv-ws-root-name">{folder.rootName}</span>
            <span
              className="dv-ws-root-count"
              title={
                folder.indexing
                  ? `Indexing subfolders… (${formatNumber(folder.entries.length)} files discovered so far)`
                  : folder.hasUnloadedDirs
                  ? `${formatNumber(folder.entries.length)}+ files indexed (expand deeper folders to load on demand)`
                  : `${formatNumber(folder.entries.length)} files`
              }
            >
              {folder.indexing && (
                <Loader2 size={11} className="dv-ws-spin" aria-hidden="true" />
              )}
              <span>
                {formatNumber(folder.entries.length)}
                {folder.indexing || folder.hasUnloadedDirs ? '+' : ''}
              </span>
            </span>
            <button
              type="button"
              className={`dv-ws-root-menu-btn ${menuOpen ? 'is-open' : ''}`}
              onClick={() => setMenuOpen((v) => !v)}
              aria-label="Folder options"
              aria-expanded={menuOpen}
              title="Folder options"
            >
              <MoreVertical size={13} />
            </button>

            {menuOpen && (
              <div className="dv-ws-menu" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  className="dv-ws-menu-item"
                  onClick={() => {
                    setExpandedDirs(collectAllDirPaths(treeRoot));
                    if (folder.loadDirectory) {
                      for (const unloadedPath of collectUnloadedDirPaths(treeRoot, 64)) {
                        void folder.loadDirectory(unloadedPath);
                      }
                    }
                    setMenuOpen(false);
                  }}
                >
                  Expand all folders
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="dv-ws-menu-item"
                  onClick={() => {
                    setExpandedDirs(new Set());
                    setMenuOpen(false);
                  }}
                >
                  Collapse all folders
                </button>
                {folder.hasUnloadedDirs && !folder.indexing && folder.continueIndexing && (
                  <button
                    type="button"
                    role="menuitem"
                    className="dv-ws-menu-item"
                    onClick={() => {
                      folder.continueIndexing?.();
                      setMenuOpen(false);
                    }}
                  >
                    Index remaining subfolders
                  </button>
                )}
                <div className="dv-ws-menu-sep" />
                <button
                  type="button"
                  role="menuitem"
                  className="dv-ws-menu-item"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenFolder();
                  }}
                >
                  Open another folder…
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="dv-ws-menu-item is-danger"
                  onClick={() => {
                    setMenuOpen(false);
                    onCloseFolder();
                  }}
                >
                  Close folder
                </button>
              </div>
            )}
          </div>

          <div className="dv-ws-tree-scroll" ref={treeScrollRef}>
            {rows.length === 0 ? (
              <div className="dv-ws-empty-tree">
                {filterQuery.trim()
                  ? folder.indexing
                    ? 'Searching subfolders…'
                    : 'No files match this filter.'
                  : folder.indexing
                  ? 'Loading folder contents…'
                  : 'This folder contains no files.'}
              </div>
            ) : (
              <div
                className="dv-ws-tree-vlist"
                style={{ height: rowVirtualizer.getTotalSize() }}
              >
                {rowVirtualizer.getVirtualItems().map((vRow) => {
                  const row = rows[vRow.index];
                  if (!row) return null;

                  if (row.kind === 'empty') {
                    return (
                      <div
                        key={row.id}
                        className="dv-ws-row is-empty"
                        style={{
                          height: vRow.size,
                          transform: `translateY(${vRow.start}px)`,
                          paddingLeft: 24 + row.depth * 14,
                        }}
                      >
                        <span className="dv-ws-row-label">Empty folder</span>
                      </div>
                    );
                  }

                  if (row.kind === 'folder') {
                    const isOpen = expandedDirs.has(row.path);
                    const folderTitle =
                      row.loadState === 'loading'
                        ? `${row.path} (loading…)`
                        : row.loadState === 'unloaded'
                        ? `${row.path} (click to load)`
                        : `${row.path} (${formatNumber(row.fileCount)} files)`;
                    return (
                      <div
                        key={row.id}
                        role="button"
                        tabIndex={0}
                        aria-expanded={isOpen}
                        className="dv-ws-row is-folder"
                        style={{
                          height: vRow.size,
                          transform: `translateY(${vRow.start}px)`,
                          paddingLeft: 10 + row.depth * 14,
                        }}
                        onClick={() => toggleDir(row.path, row.loadState)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            toggleDir(row.path, row.loadState);
                          }
                        }}
                        title={folderTitle}
                      >
                        <span className="dv-ws-caret">
                          {row.loadState === 'loading' ? (
                            <Loader2 size={11} className="dv-ws-spin" aria-hidden="true" />
                          ) : isOpen ? (
                            <ChevronDown size={12} />
                          ) : (
                            <ChevronRight size={12} />
                          )}
                        </span>
                        {isOpen ? (
                          <FolderOpen size={14} className="dv-ws-icon" aria-hidden="true" />
                        ) : (
                          <Folder size={14} className="dv-ws-icon" aria-hidden="true" />
                        )}
                        <span className="dv-ws-row-label">{row.name}</span>
                      </div>
                    );
                  }

                  const entry = row.entry;
                  const isActive = activeFilePath === entry.path;
                  const isLoading = loadingFilePath === entry.path;
                  const isFiltered = filterQuery.trim() !== '';
                  const dirHint = isFiltered && entry.path.includes('/')
                    ? entry.path.slice(0, entry.path.lastIndexOf('/'))
                    : '';

                  return (
                    <div
                      key={row.id}
                      role="button"
                      tabIndex={0}
                      className={`dv-ws-row ${isActive ? 'is-active' : ''} ${
                        isLoading ? 'is-loading' : ''
                      }`}
                      style={{
                        height: vRow.size,
                        transform: `translateY(${vRow.start}px)`,
                        paddingLeft: (isFiltered ? 12 : 24) + row.depth * 14,
                      }}
                      onClick={() => {
                        onSelectFile(entry, false);
                        if (window.innerWidth <= 900) {
                          onToggleSidebar();
                        }
                      }}
                      onDoubleClick={() => {
                        onSelectFile(entry, true);
                        if (window.innerWidth <= 900) {
                          onToggleSidebar();
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onSelectFile(entry, true);
                        }
                      }}
                      title={`${entry.path} (click to preview, double-click to pin)`}
                    >
                      {isLoading ? (
                        <Loader2 size={14} className="dv-ws-icon dv-ws-spin" aria-hidden="true" />
                      ) : (
                        renderKindIcon(entry.inferredKind)
                      )}
                      <span className="dv-ws-row-label">{entry.name}</span>
                      {dirHint && <span className="dv-ws-row-path-sub">{dirHint}</span>}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div
          ref={onPortalHostChange}
          className="dv-ws-portal-host"
          hidden={effectivePane !== 'contents' || contentSlot === null}
        />

        <div
          className={`dv-ws-resize-handle ${resizing ? 'is-resizing' : ''}`}
          onPointerDown={handleResizeStart}
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize folder sidebar"
        />
      </aside>
    </>
  );
}
