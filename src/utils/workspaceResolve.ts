import { getTabBlob, type OpenFileTab } from '../types';
import { inferKindFromPath } from './archiveParser';
import { getMimeType } from './fileDetect';
import type {
  WorkspaceFileEntry,
  WorkspaceFolder,
  WorkspaceTreeFolder,
} from './folderWorkspace';

export interface ResolvedAsset {
  blob: Blob;
  name: string;
}

export type AssetResolver = (rawSrc: string) => Promise<ResolvedAsset | null>;

export interface NormalizedAssetPath {
  /** Resolved path relative to the document's directory (or workspace root if leading `/`) */
  relative: string;
  /** Path resolved relative to the workspace root */
  rootRelative: string;
  /** Final filename segment */
  basename: string;
  /** True if the raw source explicitly started with `./` or `../` */
  explicitRelative: boolean;
  /** True if the raw source explicitly started with `/` */
  leadingSlash: boolean;
}

/**
 * Returns true if a URL is remote, protocol-relative, inline data/blob, or non-file scheme.
 */
export function isExternalOrInlineSrc(rawSrc: string): boolean {
  const trimmed = rawSrc.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('//') || trimmed.startsWith('#')) return true;
  // Windows drive path like C:\foo.png should NOT be treated as an http/data scheme
  if (/^[a-zA-Z]:[\\/]/.test(trimmed)) return false;
  return /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed);
}

function safeDecodeSegment(seg: string): string {
  try {
    return decodeURIComponent(seg);
  } catch {
    return seg;
  }
}

function collapseSegments(baseDirs: string[], rawParts: string[]): string[] {
  const stack = [...baseDirs];
  for (const part of rawParts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (stack.length > 0) stack.pop();
      continue;
    }
    stack.push(part);
  }
  return stack;
}

/**
 * Normalizes a local/relative image or asset path against an optional workspace document path.
 * Returns null for remote URLs, data/blob URIs, or empty/anchor-only paths.
 */
export function normalizeRelativeAssetPath(
  rawSrc: string,
  fromWorkspacePath?: string
): NormalizedAssetPath | null {
  const trimmed = rawSrc.trim();
  if (!trimmed || isExternalOrInlineSrc(trimmed)) return null;

  // Strip query string and hash fragment (e.g. `img.png?raw=true#gh-dark-mode-only`)
  const withoutHash = trimmed.split('#')[0];
  const withoutQuery = withoutHash.split('?')[0].trim();
  if (!withoutQuery) return null;

  // Normalize Windows backslashes to POSIX forward slashes
  const slashNorm = withoutQuery.replace(/\\/g, '/');
  const leadingSlash = slashNorm.startsWith('/');
  const explicitRelative =
    slashNorm.startsWith('./') || slashNorm.startsWith('../') || slashNorm === '.' || slashNorm === '..';

  const decodedParts = slashNorm
    .split('/')
    .filter((p) => p.length > 0)
    .map(safeDecodeSegment);

  if (decodedParts.length === 0) return null;

  const baseDirs = fromWorkspacePath
    ? fromWorkspacePath
        .replace(/\\/g, '/')
        .split('/')
        .filter(Boolean)
        .slice(0, -1)
    : [];

  const relStack = leadingSlash
    ? collapseSegments([], decodedParts)
    : collapseSegments(baseDirs, decodedParts);
  const rootStack = collapseSegments([], decodedParts);

  const relative = relStack.join('/');
  const rootRelative = rootStack.join('/');
  const basename = relStack[relStack.length - 1] ?? rootStack[rootStack.length - 1] ?? '';

  if (!basename) return null;

  return {
    relative,
    rootRelative,
    basename,
    explicitRelative,
    leadingSlash,
  };
}

function findChildFolder(
  folder: WorkspaceTreeFolder,
  segment: string
): WorkspaceTreeFolder | null {
  const exact = folder.folders.get(segment);
  if (exact) return exact;
  const lower = segment.toLowerCase();
  for (const [name, child] of folder.folders.entries()) {
    if (name.toLowerCase() === lower) {
      return child;
    }
  }
  return null;
}

function findFileInFolder(
  folder: WorkspaceTreeFolder,
  fileName: string
): WorkspaceFileEntry | null {
  const exact = folder.files.find((f) => f.name === fileName);
  if (exact) return exact;
  const lower = fileName.toLowerCase();
  return folder.files.find((f) => f.name.toLowerCase() === lower) ?? null;
}

async function lookupPathInWorkspaceTree(
  initialWorkspace: WorkspaceFolder,
  targetPath: string
): Promise<WorkspaceFileEntry | null> {
  const parts = targetPath.split('/').filter(Boolean);
  if (parts.length === 0) return null;

  const fileName = parts[parts.length - 1];
  const dirParts = parts.slice(0, -1);

  let ws = initialWorkspace;

  // Ensure root is loaded if needed
  if (ws.treeRoot.loadState !== 'loaded' && ws.loadDirectory) {
    ws = await ws.loadDirectory('');
  }

  let cur: WorkspaceTreeFolder = ws.treeRoot;
  let walkedPath = '';

  for (const seg of dirParts) {
    if (cur.loadState !== 'loaded' && ws.loadDirectory) {
      ws = await ws.loadDirectory(walkedPath);
      // Re-locate `cur` in refreshed treeRoot
      let refreshed: WorkspaceTreeFolder | null = ws.treeRoot;
      if (walkedPath) {
        for (const p of walkedPath.split('/').filter(Boolean)) {
          refreshed = refreshed ? findChildFolder(refreshed, p) : null;
        }
      }
      if (!refreshed) return null;
      cur = refreshed;
    }

    const next = findChildFolder(cur, seg);
    if (!next) return null;
    cur = next;
    walkedPath = cur.path;
  }

  if (cur.loadState !== 'loaded' && ws.loadDirectory) {
    ws = await ws.loadDirectory(walkedPath);
    let refreshed: WorkspaceTreeFolder | null = ws.treeRoot;
    if (walkedPath) {
      for (const p of walkedPath.split('/').filter(Boolean)) {
        refreshed = refreshed ? findChildFolder(refreshed, p) : null;
      }
    }
    if (!refreshed) return null;
    cur = refreshed;
  }

  return findFileInFolder(cur, fileName);
}

/**
 * Resolves a local/relative path inside a WorkspaceFolder, loading unloaded
 * ancestor directories on demand when necessary.
 */
export async function resolveWorkspaceEntry(
  workspace: WorkspaceFolder,
  rawSrc: string,
  fromWorkspacePath?: string
): Promise<WorkspaceFileEntry | null> {
  const norm = normalizeRelativeAssetPath(rawSrc, fromWorkspacePath);
  if (!norm) return null;

  // 1. Primary: resolved relative to the active document's directory (or workspace root if leading `/`)
  if (norm.relative) {
    const direct = await lookupPathInWorkspaceTree(workspace, norm.relative);
    if (direct) return direct;
  }

  // 2. Secondary: resolved relative to workspace root (common when docs omit leading `/`)
  if (!norm.explicitRelative && norm.rootRelative && norm.rootRelative !== norm.relative) {
    const fromRoot = await lookupPathInWorkspaceTree(workspace, norm.rootRelative);
    if (fromRoot) return fromRoot;
  }

  // 3. Fallback scan over indexed entries: exact lowerPath, suffix match, or bare filename match
  const relLower = norm.relative.toLowerCase();
  const rootLower = norm.rootRelative.toLowerCase();
  const baseLower = norm.basename.toLowerCase();

  let suffixMatch: WorkspaceFileEntry | null = null;
  let basenameMatch: WorkspaceFileEntry | null = null;

  for (const entry of workspace.entries) {
    if (entry.lowerPath === relLower || entry.lowerPath === rootLower) {
      return entry;
    }
    if (!suffixMatch && rootLower && entry.lowerPath.endsWith(`/${rootLower}`)) {
      suffixMatch = entry;
    }
    if (!basenameMatch && entry.name.toLowerCase() === baseLower) {
      basenameMatch = entry;
    }
  }

  if (suffixMatch) return suffixMatch;
  // Allow bare filename lookup (e.g. Obsidian `![[pic.png]]` stored in `assets/pic.png`)
  if (!norm.explicitRelative && !norm.rootRelative.includes('/') && basenameMatch) {
    return basenameMatch;
  }

  return null;
}

function ensureBlobMime(blob: Blob, fileName: string): Blob {
  const expectedMime = getMimeType(fileName, inferKindFromPath(fileName));
  if (
    expectedMime &&
    expectedMime !== 'application/octet-stream' &&
    (!blob.type || blob.type === 'application/octet-stream')
  ) {
    return blob.slice(0, blob.size, expectedMime);
  }
  return blob;
}

/**
 * Resolves a local Markdown image/asset from either the active folder workspace
 * or sibling files opened together as tabs.
 */
export async function resolveMarkdownAsset(
  rawSrc: string,
  opts: {
    workspace: WorkspaceFolder | null;
    tabs: OpenFileTab[];
    fromWorkspacePath?: string;
  }
): Promise<ResolvedAsset | null> {
  const norm = normalizeRelativeAssetPath(rawSrc, opts.fromWorkspacePath);
  if (!norm) return null;

  if (opts.workspace) {
    const entry = await resolveWorkspaceEntry(
      opts.workspace,
      rawSrc,
      opts.fromWorkspacePath
    );
    if (entry) {
      try {
        const file = await entry.getFile();
        return {
          blob: ensureBlobMime(file, entry.name),
          name: entry.name,
        };
      } catch {
        // Fall through to open tabs
      }
    }
  }

  // Fallback: match against other currently open tabs (e.g. user selected .md + .png together)
  const relLower = norm.relative.toLowerCase();
  const rootLower = norm.rootRelative.toLowerCase();
  const baseLower = norm.basename.toLowerCase();

  const matchedTab =
    opts.tabs.find(
      (t) =>
        t.workspacePath &&
        (t.workspacePath.toLowerCase() === relLower ||
          t.workspacePath.toLowerCase() === rootLower)
    ) ??
    opts.tabs.find((t) => t.name.toLowerCase() === baseLower);

  if (matchedTab) {
    const mime = getMimeType(matchedTab.name, matchedTab.kind);
    return {
      blob: getTabBlob(matchedTab, mime),
      name: matchedTab.name,
    };
  }

  return null;
}

function renderMissingPlaceholder(
  img: HTMLImageElement,
  rawSrc: string,
  hasWorkspace: boolean
): void {
  img.classList.remove('is-loading');
  img.classList.add('is-missing');

  const existing = img.nextElementSibling;
  if (existing && existing.classList.contains('dv-md-img-missing')) {
    existing.remove();
  }

  const badge = document.createElement('span');
  badge.className = 'dv-md-img-missing';
  badge.setAttribute('role', 'note');

  const alt = img.getAttribute('alt')?.trim();
  const label = alt && alt !== rawSrc ? `${alt} (${rawSrc})` : rawSrc;
  const hint = hasWorkspace
    ? `Local image not found: ${label}`
    : `Local image not loaded: ${label} — open its folder or drop the image file together to view`;

  badge.textContent = hint;
  badge.title = hint;
  img.insertAdjacentElement('afterend', badge);
}

/**
 * Hydrates `<img data-local-src="...">` elements inside a rendered Markdown container
 * by resolving them to `blob:` URLs via `resolveAsset`. Returns a cleanup function
 * that cancels in-flight work and revokes all created object URLs.
 */
export function hydrateLocalMarkdownImages(
  container: HTMLElement,
  resolveAsset: AssetResolver | undefined,
  opts: { hasWorkspace?: boolean } = {}
): () => void {
  const imgs = Array.from(
    container.querySelectorAll<HTMLImageElement>('img[data-local-src]')
  );
  if (imgs.length === 0) {
    return () => {};
  }

  let cancelled = false;
  const createdUrls: string[] = [];
  const urlCache = new Map<string, Promise<string | null>>();

  const loadUrlForSrc = (rawSrc: string): Promise<string | null> => {
    const cached = urlCache.get(rawSrc);
    if (cached) return cached;

    const promise = (async () => {
      if (!resolveAsset) return null;
      try {
        const asset = await resolveAsset(rawSrc);
        if (!asset || cancelled) return null;
        const objectUrl = URL.createObjectURL(asset.blob);
        if (cancelled) {
          URL.revokeObjectURL(objectUrl);
          return null;
        }
        createdUrls.push(objectUrl);
        return objectUrl;
      } catch {
        return null;
      }
    })();

    urlCache.set(rawSrc, promise);
    return promise;
  };

  for (const img of imgs) {
    const rawSrc = img.getAttribute('data-local-src') ?? '';
    if (!rawSrc) continue;

    // Remove stale missing badge if re-hydrating
    const nextEl = img.nextElementSibling;
    if (nextEl && nextEl.classList.contains('dv-md-img-missing')) {
      nextEl.remove();
    }
    img.classList.remove('is-missing');
    img.classList.add('is-loading');

    void loadUrlForSrc(rawSrc).then((url) => {
      if (cancelled) return;
      if (url) {
        img.src = url;
        img.classList.remove('is-loading', 'is-missing');
      } else {
        renderMissingPlaceholder(img, rawSrc, Boolean(opts.hasWorkspace));
      }
    });
  }

  return () => {
    cancelled = true;
    for (const url of createdUrls) {
      URL.revokeObjectURL(url);
    }
    createdUrls.length = 0;
  };
}
