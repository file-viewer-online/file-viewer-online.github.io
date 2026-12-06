import {
  Component,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { CommandPalette } from './components/CommandPalette';
import { DropOverlay } from './components/DropOverlay';
import { LandingView } from './components/LandingView';
import { ShortcutsModal } from './components/ShortcutsModal';
import { Toast } from './components/Toast';
import { TopBar } from './components/TopBar';
import type { EncodingChoice, FileKind, OpenFileTab, ThemeMode, ViewerProps } from './types';
import { detectFileKind, sniffTextKind } from './utils/fileDetect';
import { buildSampleFile } from './utils/samples';
import {
  clearPersistedSession,
  loadPersistedSession,
  savePersistedSession,
} from './utils/sessionStore';

const CsvViewer = lazy(() => import('./viewers/CsvViewer'));
const JsonViewer = lazy(() => import('./viewers/JsonViewer'));
const LogViewer = lazy(() => import('./viewers/LogViewer'));
const DocViewer = lazy(() => import('./viewers/DocViewer'));
const MarkdownViewer = lazy(() => import('./viewers/MarkdownViewer'));
const CodeViewer = lazy(() => import('./viewers/CodeViewer'));
const ZipViewer = lazy(() => import('./viewers/ZipViewer'));

const THEME_STORAGE_KEY = 'fvo-theme';

interface ErrorBoundaryState {
  error: Error | null;
}

class ViewerErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="dv-state-box">
          <p>Failed to render file: {this.state.error.message}</p>
          <button
            type="button"
            className="dv-btn"
            onClick={() => this.setState({ error: null })}
          >
            Retry
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function getInitialTheme(): ThemeMode {
  const attr = document.documentElement.getAttribute('data-theme');
  if (attr === 'dark' || attr === 'light') return attr;
  return 'light';
}

function extForKind(kind: FileKind): string {
  switch (kind) {
    case 'csv':
      return 'csv';
    case 'xlsx':
      return 'xlsx';
    case 'json':
      return 'json';
    case 'markdown':
      return 'md';
    case 'docx':
      return 'docx';
    case 'doc':
      return 'doc';
    case 'zip':
      return 'zip';
    case 'code':
      return 'txt';
    default:
      return 'log';
  }
}

export default function App() {
  const [tabs, setTabs] = useState<OpenFileTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [theme, setTheme] = useState<ThemeMode>(getInitialTheme);
  const [isDragging, setIsDragging] = useState(false);
  const [loadingSampleId, setLoadingSampleId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteMode, setPaletteMode] = useState<'commands' | 'url'>('commands');
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);
  const hydratedRef = useRef(false);

  const notify = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 2400);
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next: ThemeMode = prev === 'light' ? 'dark' : 'light';
      document.documentElement.setAttribute('data-theme', next);
      try {
        localStorage.setItem(THEME_STORAGE_KEY, next);
      } catch {
        // Ignore storage restrictions
      }
      return next;
    });
  }, []);

  const openBufferAsTab = useCallback(
    (name: string, buffer: ArrayBuffer, size?: number) => {
      const { kind, detectedEncoding } = detectFileKind(name, buffer);
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const newTab: OpenFileTab = {
        id,
        name,
        size: size ?? buffer.byteLength,
        buffer,
        kind,
        detectedKind: kind,
        encoding: 'auto',
        detectedEncoding,
        addedAt: Date.now(),
      };
      setTabs((prev) => [...prev, newTab]);
      setActiveTabId(id);
    },
    []
  );

  const openFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const files = Array.from(fileList);
      if (files.length === 0) return;

      for (const file of files) {
        try {
          const buffer = await file.arrayBuffer();
          openBufferAsTab(file.name, buffer, file.size);
        } catch {
          notify(`Unable to read file: ${file.name}`);
        }
      }
    },
    [openBufferAsTab, notify]
  );

  const handleLoadSample = useCallback(
    async (sampleId: string) => {
      setLoadingSampleId(sampleId);
      try {
        const sample = await buildSampleFile(sampleId);
        openBufferAsTab(sample.name, sample.buffer);
      } catch {
        notify('Failed to load sample');
      } finally {
        setLoadingSampleId(null);
      }
    },
    [openBufferAsTab, notify]
  );

  const openFromUrl = useCallback(
    async (rawUrl: string) => {
      let parsedUrl: URL;
      try {
        parsedUrl = new URL(rawUrl);
        if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
          throw new Error('Only HTTP/HTTPS URLs are supported');
        }
      } catch {
        notify('Please enter a valid HTTP or HTTPS URL');
        return;
      }

      notify('Fetching remote file…');
      try {
        const res = await fetch(parsedUrl.toString());
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const buffer = await res.arrayBuffer();
        const pathName = decodeURIComponent(
          parsedUrl.pathname.split('/').filter(Boolean).pop() || 'remote-file.txt'
        );
        openBufferAsTab(pathName, buffer, buffer.byteLength);
        notify(`Opened ${pathName}`);
      } catch {
        notify('Could not fetch URL (network error or CORS blocked)');
      }
    },
    [openBufferAsTab, notify]
  );

  // Hydrate persisted tabs from IndexedDB + handle ?sample= / ?url= params
  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams(window.location.search);
    const sampleParam = params.get('sample');
    const urlParam = params.get('url');

    loadPersistedSession().then((session) => {
      if (cancelled) return;
      if (session && session.tabs.length > 0) {
        setTabs(session.tabs);
        setActiveTabId(session.activeTabId);
      }
      hydratedRef.current = true;

      if (sampleParam) {
        void handleLoadSample(sampleParam);
      } else if (urlParam) {
        void openFromUrl(urlParam);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [handleLoadSample, openFromUrl]);

  // Persist open tabs to IndexedDB
  useEffect(() => {
    if (!hydratedRef.current) return;
    if (tabs.length === 0) {
      void clearPersistedSession();
    } else {
      savePersistedSession(tabs, activeTabId);
    }
  }, [tabs, activeTabId]);

  // Chromium desktop PWA File Handling API
  useEffect(() => {
    if (!('launchQueue' in window) || !window.launchQueue) return;
    window.launchQueue.setConsumer(async ({ files }) => {
      if (!files || files.length === 0) return;
      const loaded: File[] = [];
      for (const handle of files) {
        try {
          loaded.push(await handle.getFile());
        } catch {
          notify('Could not open launched file');
        }
      }
      if (loaded.length > 0) {
        await openFiles(loaded);
      }
    });
  }, [openFiles, notify]);

  const handleCloseTab = useCallback(
    (id: string) => {
      setTabs((prev) => {
        const idx = prev.findIndex((t) => t.id === id);
        if (idx === -1) return prev;
        const next = prev.filter((t) => t.id !== id);
        if (activeTabId === id) {
          const fallback = next[idx] ?? next[idx - 1] ?? null;
          setActiveTabId(fallback ? fallback.id : null);
        }
        return next;
      });
    },
    [activeTabId]
  );

  const handleCloseAllTabs = useCallback(() => {
    setTabs([]);
    setActiveTabId(null);
  }, []);

  const handleChangeKind = useCallback((id: string, kind: FileKind) => {
    setTabs((prev) => prev.map((t) => (t.id === id ? { ...t, kind } : t)));
  }, []);

  const handleChangeEncoding = useCallback((id: string, encoding: EncodingChoice) => {
    setTabs((prev) => prev.map((t) => (t.id === id ? { ...t, encoding } : t)));
  }, []);

  const triggerFilePicker = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  // Global drag-and-drop
  useEffect(() => {
    const hasFiles = (e: DragEvent) =>
      Array.from(e.dataTransfer?.types ?? []).includes('Files');

    const onDragEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepthRef.current += 1;
      setIsDragging(true);
    };

    const onDragOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = 'copy';
      }
    };

    const onDragLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        setIsDragging(false);
      }
    };

    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepthRef.current = 0;
      setIsDragging(false);
      if (e.dataTransfer?.files?.length) {
        void openFiles(e.dataTransfer.files);
      }
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);

    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [openFiles]);

  // Global paste (text or files)
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.clipboardData?.files?.length) {
        e.preventDefault();
        void openFiles(e.clipboardData.files);
        return;
      }

      const text = e.clipboardData?.getData('text/plain');
      if (text && text.trim()) {
        e.preventDefault();
        const kind = sniffTextKind(text);
        const bytes = new TextEncoder().encode(text);
        const name = `clipboard.${extForKind(kind)}`;
        openBufferAsTab(name, bytes.buffer, bytes.byteLength);
        notify(`Opened from clipboard as ${kind.toUpperCase()}`);
      }
    };

    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [openFiles, openBufferAsTab, notify]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        triggerFilePicker();
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShortcutsOpen(false);
        setPaletteMode('commands');
        setPaletteOpen((v) => !v);
        return;
      }

      if (e.altKey && (e.key === '[' || e.key === ']') && tabs.length > 1) {
        e.preventDefault();
        const curIdx = tabs.findIndex((t) => t.id === activeTabId);
        const delta = e.key === ']' ? 1 : -1;
        const base = curIdx === -1 ? 0 : curIdx;
        const nextIdx = (base + delta + tabs.length) % tabs.length;
        setActiveTabId(tabs[nextIdx].id);
        return;
      }

      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (!isTyping && e.key === '?') {
        e.preventDefault();
        setPaletteOpen(false);
        setShortcutsOpen((v) => !v);
        return;
      }

      if (!isTyping && e.key === '/' && searchInputRef.current) {
        e.preventDefault();
        searchInputRef.current.focus();
        searchInputRef.current.select();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [triggerFilePicker, tabs, activeTabId]);

  const activeTab = tabs.find((t) => t.id === activeTabId) ?? null;

  const renderViewer = (tab: OpenFileTab) => {
    const props: ViewerProps = {
      tab,
      onChangeKind: handleChangeKind,
      onChangeEncoding: handleChangeEncoding,
      onNotify: notify,
      searchInputRef,
      onOpenGeneratedFile: openBufferAsTab,
    };

    switch (tab.kind) {
      case 'csv':
      case 'xlsx':
        return <CsvViewer key={tab.id} {...props} />;
      case 'json':
        return <JsonViewer key={tab.id} {...props} />;
      case 'log':
        return <LogViewer key={tab.id} {...props} />;
      case 'docx':
      case 'doc':
        return <DocViewer key={tab.id} {...props} />;
      case 'markdown':
        return <MarkdownViewer key={tab.id} {...props} />;
      case 'code':
        return <CodeViewer key={tab.id} {...props} />;
      case 'zip':
        return <ZipViewer key={tab.id} {...props} />;
    }
  };

  return (
    <div className="dv-app">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="sr-only"
        onChange={(e) => {
          if (e.target.files?.length) {
            void openFiles(e.target.files);
            e.target.value = '';
          }
        }}
      />

      <TopBar
        tabs={tabs}
        activeTabId={activeTabId}
        theme={theme}
        onSelectTab={setActiveTabId}
        onCloseTab={handleCloseTab}
        onOpenPicker={triggerFilePicker}
        onOpenPalette={() => {
          setPaletteMode('commands');
          setPaletteOpen(true);
        }}
        onToggleTheme={toggleTheme}
      />

      <div className="dv-main">
        {!activeTab ? (
          <LandingView
            onOpenPicker={triggerFilePicker}
            onLoadSample={handleLoadSample}
            onOpenUrlPrompt={() => {
              setPaletteMode('url');
              setPaletteOpen(true);
            }}
            loadingSampleId={loadingSampleId}
          />
        ) : (
          <ViewerErrorBoundary key={activeTab.id}>
            <Suspense
              fallback={
                <div className="dv-state-box">
                  <div className="dv-spinner" />
                  <span>Loading viewer…</span>
                </div>
              }
            >
              {renderViewer(activeTab)}
            </Suspense>
          </ViewerErrorBoundary>
        )}
      </div>

      {isDragging && <DropOverlay />}
      <Toast message={toast} />

      <CommandPalette
        open={paletteOpen}
        initialMode={paletteMode}
        tabs={tabs}
        activeTab={activeTab}
        theme={theme}
        onClose={() => setPaletteOpen(false)}
        onSelectTab={setActiveTabId}
        onCloseTab={handleCloseTab}
        onCloseAllTabs={handleCloseAllTabs}
        onOpenPicker={triggerFilePicker}
        onOpenUrl={(url) => void openFromUrl(url)}
        onLoadSample={(id) => void handleLoadSample(id)}
        onChangeKind={handleChangeKind}
        onToggleTheme={toggleTheme}
        onOpenShortcuts={() => setShortcutsOpen(true)}
      />

      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </div>
  );
}
