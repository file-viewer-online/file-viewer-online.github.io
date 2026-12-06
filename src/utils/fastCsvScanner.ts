export interface DelimiterDetection {
  delimiter: string;
  label: string;
}

export function getDelimiterLabel(delimiter: string): string {
  switch (delimiter) {
    case ',':
      return 'Comma (,)';
    case '\t':
      return 'Tab';
    case ';':
      return 'Semicolon (;)';
    case '|':
      return 'Pipe (|)';
    default:
      return `"${delimiter}"`;
  }
}

const CANDIDATE_DELIMITERS = [',', '\t', ';', '|'] as const;

export function detectCsvDelimiter(sampleText: string): DelimiterDetection {
  // Inspect up to first 24 non-empty lines outside quotes
  const lines: string[] = [];
  let start = 0;
  let inQuotes = false;
  const len = Math.min(sampleText.length, 65536);

  for (let i = 0; i < len && lines.length < 24; i += 1) {
    const ch = sampleText.charCodeAt(i);
    if (ch === 34 /* " */) {
      inQuotes = !inQuotes;
    } else if (!inQuotes && (ch === 10 /* \n */ || ch === 13 /* \r */)) {
      const seg = sampleText.slice(start, i).trim();
      if (seg) lines.push(seg);
      if (ch === 13 && i + 1 < len && sampleText.charCodeAt(i + 1) === 10) {
        i += 1;
      }
      start = i + 1;
    }
  }
  if (lines.length < 24 && start < len) {
    const seg = sampleText.slice(start, len).trim();
    if (seg) lines.push(seg);
  }

  if (lines.length === 0) {
    return { delimiter: ',', label: getDelimiterLabel(',') };
  }

  let bestDelim: string = ',';
  let bestScore = -1;

  for (const delim of CANDIDATE_DELIMITERS) {
    const delimCode = delim.charCodeAt(0);
    const counts: number[] = [];
    for (const line of lines) {
      let c = 0;
      let q = false;
      for (let i = 0; i < line.length; i += 1) {
        const ch = line.charCodeAt(i);
        if (ch === 34) q = !q;
        else if (!q && ch === delimCode) c += 1;
      }
      counts.push(c);
    }

    const nonZero = counts.filter((c) => c > 0);
    if (nonZero.length === 0) continue;

    // Mode frequency & consistency reward
    const freq = new Map<number, number>();
    let modeCount = 0;
    let modeVal = 0;
    for (const c of nonZero) {
      const f = (freq.get(c) ?? 0) + 1;
      freq.set(c, f);
      if (f > modeCount || (f === modeCount && c > modeVal)) {
        modeCount = f;
        modeVal = c;
      }
    }

    const consistency = modeCount / lines.length;
    const score = consistency * 100 + Math.min(modeVal, 40) * 0.5 + (delim === ',' ? 0.1 : 0);
    if (score > bestScore) {
      bestScore = score;
      bestDelim = delim;
    }
  }

  return { delimiter: bestDelim, label: getDelimiterLabel(bestDelim) };
}

export interface CsvStreamParser {
  push: (chunk: string, isFinal: boolean) => string[][];
}

/**
 * High-speed RFC-4180 streaming CSV/TSV parser.
 * Zero regex per cell; processes multi-megabyte chunks with minimal allocations.
 */
export function createCsvStreamParser(delimiter: string): CsvStreamParser {
  const delimCode = delimiter.charCodeAt(0);

  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let justClosedQuote = false;
  let atFieldStart = true;
  let pendingCR = false;
  let started = false;

  const isRowNonEmpty = (r: string[]): boolean => {
    for (let i = 0; i < r.length; i += 1) {
      if (r[i].trim() !== '') return true;
    }
    return false;
  };

  return {
    push(rawChunk: string, isFinal: boolean): string[][] {
      let chunk = rawChunk;
      if (!started) {
        started = true;
        if (chunk.charCodeAt(0) === 0xfeff) {
          chunk = chunk.slice(1);
        }
      }

      const completed: string[][] = [];
      const len = chunk.length;
      let i = 0;
      let segStart = 0;

      if (pendingCR) {
        pendingCR = false;
        if (len > 0 && chunk.charCodeAt(0) === 10 /* \n */) {
          i = 1;
          segStart = 1;
        }
      }

      const flushSeg = (endIdx: number) => {
        if (endIdx > segStart) {
          field += chunk.slice(segStart, endIdx);
        }
      };

      const finishRow = () => {
        row.push(field);
        field = '';
        atFieldStart = true;
        justClosedQuote = false;
        if (isRowNonEmpty(row)) {
          completed.push(row);
        }
        row = [];
      };

      const isRowNonEmptyFast = (r: string[]): boolean => {
        for (let k = 0; k < r.length; k += 1) {
          if (r[k].length > 0 && (r[k].charCodeAt(0) > 32 || r[k].trim().length > 0)) {
            return true;
          }
        }
        return false;
      };

      while (i < len) {
        // Fast path: at clean start of a new row, check if the entire line has no quotes
        if (!inQuotes && !justClosedQuote && atFieldStart && row.length === 0 && field.length === 0) {
          const nlIdx = chunk.indexOf('\n', i);
          if (nlIdx !== -1) {
            const crTrim = nlIdx > i && chunk.charCodeAt(nlIdx - 1) === 13 ? nlIdx - 1 : nlIdx;
            if (crTrim === i) {
              i = nlIdx + 1;
              segStart = i;
              continue;
            }
            const lineStr = chunk.slice(i, crTrim);
            if (!lineStr.includes('"')) {
              const cols = lineStr.split(delimiter);
              if (isRowNonEmptyFast(cols)) {
                completed.push(cols);
              }
              i = nlIdx + 1;
              segStart = i;
              continue;
            }
          }
        }

        const ch = chunk.charCodeAt(i);

        if (inQuotes) {
          if (ch === 34 /* " */) {
            flushSeg(i);
            inQuotes = false;
            justClosedQuote = true;
            segStart = i + 1;
          }
          i += 1;
          continue;
        }

        if (justClosedQuote) {
          justClosedQuote = false;
          if (ch === 34 /* escaped "" */) {
            field += '"';
            inQuotes = true;
            segStart = i + 1;
            i += 1;
            continue;
          }
        }

        if (ch === 34 && atFieldStart && field.length === 0) {
          inQuotes = true;
          atFieldStart = false;
          segStart = i + 1;
          i += 1;
          continue;
        }

        if (ch === delimCode) {
          flushSeg(i);
          row.push(field);
          field = '';
          atFieldStart = true;
          segStart = i + 1;
          i += 1;
          continue;
        }

        if (ch === 10 /* \n */ || ch === 13 /* \r */) {
          flushSeg(i);
          finishRow();
          if (ch === 13) {
            if (i + 1 < len) {
              if (chunk.charCodeAt(i + 1) === 10) i += 1;
            } else if (!isFinal) {
              pendingCR = true;
            }
          }
          segStart = i + 1;
          i += 1;
          continue;
        }

        atFieldStart = false;
        i += 1;
      }

      flushSeg(len);

      if (isFinal) {
        if (field.length > 0 || row.length > 0) {
          finishRow();
        }
      }

      return completed;
    },
  };
}

export function fastParseCsvRows(
  text: string,
  explicitDelimiter?: string
): { rows: string[][]; delimiter: string; delimiterLabel: string } {
  const det = explicitDelimiter
    ? { delimiter: explicitDelimiter, label: getDelimiterLabel(explicitDelimiter) }
    : detectCsvDelimiter(text);
  const parser = createCsvStreamParser(det.delimiter);
  const rows = parser.push(text, true);
  return {
    rows,
    delimiter: det.delimiter,
    delimiterLabel: det.label,
  };
}
