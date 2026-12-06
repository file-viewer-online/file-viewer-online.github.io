export type LogLevel = 'FATAL' | 'ERROR' | 'WARN' | 'INFO' | 'DEBUG' | 'TRACE' | 'OTHER';

export interface LogEntry {
  lineNumber: number;
  raw: string;
  level: LogLevel;
  isContinuation: boolean;
  timestamp: string;
  body: string;
  jsonPayload: unknown | null;
  hasJson: boolean;
}

export interface ParsedLog {
  entries: LogEntry[];
  counts: Record<LogLevel, number>;
  errorIndices: number[];
}

const TIMESTAMP_REGEX =
  /^(\[?\d{4}[-/]\d{2}[-/]\d{2}[T\s]\d{2}:\d{2}:\d{2}(?:[.,]\d{3,6})?(?:Z|[+-]\d{2}:?\d{2})?\]?|\d{2}:\d{2}:\d{2}(?:[.,]\d{3,6})?)\s+/;

const LEVEL_PATTERNS: Array<{ level: LogLevel; regex: RegExp }> = [
  { level: 'FATAL', regex: /\b(FATAL|CRITICAL|PANIC)\b/i },
  { level: 'ERROR', regex: /\b(ERROR|ERR|SEVERE|EXCEPTION)\b/i },
  { level: 'WARN', regex: /\b(WARN|WARNING)\b/i },
  { level: 'INFO', regex: /\b(INFO|NOTICE)\b/i },
  { level: 'DEBUG', regex: /\b(DEBUG)\b/i },
  { level: 'TRACE', regex: /\b(TRACE)\b/i },
];

function isStackContinuation(line: string): boolean {
  if (!line.trim()) return false;
  return (
    /^\s+(?:at\s+|in\s+|\.\.\.\s*\d+\s+more|Caused by:|Traceback|File\s+")/.test(line) ||
    /^(?:Caused by:|Suppressed:|\t)/.test(line)
  );
}

function tryExtractJson(text: string): unknown | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  if (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    try {
      return JSON.parse(trimmed);
    } catch {
      // Fall through to trailing JSON extraction
    }
  }

  const braceIdx = trimmed.indexOf('{');
  if (braceIdx > 0 && trimmed.endsWith('}')) {
    const slice = trimmed.slice(braceIdx);
    try {
      return JSON.parse(slice);
    } catch {
      return null;
    }
  }

  return null;
}

function detectLevelFromJson(obj: unknown): LogLevel | null {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  const record = obj as Record<string, unknown>;
  const rawLevel = record.level ?? record.severity ?? record.lvl;
  if (typeof rawLevel !== 'string') return null;
  const upper = rawLevel.toUpperCase();
  if (upper === 'FATAL' || upper === 'CRITICAL') return 'FATAL';
  if (upper === 'ERROR' || upper === 'ERR') return 'ERROR';
  if (upper === 'WARN' || upper === 'WARNING') return 'WARN';
  if (upper === 'INFO') return 'INFO';
  if (upper === 'DEBUG') return 'DEBUG';
  if (upper === 'TRACE') return 'TRACE';
  return null;
}

export function parseLogText(text: string): ParsedLog {
  const lines = text.split(/\r?\n/);
  // Trim single trailing empty newline
  if (lines.length > 1 && lines[lines.length - 1] === '') {
    lines.pop();
  }

  const counts: Record<LogLevel, number> = {
    FATAL: 0,
    ERROR: 0,
    WARN: 0,
    INFO: 0,
    DEBUG: 0,
    TRACE: 0,
    OTHER: 0,
  };

  const entries: LogEntry[] = [];
  const errorIndices: number[] = [];
  let prevLevel: LogLevel = 'OTHER';

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const lineNumber = i + 1;

    let timestamp = '';
    let rest = raw;
    const tsMatch = raw.match(TIMESTAMP_REGEX);
    if (tsMatch) {
      timestamp = tsMatch[1];
      rest = raw.slice(tsMatch[0].length);
    }

    const jsonPayload = tryExtractJson(rest);
    let level: LogLevel | null = detectLevelFromJson(jsonPayload);

    if (!level) {
      const scanWindow = rest.slice(0, 140);
      for (const pat of LEVEL_PATTERNS) {
        if (pat.regex.test(scanWindow)) {
          level = pat.level;
          break;
        }
      }
    }

    let isContinuation = false;
    if (!level) {
      if (!timestamp && isStackContinuation(raw) && prevLevel !== 'OTHER') {
        level = prevLevel;
        isContinuation = true;
      } else {
        level = 'OTHER';
      }
    }

    if (!isContinuation) {
      counts[level] += 1;
      prevLevel = level;
      if (level === 'ERROR' || level === 'FATAL') {
        errorIndices.push(entries.length);
      }
    }

    entries.push({
      lineNumber,
      raw,
      level,
      isContinuation,
      timestamp,
      body: rest,
      jsonPayload,
      hasJson: jsonPayload !== null,
    });
  }

  return { entries, counts, errorIndices };
}
