import { useVirtualizer } from '@tanstack/react-virtual';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Copy,
  Rows3,
  Search,
  Table2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { FormatEncodingControls } from '../components/FormatEncodingControls';
import type { ViewerProps } from '../types';
import { isNumericValue, parseCsvText } from '../utils/csvParser';
import { decodeBuffer } from '../utils/encoding';
import { formatNumber } from '../utils/formatBytes';
import { highlightMatches } from '../utils/highlightText';

type SortDirection = 'asc' | 'desc' | null;

interface SortState {
  col: number;
  dir: SortDirection;
}

export default function CsvViewer({
  tab,
  onChangeKind,
  onChangeEncoding,
  onNotify,
  searchInputRef,
}: ViewerProps) {
  const [hasHeader, setHasHeader] = useState(true);
  const [compact, setCompact] = useState(true);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortState>({ col: -1, dir: null });
  const [colWidths, setColWidths] = useState<number[]>([]);
  const [selectedRowIdx, setSelectedRowIdx] = useState<number | null>(null);
  const [resizingCol, setResizingCol] = useState<number | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);

  const decoded = useMemo(
    () => decodeBuffer(tab.buffer, tab.encoding),
    [tab.buffer, tab.encoding]
  );

  const parsed = useMemo(
    () => parseCsvText(decoded.text, hasHeader),
    [decoded.text, hasHeader]
  );

  useEffect(() => {
    setColWidths(parsed.defaultWidths);
    setSort({ col: -1, dir: null });
    setSelectedRowIdx(null);
  }, [tab.id, parsed.defaultWidths]);

  const effectiveWidths =
    colWidths.length === parsed.headers.length ? colWidths : parsed.defaultWidths;

  const filteredAndSortedIndices = useMemo(() => {
    const q = query.trim().toLowerCase();
    const indices: number[] = [];

    for (let i = 0; i < parsed.rows.length; i += 1) {
      if (!q) {
        indices.push(i);
        continue;
      }
      const row = parsed.rows[i];
      let matched = false;
      for (let c = 0; c < row.length; c += 1) {
        if (row[c].toLowerCase().includes(q)) {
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
        const av = parsed.rows[aIdx]?.[col]?.trim() ?? '';
        const bv = parsed.rows[bIdx]?.[col]?.trim() ?? '';
        if (!av && !bv) return 0;
        if (!av) return 1;
        if (!bv) return -1;

        if (isNumCol && isNumericValue(av) && isNumericValue(bv)) {
          const an = Number(av.replace(/,/g, ''));
          const bn = Number(bv.replace(/,/g, ''));
          return (an - bn) * mult;
        }
        return av.localeCompare(bv, undefined, { numeric: true, sensitivity: 'base' }) * mult;
      });
    }

    return indices;
  }, [parsed.rows, parsed.numericCols, query, sort]);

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
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && selectedRowIdx !== null) {
        setSelectedRowIdx(null);
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [selectedRowIdx]);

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
        const base = prev.length === parsed.headers.length ? prev.slice() : parsed.defaultWidths.slice();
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

  const copyText = (text: string, label: string) => {
    navigator.clipboard.writeText(text).then(
      () => onNotify(label),
      () => onNotify('Failed to copy — check clipboard permissions')
    );
  };

  const totalTableWidth = useMemo(
    () => 56 + effectiveWidths.reduce((sum, w) => sum + w, 0),
    [effectiveWidths]
  );

  const selectedRow = selectedRowIdx !== null ? parsed.rows[selectedRowIdx] : null;

  return (
    <div className="dv-csv-wrap">
      <div className="dv-toolbar">
        <div className="dv-toolbar-group" style={{ flex: 1, minWidth: 200 }}>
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
        </div>

        <div className="dv-toolbar-group">
          <span className="dv-stat-pill">
            {query.trim()
              ? `${formatNumber(filteredAndSortedIndices.length)} / ${formatNumber(parsed.rows.length)} rows`
              : `${formatNumber(parsed.rows.length)} rows`}{' '}
            × {parsed.headers.length} cols · {parsed.delimiterLabel}
          </span>
          <span className="dv-divider-v" aria-hidden="true" />
          <FormatEncodingControls
            kind={tab.kind}
            encoding={tab.encoding}
            detectedEncoding={decoded.encoding}
            onChangeKind={(k) => onChangeKind(tab.id, k)}
            onChangeEncoding={(enc) => onChangeEncoding(tab.id, enc)}
          />
        </div>
      </div>

      {parsed.warnings.length > 0 && (
        <div className="dv-banner-warn">
          <span>Parse warning: {parsed.warnings[0]}</span>
        </div>
      )}

      {parsed.headers.length === 0 ? (
        <div className="dv-state-box">
          <p>This file is empty.</p>
        </div>
      ) : (
        <div className="dv-csv-scroll" ref={scrollRef}>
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
                    title={`${header} (click to sort, drag edge to resize)`}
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
              <div
                className="dv-csv-body"
                style={{ height: rowVirtualizer.getTotalSize() }}
              >
                {rowVirtualizer.getVirtualItems().map((vRow) => {
                  const dataIdx = filteredAndSortedIndices[vRow.index];
                  const row = parsed.rows[dataIdx];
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
                        const cellVal = row[colIdx] ?? '';
                        const isNum = parsed.numericCols[colIdx] && isNumericValue(cellVal);
                        return (
                          <div
                            key={colIdx}
                            role="cell"
                            className={`dv-csv-cell ${isNum ? 'is-num' : ''}`}
                            style={{ width: effectiveWidths[colIdx] }}
                            onClick={() => {
                              if (cellVal) copyText(cellVal, 'Copied cell');
                            }}
                            title={cellVal ? `${cellVal}\n(Click to copy)` : 'Empty'}
                          >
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
              <button
                type="button"
                className="dv-btn dv-btn--icon dv-btn--ghost"
                aria-label="Close drawer"
                onClick={() => setSelectedRowIdx(null)}
              >
                <X size={15} />
              </button>
            </div>
            <div className="dv-drawer-body">
              {parsed.headers.map((header, idx) => {
                const val = selectedRow[idx] ?? '';
                return (
                  <div key={idx} className="dv-drawer-field">
                    <div className="dv-drawer-key">
                      <span>{header}</span>
                      {val && (
                        <button
                          type="button"
                          className="dv-json-mini-btn"
                          onClick={() => copyText(val, `Copied "${header}"`)}
                        >
                          <Copy size={10} /> Copy
                        </button>
                      )}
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
