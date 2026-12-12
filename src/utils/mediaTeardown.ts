const activeReleasers = new Set<() => void>();
const activeRestorers = new Set<() => void>();
const pendingRevokes = new Map<string, number>();

export function resetMediaElement(el: HTMLMediaElement | null): void {
  if (!el) return;
  try {
    el.pause();
  } catch {
    // Ignore pause errors during teardown
  }

  if (typeof document !== 'undefined' && document.pictureInPictureElement === el) {
    void document.exitPictureInPicture().catch(() => {});
  }

  const sources = el.querySelectorAll('source');
  for (const s of sources) {
    s.remove();
  }

  if (el.hasAttribute('src') || el.currentSrc || el.srcObject) {
    el.removeAttribute('src');
    try {
      el.srcObject = null;
    } catch {
      // Ignore srcObject reset errors on unsupported elements
    }
    try {
      el.load();
    } catch {
      // Ignore load errors during teardown
    }
  }
}

export function registerActiveMediaReleaser(releaser: () => void): () => void {
  activeReleasers.add(releaser);
  return () => {
    activeReleasers.delete(releaser);
  };
}

export function releaseActiveMedia(): void {
  for (const release of Array.from(activeReleasers)) {
    try {
      release();
    } catch {
      // Best-effort media pipeline release
    }
  }
}

export function registerActiveMediaRestorer(restorer: () => void): () => void {
  activeRestorers.add(restorer);
  return () => {
    activeRestorers.delete(restorer);
  };
}

export function restoreActiveMedia(): void {
  for (const restore of Array.from(activeRestorers)) {
    try {
      restore();
    } catch {
      // Best-effort media pipeline restore
    }
  }
}

export function revokeObjectUrlNow(url: string | null | undefined): void {
  if (!url || !url.startsWith('blob:')) return;
  const timerId = pendingRevokes.get(url);
  if (timerId !== undefined) {
    if (typeof window !== 'undefined') {
      window.clearTimeout(timerId);
    }
    pendingRevokes.delete(url);
  }
  try {
    URL.revokeObjectURL(url);
  } catch {
    // Ignore revoke errors
  }
}

export function scheduleRevokeObjectUrl(
  url: string | null | undefined,
  delayMs = 120
): void {
  if (!url || !url.startsWith('blob:')) return;
  if (typeof window === 'undefined') {
    revokeObjectUrlNow(url);
    return;
  }
  const existing = pendingRevokes.get(url);
  if (existing !== undefined) {
    window.clearTimeout(existing);
  }
  const timerId = window.setTimeout(() => {
    pendingRevokes.delete(url);
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore revoke errors
    }
  }, delayMs);
  pendingRevokes.set(url, timerId);
}

export function flushPendingObjectUrlRevokes(): void {
  for (const [url, timerId] of Array.from(pendingRevokes.entries())) {
    if (typeof window !== 'undefined') {
      window.clearTimeout(timerId);
    }
    pendingRevokes.delete(url);
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore revoke errors
    }
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', flushPendingObjectUrlRevokes);
}
