import { useVirtualizer } from '@tanstack/react-virtual';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  Rows3,
  Search,
  Table2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FormatEncodingControls } from '../components/FormatEncodingControls';
import type { ViewerProps } from '../types';
import { copyToClipboard, downloadBlob, stripExtension } from '../utils/clipboard';
import {
  buildTableFromRawRows,
  isNumericValue,
  parseCsvText,
  parseNumericValue,
  serializeDelimited,
} from '../utils/csvParser';
import { decodeBuffer } from '../utils/encoding';
import { formatNumber } from '../utils/formatBytes';
import { highlightMatches } from '../utils/highlightText';
import { parseXlsxWorkbook, type XlsxSheetRaw } from '../utils/xlsxParser';

async function parseWorkbook(buffer: ArrayBuffer, name: string): Promise<XlsxSheetRaw[]> {
  const bytes = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 16));
  const magic4 = String.fromCharCode(
    bytes[0] ?? 0,
    bytes[1] ?? 0,
    bytes[2] ?? 0,
    bytes[3] ?? 0
  );
  const lower = name.toLowerCase();

  if (lower.endsWith('.parquet') || magic4 === 'PAR1') {
    const { parseParquetWorkbook } = await import('../utils/parquetParser');
    return parseParquetWorkbook(buffer, name);
  }

  if (
    lower.endsWith('.xls') ||
    (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0)
  ) {
    const { parseXlsWorkbook } = await import('../utils/xlsParser');
    return parseXlsWorkbook(buffer);
  }

  return parseXlsxWorkbook(buffer);
}

type SortDirection = 'asc' | 'desc' | null;

interface SortState {
  col: number;
  dir: SortDirection;
}

interface SelectedCell {
  visIdx: number;
  colIdx: number;
}

interface EditingCell {
  dataIdx: number;
  colIdx: number;
  visIdx: number;
  draft: string;
}

interface UndoEntry {
  key: string;
  prev: string | undefined;
}

function visualWidth(str: string): number {
  let w = 0;
  for (let i = 0; i < str.length; i += 1) {
    w += str.charCodeAt(i) > 255 ? 2 : 1;
  }
  return w;
}

export default function CsvViewer({
  tab,
  onChangeKind,
  onChangeEncoding,
  onNotify,
  searchInputRef,
}: ViewerProps) {
  const isXlsx = tab.kind === 'xlsx';

  const [hasHeader, setHasHeader] = useState(true);
  const [compact, setCompact] = useState(true);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortState>({ col: -1, dir: null });
  const [colWidths, setColWidths] = useState<number[]>([]);
  const [selectedRowIdx, setSelectedRowIdx] = useState<number | null>(null);
  const [selectedCell, setSelectedCell] = useState<SelectedCell | null>(null);
  const [editingCell, setEditingCell] = useState<EditingCell | null>(null);
  const [edits, setEdits] = useState<Map<string, string>>(() => new Map());
  const [undoStack, setUndoStack] = useState<UndoEntry[]>([]);
  const [resizingCol, setResizingCol] = useState<number | null>(null);
  const [downloadOpen, setDownloadOpen] = useState(false);
  const [bannerCollapsed, setBannerCollapsed] = useState(false);

  // Excel / ODS workbook state
  const [sheets, setSheets] = useState<XlsxSheetRaw[]>([]);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [xlsxLoading, setXlsxLoading] = useState(isXlsx);
  const [xlsxError, setXlsxError] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isXlsx) {
      setSheets([]);
      setXlsxLoading(false);
      setXlsxError(null);
      return;
    }

    let cancelled = false;
    setXlsxLoading(true);
    setXlsxError(null);
    setActiveSheetIdx(0);
    setBannerCollapsed(false);

    parseWorkbook(tab.buffer, tab.name)
      .then((loaded) => {
        if (cancelled) return;
        setSheets(loaded);
        setXlsxLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setXlsxError(err instanceof Error ? err.message : 'Failed to parse spreadsheet');
        setXlsxLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [tab.id, tab.name, tab.buffer, isXlsx]);

  // Reset edits when switching files
  useEffect(() => {
    setEdits(new Map());
    setUndoStack([]);
    setSelectedCell(null);
    setEditingCell(null);
    setSelectedRowIdx(null);
    setQuery('');
    setBannerCollapsed(false);
  }, [tab.id]);

  const decoded = useMemo(() => {
    if (isXlsx) return { text: '', encoding: 'Spreadsheet' };
    return decodeBuffer(tab.buffer, tab.encoding);
  }, [isXlsx, tab.buffer, tab.encoding]);

  const activeSheet = isXlsx ? sheets[activeSheetIdx] : undefined;

  const parsed = useMemo(() => {
    if (isXlsx) {
      if (!activeSheet) {
        return buildTableFromRawRows([], hasHeader, ',', 'Spreadsheet');
      }
      return buildTableFromRawRows(
        activeSheet.rawRows,
        hasHeader,
        ',',
        activeSheet.name,
        [],
        activeSheet.colWidths
      );
    }
    return parseCsvText(decoded.text, hasHeader);
  }, [isXlsx, activeSheet, decoded.text, hasHeader]);

  useEffect(() => {
    setColWidths(parsed.defaultWidths);
    setSort({ col: -1, dir: null });
    setSelectedRowIdx(null);
    setSelectedCell(null);
    setEditingCell(null);
  }, [tab.id, activeSheetIdx, parsed.defaultWidths]);

  const effectiveWidths =
    colWidths.length === parsed.headers.length ? colWidths : parsed.defaultWidths;

  const makeEditKey = useCallback(
    (dataIdx: number, colIdx: number) => `${activeSheetIdx}:${dataIdx}:${colIdx}`,
    [activeSheetIdx]
  );

  const getCellValue = useCallback(
    (dataIdx: number, colIdx: number): string => {
      const key = makeEditKey(dataIdx, colIdx);
      const edited = edits.get(key);
      if (edited !== undefined) return edited;
      return parsed.rows[dataIdx]?.[colIdx] ?? '';
    },
    [edits, makeEditKey, parsed.rows]
  );

  const getCellHref = useCallback(
    (dataIdx: number, colIdx: number, val: string): string | null => {
      if (isXlsx && activeSheet?.hyperlinks) {
        const rawRowIdx = hasHeader ? dataIdx + 1 : dataIdx;
        const link = activeSheet.hyperlinks[`${rawRowIdx}:${colIdx}`];
        if (link) return link;
      }
      const trimmed = val.trim();
      if (/^https?:\/\/\S+$/i.test(trimmed)) {
        return trimmed;
      }
      return null;
    },
    [isXlsx, activeSheet, hasHeader]
  );

  const commitEdit = useCallback(
    (dataIdx: number, colIdx: number, nextVal: string) => {
      const key = makeEditKey(dataIdx, colIdx);
      const original = parsed.rows[dataIdx]?.[colIdx] ?? '';
      const current = edits.get(key) ?? original;
      if (nextVal === current) return;

      const prevEdited = edits.get(key);
      setUndoStack((prev) => [...prev.slice(-99), { key, prev: prevEdited }]);
      setEdits((prev) => {
        const next = new Map(prev);
        if (nextVal === original) {
          next.delete(key);
        } else {
          next.set(key, nextVal);
        }
        return next;
      });
    },
    [edits, makeEditKey, parsed.rows]
  );

  const undoLastEdit = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setEdits((curEdits) => {
        const next = new Map(curEdits);
        if (last.prev === undefined) {
          next.delete(last.key);
        } else {
          next.set(last.key, last.prev);
        }
        return next;
      });
      onNotify('Undid last cell edit');
      return prev.slice(0, -1);
    });
  }, [onNotify]);

  const revertAllEdits = () => {
    setEdits(new Map());
    setUndoStack([]);
    setEditingCell(null);
    onNotify('Reverted all edits');
  };

  const filteredAndSortedIndices = useMemo(() => {
    const q = query.trim().toLowerCase();
    const indices: number[] = [];

    for (let i = 0; i < parsed.rows.length; i += 1) {
      if (!q) {
        indices.push(i);
        continue;
      }
      let matched = false;
      for (let c = 0; c < parsed.headers.length; c += 1) {
        const val = getCellValue(i, c);
        if (val.toLowerCase().includes(q)) {
          matched = true;
          break;
        }
      }
      if (matched) indices.push(i);
    }

    if (sort.col >= 0 && sort.dir) {
      const col = sort.col;
      const mult = sort.dir === 'asc' ? 1 : -1;
      const isNumCol = parsed.numericCols[col];

      indices.sort((aIdx, bIdx) => {
        const av = getCellValue(aIdx, col).trim();
        const bv = getCellValue(bIdx, col).trim();
        if (!av && !bv) return 0;
        if (!av) return 1;
        if (!bv) return -1;

        if (isNumCol) {
          const an = parseNumericValue(av);
          const bn = parseNumericValue(bv);
          if (an !== null && bn !== null) {
            return (an - bn) * mult;
          }
        }
        return av.localeCompare(bv, undefined, { numeric: true, sensitivity: 'base' }) * mult;
      });
    }

    return indices;
  }, [parsed.rows.length, parsed.headers.length, parsed.numericCols, query, sort, getCellValue]);

  const rowHeight = compact ? 33 : 43;

  const rowVirtualizer = useVirtualizer({
    count: filteredAndSortedIndices.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: 12,
  });

  useEffect(() => {
    rowVirtualizer.measure();
  }, [rowHeight, rowVirtualizer]);

  useEffect(() => {
    if (!downloadOpen) return;
    const onPointer = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setDownloadOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDownloadOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointer);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, [downloadOpen]);

  const stepDrawerRow = useCallback(
    (delta: 1 | -1) => {
      if (selectedRowIdx === null || filteredAndSortedIndices.length === 0) return;
      const curVis = filteredAndSortedIndices.indexOf(selectedRowIdx);
      const base = curVis === -1 ? 0 : curVis;
      const nextVis =
        (base + delta + filteredAndSortedIndices.length) % filteredAndSortedIndices.length;
      const nextDataIdx = filteredAndSortedIndices[nextVis];
      setSelectedRowIdx(nextDataIdx);
      rowVirtualizer.scrollToIndex(nextVis, { align: 'auto' });
    },
    [selectedRowIdx, filteredAndSortedIndices, rowVirtualizer]
  );

  useEffect(() => {
    if (selectedRowIdx === null) return;
    const handleDrawerKeys = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedRowIdx(null);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        stepDrawerRow(-1);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        stepDrawerRow(1);
      }
    };
    window.addEventListener('keydown', handleDrawerKeys);
    return () => window.removeEventListener('keydown', handleDrawerKeys);
  }, [selectedRowIdx, stepDrawerRow]);

  const toggleSort = (colIdx: number) => {
    setSort((prev) => {
      if (prev.col !== colIdx) return { col: colIdx, dir: 'asc' };
      if (prev.dir === 'asc') return { col: colIdx, dir: 'desc' };
      return { col: -1, dir: null };
    });
  };

  const startResize = (colIdx: number, startX: number) => {
    const initialWidth = effectiveWidths[colIdx] ?? 140;
    setResizingCol(colIdx);

    const onMove = (moveEvent: MouseEvent) => {
      const delta = moveEvent.clientX - startX;
      const next = Math.min(640, Math.max(68, initialWidth + delta));
      setColWidths((prev) => {
        const base =
          prev.length === parsed.headers.length ? prev.slice() : parsed.defaultWidths.slice();
        base[colIdx] = next;
        return base;
      });
    };

    const onUp = () => {
      setResizingCol(null);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const autoFitColumn = (colIdx: number) => {
    let maxVisual = visualWidth(parsed.headers[colIdx] ?? '');
    const checkCount = Math.min(filteredAndSortedIndices.length, 200);
    for (let i = 0; i < checkCount; i += 1) {
      const dataIdx = filteredAndSortedIndices[i];
      const val = getCellValue(dataIdx, colIdx);
      const firstLine = val.split(/\r?\n/, 1)[0] ?? '';
      const vw = visualWidth(firstLine);
      if (vw > maxVisual) maxVisual = vw;
    }
    const nextWidth = Math.min(640, Math.max(76, maxVisual * 8 + 34));
    setColWidths((prev) => {
      const base =
        prev.length === parsed.headers.length ? prev.slice() : parsed.defaultWidths.slice();
      base[colIdx] = nextWidth;
      return base;
    });
  };

  const copyText = (text: string, label: string) => {
    void copyToClipboard(text).then((ok) =>
      onNotify(ok ? label : 'Failed to copy — check clipboard permissions')
    );
  };

  const exportVisible = (format: 'csv' | 'tsv' | 'json' | 'copy-tsv') => {
    setDownloadOpen(false);
    const visibleRows = filteredAndSortedIndices.map((dataIdx) =>
      parsed.headers.map((_, c) => getCellValue(dataIdx, c))
    );
    const baseName = stripExtension(tab.name);
    const sheetSuffix = activeSheet ? `-${activeSheet.name}` : '';

    if (format === 'json') {
      const objects = visibleRows.map((row) => {
        const obj: Record<string, string> = {};
        parsed.headers.forEach((h, c) => {
          obj[h] = row[c] ?? '';
        });
        return obj;
      });
      downloadBlob(
        JSON.stringify(objects, null, 2),
        `${baseName}${sheetSuffix}.json`,
        'application/json;charset=utf-8'
      );
      onNotify(`Exported ${formatNumber(visibleRows.length)} rows as JSON`);
      return;
    }

    const matrix = hasHeader ? [parsed.headers, ...visibleRows] : visibleRows;
    const delim = format === 'csv' ? ',' : '\t';
    const text = serializeDelimited(matrix, delim);

    if (format === 'copy-tsv') {
      copyText(text, `Copied ${formatNumber(visibleRows.length)} rows as TSV`);
      return;
    }

    const ext = format === 'csv' ? 'csv' : 'tsv';
    const mime =
      format === 'csv' ? 'text/csv;charset=utf-8' : 'text/tab-separated-values;charset=utf-8';
    downloadBlob(text, `${baseName}${sheetSuffix}.${ext}`, mime);
    onNotify(`Downloaded ${formatNumber(visibleRows.length)} rows as ${ext.toUpperCase()}`);
  };

  const startEditingAt = (visIdx: number, colIdx: number) => {
    const dataIdx = filteredAndSortedIndices[visIdx];
    if (dataIdx === undefined) return;
    setSelectedCell({ visIdx, colIdx });
    setEditingCell({
      dataIdx,
      colIdx,
      visIdx,
      draft: getCellValue(dataIdx, colIdx),
    });
  };

  const handleGridKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (editingCell) return;

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
      if (undoStack.length > 0) {
        e.preventDefault();
        undoLastEdit();
      }
      return;
    }

    if (!selectedCell || filteredAndSortedIndices.length === 0) return;

    const maxRow = filteredAndSortedIndices.length - 1;
    const maxCol = parsed.headers.length - 1;
    let nextVis = selectedCell.visIdx;
    let nextCol = selectedCell.colIdx;

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      nextVis = Math.max(0, nextVis - 1);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      nextVis = Math.min(maxRow, nextVis + 1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      nextCol = Math.max(0, nextCol - 1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      nextCol = Math.min(maxCol, nextCol + 1);
    } else if (e.key === 'Enter' || e.key === 'F2') {
      e.preventDefault();
      startEditingAt(selectedCell.visIdx, selectedCell.colIdx);
      return;
    } else if (e.key === 'Escape') {
      setSelectedCell(null);
      return;
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'c') {
      const dataIdx = filteredAndSortedIndices[selectedCell.visIdx];
      if (dataIdx !== undefined) {
        e.preventDefault();
        copyText(getCellValue(dataIdx, selectedCell.colIdx), 'Copied cell');
      }
      return;
    } else {
      return;
    }

    setSelectedCell({ visIdx: nextVis, colIdx: nextCol });
    rowVirtualizer.scrollToIndex(nextVis, { align: 'auto' });
  };

  const activeStatCol =
    selectedCell?.colIdx ?? (sort.col >= 0 ? sort.col : parsed.headers.length > 0 ? 0 : -1);

  const columnStats = useMemo(() => {
    if (activeStatCol < 0 || filteredAndSortedIndices.length === 0) return null;
    const header = parsed.headers[activeStatCol] ?? '';
    const isNum = parsed.numericCols[activeStatCol];
    const limit = Math.min(filteredAndSortedIndices.length, 50_000);

    let nonEmpty = 0;
    if (isNum) {
      let sum = 0;
      let min = Infinity;
      let max = -Infinity;
      let numCount = 0;
      let pctCount = 0;
      for (let i = 0; i < limit; i += 1) {
        const val = getCellValue(filteredAndSortedIndices[i], activeStatCol).trim();
        if (!val) continue;
        nonEmpty += 1;
        const n = parseNumericValue(val);
        if (n !== null) {
          if (val.endsWith('%')) pctCount += 1;
          sum += n;
          if (n < min) min = n;
          if (n > max) max = n;
          numCount += 1;
        }
      }
      if (numCount > 0) {
        const avg = sum / numCount;
        const suffix = pctCount > numCount * 0.5 ? '%' : '';
        const fmtVal = (v: number) =>
          (Number.isInteger(v)
            ? formatNumber(v)
            : v.toLocaleString('en-US', { maximumFractionDigits: 2 })) + suffix;
        return {
          header,
          summary: `Sum ${fmtVal(sum)} · Avg ${fmtVal(avg)} · Min ${fmtVal(min)} · Max ${fmtVal(max)}`,
        };
      }
    }

    const unique = new Set<string>();
    for (let i = 0; i < limit; i += 1) {
      const val = getCellValue(filteredAndSortedIndices[i], activeStatCol).trim();
      if (!val) continue;
      nonEmpty += 1;
      if (unique.size < 10_000) unique.add(val);
    }
    return {
      header,
      summary: `${formatNumber(nonEmpty)} non-empty · ${formatNumber(unique.size)}${
        unique.size >= 10_000 ? '+' : ''
      } unique`,
    };
  }, [activeStatCol, filteredAndSortedIndices, parsed.headers, parsed.numericCols, getCellValue]);

  const totalTableWidth = useMemo(
    () => 56 + effectiveWidths.reduce((sum, w) => sum + w, 0),
    [effectiveWidths]
  );

  const selectedRow = selectedRowIdx !== null ? parsed.rows[selectedRowIdx] : null;
  const selectedDataIdx =
    selectedCell !== null ? filteredAndSortedIndices[selectedCell.visIdx] : undefined;
  const selectedVal =
    selectedCell !== null && selectedDataIdx !== undefined
      ? getCellValue(selectedDataIdx, selectedCell.colIdx)
      : '';
  const selectedHref =
    selectedCell !== null && selectedDataIdx !== undefined
      ? getCellHref(selectedDataIdx, selectedCell.colIdx, selectedVal)
      : null;

  const editCount = edits.size;
  const banners = activeSheet?.banners ?? [];

  return (
    <div className="dv-csv-wrap">
      <div className="dv-toolbar">
        <div className="dv-toolbar-group" style={{ flex: 1, minWidth: 200 }}>
          {isXlsx && sheets.length > 1 && (
            sheets.length <= 4 ? (
              <div className="dv-segmented" role="tablist" aria-label="Worksheets">
                {sheets.map((sheet, idx) => (
                  <button
                    key={`${sheet.name}-${idx}`}
                    type="button"
                    role="tab"
                    aria-selected={activeSheetIdx === idx}
                    className={`dv-segmented-btn ${activeSheetIdx === idx ? 'is-active' : ''}`}
                    onClick={() => {
                      setActiveSheetIdx(idx);
                      setBannerCollapsed(false);
                    }}
                  >
                    <span>{sheet.name}</span>
                  </button>
                ))}
              </div>
            ) : (
              <select
                className="dv-select"
                aria-label="Worksheet"
                value={activeSheetIdx}
                onChange={(e) => {
                  setActiveSheetIdx(Number(e.target.value));
                  setBannerCollapsed(false);
                }}
              >
                {sheets.map((sheet, idx) => (
                  <option key={`${sheet.name}-${idx}`} value={idx}>
                    {sheet.name}
                  </option>
                ))}
              </select>
            )
          )}

          <div className="dv-search-box">
            <span className="dv-search-icon" aria-hidden="true">
              <Search size={13} />
            </span>
            <input
              ref={searchInputRef}
              type="text"
              className="dv-search-input"
              placeholder="Search rows…"
              aria-label="Search rows"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && query) {
                  e.stopPropagation();
                  setQuery('');
                }
              }}
            />
            {!query && <kbd className="dv-search-kbd">/</kbd>}
            <span className="dv-search-meta">
              {query && (
                <>
                  <span>{formatNumber(filteredAndSortedIndices.length)}</span>
                  <button
                    type="button"
                    className="dv-search-clear"
                    aria-label="Clear search"
                    onClick={() => setQuery('')}
                  >
                    <X size={12} />
                  </button>
                </>
              )}
            </span>
          </div>

          <button
            type="button"
            className={`dv-btn ${hasHeader ? 'is-active' : ''}`}
            onClick={() => setHasHeader((v) => !v)}
            title="Treat first row as headers"
          >
            <Table2 size={13} />
            <span>Header</span>
          </button>

          <button
            type="button"
            className={`dv-btn ${!compact ? 'is-active' : ''}`}
            onClick={() => setCompact((v) => !v)}
            title="Toggle row density"
          >
            <Rows3 size={13} />
            <span>{compact ? 'Compact' : 'Comfy'}</span>
          </button>

          {editCount > 0 && (
            <span className="dv-edits-pill">
              <span className="dv-edits-dot" aria-hidden="true" />
              <span>{editCount} edited</span>
              <button
                type="button"
                className="dv-edits-revert"
                onClick={revertAllEdits}
                title="Revert all edited cells"
              >
                Revert
              </button>
            </span>
          )}
        </div>

        <div className="dv-toolbar-group">
          <span className="dv-stat-pill">
            {query.trim()
              ? `${formatNumber(filteredAndSortedIndices.length)} / ${formatNumber(parsed.rows.length)} rows`
              : `${formatNumber(parsed.rows.length)} rows`}{' '}
            × {parsed.headers.length} cols · {parsed.delimiterLabel}
          </span>

          <div className="dv-menu" ref={menuRef}>
            <button
              type="button"
              className="dv-btn"
              aria-haspopup="menu"
              aria-expanded={downloadOpen}
              disabled={parsed.headers.length === 0}
              onClick={() => setDownloadOpen((v) => !v)}
            >
              <Download size={13} />
              <span>Export</span>
              <ChevronDown size={12} />
            </button>
            {downloadOpen && (
              <div className="dv-menu-pop" role="menu">
                <button type="button" role="menuitem" onClick={() => exportVisible('csv')}>
                  Download as CSV
                </button>
                <button type="button" role="menuitem" onClick={() => exportVisible('tsv')}>
                  Download as TSV
                </button>
                <button type="button" role="menuitem" onClick={() => exportVisible('json')}>
                  Download as JSON
                </button>
                <button type="button" role="menuitem" onClick={() => exportVisible('copy-tsv')}>
                  Copy as TSV (Excel/Sheets)
                </button>
              </div>
            )}
          </div>

          {!isXlsx && (
            <>
              <span className="dv-divider-v" aria-hidden="true" />
              <FormatEncodingControls
                kind={tab.kind}
                encoding={tab.encoding}
                detectedEncoding={decoded.encoding}
                onChangeKind={(k) => onChangeKind(tab.id, k)}
                onChangeEncoding={(enc) => onChangeEncoding(tab.id, enc)}
              />
            </>
          )}
        </div>
      </div>

      {xlsxError && (
        <div className="dv-banner-error">
          <span>{xlsxError}</span>
        </div>
      )}

      {parsed.warnings.length > 0 && (
        <div className="dv-banner-warn">
          <span>Parse warning: {parsed.warnings[0]}</span>
        </div>
      )}

      {isXlsx && banners.length > 0 && !xlsxLoading && (
        <div className="dv-sheet-banner">
          <div className="dv-sheet-banner-lines">
            <p className="dv-sheet-banner-title">{banners[0]}</p>
            {!bannerCollapsed &&
              banners.slice(1).map((line, i) => (
                <p key={i} className="dv-sheet-banner-sub">
                  {line}
                </p>
              ))}
          </div>
          {banners.length > 1 && (
            <button
              type="button"
              className="dv-btn dv-btn--icon dv-btn--ghost"
              onClick={() => setBannerCollapsed((v) => !v)}
              aria-label={bannerCollapsed ? 'Expand sheet notes' : 'Collapse sheet notes'}
              title={bannerCollapsed ? 'Expand notes' : 'Collapse notes'}
            >
              {bannerCollapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
            </button>
          )}
        </div>
      )}

      {xlsxLoading ? (
        <div className="dv-state-box">
          <div className="dv-spinner" />
          <span>Parsing spreadsheet…</span>
        </div>
      ) : parsed.headers.length === 0 ? (
        <div className="dv-state-box">
          <p>This sheet is empty.</p>
        </div>
      ) : (
        <div
          className="dv-csv-scroll"
          ref={scrollRef}
          tabIndex={0}
          onKeyDown={handleGridKeyDown}
        >
          <div className="dv-csv-table-inner" style={{ width: totalTableWidth }}>
            <div className="dv-csv-header" role="row">
              <div className="dv-csv-rownum-head" title="Click any row number to inspect">
                #
              </div>
              {parsed.headers.map((header, colIdx) => {
                const isSorted = sort.col === colIdx && sort.dir !== null;
                return (
                  <div
                    key={colIdx}
                    role="columnheader"
                    className={`dv-csv-th ${isSorted ? 'is-sorted' : ''}`}
                    style={{ width: effectiveWidths[colIdx] }}
                    onClick={() => toggleSort(colIdx)}
                    title={`${header} (click to sort, drag or double-click edge to fit)`}
                  >
                    <span className="dv-csv-th-label">{header}</span>
                    <span className="dv-csv-sort-icon" aria-hidden="true">
                      {isSorted ? (
                        sort.dir === 'asc' ? (
                          <ArrowUp size={12} />
                        ) : (
                          <ArrowDown size={12} />
                        )
                      ) : (
                        <ArrowUpDown size={11} />
                      )}
                    </span>
                    <div
                      className={`dv-csv-resizer ${resizingCol === colIdx ? 'is-resizing' : ''}`}
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        startResize(colIdx, e.clientX);
                      }}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        autoFitColumn(colIdx);
                      }}
                      onClick={(e) => e.stopPropagation()}
                    />
                  </div>
                );
              })}
            </div>

            {filteredAndSortedIndices.length === 0 ? (
              <div className="dv-state-box" style={{ minHeight: 220 }}>
                <p>No rows match &ldquo;{query}&rdquo;.</p>
                <button type="button" className="dv-btn" onClick={() => setQuery('')}>
                  Clear search
                </button>
              </div>
            ) : (
              <div className="dv-csv-body" style={{ height: rowVirtualizer.getTotalSize() }}>
                {rowVirtualizer.getVirtualItems().map((vRow) => {
                  const dataIdx = filteredAndSortedIndices[vRow.index];
                  const isSelected = selectedRowIdx === dataIdx;

                  return (
                    <div
                      key={vRow.key}
                      role="row"
                      className={`dv-csv-row ${vRow.index % 2 === 1 ? 'is-alt' : ''} ${
                        isSelected ? 'is-selected' : ''
                      }`}
                      style={{
                        height: vRow.size,
                        transform: `translateY(${vRow.start}px)`,
                      }}
                    >
                      <button
                        type="button"
                        className="dv-csv-rownum"
                        onClick={() => setSelectedRowIdx(dataIdx)}
                        title="Inspect row"
                      >
                        {dataIdx + 1}
                      </button>

                      {parsed.headers.map((_, colIdx) => {
                        const cellVal = getCellValue(dataIdx, colIdx);
                        const cellHref = getCellHref(dataIdx, colIdx, cellVal);
                        const isNum = parsed.numericCols[colIdx] && isNumericValue(cellVal);
                        const isCellSel =
                          selectedCell?.visIdx === vRow.index && selectedCell.colIdx === colIdx;
                        const isEditingThis =
                          editingCell?.dataIdx === dataIdx && editingCell.colIdx === colIdx;
                        const isEdited = edits.has(makeEditKey(dataIdx, colIdx));

                        return (
                          <div
                            key={colIdx}
                            role="cell"
                            className={`dv-csv-cell ${isNum ? 'is-num' : ''} ${
                              isCellSel ? 'is-cell-selected' : ''
                            } ${isEdited ? 'is-edited' : ''} ${
                              isEditingThis ? 'is-editing' : ''
                            }`}
                            style={{ width: effectiveWidths[colIdx] }}
                            onClick={() => {
                              setSelectedCell({ visIdx: vRow.index, colIdx });
                              scrollRef.current?.focus();
                            }}
                            onDoubleClick={() => startEditingAt(vRow.index, colIdx)}
                            title={
                              cellVal
                                ? `${cellVal}${cellHref && cellHref !== cellVal ? `\n${cellHref}` : ''}\n(Click to select · Double-click to edit)`
                                : 'Empty (double-click to edit)'
                            }
                          >
                            {isEditingThis && editingCell ? (
                              <input
                                type="text"
                                autoFocus
                                className="dv-csv-edit-input"
                                value={editingCell.draft}
                                onChange={(e) =>
                                  setEditingCell({ ...editingCell, draft: e.target.value })
                                }
                                onBlur={() => {
                                  commitEdit(dataIdx, colIdx, editingCell.draft);
                                  setEditingCell(null);
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    commitEdit(dataIdx, colIdx, editingCell.draft);
                                    setEditingCell(null);
                                    const nextVis = Math.min(
                                      filteredAndSortedIndices.length - 1,
                                      vRow.index + 1
                                    );
                                    setSelectedCell({ visIdx: nextVis, colIdx });
                                    scrollRef.current?.focus();
                                  } else if (e.key === 'Tab') {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    commitEdit(dataIdx, colIdx, editingCell.draft);
                                    setEditingCell(null);
                                    const nextCol = e.shiftKey
                                      ? Math.max(0, colIdx - 1)
                                      : Math.min(parsed.headers.length - 1, colIdx + 1);
                                    setSelectedCell({ visIdx: vRow.index, colIdx: nextCol });
                                    scrollRef.current?.focus();
                                  } else if (e.key === 'Escape') {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    setEditingCell(null);
                                    scrollRef.current?.focus();
                                  }
                                }}
                              />
                            ) : (
                              <>
                                <span className="dv-csv-cell-text">
                                  {cellVal ? (
                                    query ? (
                                      highlightMatches(cellVal, query.trim())
                                    ) : (
                                      cellVal
                                    )
                                  ) : (
                                    <span className="dv-csv-empty-cell">—</span>
                                  )}
                                </span>
                                {cellHref && (
                                  <a
                                    className="dv-csv-link-btn"
                                    href={cellHref}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={(e) => e.stopPropagation()}
                                    onDoubleClick={(e) => e.stopPropagation()}
                                    title={`Open ${cellHref}`}
                                    aria-label={`Open link ${cellHref}`}
                                  >
                                    <ExternalLink size={11} />
                                  </a>
                                )}
                              </>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {parsed.headers.length > 0 && !xlsxLoading && (
        <footer className="dv-status-bar">
          <div className="dv-status-left">
            {selectedCell && selectedDataIdx !== undefined ? (
              <>
                <span>
                  R{selectedDataIdx + 1} · {parsed.headers[selectedCell.colIdx]}
                </span>
                <span className="dv-status-val" title={selectedVal}>
                  {selectedVal || '(empty)'}
                </span>
                {selectedVal && (
                  <button
                    type="button"
                    className="dv-json-mini-btn"
                    onClick={() => copyText(selectedVal, 'Copied cell')}
                  >
                    <Copy size={10} /> Copy
                  </button>
                )}
                {selectedHref && (
                  <a
                    href={selectedHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="dv-json-mini-btn"
                    style={{ textDecoration: 'none' }}
                    title={`Open ${selectedHref}`}
                  >
                    <ExternalLink size={10} /> Open
                  </a>
                )}
              </>
            ) : (
              <span className="dv-status-muted">
                Click cell to select · Double-click to edit · Drag column edge to resize
              </span>
            )}
          </div>
          {columnStats && (
            <div className="dv-status-right">
              <span className="dv-status-muted">{columnStats.header}:</span>
              <span>{columnStats.summary}</span>
            </div>
          )}
        </footer>
      )}

      {selectedRow && selectedRowIdx !== null && (
        <div
          className="dv-drawer-backdrop"
          onClick={() => setSelectedRowIdx(null)}
          role="dialog"
          aria-modal="true"
          aria-label={`Row ${selectedRowIdx + 1}`}
        >
          <div className="dv-drawer" onClick={(e) => e.stopPropagation()}>
            <div className="dv-drawer-head">
              <h3 className="dv-drawer-title">Row {selectedRowIdx + 1}</h3>
              <div className="dv-drawer-actions">
                <button
                  type="button"
                  className="dv-btn dv-btn--icon dv-btn--ghost"
                  aria-label="Previous row"
                  title="Previous row (↑)"
                  onClick={() => stepDrawerRow(-1)}
                >
                  <ArrowUp size={14} />
                </button>
                <button
                  type="button"
                  className="dv-btn dv-btn--icon dv-btn--ghost"
                  aria-label="Next row"
                  title="Next row (↓)"
                  onClick={() => stepDrawerRow(1)}
                >
                  <ArrowDown size={14} />
                </button>
                <button
                  type="button"
                  className="dv-btn dv-btn--icon dv-btn--ghost"
                  aria-label="Close drawer"
                  onClick={() => setSelectedRowIdx(null)}
                >
                  <X size={15} />
                </button>
              </div>
            </div>
            <div className="dv-drawer-body">
              {parsed.headers.map((header, idx) => {
                const val = getCellValue(selectedRowIdx, idx);
                const href = getCellHref(selectedRowIdx, idx, val);
                return (
                  <div key={idx} className="dv-drawer-field">
                    <div className="dv-drawer-key">
                      <span>{header}</span>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        {href && (
                          <a
                            href={href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="dv-json-mini-btn"
                            style={{ textDecoration: 'none' }}
                            title={`Open ${href}`}
                          >
                            <ExternalLink size={10} /> Open
                          </a>
                        )}
                        {val && (
                          <button
                            type="button"
                            className="dv-json-mini-btn"
                            onClick={() => copyText(val, `Copied "${header}"`)}
                          >
                            <Copy size={10} /> Copy
                          </button>
                        )}
                      </span>
                    </div>
                    <div className="dv-drawer-val">
                      {val || <span className="dv-csv-empty-cell">(empty)</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
