import { canFormatLanguage, formatCodeSource } from './codeFormatCore';

export { canFormatLanguage };

export const FORMAT_MAX_CHARS = 2_000_000;

/**
 * Heuristic check for minified bundles (e.g. single-line CSS or webpack/vite JS chunks).
 */
export function isLikelyMinified(text: string, lines: string[]): boolean {
  if (text.length < 220) return false;
  if (lines.length <= 5 && text.length / Math.max(1, lines.length) > 160) {
    return true;
  }
  const checkCap = Math.min(lines.length, 60);
  for (let i = 0; i < checkCap; i += 1) {
    if (lines[i].length > 600) return true;
  }
  return false;
}

let formatReqCounter = 1;

export function formatCodeAsync(
  source: string,
  language: string,
  signal?: AbortSignal
): Promise<string> {
  if (typeof Worker === 'undefined') {
    return formatCodeSource(source, language);
  }

  return new Promise<string>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }

    let worker: Worker;
    try {
      worker = new Worker(new URL('./codeFormatWorker.ts', import.meta.url), { type: 'module' });
    } catch {
      void formatCodeSource(source, language).then(resolve, reject);
      return;
    }

    const reqId = formatReqCounter;
    formatReqCounter += 1;
    let settled = false;

    const cleanup = () => {
      if (signal) signal.removeEventListener('abort', onAbort);
      worker.terminate();
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new DOMException('Aborted', 'AbortError'));
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    worker.onmessage = (
      event: MessageEvent<{ id: number; formatted?: string; error?: string }>
    ) => {
      if (settled || event.data.id !== reqId) return;
      settled = true;
      cleanup();
      if (event.data.error || event.data.formatted === undefined) {
        reject(new Error(event.data.error || 'Failed to format code'));
      } else {
        resolve(event.data.formatted);
      }
    };

    worker.onerror = (ev) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (ev.message && /failed to fetch|import/i.test(ev.message)) {
        void formatCodeSource(source, language).then(resolve, reject);
      } else {
        reject(new Error(ev.message || 'Code formatter worker failed'));
      }
    };

    worker.postMessage({ id: reqId, source, language });
  });
}
