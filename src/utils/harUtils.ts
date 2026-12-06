export interface HarPair {
  name: string;
  value: string;
}

export interface HarPhaseTimings {
  blocked: number;
  dns: number;
  connect: number;
  ssl: number;
  send: number;
  wait: number;
  receive: number;
}

export interface ParsedHarEntry {
  idx: number;
  method: string;
  status: number;
  statusText: string;
  url: string;
  domain: string;
  path: string;
  resourceType: string;
  mimeType: string;
  size: number;
  timeMs: number;
  startOffsetMs: number;
  timings: HarPhaseTimings;
  startedDateTime: string;
  reqHeaders: HarPair[];
  resHeaders: HarPair[];
  reqBody: string;
  resBody: string;
  resEncoding?: string;
}

function clampPos(n: number | undefined): number {
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0;
}

export function classifyHarResource(mime: string, resType?: string): string {
  if (resType) return resType.toLowerCase();
  const m = mime.toLowerCase();
  if (m.includes('json') || m.includes('xml')) return 'xhr';
  if (m.includes('javascript') || m.includes('ecmascript')) return 'script';
  if (m.includes('css')) return 'stylesheet';
  if (m.startsWith('image/')) return 'image';
  if (m.startsWith('font/')) return 'font';
  if (m.includes('html')) return 'document';
  return 'other';
}

export function parseHarDocument(rawText: string): {
  entries: ParsedHarEntry[];
  totalSpanMs: number;
  error: string | null;
} {
  try {
    const json = JSON.parse(rawText) as {
      log?: {
        entries?: Array<{
          startedDateTime?: string;
          time?: number;
          _resourceType?: string;
          timings?: Partial<HarPhaseTimings>;
          request?: {
            method?: string;
            url?: string;
            headers?: HarPair[];
            postData?: { text?: string };
          };
          response?: {
            status?: number;
            statusText?: string;
            headers?: HarPair[];
            content?: { size?: number; mimeType?: string; text?: string; encoding?: string };
          };
        }>;
      };
    };

    const rawEntries = json.log?.entries;
    if (!Array.isArray(rawEntries)) {
      return { entries: [], totalSpanMs: 1, error: 'Not a valid HAR file (missing log.entries)' };
    }

    const timestamps = rawEntries.map((e) => {
      const ms = e.startedDateTime ? Date.parse(e.startedDateTime) : NaN;
      return Number.isFinite(ms) ? ms : null;
    });
    const validTs = timestamps.filter((t): t is number => t !== null);
    const minTs = validTs.length > 0 ? Math.min(...validTs) : null;

    let maxEndMs = 1;
    const parsed: ParsedHarEntry[] = rawEntries.map((e, idx) => {
      const fullUrl = e.request?.url ?? '';
      let domain = '';
      let path = fullUrl;
      try {
        const u = new URL(fullUrl);
        domain = u.host;
        path = u.pathname + u.search;
      } catch {
        // Keep raw URL string
      }

      const mimeType = e.response?.content?.mimeType ?? '';
      const rawSize = e.response?.content?.size ?? 0;
      const timeMs = clampPos(e.time);
      const tMs = timestamps[idx];
      const startOffsetMs = minTs !== null && tMs !== null ? Math.max(0, tMs - minTs) : 0;
      if (startOffsetMs + timeMs > maxEndMs) {
        maxEndMs = startOffsetMs + timeMs;
      }

      const rawT = e.timings ?? {};
      const timings: HarPhaseTimings = {
        blocked: clampPos(rawT.blocked),
        dns: clampPos(rawT.dns),
        connect: clampPos(rawT.connect),
        ssl: clampPos(rawT.ssl),
        send: clampPos(rawT.send),
        wait: clampPos(rawT.wait),
        receive: clampPos(rawT.receive),
      };

      return {
        idx: idx + 1,
        method: (e.request?.method ?? 'GET').toUpperCase(),
        status: Number(e.response?.status ?? 0),
        statusText: e.response?.statusText ?? '',
        url: fullUrl,
        domain,
        path: path || '/',
        resourceType: classifyHarResource(mimeType, e._resourceType),
        mimeType,
        size: rawSize > 0 ? rawSize : (e.response?.content?.text?.length ?? 0),
        timeMs,
        startOffsetMs,
        timings,
        startedDateTime: e.startedDateTime ?? '',
        reqHeaders: e.request?.headers ?? [],
        resHeaders: e.response?.headers ?? [],
        reqBody: e.request?.postData?.text ?? '',
        resBody: e.response?.content?.text ?? '',
        resEncoding: e.response?.content?.encoding,
      };
    });

    return { entries: parsed, totalSpanMs: Math.max(1, maxEndMs), error: null };
  } catch (err) {
    return {
      entries: [],
      totalSpanMs: 1,
      error: err instanceof Error ? err.message : 'Invalid HAR JSON',
    };
  }
}

function escapeShellSingleQuote(val: string): string {
  return `'${val.replace(/'/g, "'\\''")}'`;
}

export function buildCurlCommand(entry: ParsedHarEntry): string {
  const parts: string[] = ['curl', escapeShellSingleQuote(entry.url)];
  if (entry.method !== 'GET') {
    parts.push('-X', entry.method);
  }
  for (const h of entry.reqHeaders) {
    if (!h.name || h.name.startsWith(':')) continue;
    const lower = h.name.toLowerCase();
    if (lower === 'content-length') continue;
    parts.push('-H', escapeShellSingleQuote(`${h.name}: ${h.value}`));
  }
  if (entry.reqBody) {
    parts.push('--data-raw', escapeShellSingleQuote(entry.reqBody));
  }
  return parts.join(' \\\n  ');
}

export function buildFetchSnippet(entry: ParsedHarEntry): string {
  const headers: Record<string, string> = {};
  for (const h of entry.reqHeaders) {
    if (!h.name || h.name.startsWith(':')) continue;
    if (h.name.toLowerCase() === 'content-length') continue;
    headers[h.name] = h.value;
  }
  const init: Record<string, unknown> = {
    method: entry.method,
  };
  if (Object.keys(headers).length > 0) {
    init.headers = headers;
  }
  if (entry.reqBody && entry.method !== 'GET' && entry.method !== 'HEAD') {
    init.body = entry.reqBody;
  }
  return `fetch(${JSON.stringify(entry.url)}, ${JSON.stringify(init, null, 2)});`;
}
