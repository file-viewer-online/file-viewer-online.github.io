import { parseLosslessJson } from './losslessJson';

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

const JSON_LEVEL_REGEX = /"(?:level|severity|lvl)"\s*:\s*"(FATAL|CRITICAL|PANIC|ERROR|ERR|SEVERE|WARN|WARNING|INFO|NOTICE|DEBUG|TRACE)"/i;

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

function mapLevelToken(token: string): LogLevel | null {
  const upper = token.toUpperCase();
  if (upper === 'FATAL' || upper === 'CRITICAL' || upper === 'PANIC') return 'FATAL';
  if (upper === 'ERROR' || upper === 'ERR' || upper === 'SEVERE') return 'ERROR';
  if (upper === 'WARN' || upper === 'WARNING') return 'WARN';
  if (upper === 'INFO' || upper === 'NOTICE') return 'INFO';
  if (upper === 'DEBUG') return 'DEBUG';
  if (upper === 'TRACE') return 'TRACE';
  return null;
}

function looksLikeJsonBody(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length < 2) return false;
  const last = trimmed.charCodeAt(trimmed.length - 1);
  if (last === 125 /* } */) {
    const first = trimmed.charCodeAt(0);
    if (first === 123 /* { */) return trimmed.includes(':');
    const braceIdx = trimmed.indexOf('{');
    return braceIdx > 0 && trimmed.indexOf(':', braceIdx) > braceIdx;
  }
  if (last === 93 /* ] */ && trimmed.charCodeAt(0) === 91 /* [ */) {
    return trimmed.length > 2;
  }
  return false;
}

export function extractLogJson(text: string): unknown | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  if (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    try {
      return parseLosslessJson(trimmed);
    } catch {
      // Fall through to trailing JSON extraction
    }
  }

  const braceIdx = trimmed.indexOf('{');
  if (braceIdx > 0 && trimmed.endsWith('}')) {
    try {
      return parseLosslessJson(trimmed.slice(braceIdx));
    } catch {
      return null;
    }
  }

  return null;
}

export function parseLogText(text: string): ParsedLog {
  const lines = text.split(/\r?\n/);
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

  const entries: LogEntry[] = new Array(lines.length);
  const errorIndices: number[] = [];
  let prevLevel: LogLevel = 'OTHER';

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const lineNumber = i + 1;

    let timestamp = '';
    let rest = raw;
    const tsMatch = TIMESTAMP_REGEX.exec(raw);
    if (tsMatch) {
      timestamp = tsMatch[1];
      rest = raw.slice(tsMatch[0].length);
    }

    // Fast heuristic check without synchronous JSON.parse per line (parsed lazily on expand)
    const hasJson = looksLikeJsonBody(rest);
    let level: LogLevel | null = null;

    if (hasJson) {
      const jm = JSON_LEVEL_REGEX.exec(rest);
      if (jm) {
        level = mapLevelToken(jm[1]);
      }
    }

    if (!level) {
      const scanWindow = rest.length > 140 ? rest.slice(0, 140) : rest;
      for (let p = 0; p < LEVEL_PATTERNS.length; p += 1) {
        if (LEVEL_PATTERNS[p].regex.test(scanWindow)) {
          level = LEVEL_PATTERNS[p].level;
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
        errorIndices.push(i);
      }
    }

    entries[i] = {
      lineNumber,
      raw,
      level,
      isContinuation,
      timestamp,
      body: rest,
      jsonPayload: null,
      hasJson,
    };
  }

  return { entries, counts, errorIndices };
}
