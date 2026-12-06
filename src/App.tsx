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
import { DropOverlay } from './components/DropOverlay';
import { LandingView } from './components/LandingView';
import { Toast } from './components/Toast';
import { TopBar } from './components/TopBar';
import type { EncodingChoice, FileKind, OpenFileTab, ThemeMode, ViewerProps } from './types';
import { detectFileKind, sniffTextKind } from './utils/fileDetect';
import { buildSampleFile } from './utils/samples';

const CsvViewer = lazy(() => import('./viewers/CsvViewer'));
const JsonViewer = lazy(() => import('./viewers/JsonViewer'));
const LogViewer = lazy(() => import('./viewers/LogViewer'));
const DocViewer = lazy(() => import('./viewers/DocViewer'));
const MarkdownViewer = lazy(() => import('./viewers/MarkdownViewer'));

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
    case 'json':
      return 'json';
    case 'markdown':
      return 'md';
    case 'docx':
      return 'docx';
    case 'doc':
      return 'doc';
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

  const fileInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);

  const notify = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 2200);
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

      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (!isTyping && e.key === '/' && searchInputRef.current) {
        e.preventDefault();
        searchInputRef.current.focus();
        searchInputRef.current.select();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [triggerFilePicker]);

  const activeTab = tabs.find((t) => t.id === activeTabId) ?? null;

  const renderViewer = (tab: OpenFileTab) => {
    const props: ViewerProps = {
      tab,
      onChangeKind: handleChangeKind,
      onChangeEncoding: handleChangeEncoding,
      onNotify: notify,
      searchInputRef,
    };

    switch (tab.kind) {
      case 'csv':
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
    }
  };

  return (
    <div className="dv-app">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="sr-only"
        accept=".csv,.tsv,.tab,.json,.jsonl,.ndjson,.geojson,.log,.out,.err,.txt,.docx,.doc,.md,.markdown,.mdx"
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
        onToggleTheme={toggleTheme}
      />

      <div className="dv-main">
        {!activeTab ? (
          <LandingView
            onOpenPicker={triggerFilePicker}
            onLoadSample={handleLoadSample}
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
    </div>
  );
}
