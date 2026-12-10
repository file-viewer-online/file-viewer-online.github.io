import '../styles/viewer-chrome.css';
import {
  FilePlus2,
  FileText,
  FolderOpen,
  Keyboard,
  Link2,
  Moon,
  Search,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { FileKind, OpenFileTab, ThemeMode } from '../types';
import { FORMAT_META, SWITCHABLE_TEXT_KINDS } from '../utils/fileDetect';
import type { WorkspaceFileEntry, WorkspaceFolder } from '../utils/folderWorkspace';
import { SAMPLE_SPECS } from '../utils/sampleSpecs';

interface CommandItem {
  id: string;
  label: string;
  hint?: string;
  keywords: string;
  icon: 'tab' | 'open' | 'folder' | 'url' | 'sample' | 'theme' | 'keys' | 'close';
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  initialMode?: 'commands' | 'url';
  tabs: OpenFileTab[];
  activeTab: OpenFileTab | null;
  theme: ThemeMode;
  headerHidden?: boolean;
  workspace?: WorkspaceFolder | null;
  onClose: () => void;
  onSelectTab: (id: string | null) => void;
  onCloseTab: (id: string) => void;
  onCloseAllTabs: () => void;
  onOpenPicker: () => void;
  onOpenFolder?: () => void;
  onCloseFolder?: () => void;
  onSelectWorkspaceFile?: (entry: WorkspaceFileEntry, pin: boolean) => void;
  onOpenUrl: (url: string) => void;
  onLoadSample: (id: string) => void;
  onChangeKind: (id: string, kind: FileKind) => void;
  onToggleTheme: () => void;
  onToggleHeader?: () => void;
  onOpenShortcuts: () => void;
}

export function CommandPalette({
  open,
  initialMode = 'commands',
  tabs,
  activeTab,
  theme,
  headerHidden = false,
  workspace = null,
  onClose,
  onSelectTab,
  onCloseTab,
  onCloseAllTabs,
  onOpenPicker,
  onOpenFolder,
  onCloseFolder,
  onSelectWorkspaceFile,
  onOpenUrl,
  onLoadSample,
  onChangeKind,
  onToggleTheme,
  onToggleHeader,
  onOpenShortcuts,
}: CommandPaletteProps) {
  const [mode, setMode] = useState<'commands' | 'url'>(initialMode);
  const [query, setQuery] = useState('');
  const [urlInput, setUrlInput] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);

  const inputRef = useRef<HTMLInputElement>(null);
  const urlRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setMode(initialMode);
    setQuery('');
    setUrlInput('');
    setActiveIdx(0);
    window.setTimeout(() => {
      if (initialMode === 'url') {
        urlRef.current?.focus();
      } else {
        inputRef.current?.focus();
      }
    }, 10);
  }, [open, initialMode]);

  const commands = useMemo<CommandItem[]>(() => {
    const list: CommandItem[] = [];

    for (const tab of tabs) {
      list.push({
        id: `tab-${tab.id}`,
        label: `Switch to ${tab.name}`,
        hint: FORMAT_META[tab.kind].shortLabel,
        keywords: `tab switch ${tab.name} ${tab.kind}`,
        icon: 'tab',
        run: () => {
          onSelectTab(tab.id);
          onClose();
        },
      });
    }

    list.push({
      id: 'open-file',
      label: 'Open local file…',
      hint: '⌘O',
      keywords: 'open file browse disk upload',
      icon: 'open',
      run: () => {
        onClose();
        onOpenPicker();
      },
    });

    if (onOpenFolder) {
      list.push({
        id: 'open-folder',
        label: workspace ? 'Open another folder…' : 'Open local folder…',
        hint: '⌘⇧O',
        keywords: 'open folder directory tree workspace browse',
        icon: 'folder',
        run: () => {
          onClose();
          onOpenFolder();
        },
      });
    }

    if (workspace && onCloseFolder) {
      list.push({
        id: 'close-folder',
        label: `Close folder (${workspace.rootName})`,
        keywords: `close folder directory workspace ${workspace.rootName}`,
        icon: 'close',
        run: () => {
          onCloseFolder();
          onClose();
        },
      });
    }

    list.push({
      id: 'open-url',
      label: 'Open file from URL…',
      hint: 'Fetch',
      keywords: 'url link fetch remote github raw',
      icon: 'url',
      run: () => {
        setMode('url');
        window.setTimeout(() => urlRef.current?.focus(), 10);
      },
    });

    if (activeTab && onToggleHeader) {
      list.push({
        id: 'toggle-header',
        label: headerHidden ? 'Show header & toolbar' : 'Hide header & toolbar (Focus mode)',
        hint: 'Shift+F',
        keywords: 'focus fullscreen header toolbar hide show zen reading',
        icon: 'tab',
        run: () => {
          onToggleHeader();
          onClose();
        },
      });
    }

    if (activeTab) {
      if (SWITCHABLE_TEXT_KINDS.includes(activeTab.kind)) {
        for (const k of SWITCHABLE_TEXT_KINDS) {
          if (k === activeTab.kind) continue;
          list.push({
            id: `kind-${k}`,
            label: `View as ${FORMAT_META[k].label}`,
            hint: FORMAT_META[k].shortLabel,
            keywords: `format view as convert switch ${k} ${FORMAT_META[k].label}`,
            icon: 'tab',
            run: () => {
              onChangeKind(activeTab.id, k);
              onClose();
            },
          });
        }
      }

      list.push({
        id: 'close-tab',
        label: `Close ${activeTab.name}`,
        keywords: `close tab ${activeTab.name}`,
        icon: 'close',
        run: () => {
          onCloseTab(activeTab.id);
          onClose();
        },
      });
    }

    if (tabs.length >= 2) {
      list.push({
        id: 'close-all',
        label: `Close all ${tabs.length} tabs`,
        keywords: 'close all clear tabs workspace',
        icon: 'close',
        run: () => {
          onCloseAllTabs();
          onClose();
        },
      });
    }

    for (const s of SAMPLE_SPECS) {
      list.push({
        id: `sample-${s.id}`,
        label: `Try sample: ${s.name}`,
        hint: s.subtitle,
        keywords: `sample demo try ${s.name} ${s.kind}`,
        icon: 'sample',
        run: () => {
          onClose();
          onLoadSample(s.id);
        },
      });
    }

    list.push({
      id: 'theme',
      label: theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode',
      keywords: 'theme dark light appearance mode',
      icon: 'theme',
      run: () => {
        onToggleTheme();
        onClose();
      },
    });

    list.push({
      id: 'shortcuts',
      label: 'Keyboard shortcuts',
      hint: '?',
      keywords: 'help shortcuts hotkeys keys',
      icon: 'keys',
      run: () => {
        onClose();
        onOpenShortcuts();
      },
    });

    return list;
  }, [
    tabs,
    activeTab,
    theme,
    headerHidden,
    workspace,
    onSelectTab,
    onClose,
    onOpenPicker,
    onOpenFolder,
    onCloseFolder,
    onChangeKind,
    onCloseTab,
    onCloseAllTabs,
    onLoadSample,
    onToggleTheme,
    onToggleHeader,
    onOpenShortcuts,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    const terms = q.split(/\s+/);
    const matchedCmds = commands.filter((item) => {
      const hay = `${item.label} ${item.keywords}`.toLowerCase();
      return terms.every((t) => hay.includes(t));
    });

    if (!workspace || !onSelectWorkspaceFile) {
      return matchedCmds;
    }

    const fileMatches: CommandItem[] = [];
    for (const entry of workspace.entries) {
      if (terms.every((t) => entry.lowerPath.includes(t))) {
        fileMatches.push({
          id: `ws-${entry.path}`,
          label: entry.path,
          hint: FORMAT_META[entry.inferredKind].shortLabel,
          keywords: entry.lowerPath,
          icon: 'tab',
          run: () => {
            onSelectWorkspaceFile(entry, true);
            onClose();
          },
        });
        if (fileMatches.length >= 25) break;
      }
    }

    return [...fileMatches, ...matchedCmds];
  }, [commands, query, workspace, onSelectWorkspaceFile, onClose]);

  if (!open) return null;

  const safeActiveIdx = filtered.length > 0 ? Math.min(activeIdx, filtered.length - 1) : 0;

  const renderIcon = (icon: CommandItem['icon']) => {
    switch (icon) {
      case 'open':
        return <FilePlus2 size={14} />;
      case 'folder':
        return <FolderOpen size={14} />;
      case 'url':
        return <Link2 size={14} />;
      case 'sample':
        return <Sparkles size={14} />;
      case 'theme':
        return theme === 'light' ? <Moon size={14} /> : <Sun size={14} />;
      case 'keys':
        return <Keyboard size={14} />;
      case 'close':
        return <X size={14} />;
      default:
        return <FileText size={14} />;
    }
  };

  return (
    <div
      className="dv-cmdk-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      onClick={onClose}
    >
      <div className="dv-cmdk-card" onClick={(e) => e.stopPropagation()}>
        {mode === 'url' ? (
          <form
            className="dv-cmdk-url-form"
            onSubmit={(e) => {
              e.preventDefault();
              const trimmed = urlInput.trim();
              if (!trimmed) return;
              onClose();
              onOpenUrl(trimmed);
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <strong style={{ fontSize: 13.5 }}>Open file from URL</strong>
              <button
                type="button"
                className="dv-btn dv-btn--icon dv-btn--ghost"
                aria-label="Back to commands"
                onClick={() => setMode('commands')}
              >
                <X size={14} />
              </button>
            </div>
            <input
              ref={urlRef}
              type="url"
              className="dv-cmdk-url-input"
              placeholder="https://raw.githubusercontent.com/..."
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.stopPropagation();
                  onClose();
                }
              }}
            />
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                Requires CORS enabled on the target host
              </span>
              <div style={{ display: 'flex', gap: 6 }}>
                <button type="button" className="dv-btn" onClick={onClose}>
                  Cancel
                </button>
                <button type="submit" className="dv-btn dv-btn--primary" disabled={!urlInput.trim()}>
                  Open URL
                </button>
              </div>
            </div>
          </form>
        ) : (
          <>
            <div className="dv-cmdk-input-row">
              <Search size={15} />
              <input
                ref={inputRef}
                type="text"
                className="dv-cmdk-input"
                placeholder="Type a command, file, or sample…"
                aria-label="Command search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActiveIdx(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation();
                    onClose();
                  } else if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    if (filtered.length > 0) {
                      setActiveIdx((i) => (i + 1) % filtered.length);
                    }
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    if (filtered.length > 0) {
                      setActiveIdx((i) => (i - 1 + filtered.length) % filtered.length);
                    }
                  } else if (e.key === 'Enter') {
                    e.preventDefault();
                    filtered[safeActiveIdx]?.run();
                  }
                }}
              />
              <button
                type="button"
                className="dv-btn dv-btn--icon dv-btn--ghost"
                aria-label="Close"
                onClick={onClose}
              >
                <X size={14} />
              </button>
            </div>

            <div className="dv-cmdk-list" role="listbox">
              {filtered.length === 0 ? (
                <div className="dv-cmdk-empty">No matching commands</div>
              ) : (
                filtered.map((item, idx) => (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={idx === safeActiveIdx}
                    className={`dv-cmdk-item ${idx === safeActiveIdx ? 'is-active' : ''}`}
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={item.run}
                  >
                    <span className="dv-cmdk-item-left">
                      {renderIcon(item.icon)}
                      <span>{item.label}</span>
                    </span>
                    {item.hint && <span className="dv-cmdk-item-sub">{item.hint}</span>}
                  </button>
                ))
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
