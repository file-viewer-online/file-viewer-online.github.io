import '../styles/viewer-chrome.css';
import '../styles/media.css';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  ArrowDown,
  ArrowUp,
  Code2,
  Copy,
  Database,
  Download,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  Search,
  Table2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import type { Database as SqlJsDatabase } from 'sql.js';
import { useWorkspaceSidebarSlot } from '../components/WorkspaceSidebarContext';
import type { ViewerProps } from '../types';
import { copyToClipboard, downloadBlob, stripExtension } from '../utils/clipboard';
import { serializeDelimited } from '../utils/csvParser';
import { formatBytes, formatNumber } from '../utils/formatBytes';
import { highlightMatches } from '../utils/highlightText';
import { tryFormatLosslessJson } from '../utils/losslessJson';

interface TableInfo {
  name: string;
  type: 'table' | 'view';
  sql: string;
  rowCount: number;
}

interface ColumnDef {
  name: string;
  type: string;
  notNull: boolean;
  pk: boolean;
}

interface QueryGrid {
  columns: string[];
  rows: string[][];
}

function formatSqlCell(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (val instanceof Uint8Array) {
    return `[BLOB ${val.byteLength} B]`;
  }
  return String(val);
}

function tryPrettyJson(val: string): string {
  const t = val.trim();
  if ((t.startsWith('{') && t.endsWith('}')) || (t.startsWith('[') && t.endsWith(']'))) {
    return tryFormatLosslessJson(t, 2) ?? val;
  }
  return val;
}

function computeDynamicWidths(columns: string[], rows: string[][]): number[] {
  const sampleLimit = Math.min(rows.length, 50);
  return columns.map((col, cIdx) => {
    let maxChars = Math.max(col.length + 4, 8);
    for (let r = 0; r < sampleLimit; r += 1) {
      const len = (rows[r]?.[cIdx] ?? '').length;
      if (len > maxChars) maxChars = len;
    }
    return Math.min(340, Math.max(110, Math.round(maxChars * 7.8 + 26)));
  });
}

export default function SqliteViewer({ tab, onNotify, searchInputRef }: ViewerProps) {
  const [tables, setTables] = useState<TableInfo[]>([]);
  const [activeTable, setActiveTable] = useState<string>('');
  const [tableCols, setTableCols] = useState<ColumnDef[]>([]);
  const [grid, setGrid] = useState<QueryGrid>({ columns: [], rows: [] });
  const [sqlInput, setSqlInput] = useState('');
  const [queryHistory, setQueryHistory] = useState<string[]>([]);
  const [execTimeMs, setExecTimeMs] = useState<number | null>(null);
  const [showSchema, setShowSchema] = useState(false);
  const [showTables, setShowTables] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth > 900 : true
  );
  const [filterQuery, setFilterQuery] = useState('');
  const [sortColIdx, setSortColIdx] = useState<number | null>(null);
  const [sortAsc, setSortAsc] = useState(true);
  const [selectedRowIdx, setSelectedRowIdx] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const slot = useWorkspaceSidebarSlot({
    label: 'Tables',
    count: tables.length,
    available: !loading,
    localOpen: showTables,
    setLocalOpen: setShowTables,
  });

  const dbRef = useRef<SqlJsDatabase | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const loadTablePragma = (db: SqlJsDatabase, tableName: string) => {
    try {
      const safe = tableName.replace(/"/g, '""');
      const res = db.exec(`PRAGMA table_info("${safe}");`);
      if (res[0]) {
        setTableCols(
          res[0].values.map((r) => ({
            name: String(r[1] ?? ''),
            type: String(r[2] ?? 'ANY') || 'ANY',
            notNull: Number(r[3]) === 1,
            pk: Number(r[5]) > 0,
          }))
        );
      } else {
        setTableCols([]);
      }
    } catch {
      setTableCols([]);
    }
  };

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setTables([]);
    setTableCols([]);
    setGrid({ columns: [], rows: [] });
    setQueryHistory([]);
    setSortColIdx(null);
    setSelectedRowIdx(null);
    setExecTimeMs(null);

    import('sql.js')
      .then((mod) => {
        const initSqlJs = mod.default;
        return initSqlJs({ locateFile: () => wasmUrl });
      })
      .then((SQL) => {
        if (cancelled) return;
        const db = new SQL.Database(new Uint8Array(tab.buffer));
        dbRef.current = db;

        const metaRes = db.exec(
          "SELECT name, type, COALESCE(sql, '') FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY type, name;"
        );
        const list: TableInfo[] = [];
        if (metaRes[0]) {
          for (const row of metaRes[0].values) {
            const name = String(row[0] ?? '');
            const type = row[1] === 'view' ? 'view' : 'table';
            const sql = String(row[2] ?? '');
            let rowCount = 0;
            try {
              const safeName = name.replace(/"/g, '""');
              const cntRes = db.exec(`SELECT COUNT(*) FROM "${safeName}";`);
              rowCount = Number(cntRes[0]?.values?.[0]?.[0] ?? 0);
            } catch {
              rowCount = 0;
            }
            list.push({ name, type, sql, rowCount });
          }
        }

        setTables(list);
        if (list[0]) {
          const safe = list[0].name.replace(/"/g, '""');
          const initialSql = `SELECT * FROM "${safe}" LIMIT 5000;`;
          setActiveTable(list[0].name);
          setSqlInput(initialSql);
          setQueryHistory([initialSql]);
          loadTablePragma(db, list[0].name);
          const t0 = performance.now();
          const dataRes = db.exec(initialSql);
          setExecTimeMs(Number((performance.now() - t0).toFixed(1)));
          if (dataRes[0]) {
            setGrid({
              columns: dataRes[0].columns,
              rows: dataRes[0].values.map((r) => r.map(formatSqlCell)),
            });
          }
        }
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Failed to load SQLite database');
        setLoading(false);
      });

    return () => {
      cancelled = true;
      dbRef.current?.close();
      dbRef.current = null;
    };
  }, [tab.id, tab.buffer]);

  const runSql = (statement: string) => {
    const db = dbRef.current;
    if (!db) return;
    const trimmed = statement.trim();
    if (!trimmed) return;

    if (!/^(SELECT|PRAGMA|EXPLAIN|WITH)\b/i.test(trimmed)) {
      onNotify('Read-only mode: only SELECT, WITH, PRAGMA, and EXPLAIN queries are allowed', 'warn');
      return;
    }

    setError(null);
    setSortColIdx(null);
    setSelectedRowIdx(null);
    try {
      const t0 = performance.now();
      const res = db.exec(trimmed);
      setExecTimeMs(Number((performance.now() - t0).toFixed(1)));
      setQueryHistory((prev) => [trimmed, ...prev.filter((q) => q !== trimmed)].slice(0, 10));

      if (!res[0]) {
        setGrid({ columns: [], rows: [] });
        onNotify('Query returned 0 rows');
        return;
      }
      setGrid({
        columns: res[0].columns,
        rows: res[0].values.slice(0, 10000).map((r) => r.map(formatSqlCell)),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'SQL query error');
    }
  };

  const selectTable = (name: string) => {
    setActiveTable(name);
    if (dbRef.current) loadTablePragma(dbRef.current, name);
    const safe = name.replace(/"/g, '""');
    const q = `SELECT * FROM "${safe}" LIMIT 5000;`;
    setSqlInput(q);
    runSql(q);
  };

  const processedRows = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    const filtered = q
      ? grid.rows.filter((row) => row.some((cell) => cell.toLowerCase().includes(q)))
      : grid.rows;

    if (sortColIdx === null) return filtered;
    const idx = sortColIdx;
    return [...filtered].sort((rowA, rowB) => {
      const va = rowA[idx] ?? '';
      const vb = rowB[idx] ?? '';
      if (va === '' && vb === '') return 0;
      if (va === '') return 1;
      if (vb === '') return -1;
      const na = Number(va);
      const nb = Number(vb);
      const cmp =
        va !== '' && vb !== '' && Number.isFinite(na) && Number.isFinite(nb)
          ? na - nb
          : va.localeCompare(vb, undefined, { numeric: true });
      return sortAsc ? cmp : -cmp;
    });
  }, [grid.rows, filterQuery, sortColIdx, sortAsc]);

  const colWidths = useMemo(
    () => computeDynamicWidths(grid.columns, processedRows),
    [grid.columns, processedRows]
  );

  const totalTableWidth = useMemo(
    () => 56 + colWidths.reduce((s, w) => s + w, 0),
    [colWidths]
  );

  const rowVirtualizer = useVirtualizer({
    count: processedRows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 33,
    overscan: 12,
  });

  const activeSchema = useMemo(
    () => tables.find((t) => t.name === activeTable)?.sql ?? '',
    [tables, activeTable]
  );

  const selectedRow =
    selectedRowIdx !== null && processedRows[selectedRowIdx] ? processedRows[selectedRowIdx] : null;

  const handleHeaderSort = (cIdx: number) => {
    if (sortColIdx !== cIdx) {
      setSortColIdx(cIdx);
      setSortAsc(true);
    } else if (sortAsc) {
      setSortAsc(false);
    } else {
      setSortColIdx(null);
    }
  };

  const handleExportCsv = () => {
    if (grid.columns.length === 0) return;
    const outName = `${stripExtension(tab.name)}-${activeTable || 'query'}.csv`;
    downloadBlob(
      serializeDelimited([grid.columns, ...processedRows], ','),
      outName,
      'text/csv;charset=utf-8'
    );
    onNotify(`Exported ${processedRows.length} rows to ${outName}`);
  };

  const handleExportJson = () => {
    if (grid.columns.length === 0) return;
    const objects = processedRows.map((row) => {
      const obj: Record<string, string> = {};
      grid.columns.forEach((col, i) => {
        obj[col] = row[i] ?? '';
      });
      return obj;
    });
    const outName = `${stripExtension(tab.name)}-${activeTable || 'query'}.json`;
    downloadBlob(JSON.stringify(objects, null, 2), outName, 'application/json;charset=utf-8');
    onNotify(`Exported ${objects.length} JSON objects to ${outName}`);
  };

  return (
    <div className="dv-sql-wrap">
      <div className="dv-toolbar">
        <div className="dv-toolbar-group" style={{ flex: 1, minWidth: 220 }}>
          <button
            type="button"
            className={`dv-btn ${slot.effectiveOpen ? 'is-active' : ''}`}
            onClick={slot.toggleSidebar}
            title="Toggle database tables"
            aria-label="Toggle database tables"
            aria-expanded={slot.effectiveOpen}
          >
            <Table2 size={13} />
            <span className="dv-btn-label-hide-sm">Tables</span>
          </button>
          <div className="dv-sql-query-box">
            <input
              type="text"
              className="dv-sql-query-input"
              aria-label="Read-only SQL query"
              value={sqlInput}
              onChange={(e) => setSqlInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || ((e.metaKey || e.ctrlKey) && e.key === 'Enter')) {
                  e.preventDefault();
                  runSql(sqlInput);
                }
              }}
              placeholder="SELECT * FROM table LIMIT 5000;"
            />
            <button
              type="button"
              className="dv-btn dv-btn--primary"
              onClick={() => runSql(sqlInput)}
              title="Run SQL query (Enter)"
            >
              <Play size={12} />
              <span>Run</span>
            </button>
          </div>

          <select
            className="dv-ctrl-select"
            value=""
            onChange={(e) => {
              if (!e.target.value) return;
              setSqlInput(e.target.value);
              runSql(e.target.value);
            }}
            aria-label="SQL presets and query history"
          >
            <option value="">Presets / History…</option>
            <option value="SELECT name, type, sql FROM sqlite_master ORDER BY type, name;">
              All schema objects
            </option>
            <option value="SELECT name, tbl_name FROM sqlite_master WHERE type = 'index';">
              List indexes
            </option>
            {activeTable && (
              <option value={`PRAGMA table_info("${activeTable.replace(/"/g, '""')}");`}>
                Column types ({activeTable})
              </option>
            )}
            {queryHistory.map((q, idx) => (
              <option key={idx} value={q}>
                History: {q.slice(0, 48)}
              </option>
            ))}
          </select>

          <div className="dv-search-box" style={{ maxWidth: 200 }}>
            <span className="dv-search-icon" aria-hidden="true">
              <Search size={13} />
            </span>
            <input
              ref={searchInputRef}
              type="text"
              className="dv-search-input"
              placeholder="Filter rows…"
              aria-label="Filter query rows"
              value={filterQuery}
              onChange={(e) => setFilterQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && filterQuery) {
                  e.stopPropagation();
                  setFilterQuery('');
                }
              }}
            />
            {!filterQuery && <kbd className="dv-search-kbd">/</kbd>}
            {filterQuery && (
              <span className="dv-search-meta">
                <span>{processedRows.length}</span>
                <button
                  type="button"
                  className="dv-search-clear"
                  aria-label="Clear filter"
                  onClick={() => setFilterQuery('')}
                >
                  <X size={12} />
                </button>
              </span>
            )}
          </div>

          {(activeSchema || tableCols.length > 0) && (
            <button
              type="button"
              className={`dv-btn ${showSchema ? 'is-active' : ''}`}
              onClick={() => setShowSchema((v) => !v)}
            >
              <Code2 size={13} />
              <span>Schema</span>
            </button>
          )}
        </div>

        <div className="dv-toolbar-group">
          <span className="dv-stat-pill">
            {tables.length} tables · {formatNumber(processedRows.length)} rows
            {execTimeMs !== null ? ` · ${execTimeMs} ms` : ''} · {formatBytes(tab.size)}
          </span>
          <button
            type="button"
            className="dv-btn"
            disabled={grid.columns.length === 0}
            onClick={handleExportCsv}
          >
            <Download size={13} />
            <span>CSV</span>
          </button>
          <button
            type="button"
            className="dv-btn"
            disabled={grid.columns.length === 0}
            onClick={handleExportJson}
          >
            <Download size={13} />
            <span>JSON</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="dv-banner-error">
          <span>{error}</span>
        </div>
      )}

      {showSchema && (activeSchema || tableCols.length > 0) && (
        <div className="dv-sql-schema-panel">
          {tableCols.length > 0 && (
            <div className="dv-sql-col-pills">
              {tableCols.map((c) => (
                <span key={c.name} className="dv-sql-col-chip">
                  <strong>{c.name}</strong>
                  <span>{c.type}</span>
                  {c.pk && <em>PK</em>}
                  {c.notNull && !c.pk && <em>NN</em>}
                </span>
              ))}
            </div>
          )}
          {activeSchema && <pre className="dv-sql-schema">{activeSchema}</pre>}
        </div>
      )}

      <div className="dv-sql-layout">
        {!slot.isPortaled && !showTables && (
          <button
            type="button"
            className="dv-sidebar-edge-btn is-left"
            onClick={() => setShowTables(true)}
            aria-label="Show database tables"
            title="Show tables"
          >
            <PanelLeftOpen size={15} />
          </button>
        )}
        {(slot.isPortaled ? !loading : showTables) &&
          slot.renderSidebar(
            <aside className="dv-sql-sidebar" aria-label="Database tables">
              <div className="dv-sidebar-head-row" data-ws-hide-in-portal="true">
                <div className="dv-toc-title">Tables &amp; Views</div>
                <button
                  type="button"
                  className="dv-btn dv-btn--icon dv-btn--ghost"
                  onClick={() => setShowTables(false)}
                  aria-label="Hide database tables"
                  title="Hide tables"
                >
                  <PanelLeftClose size={14} />
                </button>
              </div>
              {tables.length === 0 ? (
                <div style={{ padding: '6px 8px', fontSize: 12, color: 'var(--text-muted)' }}>
                  No tables
                </div>
              ) : (
                <ul className="dv-toc-list">
                  {tables.map((t) => (
                    <li key={t.name}>
                      <button
                        type="button"
                        className={`dv-toc-link dv-sql-table-btn ${activeTable === t.name ? 'is-active' : ''}`}
                        onClick={() => selectTable(t.name)}
                        title={t.name}
                      >
                        <Table2 size={12} />
                        <span className="dv-sql-table-name">{t.name}</span>
                        <span className="dv-sql-table-cnt">{formatNumber(t.rowCount)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </aside>
          )}

        <div className="dv-sql-grid-wrap">
          {loading ? (
            <div className="dv-state-box">
              <div className="dv-spinner" />
              <span>Initializing SQLite engine…</span>
            </div>
          ) : grid.columns.length === 0 ? (
            <div className="dv-state-box">
              <Database size={24} />
              <p>Select a table or run a read-only SQL query.</p>
            </div>
          ) : (
            <div className="dv-csv-scroll" ref={scrollRef}>
              <div className="dv-csv-table-inner" style={{ width: totalTableWidth }}>
                <div className="dv-csv-header" role="row">
                  <div className="dv-csv-rownum-head">#</div>
                  {grid.columns.map((col, idx) => (
                    <div
                      key={idx}
                      className="dv-csv-th is-sortable"
                      style={{ width: colWidths[idx] }}
                      onClick={() => handleHeaderSort(idx)}
                      title={`Sort by ${col}`}
                    >
                      <span className="dv-csv-th-label">{col}</span>
                      {sortColIdx === idx && (
                        <span className="dv-csv-sort-arrow">
                          {sortAsc ? <ArrowUp size={11} /> : <ArrowDown size={11} />}
                        </span>
                      )}
                    </div>
                  ))}
                </div>

                <div className="dv-csv-body" style={{ height: rowVirtualizer.getTotalSize() }}>
                  {rowVirtualizer.getVirtualItems().map((vRow) => {
                    const row = processedRows[vRow.index];
                    if (!row) return null;
                    return (
                      <div
                        key={vRow.key}
                        className={`dv-csv-row ${vRow.index % 2 === 1 ? 'is-alt' : ''} ${
                          selectedRowIdx === vRow.index ? 'is-selected' : ''
                        }`}
                        style={{
                          height: vRow.size,
                          transform: `translateY(${vRow.start}px)`,
                        }}
                        onClick={() => setSelectedRowIdx(vRow.index)}
                      >
                        <div className="dv-csv-rownum">{vRow.index + 1}</div>
                        {row.map((val, cIdx) => (
                          <div
                            key={cIdx}
                            className="dv-csv-cell"
                            style={{ width: colWidths[cIdx] }}
                            title={val}
                          >
                            <span className="dv-csv-cell-text">
                              {val ? (
                                filterQuery.trim() ? (
                                  highlightMatches(val, filterQuery.trim())
                                ) : (
                                  val
                                )
                              ) : (
                                <span className="dv-csv-empty-cell">NULL</span>
                              )}
                            </span>
                          </div>
                        ))}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>

        {selectedRow && (
          <aside className="dv-har-drawer" aria-label="Row detail inspector">
            <div className="dv-drawer-head">
              <div className="dv-toolbar-group" style={{ gap: 6 }}>
                <span className="dv-stat-pill">Row #{selectedRowIdx! + 1}</span>
                <button
                  type="button"
                  className="dv-json-mini-btn"
                  onClick={() => {
                    const obj: Record<string, string> = {};
                    grid.columns.forEach((col, i) => {
                      obj[col] = selectedRow[i] ?? '';
                    });
                    void copyToClipboard(JSON.stringify(obj, null, 2)).then((ok) =>
                      onNotify(ok ? 'Copied row as JSON' : 'Copy failed', ok ? 'info' : 'warn')
                    );
                  }}
                >
                  <Copy size={10} /> Row JSON
                </button>
              </div>
              <button
                type="button"
                className="dv-btn dv-btn--icon dv-btn--ghost"
                onClick={() => setSelectedRowIdx(null)}
                aria-label="Close row inspector"
              >
                <X size={14} />
              </button>
            </div>
            <div className="dv-drawer-body">
              {grid.columns.map((col, idx) => {
                const rawVal = selectedRow[idx] ?? '';
                return (
                  <div key={idx} className="dv-drawer-field">
                    <div className="dv-drawer-key">
                      <span>{col}</span>
                      {rawVal && (
                        <button
                          type="button"
                          className="dv-json-mini-btn"
                          onClick={() =>
                            void copyToClipboard(rawVal).then((ok) =>
                              onNotify(ok ? `Copied ${col}` : 'Copy failed', ok ? 'info' : 'warn')
                            )
                          }
                        >
                          <Copy size={10} /> Copy
                        </button>
                      )}
                    </div>
                    <div className="dv-drawer-val">
                      {rawVal ? tryPrettyJson(rawVal) : <em style={{ opacity: 0.5 }}>NULL</em>}
                    </div>
                  </div>
                );
              })}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
