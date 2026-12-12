import type { FileKind } from '../types';
import { inferKindFromPath } from './archiveParser';

/**
 * Background BFS auto-indexing threshold.
 * Because indexing runs Breadth-First (outer levels first), all top-level and shallow
 * folders are always discovered first. Any deeper directories beyond this threshold
 * remain interactive (`loadState: 'unloaded'`) and load on demand when clicked.
 */
export const MAX_WORKSPACE_FILES = 50_000;

/** Safety ceiling for fallback `<input webkitdirectory>` FileList selections. */
export const MAX_FILELIST_WORKSPACE_FILES = 100_000;

const INITIAL_AUTO_EXPAND_LIMIT = 8;
const SLOW_DISK_INIT_LATENCY_MS = 120;

function getAdaptiveBfsParams(avgDirReadMs: number): {
  concurrency: number;
  yieldMs: number;
  emitMs: number;
} {
  if (avgDirReadMs < 40) {
    return { concurrency: 4, yieldMs: 0, emitMs: 140 };
  }
  if (avgDirReadMs < 150) {
    return { concurrency: 2, yieldMs: 40, emitMs: 250 };
  }
  return { concurrency: 1, yieldMs: 120, emitMs: 400 };
}

export const DEFAULT_IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  '.hg',
  '.svn',
  '__pycache__',
  '.venv',
  'venv',
  '.pytest_cache',
  '.mypy_cache',
]);

export type DirectoryLoadState = 'unloaded' | 'loading' | 'loaded';

export interface WorkspaceFileEntry {
  path: string;
  name: string;
  lowerPath: string;
  size: number;
  inferredKind: FileKind;
  getFile: () => Promise<File>;
}

export interface WorkspaceTreeFolder {
  name: string;
  path: string;
  fileCount: number;
  loadState: DirectoryLoadState;
  folders: Map<string, WorkspaceTreeFolder>;
  sortedFolders: WorkspaceTreeFolder[];
  files: WorkspaceFileEntry[];
}

export interface WorkspaceFolder {
  id: string;
  rootName: string;
  entries: WorkspaceFileEntry[];
  treeRoot: WorkspaceTreeFolder;
  dirCount: number;
  skippedIgnoredDirs: string[];
  truncated: boolean;
  indexing: boolean;
  hasUnloadedDirs: boolean;
  subscribe?: (listener: (snapshot: WorkspaceFolder) => void) => () => void;
  loadDirectory?: (dirPath: string) => Promise<WorkspaceFolder>;
  continueIndexing?: () => void;
  setIndexingPaused?: (paused: boolean) => void;
  dispose?: () => void;
}

export type FlatWorkspaceRow =
  | {
      kind: 'folder';
      id: string;
      name: string;
      path: string;
      depth: number;
      fileCount: number;
      loadState: DirectoryLoadState;
    }
  | {
      kind: 'file';
      id: string;
      entry: WorkspaceFileEntry;
      depth: number;
    }
  | {
      kind: 'empty';
      id: string;
      depth: number;
    };

export type WorkspaceNavTarget =
  | {
      kind: 'file';
      entry: WorkspaceFileEntry;
    }
  | {
      kind: 'unloaded-dir';
      path: string;
    };

export interface DirectoryChildrenResult {
  files: WorkspaceFileEntry[];
  subdirs: Array<{
    name: string;
    path: string;
    readChildren: () => Promise<DirectoryChildrenResult>;
  }>;
  skippedIgnoredDirs: string[];
}

export interface DroppedSnapshot {
  entries: DropEntryLike[];
  files: File[];
}

interface DropEntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?: (success: (file: File) => void, error?: (err: unknown) => void) => void;
  createReader?: () => {
    readEntries: (success: (entries: DropEntryLike[]) => void, error?: (err: unknown) => void) => void;
  };
}

interface HandleLike {
  kind: 'file' | 'directory';
  name: string;
  getFile?: () => Promise<File>;
  values?: () => AsyncIterableIterator<HandleLike>;
  entries?: () => AsyncIterableIterator<[string, HandleLike]>;
}

const NAME_COLLATOR = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

function compareNames(a: string, b: string): number {
  return NAME_COLLATOR.compare(a, b) || a.localeCompare(b);
}

export function isSkippedMetadataFile(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    lower === '.ds_store' ||
    lower === 'thumbs.db' ||
    lower === 'desktop.ini' ||
    lower.startsWith('._')
  );
}

function makeFolderId(): string {
  return `ws-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function supportsDirectorySelection(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return false;
  }
  if (typeof window.showDirectoryPicker === 'function') {
    return true;
  }
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  if (/iPhone|iPad|iPod/i.test(ua)) {
    const match = ua.match(/OS (\d+)[._](\d+)/);
    if (match) {
      const major = Number(match[1]);
      const minor = Number(match[2]);
      if (major < 18 || (major === 18 && minor < 4)) {
        return false;
      }
    }
  }
  return 'webkitdirectory' in document.createElement('input');
}

function createEmptyTreeFolder(
  name: string,
  path: string,
  loadState: DirectoryLoadState
): WorkspaceTreeFolder {
  return {
    name,
    path,
    fileCount: 0,
    loadState,
    folders: new Map(),
    sortedFolders: [],
    files: [],
  };
}

function findTreeFolder(
  root: WorkspaceTreeFolder,
  dirPath: string
): WorkspaceTreeFolder | null {
  if (!dirPath) return root;
  const parts = dirPath.split('/').filter(Boolean);
  let cur: WorkspaceTreeFolder | undefined = root;
  for (const seg of parts) {
    cur = cur.folders.get(seg);
    if (!cur) return null;
  }
  return cur;
}

function updateTreeFolderAtPath(
  root: WorkspaceTreeFolder,
  dirPath: string,
  updater: (target: WorkspaceTreeFolder) => WorkspaceTreeFolder
): WorkspaceTreeFolder {
  const parts = dirPath ? dirPath.split('/').filter(Boolean) : [];

  const cloneSpine = (
    node: WorkspaceTreeFolder,
    idx: number
  ): { next: WorkspaceTreeFolder; fileDelta: number } => {
    if (idx === parts.length) {
      const updated = updater(node);
      return {
        next: updated,
        fileDelta: updated.fileCount - node.fileCount,
      };
    }

    const seg = parts[idx];
    const child = node.folders.get(seg);
    if (!child) {
      return { next: node, fileDelta: 0 };
    }

    const { next: nextChild, fileDelta } = cloneSpine(child, idx + 1);
    if (nextChild === child) {
      return { next: node, fileDelta: 0 };
    }

    const nextFolders = new Map(node.folders);
    nextFolders.set(seg, nextChild);
    const nextSortedFolders = node.sortedFolders.map((f) =>
      f.name === seg ? nextChild : f
    );

    return {
      next: {
        ...node,
        fileCount: node.fileCount + fileDelta,
        folders: nextFolders,
        sortedFolders: nextSortedFolders,
      },
      fileDelta,
    };
  };

  return cloneSpine(root, 0).next;
}

/**
 * Progressive Workspace Controller:
 * 1. Phase 1 (Instant Shallow Open): Loads root directory (and top-level subdirs when <= 8)
 *    before returning the initial snapshot so the UI mounts immediately.
 * 2. Phase 2 (On-Click Priority Lazy Load): `loadDirectory(path)` immediately loads any
 *    unloaded folder on demand, preempting the background queue and working even beyond
 *    the background auto-indexing file cap.
 * 3. Phase 3 (Background BFS Indexer): Quietly indexes remaining directories in strict
 *    Breadth-First order (outer layers first) with throttled UI updates and instant
 *    cancellation on folder close/switch.
 */
export class ProgressiveWorkspaceController {
  private readonly id: string;
  private readonly rootName: string;
  private autoFileLimit: number;
  private disposed = false;

  private treeRoot: WorkspaceTreeFolder;
  private entries: WorkspaceFileEntry[] = [];
  private entriesSnapshot: WorkspaceFileEntry[] = [];
  private entriesDirty = false;
  private dirCount = 0;
  private readonly skippedSet = new Set<string>();
  private skippedSnapshot: string[] = [];
  private skippedDirty = false;

  private readonly loaders = new Map<string, () => Promise<DirectoryChildrenResult>>();
  private readonly unloadedSet = new Set<string>();
  private readonly inFlight = new Map<string, Promise<void>>();
  private readonly bfsQueue: string[] = [];
  private bfsHead = 0;
  private bfsRunning = false;
  private paused = false;
  private bfsLoopId = 0;
  private avgDirReadMs = 0;
  private dirReadSamples = 0;
  private truncatedByAutoLimit = false;

  private readonly listeners = new Set<(snapshot: WorkspaceFolder) => void>();
  private currentSnapshot!: WorkspaceFolder;

  private readonly boundSubscribe: WorkspaceFolder['subscribe'];
  private readonly boundLoadDirectory: NonNullable<WorkspaceFolder['loadDirectory']>;
  private readonly boundContinueIndexing: NonNullable<WorkspaceFolder['continueIndexing']>;
  private readonly boundSetIndexingPaused: NonNullable<WorkspaceFolder['setIndexingPaused']>;
  private readonly boundDispose: NonNullable<WorkspaceFolder['dispose']>;

  constructor(
    rootName: string,
    rootLoader: () => Promise<DirectoryChildrenResult>,
    autoFileLimit = MAX_WORKSPACE_FILES
  ) {
    this.id = makeFolderId();
    this.rootName = rootName || 'Opened Folder';
    this.autoFileLimit = autoFileLimit;
    this.treeRoot = createEmptyTreeFolder('', '', 'unloaded');
    this.loaders.set('', rootLoader);
    this.unloadedSet.add('');

    this.boundSubscribe = (listener) => {
      this.listeners.add(listener);
      return () => {
        this.listeners.delete(listener);
      };
    };
    this.boundLoadDirectory = (dirPath: string) => this.loadDirectory(dirPath);
    this.boundContinueIndexing = () => this.continueIndexing();
    this.boundSetIndexingPaused = (paused: boolean) => this.setIndexingPaused(paused);
    this.boundDispose = () => this.dispose();
  }

  private recordDirReadLatency(ms: number): void {
    if (!Number.isFinite(ms) || ms < 0) return;
    this.avgDirReadMs = this.dirReadSamples === 0 ? ms : this.avgDirReadMs * 0.7 + ms * 0.3;
    this.dirReadSamples += 1;
  }

  async initialize(): Promise<WorkspaceFolder> {
    await this.loadSingleDir('');

    const topFolders = this.treeRoot.sortedFolders;
    if (
      !this.paused &&
      topFolders.length > 0 &&
      topFolders.length <= INITIAL_AUTO_EXPAND_LIMIT &&
      this.entries.length < this.autoFileLimit &&
      this.avgDirReadMs < SLOW_DISK_INIT_LATENCY_MS
    ) {
      for (let i = 0; i < topFolders.length; i += 3) {
        if (
          this.disposed ||
          this.paused ||
          this.avgDirReadMs >= SLOW_DISK_INIT_LATENCY_MS ||
          this.entries.length >= this.autoFileLimit
        ) {
          break;
        }
        const chunk = topFolders.slice(i, i + 3);
        await Promise.all(chunk.map((f) => this.loadSingleDir(f.path)));
      }
    }

    const hasWork = this.hasQueuedBfsWork();
    if (hasWork && this.entries.length >= this.autoFileLimit && this.unloadedSet.size > 0) {
      this.truncatedByAutoLimit = true;
    }

    const shouldStartBfs = !this.paused && hasWork && this.entries.length < this.autoFileLimit;
    const loopId = shouldStartBfs ? ++this.bfsLoopId : this.bfsLoopId;
    this.bfsRunning = shouldStartBfs;
    this.rebuildSnapshot();

    if (shouldStartBfs) {
      setTimeout(() => {
        if (!this.disposed && !this.paused && loopId === this.bfsLoopId) {
          void this.runBackgroundBfs(loopId);
        }
      }, 0);
    }

    return this.currentSnapshot;
  }

  async loadDirectory(dirPath: string): Promise<WorkspaceFolder> {
    if (this.disposed) {
      return this.currentSnapshot;
    }
    const existingNode = findTreeFolder(this.treeRoot, dirPath);
    if (!existingNode || existingNode.loadState === 'loaded') {
      return this.currentSnapshot;
    }

    if (existingNode.loadState === 'unloaded') {
      this.treeRoot = updateTreeFolderAtPath(this.treeRoot, dirPath, (node) =>
        node.loadState === 'unloaded' ? { ...node, loadState: 'loading' } : node
      );
      this.emitSnapshot();
    }

    await this.loadSingleDir(dirPath);
    if (!this.disposed) {
      if (this.unloadedSet.size === 0) {
        this.truncatedByAutoLimit = false;
      }
      this.emitSnapshot();
    }
    return this.currentSnapshot;
  }

  setIndexingPaused(paused: boolean): void {
    if (this.disposed || this.paused === paused) {
      return;
    }
    this.paused = paused;
    if (paused) {
      this.bfsLoopId += 1;
      if (this.bfsRunning) {
        this.bfsRunning = false;
        this.emitSnapshot();
      }
      return;
    }

    if (!this.bfsRunning && this.hasQueuedBfsWork() && this.entries.length < this.autoFileLimit) {
      const loopId = ++this.bfsLoopId;
      this.bfsRunning = true;
      this.emitSnapshot();
      setTimeout(() => {
        if (!this.disposed && !this.paused && loopId === this.bfsLoopId) {
          void this.runBackgroundBfs(loopId);
        }
      }, 60);
    }
  }

  continueIndexing(): void {
    if (this.disposed || this.bfsRunning || this.unloadedSet.size === 0) {
      return;
    }
    this.paused = false;
    this.autoFileLimit = this.entries.length + MAX_WORKSPACE_FILES;
    this.truncatedByAutoLimit = false;

    // Re-queue any still-unloaded directories in shallowest-first order
    if (!this.hasQueuedBfsWork()) {
      const remaining = Array.from(this.unloadedSet).sort(
        (a, b) => a.split('/').length - b.split('/').length || compareNames(a, b)
      );
      for (const p of remaining) {
        this.bfsQueue.push(p);
      }
    }

    const loopId = ++this.bfsLoopId;
    this.bfsRunning = true;
    this.emitSnapshot();
    setTimeout(() => {
      if (!this.disposed && !this.paused && loopId === this.bfsLoopId) {
        void this.runBackgroundBfs(loopId);
      }
    }, 0);
  }

  dispose(): void {
    this.disposed = true;
    this.paused = true;
    this.bfsLoopId += 1;
    this.bfsRunning = false;
    this.listeners.clear();
    this.loaders.clear();
    this.inFlight.clear();
  }

  private hasQueuedBfsWork(): boolean {
    while (this.bfsHead < this.bfsQueue.length) {
      const candidate = this.bfsQueue[this.bfsHead];
      if (this.unloadedSet.has(candidate)) {
        return true;
      }
      this.bfsHead += 1;
    }
    return false;
  }

  private dequeueNextBfsBatch(maxBatch: number): string[] {
    const batch: string[] = [];
    while (batch.length < maxBatch && this.bfsHead < this.bfsQueue.length) {
      const dirPath = this.bfsQueue[this.bfsHead++];
      if (this.unloadedSet.has(dirPath) && !this.inFlight.has(dirPath)) {
        batch.push(dirPath);
      }
    }
    return batch;
  }

  private async runBackgroundBfs(loopId: number): Promise<void> {
    if (this.disposed || this.paused || loopId !== this.bfsLoopId) return;
    let lastEmit = performance.now();

    try {
      while (!this.disposed && !this.paused && loopId === this.bfsLoopId) {
        if (this.entries.length >= this.autoFileLimit) {
          if (this.unloadedSet.size > 0) {
            this.truncatedByAutoLimit = true;
          }
          break;
        }

        const { concurrency, yieldMs, emitMs } = getAdaptiveBfsParams(this.avgDirReadMs);
        const batch = this.dequeueNextBfsBatch(concurrency);
        if (batch.length === 0) {
          break;
        }

        await Promise.all(batch.map((dirPath) => this.loadSingleDir(dirPath)));
        if (this.disposed || this.paused || loopId !== this.bfsLoopId) return;

        const now = performance.now();
        if (now - lastEmit >= emitMs) {
          this.emitSnapshot();
          lastEmit = now;
        }

        await new Promise<void>((resolve) => setTimeout(resolve, yieldMs));
      }
    } finally {
      if (!this.disposed && loopId === this.bfsLoopId) {
        this.bfsRunning = false;
        if (this.unloadedSet.size === 0) {
          this.truncatedByAutoLimit = false;
        }
        // Compact consumed queue prefix
        if (this.bfsHead > 0) {
          this.bfsQueue.splice(0, this.bfsHead);
          this.bfsHead = 0;
        }
        this.emitSnapshot();
      }
    }
  }

  private loadSingleDir(dirPath: string): Promise<void> {
    if (this.disposed) return Promise.resolve();

    const existingPromise = this.inFlight.get(dirPath);
    if (existingPromise) {
      return existingPromise;
    }

    const node = findTreeFolder(this.treeRoot, dirPath);
    if (!node || node.loadState === 'loaded') {
      this.unloadedSet.delete(dirPath);
      this.loaders.delete(dirPath);
      return Promise.resolve();
    }

    const loader = this.loaders.get(dirPath);
    if (!loader) {
      this.unloadedSet.delete(dirPath);
      this.treeRoot = updateTreeFolderAtPath(this.treeRoot, dirPath, (target) => ({
        ...target,
        loadState: 'loaded',
      }));
      return Promise.resolve();
    }

    const task = (async () => {
      let result: DirectoryChildrenResult;
      const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
      try {
        result = await loader();
      } catch {
        result = { files: [], subdirs: [], skippedIgnoredDirs: [] };
      }
      const elapsedMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt;
      if (!this.disposed) {
        this.recordDirReadLatency(elapsedMs);
      }

      if (this.disposed) return;

      this.loaders.delete(dirPath);
      this.unloadedSet.delete(dirPath);

      for (const skipped of result.skippedIgnoredDirs) {
        if (!this.skippedSet.has(skipped)) {
          this.skippedSet.add(skipped);
          this.skippedDirty = true;
        }
      }

      const sortedFiles =
        result.files.length > 1
          ? result.files.slice().sort((a, b) => compareNames(a.name, b.name))
          : result.files;

      if (sortedFiles.length > 0) {
        for (const f of sortedFiles) {
          this.entries.push(f);
        }
        this.entriesDirty = true;
      }

      const nextFolders = new Map<string, WorkspaceTreeFolder>();
      const sortedSubdirs =
        result.subdirs.length > 1
          ? result.subdirs.slice().sort((a, b) => compareNames(a.name, b.name))
          : result.subdirs;

      for (const sub of sortedSubdirs) {
        if (nextFolders.has(sub.name)) continue;
        const childNode = createEmptyTreeFolder(sub.name, sub.path, 'unloaded');
        nextFolders.set(sub.name, childNode);
        this.loaders.set(sub.path, sub.readChildren);
        this.unloadedSet.add(sub.path);
        this.bfsQueue.push(sub.path);
        this.dirCount += 1;
      }

      const nextSortedFolders = Array.from(nextFolders.values());

      this.treeRoot = updateTreeFolderAtPath(this.treeRoot, dirPath, (target) => ({
        ...target,
        loadState: 'loaded',
        fileCount: sortedFiles.length,
        folders: nextFolders,
        sortedFolders: nextSortedFolders,
        files: sortedFiles,
      }));
    })().finally(() => {
      this.inFlight.delete(dirPath);
    });

    this.inFlight.set(dirPath, task);
    return task;
  }

  private rebuildSnapshot(): void {
    if (this.entriesDirty) {
      this.entriesSnapshot = this.entries.slice();
      this.entriesDirty = false;
    }
    if (this.skippedDirty) {
      this.skippedSnapshot = Array.from(this.skippedSet).sort();
      this.skippedDirty = false;
    }

    this.currentSnapshot = {
      id: this.id,
      rootName: this.rootName,
      entries: this.entriesSnapshot,
      treeRoot: this.treeRoot,
      dirCount: this.dirCount,
      skippedIgnoredDirs: this.skippedSnapshot,
      truncated: this.truncatedByAutoLimit && this.unloadedSet.size > 0,
      indexing: this.bfsRunning,
      hasUnloadedDirs: this.unloadedSet.size > 0,
      subscribe: this.boundSubscribe,
      loadDirectory: this.boundLoadDirectory,
      continueIndexing: this.boundContinueIndexing,
      setIndexingPaused: this.boundSetIndexingPaused,
      dispose: this.boundDispose,
    };
  }

  private emitSnapshot(): void {
    if (this.disposed) return;
    this.rebuildSnapshot();
    const snap = this.currentSnapshot;
    for (const listener of this.listeners) {
      listener(snap);
    }
  }
}

export async function createProgressiveWorkspace(
  rootName: string,
  rootLoader: () => Promise<DirectoryChildrenResult>,
  autoFileLimit = MAX_WORKSPACE_FILES
): Promise<WorkspaceFolder> {
  const controller = new ProgressiveWorkspaceController(rootName, rootLoader, autoFileLimit);
  return controller.initialize();
}

function makeHandleDirectoryLoader(
  dir: HandleLike,
  prefix: string
): () => Promise<DirectoryChildrenResult> {
  return async () => {
    const files: WorkspaceFileEntry[] = [];
    const subdirs: DirectoryChildrenResult['subdirs'] = [];
    const skippedIgnoredDirs: string[] = [];

    const iter =
      typeof dir.values === 'function'
        ? dir.values()
        : typeof dir.entries === 'function'
        ? (async function* () {
            for await (const [, h] of dir.entries!()) {
              yield h;
            }
          })()
        : null;

    if (!iter) {
      return { files, subdirs, skippedIgnoredDirs };
    }

    for await (const child of iter) {
      if (child.kind === 'directory') {
        if (DEFAULT_IGNORED_DIRS.has(child.name.toLowerCase())) {
          skippedIgnoredDirs.push(child.name);
          continue;
        }
        const childPath = prefix ? `${prefix}/${child.name}` : child.name;
        subdirs.push({
          name: child.name,
          path: childPath,
          readChildren: makeHandleDirectoryLoader(child, childPath),
        });
      } else if (child.kind === 'file' && typeof child.getFile === 'function') {
        if (isSkippedMetadataFile(child.name)) continue;
        const relPath = prefix ? `${prefix}/${child.name}` : child.name;
        const getFileFn = child.getFile.bind(child);
        files.push({
          path: relPath,
          name: child.name,
          lowerPath: relPath.toLowerCase(),
          size: 0,
          inferredKind: inferKindFromPath(relPath),
          getFile: getFileFn,
        });
      }
    }

    return { files, subdirs, skippedIgnoredDirs };
  };
}

export async function openDirectoryFromPicker(): Promise<WorkspaceFolder> {
  if (typeof window === 'undefined' || typeof window.showDirectoryPicker !== 'function') {
    throw new Error('Directory picker API is unavailable');
  }
  const rootHandle = (await window.showDirectoryPicker({
    mode: 'read',
  })) as unknown as HandleLike;

  return createProgressiveWorkspace(
    rootHandle.name || 'Opened Folder',
    makeHandleDirectoryLoader(rootHandle, '')
  );
}

export function buildWorkspaceFromFileList(fileList: FileList | File[]): WorkspaceFolder {
  const rawFiles = Array.from(fileList);
  const normalized = rawFiles.map((file) => {
    const relRaw = (
      (file as File & { webkitRelativePath?: string }).webkitRelativePath ||
      file.name ||
      ''
    )
      .replace(/\\/g, '/')
      .replace(/^\/+/, '');
    const parts = relRaw.split('/').filter(Boolean);
    return { file, parts };
  });

  const firstSegs = new Set<string>();
  let allHaveSubdir = normalized.length > 0;
  for (const item of normalized) {
    if (item.parts.length >= 2) {
      firstSegs.add(item.parts[0]);
    } else {
      allHaveSubdir = false;
    }
  }

  const singleRoot = allHaveSubdir && firstSegs.size === 1 ? Array.from(firstSegs)[0] : null;
  const rootName = singleRoot ?? 'Opened Folder';

  // Sort shallowest paths first if exceeding safety limit so outer folders are never dropped
  const orderedItems =
    normalized.length > MAX_FILELIST_WORKSPACE_FILES
      ? normalized.slice().sort((a, b) => a.parts.length - b.parts.length)
      : normalized;

  const entries: WorkspaceFileEntry[] = [];
  const skippedSet = new Set<string>();
  let truncated = false;

  for (const item of orderedItems) {
    const parts = singleRoot ? item.parts.slice(1) : item.parts;
    if (parts.length === 0) continue;

    const dirParts = parts.slice(0, -1);
    const ignored = dirParts.find((seg) => DEFAULT_IGNORED_DIRS.has(seg.toLowerCase()));
    if (ignored) {
      skippedSet.add(ignored);
      continue;
    }

    const fileName = parts[parts.length - 1];
    if (isSkippedMetadataFile(fileName)) continue;

    if (entries.length >= MAX_FILELIST_WORKSPACE_FILES) {
      truncated = true;
      break;
    }

    const relPath = parts.join('/');
    const file = item.file;
    entries.push({
      path: relPath,
      name: fileName,
      lowerPath: relPath.toLowerCase(),
      size: file.size,
      inferredKind: inferKindFromPath(relPath),
      getFile: async () => file,
    });
  }

  // Order entries shallow-first, then natural name order
  entries.sort(
    (a, b) =>
      a.path.split('/').length - b.path.split('/').length || compareNames(a.path, b.path)
  );

  const { root: treeRoot, dirCount } = buildTreeWithStats(entries);

  return {
    id: makeFolderId(),
    rootName,
    entries,
    treeRoot,
    dirCount,
    skippedIgnoredDirs: Array.from(skippedSet).sort(),
    truncated,
    indexing: false,
    hasUnloadedDirs: false,
  };
}

/**
 * Capture dropped DataTransfer items synchronously inside the drop handler
 * before the browser clears DataTransferItemList across async ticks.
 */
export function extractDroppedEntriesSync(dt: DataTransfer | null): DroppedSnapshot {
  if (!dt) return { entries: [], files: [] };

  const entries: DropEntryLike[] = [];
  const fallbackFiles: File[] = [];

  if (dt.items && dt.items.length > 0) {
    for (const item of Array.from(dt.items)) {
      if (item.kind !== 'file') continue;
      const entry = (
        item as DataTransferItem & { webkitGetAsEntry?: () => DropEntryLike | null }
      ).webkitGetAsEntry?.();
      if (entry) {
        entries.push(entry);
      } else {
        const f = item.getAsFile();
        if (f) fallbackFiles.push(f);
      }
    }
  } else if (dt.files && dt.files.length > 0) {
    fallbackFiles.push(...Array.from(dt.files));
  }

  return { entries, files: fallbackFiles };
}

function readAllDirectoryEntries(entry: DropEntryLike): Promise<DropEntryLike[]> {
  return new Promise((resolve) => {
    const reader = entry.createReader?.();
    if (!reader) {
      resolve([]);
      return;
    }
    const collected: DropEntryLike[] = [];
    const readBatch = () => {
      reader.readEntries(
        (batch) => {
          if (!batch || batch.length === 0) {
            resolve(collected);
          } else {
            collected.push(...batch);
            readBatch();
          }
        },
        () => resolve(collected)
      );
    };
    readBatch();
  });
}

function readEntryFile(entry: DropEntryLike): Promise<File | null> {
  return new Promise((resolve) => {
    if (typeof entry.file !== 'function') {
      resolve(null);
      return;
    }
    entry.file(
      (f) => resolve(f),
      () => resolve(null)
    );
  });
}

function readEntryFileOrThrow(entry: DropEntryLike): Promise<File> {
  return new Promise((resolve, reject) => {
    if (typeof entry.file !== 'function') {
      reject(new Error(`Cannot read file "${entry.name}"`));
      return;
    }
    entry.file(
      (f) => resolve(f),
      (err) => reject(err ?? new Error(`Cannot read file "${entry.name}"`))
    );
  });
}

function makeDropFileWorkspaceEntry(entry: DropEntryLike, relPath: string): WorkspaceFileEntry {
  return {
    path: relPath,
    name: entry.name,
    lowerPath: relPath.toLowerCase(),
    size: 0,
    inferredKind: inferKindFromPath(relPath),
    getFile: () => readEntryFileOrThrow(entry),
  };
}

function makeDropDirectoryLoader(
  dirEntry: DropEntryLike,
  prefix: string
): () => Promise<DirectoryChildrenResult> {
  return async () => {
    const children = await readAllDirectoryEntries(dirEntry);
    const files: WorkspaceFileEntry[] = [];
    const subdirs: DirectoryChildrenResult['subdirs'] = [];
    const skippedIgnoredDirs: string[] = [];

    for (const ch of children) {
      if (ch.isDirectory) {
        if (DEFAULT_IGNORED_DIRS.has(ch.name.toLowerCase())) {
          skippedIgnoredDirs.push(ch.name);
          continue;
        }
        const childPath = prefix ? `${prefix}/${ch.name}` : ch.name;
        subdirs.push({
          name: ch.name,
          path: childPath,
          readChildren: makeDropDirectoryLoader(ch, childPath),
        });
      } else if (ch.isFile) {
        if (isSkippedMetadataFile(ch.name)) continue;
        const relPath = prefix ? `${prefix}/${ch.name}` : ch.name;
        files.push(makeDropFileWorkspaceEntry(ch, relPath));
      }
    }

    return { files, subdirs, skippedIgnoredDirs };
  };
}

export async function buildWorkspaceFromDrop(snapshot: DroppedSnapshot): Promise<{
  folder: WorkspaceFolder | null;
  looseFiles: File[];
}> {
  const dirEntries = snapshot.entries.filter((e) => e.isDirectory);
  const fileEntries = snapshot.entries.filter((e) => e.isFile);

  if (dirEntries.length === 0) {
    const resolved: File[] = [...snapshot.files];
    for (const fe of fileEntries) {
      const f = await readEntryFile(fe);
      if (f) resolved.push(f);
    }
    return { folder: null, looseFiles: resolved };
  }

  const singleRootMode =
    dirEntries.length === 1 && fileEntries.length === 0 && snapshot.files.length === 0;
  const rootName = singleRootMode
    ? dirEntries[0].name || 'Opened Folder'
    : dirEntries.length === 1
    ? dirEntries[0].name || 'Opened Folder'
    : `${dirEntries[0].name || 'Folder'} (+${dirEntries.length - 1})`;

  const rootLoader: () => Promise<DirectoryChildrenResult> = singleRootMode
    ? makeDropDirectoryLoader(dirEntries[0], '')
    : async () => {
        const files: WorkspaceFileEntry[] = [];
        const subdirs: DirectoryChildrenResult['subdirs'] = [];

        for (const dir of dirEntries) {
          subdirs.push({
            name: dir.name,
            path: dir.name,
            readChildren: makeDropDirectoryLoader(dir, dir.name),
          });
        }
        for (const fe of fileEntries) {
          if (isSkippedMetadataFile(fe.name)) continue;
          files.push(makeDropFileWorkspaceEntry(fe, fe.name));
        }
        for (const f of snapshot.files) {
          if (isSkippedMetadataFile(f.name)) continue;
          files.push({
            path: f.name,
            name: f.name,
            lowerPath: f.name.toLowerCase(),
            size: f.size,
            inferredKind: inferKindFromPath(f.name),
            getFile: async () => f,
          });
        }
        return { files, subdirs, skippedIgnoredDirs: [] };
      };

  const folder = await createProgressiveWorkspace(rootName, rootLoader);
  return {
    folder,
    looseFiles: [],
  };
}

function buildTreeWithStats(entries: WorkspaceFileEntry[]): {
  root: WorkspaceTreeFolder;
  dirCount: number;
} {
  const root = createEmptyTreeFolder('', '', 'loaded');
  let dirCount = 0;

  for (const entry of entries) {
    const parts = entry.path.split('/').filter(Boolean);
    let cur = root;
    cur.fileCount += 1;
    for (let i = 0; i < parts.length - 1; i += 1) {
      const seg = parts[i];
      const segPath = parts.slice(0, i + 1).join('/');
      let child = cur.folders.get(seg);
      if (!child) {
        child = createEmptyTreeFolder(seg, segPath, 'loaded');
        cur.folders.set(seg, child);
        dirCount += 1;
      }
      child.fileCount += 1;
      cur = child;
    }
    cur.files.push(entry);
  }

  const sortRec = (node: WorkspaceTreeFolder) => {
    node.files.sort((a, b) => compareNames(a.name, b.name));
    node.sortedFolders = Array.from(node.folders.values()).sort((a, b) =>
      compareNames(a.name, b.name)
    );
    for (const sub of node.sortedFolders) {
      sortRec(sub);
    }
  };
  sortRec(root);

  return { root, dirCount };
}

export function buildWorkspaceTree(entries: WorkspaceFileEntry[]): WorkspaceTreeFolder {
  return buildTreeWithStats(entries).root;
}

export function collectAllDirPaths(
  node: WorkspaceTreeFolder,
  out = new Set<string>()
): Set<string> {
  for (const sub of node.sortedFolders) {
    out.add(sub.path);
    collectAllDirPaths(sub, out);
  }
  return out;
}

export function collectUnloadedDirPaths(
  node: WorkspaceTreeFolder,
  limit = 64
): string[] {
  const out: string[] = [];
  const queue: WorkspaceTreeFolder[] = [...node.sortedFolders];
  let head = 0;
  while (head < queue.length && out.length < limit) {
    const cur = queue[head++];
    if (cur.loadState === 'unloaded') {
      out.push(cur.path);
    } else {
      for (const sub of cur.sortedFolders) {
        queue.push(sub);
      }
    }
  }
  return out;
}

export function collectAncestorDirPaths(filePath: string): string[] {
  const parts = filePath.split('/').filter(Boolean);
  const dirs: string[] = [];
  for (let i = 1; i < parts.length; i += 1) {
    dirs.push(parts.slice(0, i).join('/'));
  }
  return dirs;
}

export function flattenWorkspaceTree(
  root: WorkspaceTreeFolder,
  allEntries: WorkspaceFileEntry[],
  expandedDirs: Set<string>,
  query: string
): FlatWorkspaceRow[] {
  const q = query.trim().toLowerCase();
  if (q) {
    const terms = q.split(/\s+/).filter(Boolean);
    return allEntries
      .filter((entry) => terms.every((t) => entry.lowerPath.includes(t)))
      .map((entry) => ({
        kind: 'file' as const,
        id: `f:${entry.path}`,
        entry,
        depth: 0,
      }));
  }

  const out: FlatWorkspaceRow[] = [];
  const walk = (node: WorkspaceTreeFolder, depth: number) => {
    for (const folder of node.sortedFolders) {
      out.push({
        kind: 'folder',
        id: `d:${folder.path}`,
        name: folder.name,
        path: folder.path,
        depth,
        fileCount: folder.fileCount,
        loadState: folder.loadState,
      });
      if (expandedDirs.has(folder.path)) {
        if (
          folder.loadState === 'loaded' &&
          folder.sortedFolders.length === 0 &&
          folder.files.length === 0
        ) {
          out.push({
            kind: 'empty',
            id: `e:${folder.path}`,
            depth: depth + 1,
          });
        } else {
          walk(folder, depth + 1);
        }
      }
    }
    for (const file of node.files) {
      out.push({
        kind: 'file',
        id: `f:${file.path}`,
        entry: file,
        depth,
      });
    }
  };
  walk(root, 0);
  return out;
}

export function listWorkspaceNavTargets(root: WorkspaceTreeFolder): WorkspaceNavTarget[] {
  const out: WorkspaceNavTarget[] = [];
  const walk = (node: WorkspaceTreeFolder) => {
    for (const sub of node.sortedFolders) {
      if (sub.loadState !== 'loaded') {
        out.push({ kind: 'unloaded-dir', path: sub.path });
      } else {
        walk(sub);
      }
    }
    for (const file of node.files) {
      out.push({ kind: 'file', entry: file });
    }
  };
  walk(root);
  return out;
}

export function listWorkspaceFilesInTreeOrder(
  source: WorkspaceTreeFolder | WorkspaceFileEntry[]
): WorkspaceFileEntry[] {
  const root = Array.isArray(source) ? buildWorkspaceTree(source) : source;
  const ordered: WorkspaceFileEntry[] = [];
  const walk = (node: WorkspaceTreeFolder) => {
    for (const folder of node.sortedFolders) {
      walk(folder);
    }
    for (const file of node.files) {
      ordered.push(file);
    }
  };
  walk(root);
  return ordered;
}
