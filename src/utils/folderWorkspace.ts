import type { FileKind } from '../types';
import { inferKindFromPath } from './archiveParser';

export const MAX_WORKSPACE_FILES = 5000;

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

export interface WorkspaceFileEntry {
  path: string;
  name: string;
  lowerPath: string;
  size: number;
  inferredKind: FileKind;
  getFile: () => Promise<File>;
}

export interface WorkspaceFolder {
  id: string;
  rootName: string;
  entries: WorkspaceFileEntry[];
  skippedIgnoredDirs: string[];
  truncated: boolean;
}

export interface WorkspaceTreeFolder {
  name: string;
  path: string;
  fileCount: number;
  folders: Map<string, WorkspaceTreeFolder>;
  files: WorkspaceFileEntry[];
}

export type FlatWorkspaceRow =
  | {
      kind: 'folder';
      id: string;
      name: string;
      path: string;
      depth: number;
      fileCount: number;
    }
  | {
      kind: 'file';
      id: string;
      entry: WorkspaceFileEntry;
      depth: number;
    };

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

function sortWorkspaceEntries(entries: WorkspaceFileEntry[]): void {
  entries.sort((a, b) => a.path.localeCompare(b.path));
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

export async function openDirectoryFromPicker(): Promise<WorkspaceFolder> {
  if (typeof window === 'undefined' || typeof window.showDirectoryPicker !== 'function') {
    throw new Error('Directory picker API is unavailable');
  }
  const rootHandle = (await window.showDirectoryPicker({
    mode: 'read',
  })) as unknown as HandleLike;

  const entries: WorkspaceFileEntry[] = [];
  const skippedSet = new Set<string>();
  let truncated = false;

  const walk = async (dir: HandleLike, prefix: string): Promise<void> => {
    if (truncated) return;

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

    if (!iter) return;

    const childDirs: Array<{ handle: HandleLike; path: string }> = [];

    for await (const child of iter) {
      if (truncated) break;
      if (child.kind === 'directory') {
        if (DEFAULT_IGNORED_DIRS.has(child.name.toLowerCase())) {
          skippedSet.add(child.name);
          continue;
        }
        const nextPrefix = prefix ? `${prefix}/${child.name}` : child.name;
        childDirs.push({ handle: child, path: nextPrefix });
      } else if (child.kind === 'file' && typeof child.getFile === 'function') {
        if (isSkippedMetadataFile(child.name)) continue;
        if (entries.length >= MAX_WORKSPACE_FILES) {
          truncated = true;
          break;
        }
        const relPath = prefix ? `${prefix}/${child.name}` : child.name;
        const getFileFn = child.getFile.bind(child);
        entries.push({
          path: relPath,
          name: child.name,
          lowerPath: relPath.toLowerCase(),
          size: 0,
          inferredKind: inferKindFromPath(relPath),
          getFile: getFileFn,
        });
      }
    }

    for (const sub of childDirs) {
      if (truncated) break;
      await walk(sub.handle, sub.path);
    }
  };

  await walk(rootHandle, '');
  sortWorkspaceEntries(entries);

  return {
    id: makeFolderId(),
    rootName: rootHandle.name || 'Opened Folder',
    entries,
    skippedIgnoredDirs: Array.from(skippedSet).sort(),
    truncated,
  };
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

  const entries: WorkspaceFileEntry[] = [];
  const skippedSet = new Set<string>();
  let truncated = false;

  for (const item of normalized) {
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

    if (entries.length >= MAX_WORKSPACE_FILES) {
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

  sortWorkspaceEntries(entries);

  return {
    id: makeFolderId(),
    rootName,
    entries,
    skippedIgnoredDirs: Array.from(skippedSet).sort(),
    truncated,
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

  const entries: WorkspaceFileEntry[] = [];
  const skippedSet = new Set<string>();
  let truncated = false;

  const pushFile = (relPath: string, file: File) => {
    if (isSkippedMetadataFile(file.name)) return;
    if (entries.length >= MAX_WORKSPACE_FILES) {
      truncated = true;
      return;
    }
    entries.push({
      path: relPath,
      name: file.name,
      lowerPath: relPath.toLowerCase(),
      size: file.size,
      inferredKind: inferKindFromPath(relPath),
      getFile: async () => file,
    });
  };

  const walkDrop = async (entry: DropEntryLike, prefix: string): Promise<void> => {
    if (truncated) return;
    if (entry.isDirectory) {
      if (prefix && DEFAULT_IGNORED_DIRS.has(entry.name.toLowerCase())) {
        skippedSet.add(entry.name);
        return;
      }
      const nextPrefix =
        singleRootMode && !prefix && entry === dirEntries[0]
          ? ''
          : prefix
          ? `${prefix}/${entry.name}`
          : entry.name;
      const children = await readAllDirectoryEntries(entry);
      for (const ch of children) {
        if (truncated) break;
        if (ch.isDirectory && DEFAULT_IGNORED_DIRS.has(ch.name.toLowerCase())) {
          skippedSet.add(ch.name);
          continue;
        }
        await walkDrop(ch, nextPrefix);
      }
    } else if (entry.isFile) {
      if (isSkippedMetadataFile(entry.name)) return;
      const f = await readEntryFile(entry);
      if (!f) return;
      const relPath = prefix ? `${prefix}/${entry.name}` : entry.name;
      pushFile(relPath, f);
    }
  };

  for (const dir of dirEntries) {
    if (truncated) break;
    await walkDrop(dir, '');
  }

  for (const fe of fileEntries) {
    if (truncated) break;
    const f = await readEntryFile(fe);
    if (f) pushFile(f.name, f);
  }

  for (const f of snapshot.files) {
    if (truncated) break;
    pushFile(f.name, f);
  }

  sortWorkspaceEntries(entries);

  return {
    folder: {
      id: makeFolderId(),
      rootName,
      entries,
      skippedIgnoredDirs: Array.from(skippedSet).sort(),
      truncated,
    },
    looseFiles: [],
  };
}

export function buildWorkspaceTree(entries: WorkspaceFileEntry[]): WorkspaceTreeFolder {
  const root: WorkspaceTreeFolder = {
    name: '',
    path: '',
    fileCount: 0,
    folders: new Map(),
    files: [],
  };

  for (const entry of entries) {
    const parts = entry.path.split('/').filter(Boolean);
    let cur = root;
    cur.fileCount += 1;
    for (let i = 0; i < parts.length - 1; i += 1) {
      const seg = parts[i];
      const segPath = parts.slice(0, i + 1).join('/');
      let child = cur.folders.get(seg);
      if (!child) {
        child = {
          name: seg,
          path: segPath,
          fileCount: 0,
          folders: new Map(),
          files: [],
        };
        cur.folders.set(seg, child);
      }
      child.fileCount += 1;
      cur = child;
    }
    cur.files.push(entry);
  }

  const sortRec = (node: WorkspaceTreeFolder) => {
    node.files.sort((a, b) => a.name.localeCompare(b.name));
    for (const sub of node.folders.values()) {
      sortRec(sub);
    }
  };
  sortRec(root);

  return root;
}

export function collectAllDirPaths(node: WorkspaceTreeFolder, out = new Set<string>()): Set<string> {
  for (const sub of node.folders.values()) {
    out.add(sub.path);
    collectAllDirPaths(sub, out);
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
    const folders = Array.from(node.folders.values()).sort((a, b) => a.name.localeCompare(b.name));
    for (const folder of folders) {
      out.push({
        kind: 'folder',
        id: `d:${folder.path}`,
        name: folder.name,
        path: folder.path,
        depth,
        fileCount: folder.fileCount,
      });
      if (expandedDirs.has(folder.path)) {
        walk(folder, depth + 1);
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

export function listWorkspaceFilesInTreeOrder(entries: WorkspaceFileEntry[]): WorkspaceFileEntry[] {
  if (entries.length === 0) return [];
  const root = buildWorkspaceTree(entries);
  const ordered: WorkspaceFileEntry[] = [];
  const walk = (node: WorkspaceTreeFolder) => {
    const folders = Array.from(node.folders.values()).sort((a, b) => a.name.localeCompare(b.name));
    for (const folder of folders) {
      walk(folder);
    }
    for (const file of node.files) {
      ordered.push(file);
    }
  };
  walk(root);
  return ordered;
}
