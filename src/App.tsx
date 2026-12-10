import {
  Component,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react';
import { AlertTriangle, PanelTopOpen, X } from 'lucide-react';
import { DropOverlay } from './components/DropOverlay';
import { LandingView } from './components/LandingView';
import { Toast } from './components/Toast';
import { TopBar } from './components/TopBar';
import type {
  EncodingChoice,
  FileKind,
  OpenFileTab,
  ThemeMode,
  ToastTone,
  ViewerProps,
} from './types';
import { detectFileKind, sniffTextKind } from './utils/fileDetect';
import {
  isMediaExt,
  isZeroCopyStreamingExt,
  MAX_BATCH_FILES,
  validateFileBuffer,
  validateFileHeader,
  validateFilePreRead,
} from './utils/fileGuard';
import { formatBytes } from './utils/formatBytes';
import { purgeLegacySessionStorage } from './utils/sessionStore';

const CHUNK_RELOAD_KEY = 'fvo-chunk-reload-ts';

function isChunkLoadError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return (
    /failed to fetch dynamically imported module/i.test(msg) ||
    /importing a module script failed/i.test(msg) ||
    /error loading dynamically imported module/i.test(msg) ||
    /chunkloaderror/i.test(msg) ||
    /loading chunk .* failed/i.test(msg)
  );
}

function triggerCleanReload(): boolean {
  try {
    const last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || '0');
    if (Date.now() - last < 30_000) {
      return false;
    }
    sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
  } catch {
    // Proceed even if sessionStorage is restricted
  }
  window.location.reload();
  return true;
}

function lazyWithRetry<T extends ComponentType<any>>(
  importer: () => Promise<{ default: T }>
) {
  return lazy(async () => {
    const delays = [250, 700];
    let lastError: unknown;
    for (let attempt = 0; attempt <= delays.length; attempt += 1) {
      try {
        return await importer();
      } catch (err) {
        lastError = err;
        if (attempt < delays.length) {
          await new Promise<void>((r) => window.setTimeout(r, delays[attempt]));
        }
      }
    }
    if (isChunkLoadError(lastError)) {
      if (triggerCleanReload()) {
        // Keep Suspense pending while browser reloads to the latest deployed build
        return await new Promise<{ default: T }>(() => {});
      }
    }
    throw lastError;
  });
}

const loadCsvViewer = () => import('./viewers/CsvViewer');
const loadJsonViewer = () => import('./viewers/JsonViewer');
const loadCodeViewer = () => import('./viewers/CodeViewer');
const loadPdfViewer = () => import('./viewers/PdfViewer');
const loadImageViewer = () => import('./viewers/ImageViewer');

const CsvViewer = lazyWithRetry(loadCsvViewer);
const JsonViewer = lazyWithRetry(loadJsonViewer);
const LogViewer = lazyWithRetry(() => import('./viewers/LogViewer'));
const DocViewer = lazyWithRetry(() => import('./viewers/DocViewer'));
const MarkdownViewer = lazyWithRetry(() => import('./viewers/MarkdownViewer'));
const CodeViewer = lazyWithRetry(loadCodeViewer);
const ZipViewer = lazyWithRetry(() => import('./viewers/ZipViewer'));
const PdfViewer = lazyWithRetry(loadPdfViewer);
const ImageViewer = lazyWithRetry(loadImageViewer);
const MediaViewer = lazyWithRetry(() => import('./viewers/MediaViewer'));
const PptxViewer = lazyWithRetry(() => import('./viewers/PptxViewer'));
const RecordViewer = lazyWithRetry(() => import('./viewers/RecordViewer'));
const NotebookViewer = lazyWithRetry(() => import('./viewers/NotebookViewer'));
const XmindViewer = lazyWithRetry(() => import('./viewers/XmindViewer'));
const SubtitleViewer = lazyWithRetry(() => import('./viewers/SubtitleViewer'));
const Model3DViewer = lazyWithRetry(() => import('./viewers/Model3DViewer'));
const UAssetViewer = lazyWithRetry(() => import('./viewers/UAssetViewer'));
const EpubViewer = lazyWithRetry(() => import('./viewers/EpubViewer'));
const FontViewer = lazyWithRetry(() => import('./viewers/FontViewer'));
const HarViewer = lazyWithRetry(() => import('./viewers/HarViewer'));
const SqliteViewer = lazyWithRetry(() => import('./viewers/SqliteViewer'));
const PsdViewer = lazyWithRetry(() => import('./viewers/PsdViewer'));
const BinaryViewer = lazyWithRetry(() => import('./viewers/BinaryViewer'));
const GpxViewer = lazyWithRetry(() => import('./viewers/GpxViewer'));
const OfdViewer = lazyWithRetry(() => import('./viewers/OfdViewer'));

const CommandPalette = lazyWithRetry(() =>
  import('./components/CommandPalette').then((m) => ({ default: m.CommandPalette }))
);
const ShortcutsModal = lazyWithRetry(() =>
  import('./components/ShortcutsModal').then((m) => ({ default: m.ShortcutsModal }))
);

const THEME_STORAGE_KEY = 'fvo-theme';
const HEADER_SNIFF_BYTES = 65536;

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
      const chunkErr = isChunkLoadError(this.state.error);
      return (
        <div className="dv-state-box">
          <p>
            {chunkErr
              ? 'A newer version of the app was deployed or the viewer chunk failed to load.'
              : `Failed to render file: ${this.state.error.message}`}
          </p>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="dv-btn dv-btn--primary"
              onClick={() => window.location.reload()}
            >
              Reload app
            </button>
            {!chunkErr && (
              <button
                type="button"
                className="dv-btn"
                onClick={() => this.setState({ error: null })}
              >
                Retry
              </button>
            )}
          </div>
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
    case 'har':
      return 'har';
    case 'notebook':
      return 'ipynb';
    case 'xmind':
      return 'xmind';
    case 'epub':
      return 'epub';
    case 'subtitle':
      return 'srt';
    case 'sqlite':
      return 'sqlite';
    case 'font':
      return 'ttf';
    case 'model3d':
      return 'stl';
    case 'uasset':
      return 'uasset';
    case 'psd':
      return 'psd';
    case 'markdown':
      return 'md';
    case 'docx':
      return 'docx';
    case 'doc':
      return 'doc';
    case 'pptx':
      return 'pptx';
    case 'pdf':
      return 'pdf';
    case 'ofd':
      return 'ofd';
    case 'gpx':
      return 'gpx';
    case 'image':
      return 'svg';
    case 'record':
      return 'eml';
    case 'zip':
      return 'zip';
    case 'binary':
      return 'bin';
    case 'code':
      return 'txt';
    default:
      return 'log';
  }
}

interface ToastState {
  message: string;
  tone: ToastTone;
}

interface PendingLargeFile {
  file: File;
  reason: string;
}

export default function App() {
  const [tabs, setTabs] = useState<OpenFileTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [theme, setTheme] = useState<ThemeMode>(getInitialTheme);
  const [isDragging, setIsDragging] = useState(false);
  const [loadingSampleId, setLoadingSampleId] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteMode, setPaletteMode] = useState<'commands' | 'url'>('commands');
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [headerHidden, setHeaderHidden] = useState(false);
  const [pendingLargeFiles, setPendingLargeFiles] = useState<PendingLargeFile[]>([]);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);

  const notify = useCallback((message: string, tone: ToastTone = 'info') => {
    setToast({ message, tone });
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(
      () => {
        setToast(null);
        toastTimerRef.current = null;
      },
      tone === 'warn' ? 4200 : 2400
    );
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

  const openBlobAsTab = useCallback(
    (name: string, blob: Blob, headBuffer: ArrayBuffer) => {
      const { kind, detectedEncoding } = detectFileKind(name, headBuffer);
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const newTab: OpenFileTab = {
        id,
        name,
        size: blob.size,
        buffer: new ArrayBuffer(0),
        blob,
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

  const openStreamUrlAsTab = useCallback(
    (name: string, streamUrl: string, headBuffer: ArrayBuffer, size: number) => {
      const { kind, detectedEncoding } = detectFileKind(name, headBuffer);
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const newTab: OpenFileTab = {
        id,
        name,
        size,
        buffer: new ArrayBuffer(0),
        streamUrl,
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

  const openValidatedBuffer = useCallback(
    (name: string, buffer: ArrayBuffer) => {
      const check = validateFileBuffer(name, buffer);
      if (check.status === 'block') {
        notify(`Skipped ${name}: ${check.reason}`, 'warn');
        return;
      }
      openBufferAsTab(name, buffer, buffer.byteLength);
    },
    [openBufferAsTab, notify]
  );

  const openFiles = useCallback(
    async (fileList: FileList | File[], skippedDirs = 0, allowWarn = false) => {
      const allFiles = Array.from(fileList);
      if (allFiles.length === 0) {
        if (skippedDirs > 0) {
          notify('Folders cannot be dropped directly — select files inside instead.', 'warn');
        }
        return;
      }

      const capped = allFiles.slice(0, MAX_BATCH_FILES);
      const truncatedCount = Math.max(0, allFiles.length - capped.length);
      const skipped: Array<{ name: string; reason: string }> = [];
      const warningsToConfirm: PendingLargeFile[] = [];

      for (let i = 0; i < capped.length; i += 1) {
        const file = capped[i];
        const preCheck = validateFilePreRead(file.name, file.size);
        if (preCheck.status === 'block') {
          skipped.push({ name: file.name, reason: preCheck.reason });
          continue;
        }
        if (preCheck.status === 'warn' && !allowWarn) {
          warningsToConfirm.push({ file, reason: preCheck.reason });
          continue;
        }

        try {
          const headBuf = await file.slice(0, HEADER_SNIFF_BYTES).arrayBuffer();
          const headCheck = validateFileHeader(file.name, new Uint8Array(headBuf));
          if (headCheck.status === 'block') {
            skipped.push({ name: file.name, reason: headCheck.reason });
            continue;
          }

          const sniffedKind = detectFileKind(file.name, headBuf).kind;
          const shouldStreamBlob =
            isZeroCopyStreamingExt(file.name) ||
            sniffedKind === 'video' ||
            sniffedKind === 'audio' ||
            sniffedKind === 'pdf' ||
            sniffedKind === 'image' ||
            sniffedKind === 'binary';

          if (shouldStreamBlob) {
            openBlobAsTab(file.name, file, headBuf);
          } else {
            const buffer = await file.arrayBuffer();
            openBufferAsTab(file.name, buffer, file.size);
          }
        } catch {
          skipped.push({
            name: file.name,
            reason: 'Unable to read item (it may be a folder or inaccessible file).',
          });
        }

        if (capped.length > 1 && i + 1 < capped.length) {
          await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
        }
      }

      if (warningsToConfirm.length > 0) {
        setPendingLargeFiles((prev) => [...prev, ...warningsToConfirm]);
      }

      if (skipped.length === 1 && skippedDirs === 0 && truncatedCount === 0) {
        notify(`Skipped ${skipped[0].name}: ${skipped[0].reason}`, 'warn');
      } else if (skipped.length > 0 || skippedDirs > 0 || truncatedCount > 0) {
        const parts: string[] = [];
        if (skipped.length > 0) {
          const previewNames = skipped
            .slice(0, 2)
            .map((s) => s.name)
            .join(', ');
          const extra = skipped.length > 2 ? ` +${skipped.length - 2} more` : '';
          parts.push(`skipped ${skipped.length} unsupported/oversized file(s) (${previewNames}${extra})`);
        }
        if (skippedDirs > 0) {
          parts.push(`ignored ${skippedDirs} folder(s)`);
        }
        if (truncatedCount > 0) {
          parts.push(`limited batch to ${MAX_BATCH_FILES} files`);
        }
        const msg = parts.join('; ');
        notify(msg.charAt(0).toUpperCase() + msg.slice(1) + '.', 'warn');
      }
    },
    [openBlobAsTab, openBufferAsTab, notify]
  );

  const handleLoadSample = useCallback(
    async (sampleId: string) => {
      setLoadingSampleId(sampleId);
      try {
        const { buildSampleFile } = await import('./utils/samples');
        const sample = await buildSampleFile(sampleId);
        openBufferAsTab(sample.name, sample.buffer);
      } catch {
        notify('Failed to load sample', 'warn');
      } finally {
        setLoadingSampleId(null);
      }
    },
    [openBufferAsTab, notify]
  );

  // Pre-warm core viewer chunks on first user intent (dragging a file, clicking Browse, or typing)
  // so real users get 0ms viewer mount without adding idle network traffic to initial page load
  useEffect(() => {
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (conn?.saveData) return;

    let warmed = false;
    const warm = () => {
      if (warmed) return;
      warmed = true;
      window.removeEventListener('dragenter', warm);
      window.removeEventListener('pointerdown', warm);
      window.removeEventListener('keydown', warm);
      void loadCsvViewer().catch(() => {});
      void loadPdfViewer().catch(() => {});
      void loadJsonViewer().catch(() => {});
      void loadImageViewer().catch(() => {});
    };

    window.addEventListener('dragenter', warm, { once: true, passive: true });
    window.addEventListener('pointerdown', warm, { once: true, passive: true });
    window.addEventListener('keydown', warm, { once: true, passive: true });

    return () => {
      window.removeEventListener('dragenter', warm);
      window.removeEventListener('pointerdown', warm);
      window.removeEventListener('keydown', warm);
    };
  }, []);

  const openFromUrl = useCallback(
    async (rawUrl: string) => {
      let parsedUrl: URL;
      try {
        parsedUrl = new URL(rawUrl);
        if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
          throw new Error('Only HTTP/HTTPS URLs are supported');
        }
      } catch {
        notify('Please enter a valid HTTP or HTTPS URL', 'warn');
        return;
      }

      const pathName = decodeURIComponent(
        parsedUrl.pathname.split('/').filter(Boolean).pop() || 'remote-file.txt'
      );

      notify('Fetching remote file…');
      const abortCtrl = new AbortController();
      try {
        const res = await fetch(parsedUrl.toString(), { signal: abortCtrl.signal });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const lenHeader = Number(res.headers.get('content-length') ?? '0');
        const contentType = res.headers.get('content-type') ?? '';
        if (Number.isFinite(lenHeader) && lenHeader > 0) {
          const pre = validateFilePreRead(pathName, lenHeader);
          if (pre.status === 'block') {
            abortCtrl.abort();
            notify(`Blocked ${pathName} (${formatBytes(lenHeader)}): ${pre.reason}`, 'warn');
            return;
          }
        }

        const isRemoteMedia = isMediaExt(pathName) || /^video\/|^audio\//i.test(contentType);
        if (isRemoteMedia) {
          let headBuf = new ArrayBuffer(0);
          if (res.body) {
            const reader = res.body.getReader();
            const chunks: Uint8Array[] = [];
            let total = 0;
            try {
              while (total < HEADER_SNIFF_BYTES) {
                const { done, value } = await reader.read();
                if (done || !value) break;
                const need = Math.min(value.byteLength, HEADER_SNIFF_BYTES - total);
                chunks.push(need === value.byteLength ? value : value.subarray(0, need));
                total += need;
              }
            } catch {
              // Ignore stream cancel errors after collecting header bytes
            } finally {
              abortCtrl.abort();
            }
            const merged = new Uint8Array(total);
            let off = 0;
            for (const c of chunks) {
              merged.set(c, off);
              off += c.byteLength;
            }
            headBuf = merged.buffer;
          } else {
            const blob = await res.blob();
            headBuf = await blob.slice(0, HEADER_SNIFF_BYTES).arrayBuffer();
            const headCheck = validateFileHeader(pathName, new Uint8Array(headBuf));
            if (headCheck.status === 'block') {
              notify(`Skipped ${pathName}: ${headCheck.reason}`, 'warn');
              return;
            }
            openBlobAsTab(pathName, blob, headBuf);
            notify(`Opened ${pathName}`);
            return;
          }

          const headCheck = validateFileHeader(pathName, new Uint8Array(headBuf));
          if (headCheck.status === 'block') {
            notify(`Skipped ${pathName}: ${headCheck.reason}`, 'warn');
            return;
          }
          openStreamUrlAsTab(
            pathName,
            parsedUrl.toString(),
            headBuf,
            Number.isFinite(lenHeader) && lenHeader > 0 ? lenHeader : 0
          );
          notify(`Opened ${pathName}`);
          return;
        }

        if (isZeroCopyStreamingExt(pathName)) {
          const blob = await res.blob();
          const headBuf = await blob.slice(0, HEADER_SNIFF_BYTES).arrayBuffer();
          const headCheck = validateFileHeader(pathName, new Uint8Array(headBuf));
          if (headCheck.status === 'block') {
            notify(`Skipped ${pathName}: ${headCheck.reason}`, 'warn');
            return;
          }
          openBlobAsTab(pathName, blob, headBuf);
          notify(`Opened ${pathName}`);
          return;
        }

        const buffer = await res.arrayBuffer();
        const check = validateFileBuffer(pathName, buffer);
        if (check.status === 'block') {
          notify(`Skipped ${pathName}: ${check.reason}`, 'warn');
          return;
        }
        openBufferAsTab(pathName, buffer, buffer.byteLength);
        notify(`Opened ${pathName}`);
      } catch {
        if (!abortCtrl.signal.aborted) {
          notify('Could not fetch URL (network error or CORS blocked)', 'warn');
        }
      }
    },
    [openBlobAsTab, openStreamUrlAsTab, openBufferAsTab, notify]
  );

  useEffect(() => {
    purgeLegacySessionStorage();

    const params = new URLSearchParams(window.location.search);
    const sampleParam = params.get('sample');
    const urlParam = params.get('url');

    if (sampleParam) {
      void handleLoadSample(sampleParam);
    } else if (urlParam) {
      void openFromUrl(urlParam);
    }
  }, [handleLoadSample, openFromUrl]);

  useEffect(() => {
    if (!('launchQueue' in window) || !window.launchQueue) return;
    window.launchQueue.setConsumer(async ({ files }) => {
      if (!files || files.length === 0) return;
      const loaded: File[] = [];
      for (const handle of files) {
        try {
          loaded.push(await handle.getFile());
        } catch {
          notify('Could not open launched file', 'warn');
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
    setTabs((prev) => {
      const target = prev.find((t) => t.id === id);
      if (target && target.buffer.byteLength === 0 && target.blob && kind !== 'csv' && kind !== 'pdf' && kind !== 'image' && kind !== 'audio' && kind !== 'video' && kind !== 'binary') {
        void target.blob.arrayBuffer().then((buf) => {
          setTabs((curr) =>
            curr.map((t) => (t.id === id ? { ...t, buffer: buf, kind } : t))
          );
        });
      }
      return prev.map((t) => (t.id === id ? { ...t, kind } : t));
    });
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

      const items = e.dataTransfer?.items;
      if (items && items.length > 0) {
        const filesToOpen: File[] = [];
        let dirCount = 0;

        for (const item of Array.from(items)) {
          if (item.kind !== 'file') continue;
          const entry = (
            item as DataTransferItem & { webkitGetAsEntry?: () => FileSystemEntry | null }
          ).webkitGetAsEntry?.();
          if (entry?.isDirectory) {
            dirCount += 1;
            continue;
          }
          const f = item.getAsFile();
          if (f) filesToOpen.push(f);
        }

        if (filesToOpen.length > 0 || dirCount > 0) {
          void openFiles(filesToOpen, dirCount);
          return;
        }
      }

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

      if (!isTyping && e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'f' && activeTabId) {
        e.preventDefault();
        setHeaderHidden((v) => !v);
        return;
      }

      if (
        e.key === 'Escape' &&
        headerHidden &&
        !paletteOpen &&
        !shortcutsOpen &&
        pendingLargeFiles.length === 0 &&
        !isTyping
      ) {
        setHeaderHidden(false);
        return;
      }

      if (!isTyping && e.key === '/' && searchInputRef.current) {
        e.preventDefault();
        if (headerHidden) setHeaderHidden(false);
        window.requestAnimationFrame(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        });
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [triggerFilePicker, tabs, activeTabId, headerHidden, paletteOpen, shortcutsOpen, pendingLargeFiles.length]);

  useEffect(() => {
    if (!activeTabId && headerHidden) {
      setHeaderHidden(false);
    }
  }, [activeTabId, headerHidden]);

  const activeTab = tabs.find((t) => t.id === activeTabId) ?? null;
  const isFocusMode = headerHidden && activeTab !== null;

  const renderViewer = (tab: OpenFileTab) => {
    const props: ViewerProps = {
      tab,
      onChangeKind: handleChangeKind,
      onChangeEncoding: handleChangeEncoding,
      onNotify: notify,
      searchInputRef,
      onOpenGeneratedFile: openValidatedBuffer,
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
      case 'pptx':
        return <PptxViewer key={tab.id} {...props} />;
      case 'pdf':
        return <PdfViewer key={tab.id} {...props} />;
      case 'ofd':
        return <OfdViewer key={tab.id} {...props} />;
      case 'gpx':
        return <GpxViewer key={tab.id} {...props} />;
      case 'epub':
        return <EpubViewer key={tab.id} {...props} />;
      case 'markdown':
        return <MarkdownViewer key={tab.id} {...props} />;
      case 'notebook':
        return <NotebookViewer key={tab.id} {...props} />;
      case 'xmind':
        return <XmindViewer key={tab.id} {...props} />;
      case 'subtitle':
        return <SubtitleViewer key={tab.id} {...props} />;
      case 'har':
        return <HarViewer key={tab.id} {...props} />;
      case 'sqlite':
        return <SqliteViewer key={tab.id} {...props} />;
      case 'font':
        return <FontViewer key={tab.id} {...props} />;
      case 'model3d':
        return <Model3DViewer key={tab.id} {...props} />;
      case 'uasset':
        return <UAssetViewer key={tab.id} {...props} />;
      case 'psd':
        return <PsdViewer key={tab.id} {...props} />;
      case 'image':
        return <ImageViewer key={tab.id} {...props} />;
      case 'audio':
      case 'video':
        return <MediaViewer key={tab.id} {...props} />;
      case 'record':
        return <RecordViewer key={tab.id} {...props} />;
      case 'code':
        return <CodeViewer key={tab.id} {...props} />;
      case 'zip':
        return <ZipViewer key={tab.id} {...props} />;
      case 'binary':
        return <BinaryViewer key={tab.id} {...props} />;
    }
  };

  return (
    <div className={`dv-app ${isFocusMode ? 'is-header-hidden' : ''}`}>
      <label htmlFor="fvo-file-input" className="sr-only">
        Choose local files to open
      </label>
      <input
        id="fvo-file-input"
        ref={fileInputRef}
        type="file"
        multiple
        className="sr-only"
        aria-label="Choose local files to open"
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
        onHideHeader={() => setHeaderHidden(true)}
      />

      {isFocusMode && (
        <button
          type="button"
          className="dv-focus-restore-btn"
          onClick={() => setHeaderHidden(false)}
          aria-label="Show header and toolbar"
          title="Show header & toolbar (Esc)"
        >
          <PanelTopOpen size={15} />
          <span className="dv-btn-label-hide-sm">Show bar</span>
        </button>
      )}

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
      <Toast message={toast?.message ?? null} tone={toast?.tone} />

      {pendingLargeFiles.length > 0 && (
        <div
          className="dv-cmdk-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Large file confirmation"
          onClick={() => setPendingLargeFiles([])}
        >
          <div className="dv-cmdk-card" onClick={(e) => e.stopPropagation()}>
            <div
              className="dv-cmdk-input-row"
              style={{ justifyContent: 'space-between', color: 'var(--text-primary)' }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <AlertTriangle size={15} style={{ color: '#d97706' }} />
                <strong style={{ fontSize: 13.5 }}>
                  Large file confirmation ({pendingLargeFiles.length})
                </strong>
              </span>
              <button
                type="button"
                className="dv-btn dv-btn--icon dv-btn--ghost"
                aria-label="Cancel"
                onClick={() => setPendingLargeFiles([])}
              >
                <X size={14} />
              </button>
            </div>
            <div style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                {pendingLargeFiles.slice(0, 4).map((p, idx) => (
                  <div key={idx} style={{ marginBottom: 4 }}>
                    <strong>{p.file.name}</strong> ({formatBytes(p.file.size)}) — {p.reason}
                  </div>
                ))}
                {pendingLargeFiles.length > 4 && (
                  <div>+ {pendingLargeFiles.length - 4} more large file(s)</div>
                )}
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button
                  type="button"
                  className="dv-btn"
                  onClick={() => setPendingLargeFiles([])}
                >
                  Skip
                </button>
                <button
                  type="button"
                  className="dv-btn dv-btn--primary"
                  onClick={() => {
                    const batch = pendingLargeFiles.map((p) => p.file);
                    setPendingLargeFiles([]);
                    void openFiles(batch, 0, true);
                  }}
                >
                  Open anyway
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {paletteOpen && (
        <Suspense fallback={null}>
          <CommandPalette
            open={paletteOpen}
            initialMode={paletteMode}
            tabs={tabs}
            activeTab={activeTab}
            theme={theme}
            headerHidden={headerHidden}
            onClose={() => setPaletteOpen(false)}
            onSelectTab={setActiveTabId}
            onCloseTab={handleCloseTab}
            onCloseAllTabs={handleCloseAllTabs}
            onOpenPicker={triggerFilePicker}
            onOpenUrl={(url) => void openFromUrl(url)}
            onLoadSample={(id) => void handleLoadSample(id)}
            onChangeKind={handleChangeKind}
            onToggleTheme={toggleTheme}
            onToggleHeader={() => setHeaderHidden((v) => !v)}
            onOpenShortcuts={() => setShortcutsOpen(true)}
          />
        </Suspense>
      )}

      {shortcutsOpen && (
        <Suspense fallback={null}>
          <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
        </Suspense>
      )}
    </div>
  );
}
